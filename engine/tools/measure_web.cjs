// Web frame time of effects in the browser player (spec 92d, the perf meter's web number).
// usage: node tools/measure_web.cjs [--build dir] [--seconds 4] [--size 1280x720] [--json] <graph.fx.json>...
// Serves the web build (default engine/build/web, made by tools/export_web.sh), opens player.html in headless Chromium
// at 1280 x 720, and plays each graph in a loop for `--seconds`, then the bare stage (the same stage, no layers) for the
// same time. Per graph it reports the frame times the page saw (requestAnimationFrame intervals: median, p95, worst) and,
// when the build has them (fxPlayer.perf, player.gd), the engine's own numbers per frame: process (script) ms, render
// CPU ms, draw calls and objects; each also as the difference to the bare stage, which is the effect's own cost; and
// effectMs, the effect's own update alone (processMs also holds waits on the GPU, large with software WebGL).
// Textures and meshes of the project (`asset:<id>`) are read from FX_TEX_DIR / FX_MESH_DIR (asset_<id>.png / .glb) when set.
// FX_BROWSER_ARGS passes extra Chromium switches (as tools/test_web.js). The numbers depend on the machine: compare
// effects measured in the same run, and say which machine it was (the answer carries the WebGL renderer).
"use strict";
const http = require("http");
const fs = require("fs");
const path = require("path");
const { chromium } = require("playwright");

const TYPES = { ".html": "text/html", ".js": "text/javascript", ".wasm": "application/wasm", ".pck": "application/octet-stream",
	".png": "image/png", ".json": "application/json" };

function parseArgs(argv) {
	const o = { build: path.resolve(__dirname, "..", "build", "web"), seconds: 4, size: [1280, 720], json: false, graphs: [] };
	for (let i = 0; i < argv.length; i++) {
		const a = argv[i];
		if (a === "--build") o.build = path.resolve(argv[++i]);
		else if (a === "--seconds") o.seconds = Math.max(1, Number(argv[++i]) || 4);
		else if (a === "--size") o.size = String(argv[++i]).split("x").map(Number);
		else if (a === "--json") o.json = true;
		else o.graphs.push(path.resolve(a));
	}
	return o;
}

function serve(root) {
	const server = http.createServer((req, res) => {
		const rel = decodeURIComponent(new URL(req.url, "http://x").pathname).replace(/^\/+/, "") || "player.html";
		const file = path.join(root, rel);
		if (!file.startsWith(root) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) {
			res.writeHead(404); res.end(); return;
		}
		res.writeHead(200, { "Content-Type": TYPES[path.extname(file)] || "application/octet-stream", "Cache-Control": "no-store" });
		fs.createReadStream(file).pipe(res);
	});
	return new Promise(ok => server.listen(0, "127.0.0.1", () => ok(server)));
}

const q = (xs, p) => {
	if (!xs.length) return null;
	const s = [...xs].sort((a, b) => a - b);
	return s[Math.min(s.length - 1, Math.floor(p * (s.length - 1) + 0.5))];
};
const r2 = x => (x === null || x === undefined || Number.isNaN(x) ? null : Math.round(x * 100) / 100);

/** The project assets a graph names (`asset:<id>`), anywhere in it. */
function assetNames(graph) {
	const out = new Set();
	JSON.stringify(graph).replace(/asset:[0-9a-f-]{36}/g, m => (out.add(m), m));
	return [...out];
}

async function main() {
	const o = parseArgs(process.argv.slice(2));
	if (!fs.existsSync(path.join(o.build, "player.html"))) throw new Error(`no web build in ${o.build} (run tools/export_web.sh)`);
	const server = await serve(o.build);
	const url = `http://127.0.0.1:${server.address().port}/player.html`;
	const browser = await chromium.launch({ args: (process.env.FX_BROWSER_ARGS || "").split(" ").filter(Boolean) });
	const out = { build: path.relative(process.cwd(), o.build), size: o.size, seconds: o.seconds, results: [] };
	try {
		const page = await browser.newPage({ viewport: { width: o.size[0], height: o.size[1] } });
		await page.goto(url);
		await page.waitForFunction(() => window.fxPlayer && window.fxPlayer.firstFrameMs > 0, null, { timeout: 180000, polling: 100 });
		out.webgl = await page.evaluate(() => {
			const gl = document.createElement("canvas").getContext("webgl2");
			if (!gl) return null;
			const ext = gl.getExtension("WEBGL_debug_renderer_info");
			return ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER);
		});
		out.perf = await page.evaluate(() => typeof window.fxPlayer.setMeasure === "function");
		if (out.perf) await page.evaluate(() => window.fxPlayer.setMeasure(true));
		out.gpuParticles = await page.evaluate(() => (window.fxPlayer.gpuParticles === undefined ? null : window.fxPlayer.gpuParticles));

		const play = async (graph) => {
			for (const name of assetNames(graph)) {
				const id = name.slice(6);
				const tex = process.env.FX_TEX_DIR && path.join(process.env.FX_TEX_DIR, `asset_${id}.png`);
				const glb = process.env.FX_MESH_DIR && path.join(process.env.FX_MESH_DIR, `asset_${id}.glb`);
				if (tex && fs.existsSync(tex)) await page.evaluate(([n, b]) => window.fxPlayer.addTexture(n, b), [name, fs.readFileSync(tex).toString("base64")]);
				if (glb && fs.existsSync(glb) && (await page.evaluate(() => typeof window.fxPlayer.addMesh === "function"))) {
					await page.evaluate(([n, b]) => window.fxPlayer.addMesh(n, b), [name, fs.readFileSync(glb).toString("base64")]);
				}
			}
			await page.evaluate(g => window.fxPlayer.load(g), JSON.stringify(graph));
			await page.evaluate(() => window.fxPlayer.play());
			// let the first loop build its nodes and compile its shaders before measuring
			await page.waitForTimeout(800);
			return page.evaluate(seconds => new Promise(done => {
				const gaps = []; const eng = [];
				let last = performance.now();
				const end = last + seconds * 1000;
				const tick = now => {
					gaps.push(now - last);
					last = now;
					const p = window.fxPlayer.perf;
					if (p) eng.push({ process: p.processMs, effect: p.effectMs, render: p.renderCpuMs, gpu: p.renderGpuMs, draws: p.drawCalls, objects: p.objects, prims: p.primitives });
					if (now < end) requestAnimationFrame(tick); else done({ gaps, eng, error: window.fxPlayer.error || "" });
				};
				requestAnimationFrame(tick);
			}), o.seconds);
		};
		const summary = (m) => {
			const g = m.gaps.slice(1);
			const col = k => m.eng.map(e => e[k]).filter(x => typeof x === "number");
			return {
				frames: g.length,
				frameMs: { median: r2(q(g, 0.5)), p95: r2(q(g, 0.95)), worst: r2(Math.max(...g)) },
				fps: r2(1000 / (g.reduce((a, b) => a + b, 0) / Math.max(1, g.length))),
				...(m.eng.length
					? {
						processMs: { median: r2(q(col("process"), 0.5)), p95: r2(q(col("process"), 0.95)) },
						...(col("effect").length ? { effectMs: { median: r2(q(col("effect"), 0.5)), p95: r2(q(col("effect"), 0.95)), worst: r2(Math.max(...col("effect"))) } } : {}),
						renderCpuMs: { median: r2(q(col("render"), 0.5)), p95: r2(q(col("render"), 0.95)) },
						drawCalls: { median: q(col("draws"), 0.5), peak: Math.max(...col("draws")) },
						objects: { peak: Math.max(...col("objects")) },
						primitives: { peak: Math.max(...col("prims")) },
					}
					: {}),
				...(m.error ? { error: m.error } : {}),
			};
		};
		const bare = summary(await play({ format: "fxgraph", version: "0.2", name: "bare", length: 2, layers: [] }));
		out.bare = bare;
		for (const file of o.graphs) {
			const graph = JSON.parse(fs.readFileSync(file, "utf8"));
			const s = summary(await play(graph));
			const d = (a, b) => (a === null || b === null || a === undefined || b === undefined ? null : r2(a - b));
			out.results.push({
				graph: path.basename(file),
				...s,
				effect: {
					frameMs: d(s.frameMs.median, bare.frameMs.median),
					frameMsP95: d(s.frameMs.p95, bare.frameMs.p95),
					processMs: s.processMs ? d(s.processMs.median, bare.processMs.median) : null,
					renderCpuMs: s.renderCpuMs ? d(s.renderCpuMs.median, bare.renderCpuMs.median) : null,
					drawCalls: s.drawCalls ? s.drawCalls.peak - bare.drawCalls.peak : null,
				},
			});
		}
	} finally {
		await browser.close();
		server.close();
	}
	if (o.json) console.log(JSON.stringify(out));
	else console.log(JSON.stringify(out, null, 2));
}

main().catch(e => {
	console.error(String(e && e.stack || e));
	process.exit(1);
});
