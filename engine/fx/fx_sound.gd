extends RefCounted
## Sound cues: reads a finished recipe's layers and writes a timed cue sheet, so the audio is cut to the
## effect's own beats. Every archetype and hero gets cues for free, no per-effect sound code.
## A cue is {t, type, s (strength 0..1), d (duration s)}. The mixer (fx-lab/sfx/sfx_mix.py) turns the
## cue sheet + element into one audio track per effect, using the sample library in fx-lab/sfx/lib.
##
## Cue types:
##   charge  build-up that ends at t + d (gathering sparks, telegraph markers, growing orbs)
##   swing   weapon slash (sweeping arc)          launch / fly  projectile leaves / travels (d = flight)
##   hit     the main punch (impact stars)         boom   low thump (camera shake)
##   explosion  fireball / cloud body              shock  ground shockwave
##   zap     lightning bolt (d = bolt life)        beam   pillar / dome / spiral hum (d)
##   crystal ice or crystal growing                shatter  crystals breaking
##   rubble / shards / coins   debris             crack  ground cracking
##   poof    smoke puff                            dust   ground dust ring
##   twinkle sparkles                              embers / bubbles / leaves / drips / wind  element motifs


static func _kind(l: Resource) -> String:
	var p: String = l.get_script().resource_path.get_file().get_basename()
	return p.trim_prefix("fx_")


static func _tex(l: Resource) -> String:
	var t = l.get("textures")
	if t is PackedStringArray and t.size() > 0:
		return " ".join(t)
	var h = l.get("head_texture")
	if h is String:
		return h
	var x = l.get("texture")
	return x if x is String else ""


static func cues(layers: Array, impact: float, length: float) -> Array:
	var out: Array = []
	for l in layers:
		if l == null or str(l.spawn_from) != "":  # spawned copies play where events happen: no cue
			continue
		var k := _kind(l)
		var t0: float = l.start
		var life: float = l.life
		var tex := _tex(l)
		match k:
			"projectile":
				var hs: float = clampf(float(l.head_size) / 1.0, 0.3, 1.0)
				out.append({"t": t0, "type": "launch", "s": hs, "d": 0.0})
				out.append({"t": t0, "type": "fly", "s": hs, "d": life})
			"lightning":
				out.append({"t": t0, "type": "zap", "s": clampf(float(l.thickness) / 0.4, 0.3, 1.0), "d": life})
			"crystals":
				out.append({"t": t0, "type": "crystal", "s": clampf(float(l.count) / 10.0, 0.3, 1.0), "d": 0.0})
				if float(l.shatter_at) < 0.999:
					out.append({"t": t0 + life * float(l.shatter_at), "type": "shatter", "s": clampf(float(l.count) / 9.0, 0.3, 1.0), "d": 0.0})
				elif float(l.shatter_at) < 1.0:
					out.append({"t": t0 + life, "type": "shatter", "s": 1.0, "d": 0.0})
			"debris":
				var dt: String = ["rubble", "shards", "coins", "rubble", "coins"][clampi(int(l.shape), 0, 4)]
				out.append({"t": t0, "type": dt, "s": clampf(float(l.count) / 14.0, 0.25, 1.0), "d": life})
			"puff":  # toon puffs (spec 92c): a poof when the cluster pops
				var ps: float = float(l.size) * sqrt(float(maxi(int(l.count), 1)))
				if ps >= 0.8:
					out.append({"t": t0, "type": "poof", "s": clampf(ps / 2.4, 0.3, 1.0), "d": life})
			"shake":
				var a: float = float(l.amplitude)
				if a >= 0.05 and life < 0.6:
					out.append({"t": t0, "type": "boom", "s": clampf(a / 0.22, 0.2, 1.0), "d": 0.0})
				elif life >= 0.6:
					out.append({"t": t0, "type": "rumble", "s": clampf(a / 0.1, 0.2, 1.0), "d": life})
			"sparks":
				var sp: float = float(l.speed_max)
				if sp <= 0.01 and float(l.spiral) != 0.0:
					out.append({"t": t0, "type": "charge", "s": clampf(float(l.count) / 18.0, 0.3, 1.0), "d": life})
				elif "coin" in tex:
					out.append({"t": t0, "type": "coins", "s": 0.6, "d": life})
				elif "leaf" in tex:
					out.append({"t": t0, "type": "leaves", "s": clampf(float(l.count) / 20.0, 0.3, 1.0), "d": life})
				elif "bubble" in tex:
					out.append({"t": t0, "type": "bubbles", "s": 0.6, "d": life})
				elif "drop" in tex:
					out.append({"t": t0, "type": "drips", "s": 0.5, "d": life})
				elif "snowflake" in tex and int(l.count) >= 30:
					out.append({"t": t0, "type": "wind", "s": 1.0, "d": life + float(l.delay_jitter)})
				elif int(l.count) >= 40 and float(l.delay_jitter) > 0.5:
					out.append({"t": t0, "type": "wind", "s": 0.8, "d": life + float(l.delay_jitter)})
				elif float(l.gravity) < 0.0 and ("glow_hard" in tex or "flame" in tex):
					out.append({"t": t0, "type": "embers", "s": 0.5, "d": life})
				elif "glint" in tex or "sparkle" in tex or "star5" in tex:
					out.append({"t": t0, "type": "twinkle", "s": 0.4, "d": 0.0})
				elif "spark" in tex and sp >= 4.0:
					out.append({"t": t0, "type": "sizzle", "s": clampf(float(l.count) / 20.0, 0.2, 0.8), "d": life})
			"shape":
				var kind: int = int(l.kind)
				if kind == 0 and bool(l.sweep):  # ARC slash
					out.append({"t": t0, "type": "swing", "s": clampf(float(l.radius_to) / 1.4, 0.4, 1.0), "d": life})
				elif kind in [2, 3, 4] and life >= 0.35:  # PILLAR, DOME, SPIRAL
					out.append({"t": t0, "type": "beam", "s": clampf(float(l.brightness), 0.3, 1.0), "d": life})
			"sprite":
				var ground: bool = int(l.mode) == 1
				var sz: float = float(l.size_to)
				if bool(l.sweep) and not ground and life <= 0.6:  # painted slash stroke
					out.append({"t": t0, "type": "swing", "s": clampf(sz / 2.0, 0.4, 1.0), "d": life})
				elif "fb_ring" in tex:
					out.append({"t": t0, "type": "dust", "s": clampf(sz / 5.0, 0.3, 1.0), "d": life})
				elif "fb_dust" in tex and not ground and sz < 1.5:  # v17: small take-off / landing puffs are dust, not blasts
					out.append({"t": t0, "type": "dust", "s": clampf(sz / 3.0, 0.25, 0.6), "d": life})
				elif "fb_" in tex and not ground and sz >= 1.3:
					out.append({"t": t0, "type": "explosion", "s": clampf(sz / 3.6, 0.3, 1.0), "d": life})
				elif ground and tex.begins_with("shock"):
					out.append({"t": t0, "type": "shock", "s": clampf(sz / 4.5, 0.25, 1.0), "d": life})
				elif ground and tex.begins_with("ring") and float(l.size_from) > sz:
					out.append({"t": t0, "type": "charge", "s": clampf(sz / 2.0, 0.3, 1.0), "d": life})
				elif ground and ("crack" in tex) and not tex.ends_with("_glow"):
					out.append({"t": t0, "type": "crack", "s": clampf(sz / 3.0, 0.3, 1.0), "d": 0.0})
				elif (tex.begins_with("impact") or tex.begins_with("spikes") or tex.begins_with("pt_impact") or tex.begins_with("fal_impact")) and float(l.pop) > 0.0 and sz >= 0.8:
					out.append({"t": t0, "type": "hit", "s": clampf(sz / 2.4, 0.25, 1.0), "d": 0.0})
				elif "puff" in tex and not ground and int(l.count) >= 4 and sz >= 0.8:
					out.append({"t": t0, "type": "poof", "s": clampf(sz / 1.4, 0.3, 1.0), "d": life})
				elif ("glint" in tex or "star5" in tex) and int(l.count) >= 3:
					out.append({"t": t0, "type": "twinkle", "s": 0.4, "d": 0.0})
				elif tex.begins_with("glow_hard") and not ground and float(l.fade_in) >= 0.15 and sz > float(l.size_from) and life >= 0.25:
					out.append({"t": t0, "type": "charge", "s": clampf(sz / 1.0, 0.3, 1.0), "d": life})
	# merge: one cue per type within 50 ms (strongest wins), sorted by time
	out.sort_custom(func(a, b): return float(a["t"]) < float(b["t"]))
	var merged: Array = []
	for c in out:
		var dup := false
		for m in merged:
			if m["type"] == c["type"] and absf(float(m["t"]) - float(c["t"])) < 0.05:
				m["s"] = maxf(float(m["s"]), float(c["s"]))
				m["d"] = maxf(float(m["d"]), float(c["d"]))
				dup = true
				break
		if not dup:
			c["t"] = snappedf(float(c["t"]), 0.001)
			c["s"] = snappedf(float(c["s"]), 0.01)
			c["d"] = snappedf(float(c["d"]), 0.001)
			merged.append(c)
	return merged


## The placed sounds of a graph (`sounds`, fxgraph 0.2 section 6.1) with their start resolved to effect seconds `t`
## (`start_at` as for layers, section 5.3), for the mixer (tools/mix_one.py). null when the graph has no `sounds`: its
## sound is automatic (the cues above).
static func placed(g: Dictionary):
	if not g.has("sounds"):
		return null
	var Stage = load("res://fx/fx_stage.gd")
	var info: Dictionary = Stage.resolve(g)
	var out: Array = []
	for s in g["sounds"]:
		var t: float = Stage.start_of(info, float(g.get("impact", 0.0)), str(s.get("start_at", "")), float(s.get("start", 0.0)))
		out.append({"asset": str(s.get("asset", "")), "t": snappedf(t, 0.000001), "gain": float(s.get("gain", 0.0)),
			"pitch": float(s.get("pitch", 0.0)), "bus": str(s.get("bus", "sfx"))})
	return out
