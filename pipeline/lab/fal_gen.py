"""Generate images with fal.ai (route D: cheap cloud Flux). Runs in the cloud session (needs FAL_AI_KEY and the fal hosts
fal.run + fal.media allowed in the cloud environment's network access).
Only cheap models are allowed by default (flux/schnell ~ $0.003 per megapixel image).

Usage:
  python fal_gen.py "<prompt>" out.png [--model fal-ai/flux/schnell] [--size square_hd|landscape_16_9|...] [--seed 1] [--n 1]
  python fal_gen.py --batch jobs.json --outdir dir     # jobs: [{"name":..., "prompt":..., "size":..., "seed":..., "preset":...}]
Presets (same idea as comfy_gen.py): fx_glow, fx_opaque, ui_icon.
"""
import argparse, json, os, sys, time, urllib.request, urllib.error

CHEAP = {"fal-ai/flux/schnell", "fal-ai/flux-1/schnell"}
PRESETS = {
    "fx_glow": "stylized hand-painted mobile game VFX texture, like a polished casual mobile strategy game, bold simple shapes with painterly brush detail, "
               "rendered in greyscale only (white = hottest, mid greys for the body), single element centered with generous empty margin, "
               "on pure black background, no text, no frame, no object, abstract energy effect",
    "fx_opaque": "stylized hand-painted mobile game VFX texture, like a polished casual mobile strategy game, cel shaded, bold shapes, greyscale only, "
                 "single element centered with generous empty margin, on flat pure magenta #FF00FF background, no text, no frame, no face",
    "ui_icon": "mobile game UI icon, like a polished casual mobile strategy game, glossy stylized 3d, thick dark outline, centered, plain light grey background, no text",
}
ap = argparse.ArgumentParser()
ap.add_argument("prompt", nargs="?"); ap.add_argument("out", nargs="?")
ap.add_argument("--model", default="fal-ai/flux/schnell"); ap.add_argument("--allow_expensive", action="store_true")
ap.add_argument("--size", default="square_hd"); ap.add_argument("--seed", type=int, default=None)
ap.add_argument("--steps", type=int, default=4); ap.add_argument("--n", type=int, default=1)
ap.add_argument("--preset", default=""); ap.add_argument("--batch"); ap.add_argument("--outdir", default=".")
a = ap.parse_args()
if a.model not in CHEAP and not a.allow_expensive:
    sys.exit(f"{a.model} is not on the cheap list {sorted(CHEAP)}; pass --allow_expensive to use it anyway")


def key():
    """Your fal.ai key from the env var FAL_AI_KEY. Never printed."""
    k = os.environ.get("FAL_AI_KEY")
    if not k:
        sys.exit("FAL_AI_KEY is not set: export your fal.ai key as FAL_AI_KEY")
    return k


KEYS = [key()]; KI = [0]


def call(prompt, size, seed, n):
    body = {"prompt": prompt, "image_size": size, "num_inference_steps": a.steps, "num_images": n, "enable_safety_checker": True,
            "sync_mode": True}  # image comes back inline as a data URI (the *.fal.media CDN hosts are blocked in the cloud)
    if seed is not None:
        body["seed"] = seed
    while True:
        r = urllib.request.Request("https://fal.run/" + a.model, data=json.dumps(body).encode(),
                                   headers={"Authorization": "Key " + KEYS[KI[0]], "Content-Type": "application/json"})
        try:
            with urllib.request.urlopen(r, timeout=300) as f:
                return json.load(f)
        except urllib.error.HTTPError as e:
            # out of balance / revoked / rate limited: fall over to the next key (FAL_API_KEY -> FAL_AI_KEY)
            if e.code in (401, 402, 403, 429) and KI[0] + 1 < len(KEYS):
                KI[0] += 1
                print(f"fal key #{KI[0]} failed with {e.code}, switching to key #{KI[0] + 1}", file=sys.stderr)
                continue
            raise


def run(prompt, out, size, seed, n, preset):
    if preset:
        prompt = prompt.rstrip(", ") + ", " + PRESETS[preset]
    t0 = time.time()
    try:
        res = call(prompt, size, seed, n)
    except urllib.error.HTTPError as e:
        sys.exit(f"fal error {e.code}: {e.read()[:500]!r}")
    imgs = res.get("images", [])
    root, ext = os.path.splitext(out)
    for i, im in enumerate(imgs):
        dst = out if len(imgs) == 1 else f"{root}_{i}{ext}"
        os.makedirs(os.path.dirname(os.path.abspath(dst)), exist_ok=True)
        if im["url"].startswith("data:"):
            import base64
            data = base64.b64decode(im["url"].split(",", 1)[1])
        else:
            with urllib.request.urlopen(im["url"], timeout=120) as f:
                data = f.read()
        if im.get("content_type", "").endswith("jpeg") and ext.lower() == ".png":
            dst = root + (f"_{i}" if len(imgs) > 1 else "") + ".jpg"
        open(dst, "wb").write(data)
        print(f"wrote {dst} seed={res.get('seed')} in {time.time() - t0:.1f}s")


if a.batch:
    for j in json.load(open(a.batch)):
        run(j["prompt"], os.path.join(a.outdir, j["name"] + ".png"), j.get("size", a.size), j.get("seed", a.seed), j.get("n", a.n), j.get("preset", a.preset))
elif a.prompt and a.out:
    run(a.prompt, a.out, a.size, a.seed, a.n, a.preset)
else:
    sys.exit(__doc__)
