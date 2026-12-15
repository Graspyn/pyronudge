"""FX quality scorer. Reads the forge captures (<name>.png FX sheet, <name>__plate.png clean plate,
<name>.json timing + cost) and rates the effect 0-100 on measurable rules distilled from mobile VFX
practice (published talks on mobile game VFX, "read in one frame" rules):

  snap        impact reaches peak fast (<= 2-3 frames rise) and lands at the recipe's impact time
  frontload   most of the energy happens early; tail decays to 25% within the archetype's window
  readability FX region contrasts with the scene (luminance + colour distance vs plate)
  coverage    peak screen coverage inside the archetype's band (big enough to read, not a wall)
  burnout     little pure-white clipping (additive stacking) at peak
  value       FX itself has value structure (darks + lights, not a flat blob)
  colour      saturated but not neon, 1-3 hue families (dominant + accent), not rainbow noise
  detail      crisp shape edges inside the FX (hard + soft mix), not only blur
  smooth      no strobing (energy second derivative) outside the impact frames
  character   the character is not buried under FX after the impact
  framing     FX does not get cut by the screen edge
  cost        estimated overdraw and draw calls inside mobile budgets
  duration    total length inside the archetype's window
  grounds     (v19) the same contrast test on the stone and gold arena views; the WORST ground counts
  phone       (v19) at 80 px per tile (what a phone shows) enough of the effect still stands out
  budget      (v19) drawn layers inside the effect class budget (RULES.md): tick 5, light 8, medium 12, hero 20

v19 (audit 2026-11-11): captures are the game view now (fight camera, no bloom). Grades are stricter: readability is
the minimum over three grounds and the phone-size test is weighted high, because that is what the player sees.

Usage: python fx_score.py [--json] [--style stylized-mobile|realistic] <captures_dir> [names...]  -> writes <name>.score.json and prints a table."""
import sys, os, json, glob
import numpy as np
from PIL import Image

# archetype bands: coverage (min, max) at peak, tail window (s), duration window (s), has impact
BANDS = {
    "melee_hit": dict(cov=(0.04, 0.16), tail=(0.12, 0.45), dur=(0.4, 0.9), impact=True),
    "heavy_slam": dict(cov=(0.10, 0.38), tail=(0.25, 0.8), dur=(0.9, 1.7), impact=True),
    "projectile": dict(cov=(0.03, 0.18), tail=(0.12, 0.5), dur=(0.6, 1.4), impact=True),
    "aoe_blast": dict(cov=(0.12, 0.42), tail=(0.3, 0.9), dur=(1.0, 1.9), impact=True),
    "lightning_strike": dict(cov=(0.08, 0.35), tail=(0.15, 0.6), dur=(0.7, 1.4), impact=True),
    "buff_aura": dict(cov=(0.06, 0.3), tail=(0.3, 1.6), dur=(1.0, 2.0), impact=False),
    "heal_pulse": dict(cov=(0.05, 0.28), tail=(0.3, 1.2), dur=(0.8, 1.6), impact=False),
    "level_up": dict(cov=(0.08, 0.38), tail=(0.25, 0.9), dur=(1.2, 2.2), impact=True),
    "summon": dict(cov=(0.08, 0.38), tail=(0.25, 0.9), dur=(1.0, 1.9), impact=True),
    "death_poof": dict(cov=(0.05, 0.28), tail=(0.2, 0.7), dur=(0.6, 1.2), impact=True),
    "coin_burst": dict(cov=(0.05, 0.3), tail=(0.3, 1.3), dur=(0.9, 1.8), impact=True),
    "shield_dome": dict(cov=(0.08, 0.35), tail=(0.3, 1.5), dur=(0.9, 1.8), impact=False),
    "stun_stars": dict(cov=(0.01, 0.08), tail=(0.3, 1.5), dur=(0.8, 1.8), impact=False),
    "hero": dict(cov=(0.10, 0.45), tail=(0.3, 1.2), dur=(1.0, 2.6), impact=True),
}
WEIGHTS = dict(snap=1.2, frontload=1.0, readability=1.2, coverage=1.2, burnout=1.4, value=0.8, colour=1.4,
               detail=0.8, smooth=0.6, character=0.8, framing=0.6, cost=1.0, duration=0.6, grounds=1.6, phone=1.6, budget=1.0, taste=1.4)
# The hero exemplars (effects/exemplars, spec 80a) tag their kind, not a catalogue archetype: score each kind on the
# band of its nearest archetype instead of falling back to a quick melee tick.
KIND_BANDS = {
    "light_hit": "melee_hit", "heavy_slam": "heavy_slam", "spin_strike": "hero", "projectile": "projectile",
    "area_ice": "aoe_blast", "area_fire": "aoe_blast", "lightning_strike": "lightning_strike", "heal_aura": "heal_pulse",
    "poison_cloud": "aoe_blast", "shield_block": "shield_dome", "charge_release": "hero", "dash": "melee_hit",
}
# Coverage and tail limits by style pack. The archetype bands are fitted to the catalogue's short stylized-mobile ticks.
# A hero exemplar (a kind tag above) is built to fill a third to half of the frame at impact and to linger, and a
# realistic effect (desktop, lit smoke and embers) lingers longer still: their limits widen.
STYLE_BANDS = {
    "stylized-mobile": dict(cov=1.0, tail=0.0),
    "stylized-hero": dict(cov=2.2, tail=0.6),
    "realistic": dict(cov=2.2, tail=1.0),
}
FLASH_COVER = 0.85  # a frame this covered is a full-screen impact frame (flash, ink, invert): not the effect's body


def bands_for(tags, style_pack="stylized-mobile"):
    """The coverage, tail, duration band for an effect: its archetype (first tag), widened by its style pack."""
    arch = tags[0] if tags else "melee_hit"
    # an exemplar tags its kind and its style ("heavy_slam", "stylized"); a catalogue tick tags its archetype only
    hero_kind = arch in KIND_BANDS and (arch not in BANDS or "stylized" in tags or "realistic" in tags)
    if arch.startswith("hero_"):
        B = dict(BANDS["hero"])
    else:
        B = dict(BANDS.get(KIND_BANDS.get(arch, arch), BANDS["melee_hit"]))
    style = "realistic" if style_pack == "realistic" else ("stylized-hero" if hero_kind else "stylized-mobile")
    S = STYLE_BANDS[style]
    B["cov"] = (B["cov"][0], min(0.75, B["cov"][1] * S["cov"]))
    B["tail"] = (B["tail"][0], B["tail"][1] + S["tail"])
    if S["tail"]:
        B["dur"] = (B["dur"][0], B["dur"][1] + S["tail"])
    return B


def peak_frames(E, cov, k=4):
    """The k frames with the most energy, leaving out full-screen impact frames when the effect has other frames."""
    order = [int(i) for i in np.argsort(E)[::-1]]
    body = [i for i in order if cov[i] < FLASH_COVER]
    pick = (body if len(body) >= k else order)[:k]
    return np.array(sorted(pick, key=lambda i: E[i]))


BUDGET = dict(tick=5, light=8, medium=12, heavy=14, hero=20)   # drawn layers (lights, shakes, hit flashes not counted)
OVERDRAW = dict(tick=1.2, light=1.5, medium=1.5, heavy=2.0, hero=2.5)
PH = 80   # phone tile: one forge tile (about 4.3 m) is about 80 px wide in the game at 540 px logical width
R = 160  # analysis resolution


# effect classes: keep in sync with CLASS / _class_of() in fx_composer.gd
TICK = {"melee_hit", "ev_jab", "ev_arrow_hit", "ev_plasma_hit", "ev_salvo_hit", "ev_frost_hit", "ev_beam_tick", "ev_club"}
LIGHT = {"coin_burst", "projectile", "death_poof", "stun_stars", "ev_heal_plus", "ev_land_dust", "ev_splash", "ev_piggy_ram",
         "hero_game_minicube_jabs", "hero_game_sky_plasma", "hero_game_archer_duo", "hero_game_megacube_ram", "hero_game_shield_break",
         "hero_game_piggy_jump", "hero_game_dash_courier"}


def fx_class(arch):
    if arch in TICK:
        return "tick"
    if arch in LIGHT:
        return "light"
    if arch.startswith("hero_game_") or arch.startswith("ev_"):
        return "medium"
    return "hero" if arch.startswith("hero") else "medium"


# What the gallery voted down (gallery feedback, v10/v11): stun stars and the dizzy swirl, "the stars and swirls" on a
# death poof, "the little flame" on toxic blasts, the 3D blob blasts. texture key -> (penalty, name, condition).
TASTE = {
    "star5": (35, "five-point stars", lambda el, l, big: True),
    "dizzy": (35, "dizzy swirl", lambda el, l, big: True),
    "fb_swirl": (25, "swirl flipbook", lambda el, l, big: l.get("count", 1) > 1 or big < 1.5),
    "flame": (25, "little flames on a non-fire effect", lambda el, l, big: el not in ("fire", "team_red")),
    "fb_burst": (25, "little flames on a non-fire effect", lambda el, l, big: el not in ("fire", "team_red", "gold") and 0 < big <= 0.6),
    "fb_plume": (25, "little flames on a non-fire effect", lambda el, l, big: el not in ("fire", "team_red")),
}


def band(x, lo, hi, soft):
    """100 inside [lo, hi], linear falloff to 0 at soft distance outside."""
    if lo <= x <= hi:
        return 100.0
    d = lo - x if x < lo else x - hi
    return float(max(0.0, 100.0 * (1 - d / soft)))


def load_frames(path, n, tile, cols):
    im = Image.open(path).convert("RGB")
    out = []
    for k in range(n):
        c = im.crop(((k % cols) * tile, (k // cols) * tile, (k % cols) * tile + tile, (k // cols) * tile + tile))
        out.append(np.asarray(c.resize((R, R), Image.BILINEAR), np.float32) / 255.0)
    return np.stack(out)


def rgb_to_hsv(a):
    mx = a.max(-1); mn = a.min(-1); d = mx - mn + 1e-6
    r, g, b = a[..., 0], a[..., 1], a[..., 2]
    h = np.where(mx == r, (g - b) / d % 6, np.where(mx == g, (b - r) / d + 2, (r - g) / d + 4)) / 6.0
    s = (mx - mn) / (mx + 1e-6)
    return h, s, mx


def lum(a):
    return a[..., 0] * 0.2126 + a[..., 1] * 0.7152 + a[..., 2] * 0.0722


def score(cap_dir, name, style_pack="stylized-mobile"):
    meta = json.load(open(os.path.join(cap_dir, name + ".json")))
    arch = meta["tags"][0]
    B = bands_for(meta["tags"], meta.get("style_pack", style_pack))
    n, fps = meta["frames"], meta["fps"]
    fx = load_frames(os.path.join(cap_dir, name + ".png"), n, meta["tile"], meta["cols"])
    pl = load_frames(os.path.join(cap_dir, name + "__plate.png"), n, meta["tile"], meta["cols"])
    diff = np.abs(fx - pl).max(-1)
    mask = diff > 0.08
    # v6: timing energy counts darkening (ground anchor, scorch, shadow layer = "information" layers in a
    # common split of effect layers) at 0.35x, so long low-energy residue doesn't read as a slow impact or a long tail.
    darker = lum(fx) < lum(pl) - 0.02
    E = (diff * np.where(darker, 0.35, 1.0)).mean((1, 2))
    cov = mask.mean((1, 2))
    peak = int(np.argmax(E)); Ep = E[peak] + 1e-6
    t = np.arange(n) / fps
    m, notes = {}, []

    # --- snap: rise time into the main peak + alignment with the declared impact
    if B["impact"]:
        i_imp = int(round(meta["impact"] * fps))
        win = slice(max(0, i_imp - 2), min(n, i_imp + 8))
        local = int(np.argmax(E[win])) + win.start
        base = E[max(0, i_imp - 3)]
        half = base + (E[local] - base) * 0.5
        k = local
        while k > 0 and E[k - 1] > half:
            k -= 1
        rise = local - k + 1
        m["snap"] = band(rise, 0, 3, 7) * 0.7 + band(abs(local - i_imp), 0, 3, 6) * 0.3
        if rise > 3:
            notes.append(f"impact builds over {rise} frames: needs a 1-3 frame snap")
        if E[local] < 0.6 * Ep:
            m["snap"] *= 0.7
            notes.append("the impact is not the strongest moment (something else outshines it)")
        ref = local
    else:
        m["snap"] = 100.0
        ref = peak
    # --- frontload / tail
    k = ref
    while k < n - 1 and E[k] > 0.25 * E[ref]:
        k += 1
    tail = (k - ref) / fps
    m["frontload"] = band(tail, *B["tail"], soft=0.5)
    if tail > B["tail"][1]:
        notes.append(f"tail too long: {tail:.2f}s to fade to 25% (max {B['tail'][1]}s)")
    elif tail < B["tail"][0]:
        notes.append(f"tail too abrupt: {tail:.2f}s")
    # peak frames = top 4 energy frames
    top = peak_frames(E, cov)
    M = mask[top]
    F, P = fx[top], pl[top]
    if M.sum() < 20:
        return dict(name=name, total=0.0, metrics={}, notes=["nothing visible"], meta=meta)
    # --- readability: luminance contrast + colour distance where FX is
    dl = np.abs(lum(F) - lum(P))[M].mean()
    dc = np.linalg.norm(F - P, axis=-1)[M].mean()
    m["readability"] = band(dc, 0.35, 2.0, 0.25) * 0.6 + band(dl, 0.18, 1.0, 0.15) * 0.4
    if dc < 0.35:
        notes.append(f"low contrast against the scene (colour distance {dc:.2f})")
    # --- v19 grounds: same test on the other arena grounds (160 px sheets + one clean plate per ground in the capture dir)
    worst_g, worst_dc = "meadow", float(dc)
    for g in meta.get("grounds", []):
        gp = os.path.join(cap_dir, f"_plate_{g}.png"); gs = os.path.join(cap_dir, f"{name}__{g}.png")
        if not (os.path.exists(gp) and os.path.exists(gs)):
            continue
        gt = meta.get("g_tile", 160)
        gim = Image.open(gs).convert("RGB"); plate_g = np.asarray(Image.open(gp).convert("RGB").resize((R, R), Image.BILINEAR), np.float32) / 255.0
        Fg = np.stack([np.asarray(gim.crop(((k % meta["cols"]) * gt, (k // meta["cols"]) * gt, (k % meta["cols"]) * gt + gt, (k // meta["cols"]) * gt + gt)).resize((R, R), Image.BILINEAR), np.float32) / 255.0 for k in top])
        dcg = float(np.linalg.norm(Fg - plate_g[None], axis=-1)[M].mean())
        if dcg < worst_dc:
            worst_g, worst_dc = g, dcg
    if meta.get("grounds"):
        m["grounds"] = band(worst_dc, 0.35, 2.0, 0.25)
        if worst_dc < 0.35:
            notes.append(f"weak on the {worst_g} ground (colour distance {worst_dc:.2f}): needs a dark anchor or a rim that differs from it")
    # --- v19 phone size: how much of the effect still stands out at 80 px per tile
    def small(a):
        return np.stack([np.asarray(Image.fromarray((x * 255).astype(np.uint8)).resize((PH, PH), Image.BILINEAR), np.float32) / 255.0 for x in a])
    dph = np.linalg.norm(small(F) - small(pl[top]), axis=-1)
    strong_px = float((dph > 0.3).mean())
    need = 0.008 if arch in ("stun_stars",) else (0.012 if arch in ("melee_hit", "projectile", "coin_burst", "death_poof") else 0.03)
    m["phone"] = band(strong_px, need, 1.0, need)
    if strong_px < need:
        notes.append(f"at phone size only {strong_px * 6400:.0f} px stand out clearly (needs {need * 6400:.0f}): bigger, chunkier or more contrast")
    # --- coverage
    cp = float(cov[top].mean())
    m["coverage"] = band(cp, *B["cov"], soft=max(0.05, B["cov"][1] * 0.6))
    if cp > B["cov"][1]:
        notes.append(f"covers {cp*100:.0f}% of the screen at peak (max {B['cov'][1]*100:.0f}%)")
    elif cp < B["cov"][0]:
        notes.append(f"only {cp*100:.1f}% of the screen at peak: too small to read")
    # --- burnout: near-white pixels inside FX
    white = (F.min(-1) > 0.93)[M].mean()
    m["burnout"] = band(white, 0.0, 0.05, 0.12)
    if white > 0.05:
        notes.append(f"{white*100:.0f}% of the FX burns out to white (additive stacking)")
    # --- value structure inside FX
    L = lum(F)[M]
    spread = np.percentile(L, 90) - np.percentile(L, 10)
    m["value"] = band(spread, 0.25, 0.8, 0.2)
    if spread < 0.25:
        notes.append("flat values: needs darker body / brighter core")
    # --- colour
    h, s, v = rgb_to_hsv(F)
    hs, ss = h[M], s[M]
    sat = ss.mean()
    cm = ss > 0.25
    if cm.sum() > 10:
        hist = np.histogram(hs[cm], bins=12, range=(0, 1))[0].astype(float)
        hist /= hist.sum()
        fam = int((hist > 0.08).sum())
        dom = hist.max()
    else:
        fam, dom = 0, 1.0
    m["colour"] = band(sat, 0.45, 0.9, 0.25) * 0.6 + band(fam, 1, 3, 2) * 0.25 + band(dom, 0.35, 0.95, 0.3) * 0.15
    if sat < 0.45:
        notes.append(f"washed out: mean saturation {sat:.2f}")
    if fam > 3:
        notes.append(f"{fam} hue families: too many colours")
    # --- detail: strong edges within FX
    Lf = lum(F)
    gx = np.abs(np.diff(Lf, axis=2, prepend=Lf[:, :, :1])); gy = np.abs(np.diff(Lf, axis=1, prepend=Lf[:, :1]))
    g = np.maximum(gx, gy)[M]
    strong = (g > 0.12).mean()
    m["detail"] = band(strong, 0.05, 0.35, 0.05)
    if strong < 0.05:
        notes.append("soft and blurry: no crisp shape edges")
    # --- smoothness (excluding impact neighbourhood)
    d2 = np.abs(E[2:] - 2 * E[1:-1] + E[:-2]) / Ep
    keep = np.ones_like(d2, bool)
    keep[max(0, ref - 4):ref + 3] = False
    flick = float(d2[keep].mean()) if keep.any() else 0.0
    m["smooth"] = band(flick, 0, 0.08, 0.15)
    if flick > 0.08:
        notes.append("flickers / pops outside the impact")
    # --- character visibility after impact
    cx, cy, cw, ch = meta["char_rect"]
    x0, y0, x1, y1 = int(cx * R), int(cy * R), int((cx + cw) * R), int((cy + ch) * R)
    after = slice(min(n - 1, ref + int(0.25 * fps)), n)
    cr = mask[after, y0:y1, x0:x1]
    hid = float((diff[after, y0:y1, x0:x1] * cr).mean() / 0.5) if cr.size else 0.0
    m["character"] = band(hid, 0, 0.25, 0.4)
    if hid > 0.25:
        notes.append("the character stays buried under FX after the impact")
    # --- framing: FX energy touching the screen border
    edge = np.concatenate([mask[:, :4].reshape(n, -1), mask[:, -4:].reshape(n, -1), mask[:, :, :4].reshape(n, -1), mask[:, :, -4:].reshape(n, -1)], 1).mean(1).max()
    m["framing"] = band(edge, 0, 0.1, 0.3)
    if edge > 0.1:
        notes.append(f"cut by the screen edge ({edge*100:.0f}% of the border)")
    # --- cost
    od = max(f["overdraw"] for f in meta["per_frame"])
    dcalls = max(f["dc"] for f in meta["per_frame"])
    cls = fx_class(arch)
    ob = OVERDRAW[cls]
    m["cost"] = band(od, 0, ob, 1.5) * 0.6 + band(dcalls, 0, 30, 30) * 0.4
    if od > ob:
        notes.append(f"est. overdraw {od:.1f} screens at peak (budget {ob} for a {cls} effect)")
    dl = [l for l in meta.get("layer_list", []) if l["k"] not in ("light", "shake", "hitflash")]
    total_layers = len(dl) or meta["layers"]
    # v20: the budget is about layers drawing at the same moment (that is what costs), not layers over the whole effect
    drawn = max([sum(1 for b in dl if b["t"] <= a["t"] + 1e-3 < b["t"] + b["life"]) for a in dl] or [meta["layers"]])
    m["budget"] = band(drawn, 0, BUDGET[cls], BUDGET[cls] * 0.75)
    if drawn > BUDGET[cls]:
        notes.append(f"{drawn} layers drawing at once (budget {BUDGET[cls]} for a {cls} effect): merge or cut layers")
    if dcalls > 30:
        notes.append(f"{dcalls} draw calls at peak (budget 30)")
    # --- taste (v20): what was voted down in the gallery, see TASTE below
    el = meta["tags"][1] if len(meta["tags"]) > 1 else ""
    hits = []
    for l in meta.get("layer_list", []):
        txs = [str(x) for x in (l.get("textures") or [l.get("texture", "")])]
        big = max(float(l.get("size_to", 0) or 0), float(l.get("size_from", 0) or 0), float(l.get("size", 0) or 0))
        for key, (pen, why, cond) in TASTE.items():
            if any(key in x for x in txs) and cond(el, l, big) and why not in [h[1] for h in hits]:
                hits.append((pen, why))
        if l["k"] == "blob3d" and "3D blob volumes" not in [h[1] for h in hits]:
            hits.append((25, "3D blob volumes"))
    m["taste"] = max(0.0, 100.0 - sum(h[0] for h in hits))
    for pen, why in hits:
        notes.append(f"taste: {why} (voted down in the gallery)")
    # --- duration
    # v6: mobile game effects often leave low-energy residue (scorch, coals, glow spots) for seconds: allow +0.8 s
    m["duration"] = band(meta["length"], B["dur"][0], B["dur"][1] + (0.8 if B["impact"] else 0.0), soft=0.6)
    total = sum(m[k] * WEIGHTS[k] for k in m) / sum(WEIGHTS[k] for k in m)
    worst = min(m.values())
    total = total * 0.85 + worst * 0.15  # one broken aspect drags the grade down
    stats = dict(peak_t=round(peak / fps, 3), rise_frames=None, tail_s=round(tail, 3), coverage=round(cp, 3), white=round(float(white), 3),
                 colour_dist=round(float(dc), 3), saturation=round(float(sat), 3), hue_families=fam, edges=round(float(strong), 3),
                 overdraw=od, draw_calls=dcalls, worst_ground=worst_g, worst_ground_dist=round(worst_dc, 3), phone_px=round(strong_px * 6400),
                 fx_class=cls, drawn_layers=drawn, total_layers=total_layers, energy=[round(float(e), 4) for e in E])
    return dict(name=name, total=round(total, 1), metrics={k: round(v, 1) for k, v in m.items()}, notes=notes, stats=stats,
                tags=meta["tags"], job=meta["job"], length=meta["length"], impact=meta["impact"])


def grade(x):
    return "S" if x >= 90 else "A" if x >= 80 else "B" if x >= 70 else "C" if x >= 60 else "D"


if __name__ == "__main__":
    # --json: stdout is exactly one JSON object (the result of the one named effect; with several names, an object
    # keyed by name); the table and every other message go to stderr.
    args = sys.argv[1:]
    style = "stylized-mobile"
    if "--style" in args:
        i = args.index("--style"); style = args[i + 1]; del args[i:i + 2]
    argv = [a for a in args if a != "--json"]
    as_json = len(argv) != len(args)
    d = argv[0]
    names = argv[1:] or sorted(os.path.basename(p)[:-5] for p in glob.glob(os.path.join(d, "*.json")) if not p.endswith(".score.json"))
    out = sys.stderr if as_json else sys.stdout
    rows = []
    for nm in names:
        r = score(d, nm, style)
        with open(os.path.join(d, nm + ".score.json"), "w") as fh:
            json.dump(r, fh)
        rows.append(r)
        mt = " ".join(f"{k[:4]}={int(v)}" for k, v in r["metrics"].items())
        print(f"{grade(r['total'])} {r['total']:5.1f}  {nm:40s} {mt}", file=out)
        for no in r["notes"]:
            print("        - " + no, file=out)
    if as_json:
        json.dump(rows[0] if len(rows) == 1 else {r["name"]: r for r in rows}, sys.stdout)
        sys.stdout.write("\n")
