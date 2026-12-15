// Browser test of the web player build (engine/build/web, made by tools/export_web.sh).
// usage: node tools/test_web.js [out dir]      (needs the playwright package and its Chromium)
// FX_BROWSER_ARGS="--use-angle=gl ..." passes extra Chromium switches (e.g. to use the machine's GL driver instead of
// Chromium's SwiftShader software WebGL; that needs a display, run it under xvfb-run).
// Serves the build on a local port, opens the test page in headless Chromium and checks that
//  1. the player starts without console errors and draws the default effect over the stage,
//  2. a second graph loaded through fxPlayer.load changes the picture.
// It also measures download sizes, time to first frame and frame rates, and saves screenshots of every sample graph
// held at fixed times (fxPlayer.seek) into the out dir, with results.json, for tools/compare_web.py.
"use strict";
const http = require("http");
const fs = require("fs");
const path = require("path");
const zlib = require("zlib");
const { chromium } = require("playwright");

const ROOT = path.resolve(__dirname, "..", "build", "web");
const OUT = path.resolve(process.argv[2] || path.join(__dirname, "..", "build", "web_test"));
const FPS_SECONDS = 6;
const SEEK_TIMES = [0.1, 0.2, 0.3, 0.5, 0.8, 1.2, 1.6];
const TYPES = { ".html": "text/html", ".js": "text/javascript", ".wasm": "application/wasm", ".pck": "application/octet-stream",
	".png": "image/png", ".json": "application/json" };

function serve() {
	const server = http.createServer((req, res) => {
		const rel = decodeURIComponent(new URL(req.url, "http://x").pathname).replace(/^\/+/, "") || "index.html";
		const file = path.join(ROOT, rel);
		if (!file.startsWith(ROOT) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) {
			res.writeHead(404); res.end(); return;
		}
		res.writeHead(200, { "Content-Type": TYPES[path.extname(file)] || "application/octet-stream", "Cache-Control": "no-store" });
		fs.createReadStream(file).pipe(res);
	});
	return new Promise(ok => server.listen(0, "127.0.0.1", () => ok(server)));
}

function sizes() {
	const out = {};
	for (const f of fs.readdirSync(ROOT)) {
		const p = path.join(ROOT, f);
		if (!fs.statSync(p).isFile() || !f.startsWith("player.")) continue;
		const buf = fs.readFileSync(p);
		out[f] = { raw: buf.length, gzip: zlib.gzipSync(buf, { level: 9 }).length,
			brotli: zlib.brotliCompressSync(buf, { params: { [zlib.constants.BROTLI_PARAM_QUALITY]: 11 } }).length };
	}
	return out;
}

const sleep = ms => new Promise(r => setTimeout(r, ms));

async function main() {
	fs.mkdirSync(OUT, { recursive: true });
	const result = { sizes: sizes(), console: [], checks: {} };
	const server = await serve();
	const url = `http://127.0.0.1:${server.address().port}/index.html`;
	const args = (process.env.FX_BROWSER_ARGS || "").split(" ").filter(Boolean);
	const browser = await chromium.launch({ args });
	result.browser_args = args;
	result.browser = browser.version();
	const page = await browser.newPage({ viewport: { width: 1100, height: 700 } });
	page.on("console", m => result.console.push({ type: m.type(), text: m.text() }));
	page.on("pageerror", e => result.console.push({ type: "pageerror", text: String(e) }));
	page.on("requestfailed", r => result.console.push({ type: "requestfailed", text: r.url() + " " + (r.failure() || {}).errorText }));
	page.on("requestfinished", r => result.console.push({ type: "requestfinished", text: r.url() }));

	const tStart = Date.now();
	await page.goto(url);
	const frame = await (await page.waitForSelector("#player")).contentFrame();
	await frame.waitForFunction(() => window.fxPlayer && window.fxPlayer.firstFrameMs > 0, null, { timeout: 120000, polling: 50 });
	result.wall_to_first_frame_ms = Date.now() - tStart;
	// first frame relative to the test page's navigation start
	result.first_frame_ms = await page.evaluate(() => {
		const w = document.getElementById("player").contentWindow;
		return Math.round(w.performance.timeOrigin + w.fxPlayer.firstFrameMs - performance.timeOrigin);
	});
	result.webgl = await frame.evaluate(() => {
		const gl = document.createElement("canvas").getContext("webgl2");
		if (!gl) return null;
		const ext = gl.getExtension("WEBGL_debug_renderer_info");
		return ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER);
	});
	const P = (expr, arg) => frame.evaluate(expr, arg);
	const nextFrames = n => P(n => new Promise(ok => { let k = 0; const f = () => (++k >= n ? ok() : requestAnimationFrame(f)); requestAnimationFrame(f); }), n);
	const shot = async name => { const p = path.join(OUT, name + ".png"); await frame.locator("canvas").screenshot({ path: p }); return p; };

	// 1. the default graph as it plays (no seek): a burst of screenshots over one loop
	result.default_name = await P(() => window.fxPlayer.name);
	await P(() => window.fxPlayer.restart());
	for (let i = 0; i < 8; i++) {
		await shot(`live_default_${i}`);
		await sleep(70);
	}
	// fps while the default graph loops
	const measure = async () => {
		const a = await P(() => ({ f: window.fxPlayer.frames, t: performance.now() }));
		await sleep(FPS_SECONDS * 1000);
		const b = await P(() => ({ f: window.fxPlayer.frames, t: performance.now(), fps: window.fxPlayer.fps, ms: window.fxPlayer.processMs }));
		return { fps: +((b.f - a.f) / ((b.t - a.t) / 1000)).toFixed(1), engine_fps: b.fps, process_ms: b.ms, seconds: FPS_SECONDS };
	};

	// stage without effect: an empty graph
	await P(() => window.fxPlayer.load(JSON.stringify({ format: "fxgraph", version: "0.1", name: "empty", length: 5, layers: [] })));
	await P(() => window.fxPlayer.seek(0));
	await nextFrames(3);
	await shot("plate");
	await P(() => window.fxPlayer.play());
	result.empty_play = await measure();

	// 2. every sample graph through fxPlayer.load: fps while looping, then held frames
	const samples = JSON.parse(fs.readFileSync(path.join(ROOT, "samples", "index.json"), "utf8"));
	result.samples = {};
	for (const s of samples) {
		const text = fs.readFileSync(path.join(ROOT, "samples", s), "utf8");
		const g = JSON.parse(text);
		const name = s.replace(".fx.json", "");
		const loadsBefore = await P(() => window.fxPlayer.loads);
		await P(t => window.fxPlayer.load(t), text);
		const r = { class: g.class, layers: g.layers.length, length: g.length, loaded: (await P(() => window.fxPlayer.loads)) === loadsBefore + 1,
			name: await P(() => window.fxPlayer.name), error: await P(() => window.fxPlayer.error) };
		r.play = await measure();
		r.held = [];
		for (const t of SEEK_TIMES) {
			if (t > g.length) continue;
			await P(t => window.fxPlayer.seek(t), t);
			await nextFrames(3);
			r.held.push({ t, file: path.basename(await shot(`${name}__t${t.toFixed(2)}`)) });
		}
		await P(() => window.fxPlayer.play());
		result.samples[name] = r;
	}
	// Restart button on the test page
	const f0 = await P(() => window.fxPlayer.loads);
	await page.click("#restart");
	result.restart_button_ok = (await P(() => window.fxPlayer.loads)) === f0;

	await browser.close();
	server.close();
	result.console_errors = result.console.filter(m => ["error", "pageerror"].includes(m.type));
	result.failed_requests = result.console.filter(m => m.type === "requestfailed");
	fs.writeFileSync(path.join(OUT, "results.json"), JSON.stringify(result, null, 2));
	console.log(JSON.stringify({ first_frame_ms: result.first_frame_ms, webgl: result.webgl, errors: result.console_errors,
		failed_requests: result.failed_requests, empty_fps: result.empty_play,
		fps: Object.fromEntries(Object.entries(result.samples).map(([k, v]) => [k, v.play])) }, null, 1));
	console.log("results in " + OUT);
}

main().catch(e => { console.error(e); process.exit(1); });
