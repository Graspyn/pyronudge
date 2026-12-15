// Runs the renderer test bench (bench.gd) in headless Chromium and collects its numbers and canvas screenshots.
// usage: node web_bench.cjs <web build dir> <out dir> [query]      (needs the playwright package and its Chromium)
// FX_BROWSER_ARGS="--use-angle=gl ..." passes extra Chromium switches (run under xvfb-run for --use-angle=gl).
// Writes <out>/results.json (bench lines, console messages, download sizes, first frame time) and
// <out>/web_<id>.png per scenario.
"use strict";
const http = require("http");
const fs = require("fs");
const path = require("path");
const zlib = require("zlib");
const { chromium } = require("playwright");

const ROOT = path.resolve(process.argv[2]);
const OUT = path.resolve(process.argv[3]);
const QUERY = process.argv[4] || "secs=3";
const TIMEOUT_MS = Number(process.env.FX_BENCH_TIMEOUT_MS || 30 * 60 * 1000);
const TYPES = { ".html": "text/html", ".js": "text/javascript", ".wasm": "application/wasm", ".pck": "application/octet-stream",
	".png": "image/png" };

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
	for (const f of ["index.wasm", "index.pck", "index.js"]) {
		const buf = fs.readFileSync(path.join(ROOT, f));
		out[f] = { raw: buf.length, gzip: zlib.gzipSync(buf, { level: 9 }).length,
			brotli: zlib.brotliCompressSync(buf, { params: { [zlib.constants.BROTLI_PARAM_QUALITY]: 11 } }).length };
	}
	return out;
}

const sleep = ms => new Promise(r => setTimeout(r, ms));

async function main() {
	fs.mkdirSync(OUT, { recursive: true });
	const result = { query: QUERY, sizes: sizes(), console: [], bench: [], start: null, done: false };
	const server = await serve();
	const args = (process.env.FX_BROWSER_ARGS || "").split(" ").filter(Boolean);
	const browser = await chromium.launch({ args });
	result.browser = browser.version();
	result.browser_args = args;
	const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
	const t0 = Date.now();
	page.on("console", msg => {
		const text = msg.text();
		if (text.startsWith("BENCH_START ")) {
			result.start = JSON.parse(text.slice(12));
			result.first_frame_ms = Date.now() - t0;
		} else if (text.startsWith("BENCH ")) {
			result.bench.push(JSON.parse(text.slice(6)));
			console.log(text.slice(0, 200));
		} else {
			result.console.push({ type: msg.type(), text: text.slice(0, 500) });
		}
	});
	page.on("pageerror", e => result.console.push({ type: "pageerror", text: String(e).slice(0, 500) }));
	const url = `http://127.0.0.1:${server.address().port}/index.html?hold=1&${QUERY}`;
	await page.goto(url);
	const glInfo = await page.evaluate(() => {
		const c = document.createElement("canvas");
		const gl = c.getContext("webgl2");
		if (!gl) return { webgl2: false };
		const ext = gl.getExtension("WEBGL_debug_renderer_info");
		return { webgl2: true, renderer: ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER),
			webgpu: typeof navigator.gpu !== "undefined" };
	});
	result.gl = glInfo;
	const canvas = page.locator("canvas").first();
	while (Date.now() - t0 < TIMEOUT_MS) {
		const st = await page.evaluate(() => ({ hold: window.__benchHold || "", done: !!window.__benchDone }));
		if (st.hold) {
			await canvas.screenshot({ path: path.join(OUT, `web_${st.hold}.png`) });
			await page.evaluate(() => { window.__benchHold = ""; });
		}
		if (st.done) { result.done = true; break; }
		await sleep(200);
	}
	result.total_ms = Date.now() - t0;
	fs.writeFileSync(path.join(OUT, "results.json"), JSON.stringify(result, null, "\t"));
	console.log(`done=${result.done} scenarios=${result.bench.length} renderer=${result.start && result.start.renderer} ` +
		`console=${result.console.length} -> ${OUT}`);
	await browser.close();
	server.close();
	process.exit(result.done ? 0 : 1);
}

main().catch(e => { console.error(e); process.exit(1); });
