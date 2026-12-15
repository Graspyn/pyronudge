// Web player check of the realistic samples (work package 32, step 2): opens the web build (engine/build/web, made by
// tools/export_web.sh) at 1280 x 720 in headless Chromium, loads each graph of effects/samples/realistic/ through
// window.fxPlayer.load, lets it loop for a few seconds and reports frames per second, frame time, load errors and
// console errors, plus one held screenshot per sample. A sample with a `camera` track plays it (setEffectCamera, work
// package 33): the row says whether the player took it (`effect_camera`), and the camera stays off for the next one.
// usage: node tools/test_web_realistic.cjs [out dir]      (FX_BROWSER_ARGS as in test_web.js; FX_SAMPLES = another folder
// of graphs, e.g. effects/samples/stylized)
"use strict";
const http = require("http");
const fs = require("fs");
const path = require("path");
const { chromium } = require("playwright");

const ROOT = path.resolve(__dirname, "..", "build", "web");
const SAMPLES = path.resolve(process.env.FX_SAMPLES || path.join(__dirname, "..", "..", "effects", "samples", "realistic"));
const OUT = path.resolve(process.argv[2] || path.join(__dirname, "..", "build", "web_realistic"));
const SECONDS = Number(process.env.FX_SECONDS || 6);
const TYPES = { ".html": "text/html", ".js": "text/javascript", ".wasm": "application/wasm", ".pck": "application/octet-stream",
	".png": "image/png", ".json": "application/json" };

function serve() {
	const server = http.createServer((req, res) => {
		const rel = decodeURIComponent(new URL(req.url, "http://x").pathname).replace(/^\/+/, "") || "player.html";
		const file = path.join(ROOT, rel);
		if (!file.startsWith(ROOT) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) {
			res.writeHead(404); res.end(); return;
		}
		res.writeHead(200, { "Content-Type": TYPES[path.extname(file)] || "application/octet-stream", "Cache-Control": "no-store" });
		fs.createReadStream(file).pipe(res);
	});
	return new Promise(ok => server.listen(0, "127.0.0.1", () => ok(server)));
}

const sleep = ms => new Promise(r => setTimeout(r, ms));

async function main() {
	fs.mkdirSync(OUT, { recursive: true });
	const server = await serve();
	const args = (process.env.FX_BROWSER_ARGS || "").split(" ").filter(Boolean);
	const browser = await chromium.launch({ args });
	const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
	const result = { browser: browser.version(), browser_args: args, size: [1280, 720], console: [], samples: [] };
	page.on("console", m => { if (m.type() === "error" || m.type() === "warning") result.console.push({ type: m.type(), text: m.text().slice(0, 300) }); });
	page.on("pageerror", e => result.console.push({ type: "pageerror", text: String(e).slice(0, 300) }));
	await page.goto(`http://127.0.0.1:${server.address().port}/player.html`);
	await page.waitForFunction(() => window.fxPlayer && window.fxPlayer.firstFrameMs > 0, null, { timeout: 180000, polling: 100 });
	result.gl = await page.evaluate(() => {
		const gl = document.createElement("canvas").getContext("webgl2");
		const ext = gl && gl.getExtension("WEBGL_debug_renderer_info");
		return gl ? (ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER)) : "no webgl2";
	});
	for (const f of fs.readdirSync(SAMPLES).filter(f => f.endsWith(".fx.json")).sort()) {
		const json = fs.readFileSync(path.join(SAMPLES, f), "utf8");
		const g = JSON.parse(json);
		const loads = await page.evaluate(() => window.fxPlayer.loads);
		await page.evaluate(j => window.fxPlayer.load(j), json);
		await page.waitForFunction(n => window.fxPlayer.loads > n, loads, { timeout: 60000 });
		const track = Boolean(g.camera && g.camera.keys && g.camera.keys.length);
		if (track) await page.evaluate(() => window.fxPlayer.setEffectCamera && window.fxPlayer.setEffectCamera(true));
		await sleep(1500);
		const a = await page.evaluate(() => ({ f: window.fxPlayer.frames, t: performance.now() }));
		await sleep(SECONDS * 1000);
		const b = await page.evaluate(() => ({ f: window.fxPlayer.frames, t: performance.now(), error: window.fxPlayer.error }));
		const fps = (b.f - a.f) / ((b.t - a.t) / 1000);
		await page.evaluate(t => window.fxPlayer.seek(t), Number(g.impact || 0) + 0.15);
		await sleep(800);
		await page.screenshot({ path: path.join(OUT, f.replace(".fx.json", ".png")) });
		const cam = await page.evaluate(() => ({ has: window.fxPlayer.hasEffectCamera === true, on: window.fxPlayer.effectCamera === true }));
		await page.evaluate(() => window.fxPlayer.setEffectCamera && window.fxPlayer.setEffectCamera(false));
		await page.evaluate(() => window.fxPlayer.play());
		const row = { sample: f, layers: g.layers.length, fps: Math.round(fps * 10) / 10, frame_ms: Math.round(10000 / fps) / 10,
			error: b.error || "" };
		if (track) {
			row.effect_camera = cam.has && cam.on;
			if (!row.effect_camera) row.error = row.error || "effect camera did not play";
		}
		result.samples.push(row);
		console.log(JSON.stringify(row));
	}
	fs.writeFileSync(path.join(OUT, "results.json"), JSON.stringify(result, null, "\t"));
	console.log(`WebGL: ${result.gl}; console errors/warnings: ${result.console.length} -> ${OUT}`);
	await browser.close();
	server.close();
	process.exit(result.samples.every(s => !s.error) ? 0 : 1);
}

main().catch(e => { console.error(e); process.exit(1); });
