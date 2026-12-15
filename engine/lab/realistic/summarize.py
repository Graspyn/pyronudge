"""Summarises a realistic_test.sh output folder as Markdown tables (frame times and checks per run).
usage: python3 summarize.py <out dir>"""
import json
import os
import sys

OUT = sys.argv[1]
RUNS = [
    ("native_gl_compatibility", "native Compat (GL, llvmpipe)"),
    ("native_mobile", "native Mobile (Vulkan, lavapipe)"),
    ("native_forward_plus", "native Forward+ (Vulkan, lavapipe)"),
    ("web_compat_swiftshader", "web Compat (SwiftShader)"),
    ("web_compat_llvmpipe", "web Compat (llvmpipe)"),
    ("web_fplus_swiftshader", "web 'Forward+' build (SwiftShader)"),
]


def load(run):
    p = os.path.join(OUT, run, "results.json")
    if not os.path.exists(p):
        return None
    d = json.load(open(p))
    if "bench" in d:  # browser run
        return {"meta": d.get("start") or {}, "rows": d["bench"], "web": d}
    return {"meta": d, "rows": d.get("results", []), "web": None}


def check_text(c):
    if "ratio" in c:
        return f"ratio {c['ratio']}"
    if "diff_px" in c:
        return f"{c['diff_px']} px changed"
    return ""


runs = [(r, label, load(r)) for r, label in RUNS]
runs = [x for x in runs if x[2]]
ids = []
for _, _, d in runs:
    for row in d["rows"]:
        if row["id"] not in ids:
            ids.append(row["id"])

print("# Renderer test summary\n")
for r, label, d in runs:
    m = d["meta"]
    extra = ""
    if d["web"]:
        w = d["web"]
        extra = f", browser {w.get('browser')}, WebGL: {w.get('gl', {}).get('renderer')}, first frame {w.get('first_frame_ms')} ms"
    print(f"- **{label}**: renderer reported `{m.get('renderer')}`, driver `{m.get('driver')}`, adapter `{m.get('adapter')}`{extra}")
print()
print("Frame time in ms, mean / p95 (check: feature on vs its control).\n")
print("| scenario | " + " | ".join(label for _, label, _ in runs) + " |")
print("|---" * (len(runs) + 1) + "|")
for i in ids:
    cells = []
    for _, _, d in runs:
        row = next((x for x in d["rows"] if x["id"] == i), None)
        if not row:
            cells.append("")
            continue
        t = f"{row['ms_mean']:.1f} / {row['ms_p95']:.1f}"
        c = check_text(row.get("check", {}))
        cells.append(t + (f" ({c})" if c else ""))
    print(f"| {i} | " + " | ".join(cells) + " |")
for r, label, d in runs:
    if d["web"]:
        sizes = d["web"].get("sizes", {})
        tot = {k: sum(v[k] for v in sizes.values()) for k in ("raw", "gzip", "brotli")}
        print(f"\n{label}: download wasm+pck+js {tot['raw']} B raw, {tot['gzip']} B gzip, {tot['brotli']} B brotli; "
              f"console messages {len(d['web'].get('console', []))}")
