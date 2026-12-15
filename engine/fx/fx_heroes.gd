extends "res://fx/fx_composer.gd"
## Hero effects: hand-directed, one-of-a-kind skills built from the same layers and helpers as the
## generator. Each is a timeline you write once (like a storyboard): beats at fixed times, each beat a
## few helper calls. A new hero effect is ~30-60 lines; a new look (crystals, beams ...) is a new layer.
## Use like any archetype: {"archetype": "hero_frost_prison", "element": "frost", ...}



func _ground_glow(t0: float, life: float, at: Vector3, s_from: float, s_to: float, op: float = 0.45) -> void:
	ls.append(L(Sprite, {"textures": ["glow"], "additive": false, "opacity": op, "mode": Sprite.Mode.GROUND, "start": t0, "life": life,
		"offset": at, "size_from": s_from, "size_to": s_to, "ramp_lo": 0.42, "ramp_hi": 0.7, "fade_in": 0.5, "fade_out": 0.15}))


func _marker(t0: float, life: float, at: Vector3, size: float) -> void:
	ls.append(L(Sprite, {"textures": ["ring"], "additive": false, "mode": Sprite.Mode.GROUND, "start": t0, "life": life, "offset": at,
		"size_from": size * 1.6, "size_to": size * 0.7, "size_ease": 0.6, "ramp_lo": 0.45, "ramp_hi": 0.9, "fade_in": 0.3, "fade_out": 0.08}))


# ---------------------------------------------------------------------------------------------
## Meteor shower: three small meteors walk in towards the target, the fourth, big one lands on it.
func _hero_meteor_shower() -> Array:
	return _meteor_shower_lab(false, false)


func _meteor_shower_body() -> Array:
	variant = "rain"
	var hits := [[0.38, Vector3(-1.45, 0, -0.7), 0.6], [0.62, Vector3(1.35, 0, -0.1), 0.65], [0.84, Vector3(-0.7, 0, 1.0), 0.6],
		[1.12, Vector3(0, 0, 0.35), 1.0]]
	for h in hits:
		_meteor(float(h[0]), h[1], float(h[2]))
	var t := 1.12
	impact(t, Vector3(0, 0.9, 0.4), 2.6)
	hit_flash(t)
	ls.append(L(Sprite, {"textures": ["rays"], "start": t, "life": 0.3, "offset": Vector3(0, 0.9, 0.3), "size_from": 1.5, "size_to": 4.0,
		"size_ease": 3.0, "ramp_lo": 0.5, "ramp_hi": 0.95, "brightness": 0.7, "fade_out": 0.7, "min_tier": 1}))
	motif(t + 0.05, Vector3(0, 0.4, 0.3), 14.0, 1.4, 1.3)
	glints(t + 0.12, Vector3(0, 0.9, 0.3), 5.0, 1.8)
	return [t + 1.05, t, Vector3(0, 0.9, 0.3)]


## Lab A/B for the two optional tools (Can It Code? VFX video): the same meteor shower with
##   _trail  : particle trail on the meteors (Proj puff_rate) instead of the ribbon
##   _aifb   : AI-drawn impact flipbook (fb_ai_burst*, tools/imagegen/ai_flipbook.py) instead of the element fb
##   _both   : both
var _lab_trail := false
var _lab_aifb := false


func _hero_meteor_shower_trail() -> Array:
	return _meteor_shower_lab(true, false)


func _hero_meteor_shower_aifb() -> Array:
	return _meteor_shower_lab(false, true)


func _hero_meteor_shower_both() -> Array:
	return _meteor_shower_lab(true, true)


func _meteor_shower_lab(trail: bool, aifb: bool) -> Array:
	_lab_trail = trail; _lab_aifb = aifb
	var r := _meteor_shower_body()
	_lab_trail = false; _lab_aifb = false  # the composer is reused for the next job
	return r


func _meteor(t: float, at: Vector3, s: float) -> void:
	var fall := 0.3
	_marker(t - fall - 0.08, fall + 0.1, at, 1.5 * s)
	_ground_glow(t - fall - 0.08, fall + 0.14, at, 0.6 * s, 2.0 * s, 0.4)
	var pj := {"start": t - fall, "life": fall, "from": at + Vector3(-1.3, 6.8, -1.1), "to": at + Vector3(0, 0.25, 0), "arc_height": 0.0,
		"head_texture": "glow_hard", "head_size": 0.95 * s, "trail_len": 12, "trail_width": 0.65 * s, "halo_size": 1.0 * s,
		"additive": false, "ramp_lo": 0.5, "ramp_hi": 1.0}
	if _lab_trail:  # hundreds of tiny sprites that shrink and die in ~0.1 s; a short ribbon keeps the core streak
		pj.merge({"trail_len": 6, "puff_rate": 420.0, "puff_life": 0.13, "puff_size": 0.75 * s, "puff_texture": "glow",
			"puff_jitter": 0.07 * s, "puff_rise": 0.5, "puff_spread": 0.35, "puff_heat": Vector2(1.0, 0.6), "puff_additive": false}, true)
	ls.append(L(Proj, pj))
	var c := at + Vector3.UP * 0.6 * s
	flash(t, c, 1.8 * s)
	ls.append(L(Sprite, {"textures": (["fb_ai_burst1", "fb_ai_burst2"] if _lab_aifb else [st["fb"]]), "grid": Vector2i(8, 8), "frames": 64, "additive": false, "start": t - 0.02, "life": 0.55 + 0.1 * s,
		"offset": at + Vector3.UP * 0.75 * s, "size_from": 2.2 * s, "size_to": 2.6 * s, "size_ease": 2.0, "random_spin": false,
		"ramp_lo": 0.0, "ramp_hi": 1.0, "fade_out": 0.4, "erosion_to": 0.5, "erosion_ease": 0.5}))
	ring(t, at, 3.0 * s, "shock", 0.35)
	crack(t, at, 2.6 * s)
	aftermath(t, at, 2.4 * s, 0.6)
	decal(t, at, 2.2 * s, 1.0)
	debris(t, at + Vector3.UP * 0.1, 5.0 * s + 2.0, 4.0 + 2.0 * s)
	sparks(t, c, 10.0 + 10.0 * s, Vector3.UP, 75.0, 6.0 + 4.0 * s)
	shake(t, 0.06 + 0.12 * s, 0.25 + 0.15 * s)


# ---------------------------------------------------------------------------------------------
## Frost prison: frost gathers, a cage of ice crystals bursts out around the target and freezes it,
## holds, charges and shatters into tumbling ice chunks.
func _hero_frost_prison() -> Array:
	variant = "cage"
	var at := Vector3(0, 0, 0)
	var t := 0.3
	var ts := 1.25
	# gather
	_ground_glow(0.0, t + 0.1, at, 0.8, 2.8, 0.5)
	_marker(0.0, t + 0.02, at, 1.9)
	ls.append(L(Sparks, {"textures": ["glint"], "orient": Sparks.Orient.FACE, "start": 0.0, "life": t, "life_min": t * 0.8, "count": 12,
		"origin": at + Vector3.UP * 0.4, "origin_radius": 0.05, "cone_deg": 180.0, "speed_min": 0.0, "speed_max": 0.0, "spiral": 6.0,
		"spiral_radius": 1.5, "gravity": 0.0, "size": 0.12, "ramp_lo": 0.6, "ramp_hi": 1.0}))
	decal(0.05, at, 3.6, ts + 0.5, "frost_decal")
	# the cage
	ls.append(L(Crystals, {"start": t, "life": ts - t, "count": 9, "center": at, "radius": 0.62, "height": 1.75, "thickness": 0.42,
		"lean_deg": -14.0, "grow": 0.11, "stagger": 0.012, "shatter_at": 0.995, "charge": 0.18,
		"ramp_lo_c": 0.42, "ramp_hi_c": 0.95}))
	ls.append(L(Crystals, {"start": t + 0.04, "life": ts - t - 0.04, "count": 11, "center": at, "radius": 1.25, "radius_jitter": 0.2,
		"height": 0.75, "height_jitter": 0.4, "thickness": 0.3, "lean_deg": 38.0, "grow": 0.1, "stagger": 0.01,
		"shatter_at": 0.995, "charge": 0.18, "ramp_lo_c": 0.42, "ramp_hi_c": 0.9}))
	flash(t, at + Vector3.UP * 0.8, 2.0)
	ring(t, at, 3.4, "shock", 0.35)
	impact(t, at + Vector3.UP * 0.9, 1.8)
	motif(t, at + Vector3.UP * 0.2, 10.0, 0.9, 0.8)
	shake(t, 0.08)
	ls.append(L(HitFlash, {"start": t, "life": ts - t, "strength": 0.6, "hold": true, "tint_at": 0.62}))
	# frozen hold: cold mist and twinkles
	ls.append(L(Sprite, {"textures": ["puff0", "puff1", "puff2", "puff3"], "additive": false, "start": t + 0.05, "life": 0.7, "count": 6,
		"on_ring": true, "spread": 1.1, "offset": at + Vector3.UP * 0.15, "outward": 0.4, "rise": 0.15, "size_from": 0.5, "size_to": 0.9,
		"size_ease": 3.0, "erosion_to": 1.0, "erosion_ease": 1.6, "noise_amount": 0.9, "ramp_lo": 0.27, "ramp_hi": 0.38, "fade_out": 0.1,
		"copy_delay": 0.03, "toon": true, "outline": 0.3, "min_tier": 1}))
	glints(t + 0.2, at + Vector3.UP * 1.0, 5.0, 1.0, 0.5, 0.2)
	glints(t + 0.55, at + Vector3.UP * 1.1, 4.0, 1.0, 0.45, 0.2)
	# shatter
	flash(ts, at + Vector3.UP * 0.9, 2.4)
	impact(ts, at + Vector3.UP * 0.9, 2.3)
	ring(ts, at, 4.2, "shock", 0.4)
	ls.append(L(Debris, {"start": ts, "life": 1.0, "shape": Debris.Shape.CRYSTAL, "count": 16, "origin": at + Vector3.UP * 0.5,
		"speed_min": 3.0, "speed_max": 7.0, "cone_deg": 70.0, "gravity": 15.0, "bounce": 0.3, "size": 0.2, "size_jitter": 0.5,
		"color_at": 0.72, "emission": 0.6}))
	motif(ts, at + Vector3.UP * 0.7, 16.0, 1.0, 1.2)
	ls.append(L(Sprite, {"textures": [st["fb"]], "grid": Vector2i(8, 8), "frames": 64, "additive": false, "start": ts, "life": 0.6,
		"offset": at + Vector3.UP * 0.8, "size_from": 2.4, "size_to": 2.9, "random_spin": false, "ramp_lo": 0.0, "fade_out": 0.4,
		"erosion_to": 0.5, "erosion_ease": 0.5}))
	hit_flash(ts)
	shake(ts, 0.14, 0.3)
	glints(ts + 0.1, at + Vector3.UP * 0.9, 5.0, 1.6)
	return [ts + 0.85, ts, at + Vector3.UP * 0.9]


# ---------------------------------------------------------------------------------------------
## Chain lightning: charge at the caster's hand, bolt to the target, then jump to two more enemies.
## Needs "extras": [[1.5, -1.0], [-1.6, -0.8]] in the job (enemy dummies), but reads without them too.
func _hero_chain_lightning() -> Array:
	variant = "chain3"
	var src := Vector3(-1.45, 1.25, 1.1)
	var pts := [HIT, Vector3(1.5, 0.8, -0.85), Vector3(-1.6, 0.8, -0.65)]
	var t := 0.24
	# charge
	ls.append(L(Sprite, {"textures": ["glow_hard"], "start": 0.0, "life": t + 0.1, "offset": src, "size_from": 0.15, "size_to": 0.8,
		"size_ease": 0.6, "ramp_lo": 0.55, "ramp_hi": 1.0, "fade_in": 0.2, "fade_out": 0.3, "random_spin": false}))
	ls.append(L(Sparks, {"textures": ["spark"], "start": 0.0, "life": t, "life_min": t * 0.7, "count": 10, "origin": src, "origin_radius": 0.05,
		"cone_deg": 180.0, "speed_min": 0.0, "speed_max": 0.0, "spiral": 8.0, "spiral_radius": 0.8, "gravity": 0.0, "size": 0.05,
		"ramp_lo": 0.6, "ramp_hi": 1.0}))
	var prev := src
	for i in pts.size():
		var p: Vector3 = pts[i]
		var ti := t + i * 0.13
		var big := 1.0 if i == 0 else 0.75
		ls.append(L(Bolt, {"additive": false, "start": ti - 0.02, "life": 0.42 - i * 0.04, "from": prev, "to": p, "bolts": 2, "segments": 12,
			"jag": 0.4, "branches": 2, "thickness": 0.34 * big, "refresh": 0.045, "ramp_lo": 0.42, "ramp_hi": 0.86, "brightness": 1.0,
			"fade_out": 0.4}))
		flash(ti, p, 1.4 * big)
		impact(ti, p, 1.7 * big)
		light(ti, p, 1.4, 2.2, 0.3)
		sparks(ti, p, 10.0 * big, (p - prev).normalized() + Vector3.UP * 0.5, 70.0, 6.5)
		ring(ti, Vector3(p.x, 0, p.z), 1.8 * big, "shock", 0.3)
		decal(ti, Vector3(p.x, 0, p.z), 1.4 * big, 0.9, "scorch_soft")
		aftermath(ti, p, 1.3 * big, 0.5)
		ls.append(L(HitFlash, {"start": ti, "life": 0.14, "strength": 0.85, "near": p, "near_radius": 0.6}))
		ls.append(L(Bolt, {"additive": false, "start": ti + 0.04, "life": 0.22, "from": p + Vector3(-0.35, 0.45, 0), "to": p + Vector3(0.3, -0.5, 0.1),
			"bolts": 1, "segments": 6, "jag": 0.6, "branches": 1, "thickness": 0.07, "refresh": 0.04, "ramp_lo": 0.55, "ramp_hi": 1.0,
			"min_tier": 1}))
		prev = p
	shake(t, 0.06, 0.4)
	glints(t + 0.4, pts[2], 3.0, 0.6)
	return [t + 0.26 + 0.45, t, HIT]


# ---------------------------------------------------------------------------------------------
## Treasure fountain: a burst of light opens the ground, gold crystals sprout, coins fountain out in
## waves and bounce around the plaza.
func _hero_treasure_fountain() -> Array:
	variant = "fountain"
	var at := Vector3(0, 0, 0.3)
	var t := 0.22
	_ground_glow(0.0, 1.6, at, 0.8, 2.6, 0.5)
	_marker(0.0, t + 0.02, at, 1.6)
	glints(0.0, at + Vector3.UP * 0.3, 3.0, 0.8, 0.4, 0.2)
	flash(t, at + Vector3.UP * 0.5, 2.2)
	impact(t, at + Vector3.UP * 0.5, 2.0)
	ring(t, at, 3.6, "ring", 0.45)
	ring(t, at, 4.0, "shock", 0.4)
	ls.append(L(Sprite, {"textures": ["rays"], "start": t, "life": 0.5, "offset": at + Vector3.UP * 0.6, "size_from": 1.2, "size_to": 3.6,
		"size_ease": 3.0, "ramp_lo": 0.5, "ramp_hi": 0.95, "brightness": 0.6, "fade_out": 0.6, "spin_speed": 0.8, "min_tier": 1}))
	ls.append(L(Shape, {"kind": Shape.Kind.PILLAR, "texture": "band", "start": t, "life": 0.9, "radius_from": 0.25, "radius_to": 0.55,
		"width": 0.6, "width_to": 2.6, "pop": 0.3, "uv_scroll": Vector2(0.5, 0), "ramp_lo": 0.55, "ramp_hi": 1.0, "brightness": 0.7,
		"fade_out": 0.6, "noise_amount": 0.5}))
	ls.append(L(Crystals, {"start": t, "life": 1.45, "count": 7, "center": at, "radius": 0.5, "radius_jitter": 0.3, "height": 0.6,
		"height_jitter": 0.4, "thickness": 0.26, "lean_deg": 34.0, "grow": 0.1, "stagger": 0.02, "shatter_at": 1.0,
		"ramp_lo_c": 0.48, "ramp_hi_c": 1.0}))
	for w in 4:
		var tw := t + w * 0.16
		ls.append(L(Debris, {"start": tw, "life": 1.5 - w * 0.12, "shape": Debris.Shape.COIN, "count": 6, "origin": at + Vector3.UP * 0.3,
			"speed_min": 4.0, "speed_max": 6.8, "cone_deg": 32.0, "gravity": 15.0, "bounce": 0.45, "size": 0.17, "color_at": 0.72,
			"metallic": 0.9, "emission": 0.25}))
		ls.append(L(Sparks, {"textures": ["coin"], "orient": Sparks.Orient.FACE, "start": tw, "life": 1.2, "life_min": 0.8, "count": 5,
			"origin": at + Vector3.UP * 0.3, "direction": Vector3.UP, "cone_deg": 35.0, "speed_min": 4.5, "speed_max": 7.0, "gravity": 15.0,
			"drag": 0.3, "size": 0.28, "spin_speed": 5.0, "bounce": 0.45, "ramp_lo": 0.5, "ramp_hi": 1.0, "shrink": 0.3, "toon": true,
			"additive": false}))
	ls.append(L(Debris, {"start": t + 0.08, "life": 1.3, "shape": Debris.Shape.CRYSTAL, "count": 5, "origin": at + Vector3.UP * 0.3,
		"speed_min": 4.0, "speed_max": 6.0, "cone_deg": 40.0, "gravity": 15.0, "bounce": 0.35, "size": 0.16, "color_at": 0.5, "emission": 0.4}))
	sparks(t, at + Vector3.UP * 0.4, 14.0, Vector3.UP, 50.0, 7.0)
	motif(t + 0.1, at + Vector3.UP * 0.6, 6.0, 0.6, 1.0)
	glints(t + 0.15, at + Vector3.UP * 1.2, 8.0, 1.8, 0.5, 0.5)
	glints(t + 0.6, at + Vector3.UP * 0.6, 6.0, 2.0, 0.45, 0.3)
	shake(t, 0.06, 0.25)
	return [t + 1.55, t, at + Vector3.UP * 0.7]


# ---------------------------------------------------------------------------------------------
## 3D blast: same beats as aoe_blast, but the body is made of lit 3D toon volumes (fx_blob3d)
## instead of a flat flipbook: a boiling fireball that cools into a smoke cap, a ground smoke ring.
const Blob3D := preload("res://fx/layers/fx_blob3d.gd")


func blob(t: float, at: Vector3, props: Dictionary) -> void:
	var p := {"start": t, "offset": at}
	p.merge(props, true)
	ls.append(L(Blob3D, p))


func _hero_blast3d() -> Array:
	variant = "volume"
	var at := Vector3(0, 0, 0.3)
	var t := 0.34
	ls.append(L(Sprite, {"textures": ["ring"], "additive": false, "mode": Sprite.Mode.GROUND, "start": 0.0, "life": t + 0.04, "offset": at, "size_from": 3.6,
		"size_to": 1.6, "size_ease": 0.6, "ramp_lo": 0.45, "ramp_hi": 0.9, "fade_in": 0.3, "fade_out": 0.1}))
	_ground_glow(0.0, t + 0.1, at, 1.0, 3.4, 0.45)
	ls.append(L(Proj, {"start": 0.0, "life": t, "from": at + Vector3(-1.6, 6.5, -0.8), "to": at + Vector3(0, 0.3, 0), "arc_height": 0.0,
		"head_texture": "glow_hard", "head_size": 1.1, "trail_len": 10, "trail_width": 0.7, "ramp_lo": 0.5, "ramp_hi": 1.0}))
	var c := at + Vector3.UP * 0.7
	flash(t, c, 2.2)
	# fireball: boiling 3D core that rises and cools into a smoke cap
	blob(t - 0.01, at + Vector3.UP * 0.45, {"life": 0.85, "count": 7, "spread": 0.42, "flatten": 0.7, "outward": 0.35, "rise": 0.9,
		"size_from": 0.35, "size_to": 1.2, "pop": 0.25, "displace": 0.13, "noise_scale": 0.5, "flow": 0.5,
		"heat_from": 1.45, "heat_to": -0.35, "heat_ease": 1.3, "dissolve_start": 0.3, "dissolve_pow": 1.0, "copy_delay": 0.015})
	# ground smoke ring rolling outwards
	blob(t + 0.02, at + Vector3.UP * 0.15, {"life": 0.6, "count": 9, "spread": 0.55, "flatten": 0.15, "outward": 1.5, "rise": 0.15,
		"size_from": 0.2, "size_to": 0.5, "displace": 0.13, "noise_scale": 0.8, "heat_from": 0.8, "heat_to": -0.6, "heat_ease": 2.0,
		"dissolve_start": 0.15, "core_first": false, "smoke_lo": 0.24, "smoke_hi": 0.33, "min_tier": 1})
	ring(t, at, 4.6, "shock", 0.42)
	crack(t, at, 3.4)
	aftermath(t, at, 3.0)
	sparks(t, c, 22.0, Vector3.UP, 80.0, 9.5)
	debris(t, at, 6.0, 5.5)
	motif(t + 0.03, c, 10.0, 1.0, 1.2)
	glints(t + 0.12, c, 4.0, 1.6)
	shake(t, 0.18, 0.4)
	hit_flash(t)
	return [t + 1.15, t, c]


## 3D death poof: a tight cluster of light toon smoke volumes that pops and burns away.
func _hero_poof3d() -> Array:
	variant = "volume"
	var at := Vector3(0, 0.7, 0.1)
	var t := 0.04
	flash(t, at, 1.4)
	blob(t, at, {"life": 0.6, "count": 6, "spread": 0.38, "flatten": 0.8, "outward": 0.45, "rise": 0.3, "size_from": 0.2,
		"size_to": 0.95, "pop": 0.35, "displace": 0.13, "noise_scale": 0.7, "heat_from": 0.15, "heat_to": -0.6, "dissolve_start": 0.35, "smoke_lo": 0.18})
	blob(t + 0.03, at - Vector3.UP * 0.45, {"life": 0.5, "count": 7, "spread": 0.4, "flatten": 0.1, "outward": 1.0, "rise": 0.1,
		"size_from": 0.15, "size_to": 0.45, "displace": 0.13, "noise_scale": 0.9, "heat_from": -0.2, "heat_to": -0.6, "dissolve_start": 0.25,
		"core_first": false, "smoke_lo": 0.22})
	ls.append(L(Sprite, {"textures": ["glow_hard"], "additive": false, "start": t + 0.04, "life": 0.5, "count": 5, "spread": 0.2, "offset": at, "outward": 1.4,
		"up_speed": 3.0, "gravity": 7.0, "size_from": 0.0, "size_to": 0.35, "pop": 0.6, "ramp_lo": 0.6, "ramp_hi": 1.0, "fade_out": 0.3,
		"spin_speed": 6.0}))
	motif(t, at, 6.0, 0.4)
	glints(t + 0.1, at, 3.0, 0.8)
	return [0.85, t, at]


## 3D heavy slam: crater crack, an eruption column of toon fire volumes and ground chunks.
func _hero_slam3d() -> Array:
	variant = "volume"
	var t := 0.35
	var at := Vector3(0, 0.0, 0.4)
	ls.append(L(Sprite, {"textures": ["ring"], "additive": false, "mode": Sprite.Mode.GROUND, "start": 0.0, "life": t, "offset": at, "size_from": 3.6,
		"size_to": 0.8, "size_ease": 0.5, "ramp_lo": 0.45, "ramp_hi": 0.85, "brightness": 0.8, "fade_in": 0.5, "fade_out": 0.05}))
	_ground_glow(0.0, t + 0.05, at, 0.8, 2.4, 0.45)
	flash(t, at + Vector3.UP * 0.4, 2.6)
	impact(t, at + Vector3.UP * 0.35, 2.4)
	ring(t, at, 4.4, "shock", 0.42)
	crack(t, at, 3.8)
	aftermath(t, at, 3.2)
	blob(t, at + Vector3.UP * 0.2, {"life": 0.75, "count": 6, "spread": 0.3, "flatten": 1.6, "outward": 0.25, "rise": 1.2,
		"size_from": 0.3, "size_to": 0.85, "pop": 0.3, "displace": 0.13, "noise_scale": 0.55, "flow": 0.8, "heat_from": 1.5,
		"heat_to": -0.3, "heat_ease": 1.2, "dissolve_start": 0.3, "dissolve_pow": 1.0, "copy_delay": 0.02})
	blob(t + 0.02, at + Vector3.UP * 0.1, {"life": 0.55, "count": 10, "spread": 0.7, "flatten": 0.1, "outward": 1.6, "rise": 0.1,
		"size_from": 0.15, "size_to": 0.45, "displace": 0.13, "noise_scale": 0.9, "heat_from": 0.5, "heat_to": -0.6, "heat_ease": 2.0,
		"dissolve_start": 0.15, "core_first": false, "smoke_lo": 0.24, "smoke_hi": 0.33, "min_tier": 1})
	debris(t, at, 12.0, 6.0)
	sparks(t, at + Vector3.UP * 0.3, 18.0, Vector3.UP, 70.0, 9.0)
	motif(t + 0.02, at + Vector3.UP * 0.3, 10.0, 0.8, 1.3)
	shake(t, 0.2, 0.4)
	hit_flash(t)
	return [t + 1.05, t, at + Vector3.UP * 0.4]


# ---------------------------------------------------------------------------------------------
## v12 showcase heroes: Blender stylized flipbooks (fireball, dust ring, column) + procedural shape variants
## + painted ground marks, layered in one timeline.
func _fb(t: float, tex: Array, life: float, at: Vector3, s_from: float, s_to: float, extra: Dictionary = {}) -> void:
	var p := {"textures": tex, "grid": Vector2i(8, 8), "frames": 64, "additive": false, "start": t, "life": life, "offset": at,
		"size_from": s_from, "size_to": s_to, "size_ease": 2.0, "random_spin": false, "ramp_lo": 0.0, "ramp_hi": 1.0, "fade_out": 0.25,
		"erosion_to": 0.35, "erosion_ease": 0.6}
	p.merge(extra, true)
	ls.append(L(Sprite, p))


func _dust_ring(t: float, at: Vector3, s_from: float, s_to: float, life: float = 0.7) -> void:
	_fb(t, ["fb_ring_sty1", "fb_ring_sty2"], life, Vector3(at.x, 0.0, at.z), s_from, s_to,
		{"mode": Sprite.Mode.GROUND, "size_ease": 3.0, "ramp_lo": 0.18, "ramp_hi": 0.4, "opacity": 0.85, "erosion_to": 0.2, "random_spin": true})


## Inferno nova: embers spiral into a burning circle, the ground glows, then a huge fireball erupts,
## a ring of dust rushes out, smaller fireballs pop around the rim and the ground is left cracked and smoking.
func _hero_inferno_nova() -> Array:
	variant = "nova"
	var at := Vector3(0, 0, 0.2)
	var t := 0.55
	# charge
	_ground_glow(0.0, t + 0.08, at, 0.8, 2.6, 0.4)
	_marker(0.05, t - 0.03, at, 2.0)
	ls.append(L(Sparks, {"textures": ["glow_hard", "sparkle"], "orient": Sparks.Orient.FACE, "start": 0.0, "life": t, "life_min": t * 0.7,
		"count": 18, "origin": at + Vector3.UP * 0.3, "origin_radius": 0.1, "cone_deg": 180.0, "speed_min": 0.0, "speed_max": 0.0,
		"spiral": 7.0, "spiral_radius": 1.9, "gravity": -0.6, "size": 0.14, "size_jitter": 0.5, "ramp_lo": 0.6, "ramp_hi": 1.0, "delay_jitter": 0.12}))
	crack(0.12, at, 2.2, "crack_line", 1.4)
	ls.append(L(Sprite, {"textures": ["glow_hard"], "start": 0.1, "life": t - 0.1, "offset": at + Vector3.UP * 0.6, "size_from": 0.15,
		"size_to": 0.55, "size_ease": 0.5, "ramp_lo": 0.55, "ramp_hi": 0.9, "brightness": 0.8, "fade_in": 0.2, "fade_out": 0.05, "bob": 0.04}))
	# eruption
	flash(t, at + Vector3.UP * 1.0, 3.2)
	hit_flash(t)
	impact(t, at + Vector3.UP * 1.0, 2.8)
	_fb(t - 0.02, ["fb_burst"], 0.9, at + Vector3.UP * 1.15, 2.7, 3.3, {"size_ease": 6.0})
	_dust_ring(t + 0.03, at, 1.8, 4.4, 0.7)
	ring(t, at, 4.3, "shock", 0.4)
	ls.append(L(Sprite, {"textures": ["rays"], "start": t, "life": 0.25, "offset": at + Vector3.UP * 1.1, "size_from": 2.5, "size_to": 4.2,
		"size_ease": 3.0, "ramp_lo": 0.55, "ramp_hi": 1.0, "brightness": 0.7, "fade_out": 0.7, "min_tier": 1}))
	crack(t, at, 3.0)
	aftermath(t, at, 2.8, 0.8)
	debris(t, at + Vector3.UP * 0.2, 12.0, 7.0)
	sparks(t, at + Vector3.UP * 0.8, 26.0, Vector3.UP, 70.0, 10.0)
	shake(t, 0.26, 0.45)
	# rim pops: smaller fireballs around the ring, slightly late
	_fb(t + 0.1, ["fb_pop_sty1", "fb_pop_sty2", "fb_burst"], 0.55, at + Vector3.UP * 0.5, 1.0, 1.5,
		{"count": 4, "on_ring": true, "spread": 1.5, "copy_delay": 0.04, "delay_jitter": 0.03, "size_jitter": 0.25})
	motif(t + 0.05, at + Vector3.UP * 0.5, 22.0, 2.0, 1.6)
	glints(t + 0.15, at + Vector3.UP * 1.2, 6.0, 2.2)
	return [t + 1.25, t, at + Vector3.UP * 1.0]


## Tornado: a dust ring kicks up, smoke columns twist up around the target, leaves spiral up the funnel,
## then the funnel blows apart outward.
func _hero_tornado() -> Array:
	variant = "funnel"
	var at := Vector3(0, 0, 0)
	var t := 0.2
	var te := 1.45
	decal(0.05, at, 3.4, te + 0.3)
	_dust_ring(0.0, at, 1.0, 3.6, 0.6)
	# the funnel: rings of toon puffs orbiting fast, each ring wider and higher (procedural), Blender dust at the base
	for k in 6:
		var y := 0.15 + 0.42 * k
		ls.append(L(Sprite, {"textures": ["puff0", "puff1", "puff2", "puff3"], "additive": false, "start": t + 0.05 * k, "life": te - t - 0.05 * k,
			"count": 6 + k, "on_ring": true, "spread": 0.2 + 0.15 * k, "offset": at + Vector3.UP * y, "orbit": 10.0 - 0.8 * k, "bob": 0.05,
			"size_from": 0.5 + 0.1 * k, "size_to": 0.7 + 0.14 * k, "size_ease": 0.6, "size_jitter": 0.25, "fade_in": 0.12, "fade_out": 0.08,
			"erosion_from": 0.0, "erosion_to": 0.3, "erosion_ease": 1.0, "noise_amount": 0.15, "noise_scale": 1.4, "spin_speed": 3.0,
			"ramp_lo": 0.1 + 0.03 * k, "ramp_hi": 0.5 + 0.06 * k, "toon": true, "outline": 0.35, "copy_delay": 0.015}))
	_fb(t, ["fb_dust_sty1", "fb_dust_sty2"], 0.6, at + Vector3.UP * 0.35, 2.2, 3.0, {"ramp_lo": 0.18, "ramp_hi": 0.4, "priority": -1})
	_fb(t + 0.5, ["fb_dust_sty1", "fb_dust_sty2"], 0.6, at + Vector3.UP * 0.35, 2.2, 3.0, {"ramp_lo": 0.18, "ramp_hi": 0.4, "priority": -1})
	ls.append(L(Sparks, {"textures": ["leaf"], "orient": Sparks.Orient.FACE, "start": t, "life": te - t, "life_min": 0.6, "count": 26,
		"origin": at + Vector3.UP * 0.2, "origin_radius": 0.6, "direction": Vector3.UP, "cone_deg": 15.0, "speed_min": 1.0, "speed_max": 2.4,
		"gravity": -0.4, "drag": 0.6, "spiral": 8.0, "spiral_radius": 1.2, "size": 0.32, "size_jitter": 0.4, "spin_speed": 8.0,
		"ramp_lo": 0.45, "ramp_hi": 0.9, "delay_jitter": 0.6}))
	ls.append(L(Sparks, {"textures": ["glint", "sparkle"], "orient": Sparks.Orient.FACE, "start": t + 0.1, "life": te - t, "life_min": 0.4, "count": 14,
		"origin": at + Vector3.UP * 0.4, "origin_radius": 0.4, "direction": Vector3.UP, "cone_deg": 20.0, "speed_min": 1.5, "speed_max": 3.0,
		"gravity": -0.5, "spiral": 9.0, "spiral_radius": 0.9, "size": 0.12, "ramp_lo": 0.62, "ramp_hi": 1.0, "delay_jitter": 0.7}))
	shake(t, 0.05, te - t)
	# blow-out
	flash(te, at + Vector3.UP * 1.2, 2.4)
	impact(te, at + Vector3.UP * 1.0, 2.2)
	hit_flash(te)
	_fb(te - 0.02, ["fb_cloud_sty1", "fb_cloud_sty2"], 0.7, at + Vector3.UP * 1.2, 2.4, 3.0, {"ramp_lo": 0.1, "ramp_hi": 0.8, "size_ease": 6.0})
	_dust_ring(te, at, 2.2, 6.0, 0.7)
	ring(te, at, 5.0, "shock", 0.4)
	ls.append(L(Sparks, {"textures": ["leaf"], "orient": Sparks.Orient.FACE, "start": te, "life": 1.0, "life_min": 0.6, "count": 22,
		"origin": at + Vector3.UP * 1.0, "origin_radius": 0.6, "direction": Vector3.UP, "cone_deg": 85.0, "speed_min": 3.0, "speed_max": 7.0,
		"gravity": 5.0, "drag": 2.0, "size": 0.32, "size_jitter": 0.4, "spin_speed": 9.0, "ramp_lo": 0.45, "ramp_hi": 0.9}))
	shake(te, 0.14, 0.3)
	glints(te + 0.1, at + Vector3.UP * 1.0, 6.0, 1.8)
	return [te + 0.9, te, at + Vector3.UP * 1.0]


## Lava fissure: a crack tears across the ground towards the target, small fireballs and fire columns
## erupt along it one after another, the last one under the target is the big one.
func _hero_lava_fissure() -> Array:
	variant = "fissure"
	var a := Vector3(-1.5, 0, 1.3)
	var b := Vector3(0.0, 0, 0.3)
	var n := 6
	var t0 := 0.15
	var step := 0.09
	for i in n:
		var k := float(i) / float(n - 1)
		var p := a.lerp(b, k) + Vector3(rng.randf_range(-0.15, 0.15), 0, rng.randf_range(-0.15, 0.15))
		var t := t0 + step * i
		var s := 0.85 + 0.3 * k
		crack(t - 0.04, p, 1.5 * s, "crack_line", 1.5)
		_ground_glow(t - 0.05, 0.5, p, 0.4, 1.6 * s, 0.5)
		if i % 2 == 0:
			_fb(t, ["fb_column_sty1", "fb_column_sty2"], 0.55, p + Vector3.UP * 1.1 * s, 1.6 * s, 2.2 * s, {"ramp_lo": 0.0, "ramp_hi": 1.0})
		else:
			_fb(t, ["fb_pop_sty1", "fb_pop_sty2"], 0.5, p + Vector3.UP * 0.55 * s, 1.0 * s, 1.5 * s)
		sparks(t, p + Vector3.UP * 0.2, 4.0 + 3.0 * k, Vector3.UP, 30.0, 7.0)
		ls.append(L(Debris, {"start": t, "life": 0.9, "shape": 0, "count": 3 + i, "origin": p + Vector3.UP * 0.1, "speed_min": 2.0,
			"speed_max": 4.5, "cone_deg": 35.0, "gravity": 15.0, "bounce": 0.3, "size": 0.1, "color_at": 0.12, "min_tier": 1}))
		shake(t, 0.04 + 0.03 * k, 0.15)
	var te := t0 + step * (n - 1) + 0.1
	flash(te, b + Vector3.UP * 1.0, 2.8)
	hit_flash(te)
	impact(te, b + Vector3.UP * 1.0, 2.5)
	_fb(te - 0.02, ["fb_column_sty1", "fb_column_sty2"], 0.8, b + Vector3.UP * 1.5, 3.0, 3.4, {"size_ease": 6.0})
	_fb(te - 0.02, ["fb_burst"], 0.6, b + Vector3.UP * 0.9, 2.0, 2.4, {"size_ease": 6.0})
	_dust_ring(te, b, 1.6, 5.0, 0.7)
	ring(te, b, 4.4, "shock", 0.4)
	crack(te, b, 3.0)
	aftermath(te, b, 3.0, 0.8)
	debris(te, b + Vector3.UP * 0.2, 10.0, 6.5)
	sparks(te, b + Vector3.UP * 0.9, 22.0, Vector3.UP, 70.0, 9.0)
	motif(te + 0.05, b + Vector3.UP * 0.5, 18.0, 1.6, 1.4)
	shake(te, 0.2, 0.35)
	return [te + 1.1, te, b + Vector3.UP * 1.0]


# ---------------------------------------------------------------------------------------------
## v13 heroes, one per remaining element, same storyboard approach: a readable charge, one big snap,
## a layered aftermath (ground mark, debris, element motif, twinkles).

## Divine judgment (holy): a sigil lights up, a thin ray from the sky locks on, then a wide pillar of
## light slams down; feathers and twinkles float in the afterglow.
func _hero_divine_judgment() -> Array:
	variant = "judgment"
	var at := Vector3(0, 0, 0.2)
	var t := 0.55
	decal(0.0, at, 3.0, t + 1.0)
	_ground_glow(0.0, t + 0.1, at, 0.8, 2.6, 0.45)
	_marker(0.1, t - 0.08, at, 1.8)
	ls.append(L(Shape, {"kind": Shape.Kind.PILLAR, "texture": "band_soft", "additive": false, "start": 0.05, "life": t - 0.03, "offset": at, "radius_from": 0.08,
		"radius_to": 0.16, "width": 5.0, "width_to": 5.0, "uv_scroll": Vector2(0.0, -1.5), "ramp_lo": 0.6, "ramp_hi": 1.0, "brightness": 0.6,
		"fade_in": 0.6, "fade_out": 0.05}))
	ls.append(L(Sparks, {"textures": ["glint", "sparkle"], "orient": Sparks.Orient.FACE, "start": 0.0, "life": t, "life_min": t * 0.6, "count": 12,
		"origin": at + Vector3.UP * 0.2, "origin_radius": 1.3, "direction": Vector3.UP, "cone_deg": 10.0, "speed_min": 0.8, "speed_max": 1.8,
		"gravity": -0.5, "size": 0.12, "size_jitter": 0.4, "ramp_lo": 0.62, "ramp_hi": 1.0, "delay_jitter": 0.2}))
	# the pillar slams down
	ls.append(L(Shape, {"kind": Shape.Kind.PILLAR, "texture": "band", "additive": false, "start": t, "life": 0.5, "offset": at, "radius_from": 0.7, "radius_to": 0.35,
		"radius_ease": 3.0, "width": 6.0, "width_to": 6.0, "pop": 0.25, "uv_scroll": Vector2(0.3, -2.5), "ramp_lo": 0.5, "ramp_hi": 0.95,
		"brightness": 1.0, "fade_out": 0.55, "noise_amount": 0.4}))
	ls.append(L(Shape, {"kind": Shape.Kind.PILLAR, "texture": "band_soft", "start": t, "life": 0.3, "offset": at, "radius_from": 0.25, "radius_to": 0.12,
		"width": 6.0, "width_to": 6.0, "ramp_lo": 0.8, "ramp_hi": 1.0, "brightness": 0.6, "fade_out": 0.6}))
	flash(t, at + Vector3.UP * 0.9, 1.9)
	hit_flash(t)
	impact(t, at + Vector3.UP * 0.8, 2.2)
	light(t, at + Vector3.UP * 1.0, 2.0, 3.0, 0.4)
	ring(t, at, 3.6, "ring", 0.45)
	ring(t, at, 4.0, "shock", 0.4)
	ls.append(L(Sprite, {"textures": ["rays"], "start": t, "life": 0.3, "offset": at + Vector3.UP * 0.9, "size_from": 1.6, "size_to": 3.0,
		"size_ease": 3.0, "ramp_lo": 0.6, "ramp_hi": 1.0, "brightness": 0.7, "fade_out": 0.7, "spin_speed": 1.0, "min_tier": 1}))
	_fb(t + 0.02, ["fb_cloud_sty1", "fb_cloud_sty2"], 0.55, at + Vector3.UP * 0.5, 1.7, 2.3, {"ramp_lo": 0.4, "ramp_hi": 0.85, "size_ease": 6.0})
	_dust_ring(t, at, 1.6, 4.4, 0.6)
	motif(t + 0.05, at + Vector3.UP * 0.5, 16.0, 1.4, 1.2)
	glints(t + 0.15, at + Vector3.UP * 1.1, 7.0, 1.8)
	glints(t + 0.55, at + Vector3.UP * 0.8, 5.0, 1.6, 0.45, 0.3)
	shake(t, 0.16, 0.3)
	return [t + 1.2, t, at + Vector3.UP * 0.9]


## Void rift (shadow): the ground tears open, wisps are pulled in to a dark orb that swells, collapses
## to a point and blows out in a black-violet shockwave.
func _hero_void_rift() -> Array:
	variant = "rift"
	var at := Vector3(0, 0, 0.2)
	var c := at + Vector3.UP * 0.9
	var t := 0.75
	crack(0.0, at, 2.4, "crack_line", 1.2)
	ls.append(L(Sprite, {"textures": ["pool"], "additive": false, "mode": Sprite.Mode.GROUND, "start": 0.0, "life": t + 0.6, "offset": at,
		"size_from": 0.6, "size_to": 3.0, "size_ease": 0.8, "ramp_lo": 0.0, "ramp_hi": 0.2, "opacity": 0.7, "fade_in": 0.2, "fade_out": 0.3}))
	ls.append(L(Sparks, {"textures": ["glow_hard", "spark"], "orient": Sparks.Orient.FACE, "start": 0.0, "life": t, "life_min": t * 0.7, "count": 20,
		"origin": c, "origin_radius": 0.1, "cone_deg": 180.0, "speed_min": 0.0, "speed_max": 0.0, "spiral": -7.0, "spiral_radius": 2.0,
		"gravity": 0.0, "size": 0.12, "size_jitter": 0.5, "ramp_lo": 0.45, "ramp_hi": 0.9, "delay_jitter": 0.15}))
	# the orb: dark body, bright rim of swirl flipbooks, swells then collapses
	ls.append(L(Sprite, {"textures": ["glow_hard"], "additive": false, "start": 0.05, "life": t - 0.05, "offset": c, "size_from": 0.2, "size_to": 1.3,
		"size_ease": 0.5, "ramp_lo": 0.0, "ramp_hi": 0.25, "fade_in": 0.3, "fade_out": 0.02, "bob": 0.03}))
	ls.append(L(Sprite, {"textures": ["fb_swirl"], "grid": Vector2i(8, 8), "frames": 64, "additive": false, "start": 0.1, "life": t - 0.1, "offset": c,
		"size_from": 0.6, "size_to": 1.5, "size_ease": 0.6, "spin_speed": -6.0, "ramp_lo": 0.1, "ramp_hi": 0.5, "fade_in": 0.2, "fade_out": 0.05}))
	shake(0.1, 0.03, t - 0.1)
	# blow-out
	flash(t, c, 3.0)
	hit_flash(t)
	impact(t, c, 2.6)
	_fb(t - 0.01, ["fb_cloud_sty1", "fb_cloud_sty2"], 0.75, c + Vector3.UP * 0.2, 2.6, 3.4, {"ramp_lo": 0.0, "ramp_hi": 0.7, "size_ease": 6.0})
	_fb(t, ["fb_swirl"], 0.5, c, 2.0, 3.2, {"ramp_lo": 0.3, "ramp_hi": 0.95, "spin_speed": 4.0})
	_dust_ring(t, at, 1.8, 4.8, 0.7)
	ring(t, at, 4.6, "shock", 0.4)
	crack(t, at, 3.0)
	debris(t, c, 10.0, 6.0)
	motif(t + 0.05, c, 14.0, 1.4, 1.2)
	glints(t + 0.2, c, 5.0, 1.6)
	shake(t, 0.18, 0.35)
	return [t + 1.1, t, c]


## Plague cloud (toxic): a puddle spreads and boils, three toxic clouds burst up around the target in a
## row, then the whole cloud sits over it, bubbling, and drips back into the puddle.
func _hero_plague_cloud() -> Array:
	variant = "plague"
	var at := Vector3(0, 0, 0.2)
	var t := 0.32
	decal(0.0, at, 3.4, 2.0)
	_ground_glow(0.0, 1.8, at, 0.8, 2.8, 0.35)
	motif(0.0, at + Vector3.UP * 0.1, 8.0, 1.2, 0.6)
	var spots := [Vector3(-0.9, 0, 0.6), Vector3(0.95, 0, 0.45), Vector3(0.0, 0, -0.5)]
	for i in spots.size():
		var p: Vector3 = at + spots[i]
		var ti := t + 0.12 * i
		_fb(ti, ["fb_cloud_sty1", "fb_cloud_sty2"], 0.75, p + Vector3.UP * 0.75, 1.5, 2.1, {"ramp_lo": 0.05, "ramp_hi": 0.75, "size_ease": 6.0})
		impact(ti, p + Vector3.UP * 0.5, 1.3)
		ring(ti, p, 2.0, "shock", 0.3)
		shake(ti, 0.06, 0.15)
	var tb := t + 0.3
	flash(tb, at + Vector3.UP * 1.0, 2.6)
	hit_flash(tb)
	impact(tb, at + Vector3.UP * 0.9, 2.2)
	_dust_ring(tb, at, 1.6, 4.4, 0.7)
	# the cloud settles over the target: slow orbiting toon puffs, dark under bright
	ls.append(L(Sprite, {"textures": ["puff0", "puff1", "puff2", "puff3"], "additive": false, "start": tb, "life": 1.3, "count": 9, "on_ring": true,
		"spread": 0.8, "offset": at + Vector3.UP * 1.25, "orbit": 1.2, "bob": 0.06, "size_from": 0.4, "size_to": 1.1, "size_ease": 4.0,
		"size_jitter": 0.3, "erosion_to": 0.9, "erosion_ease": 3.0, "noise_amount": 0.3, "ramp_lo": 0.08, "ramp_hi": 0.6, "toon": true,
		"outline": 0.35, "fade_out": 0.1, "copy_delay": 0.02}))
	ls.append(L(Sparks, {"textures": ["drop", "bubble"], "orient": Sparks.Orient.FACE, "start": tb + 0.15, "life": 1.1, "life_min": 0.5, "count": 14,
		"origin": at + Vector3.UP * 1.1, "origin_radius": 0.8, "direction": Vector3.DOWN, "cone_deg": 10.0, "speed_min": 0.2, "speed_max": 0.6,
		"gravity": 6.0, "size": 0.16, "size_jitter": 0.4, "ramp_lo": 0.5, "ramp_hi": 0.95, "delay_jitter": 0.8}))
	motif(tb + 0.2, at + Vector3.UP * 0.2, 12.0, 1.4, 0.9)
	glints(tb + 0.3, at + Vector3.UP * 1.0, 5.0, 1.4, 0.45, 0.2)
	return [tb + 1.4, tb, at + Vector3.UP * 0.9]


## Arcane barrage: the caster fires five orbs on curling paths that hit one after another, then a
## sixth, big one drops a magic circle and a burst of arcane crystals.
func _hero_arcane_barrage() -> Array:
	variant = "barrage"
	var src := Vector3(-1.5, 1.2, 1.1)
	var t0 := 0.2
	ls.append(L(Sprite, {"textures": ["glow_hard"], "start": 0.0, "life": t0 + 0.55, "offset": src, "size_from": 0.2, "size_to": 0.7,
		"size_ease": 0.5, "ramp_lo": 0.55, "ramp_hi": 1.0, "fade_in": 0.2, "fade_out": 0.3, "bob": 0.04}))
	motif(0.0, src, 4.0, 0.4, 0.5)
	var fly := 0.26
	for i in 5:
		var ts := t0 + 0.09 * i
		var hit := HIT + Vector3(rng.randf_range(-0.35, 0.35), rng.randf_range(-0.3, 0.3), 0.05)
		ls.append(L(Proj, {"start": ts, "life": fly, "from": src, "to": hit, "arc_height": rng.randf_range(-0.6, 1.4), "head_texture": "glow_hard",
			"head_size": 0.42, "trail_len": 10, "trail_width": 0.3, "halo_size": 0.55, "additive": false, "ramp_lo": 0.5, "ramp_hi": 1.0,
			"sparkle_size": 0.5}))
		var th := ts + fly
		flash(th, hit, 0.9)
		ls.append(L(Sprite, {"textures": ["spikes"], "start": th, "life": 0.16, "offset": hit, "size_from": 0.3, "size_to": 0.9, "pop": 0.35,
			"ramp_lo": 0.5, "ramp_hi": 1.0, "fade_out": 0.4}))
		sparks(th, hit, 5.0, (hit - src).normalized(), 60.0, 5.0)
		ls.append(L(HitFlash, {"start": th, "life": 0.08, "strength": 0.5}))
		shake(th, 0.04, 0.1)
	var tb := t0 + 0.09 * 5 + 0.05
	var at := Vector3(0, 0, 0.3)
	ls.append(L(Proj, {"start": tb, "life": fly + 0.04, "from": src, "to": HIT, "arc_height": 1.0, "head_texture": "glow_hard", "head_size": 0.9,
		"trail_len": 14, "trail_width": 0.6, "halo_size": 1.0, "additive": false, "ramp_lo": 0.5, "ramp_hi": 1.0, "sparkle_size": 0.9}))
	var t := tb + fly + 0.04
	decal(t - 0.15, at, 3.2, 1.3)
	flash(t, HIT, 2.6)
	hit_flash(t)
	impact(t, HIT, 2.4)
	ls.append(L(Crystals, {"start": t, "life": 0.9, "count": 8, "center": at, "radius": 0.85, "radius_jitter": 0.2, "height": 0.9,
		"height_jitter": 0.4, "thickness": 0.28, "lean_deg": 30.0, "grow": 0.08, "stagger": 0.015, "shatter_at": 0.75, "charge": 0.12,
		"ramp_lo_c": 0.45, "ramp_hi_c": 0.95}))
	ring(t, at, 4.2, "shock", 0.4)
	ring(t, at, 3.6, "ring", 0.45)
	ls.append(L(Sprite, {"textures": ["rays"], "start": t, "life": 0.3, "offset": HIT, "size_from": 1.6, "size_to": 3.6, "size_ease": 3.0,
		"ramp_lo": 0.55, "ramp_hi": 1.0, "brightness": 0.7, "fade_out": 0.7, "min_tier": 1}))
	_fb(t, ["fb_burst2"], 0.5, HIT, 1.8, 2.4)
	motif(t + 0.05, HIT, 14.0, 1.2, 1.2)
	glints(t + 0.15, HIT, 6.0, 1.6)
	shake(t, 0.14, 0.3)
	return [t + 1.0, t, HIT]


## Blizzard (frost): snow starts to fall, three icicles spear into the ground around the target, the
## fourth and biggest lands on it and bursts into an ice crater.
func _hero_blizzard() -> Array:
	variant = "blizzard"
	ls.append(L(Sparks, {"textures": ["snowflake"], "orient": Sparks.Orient.FACE, "start": 0.0, "life": 1.9, "life_min": 1.0, "count": 34,
		"origin": Vector3(0, 3.0, 0), "origin_radius": 2.4, "direction": Vector3(0.3, -1, 0), "cone_deg": 12.0, "speed_min": 1.2, "speed_max": 2.4,
		"gravity": 0.5, "drag": 0.5, "size": 0.16, "size_jitter": 0.5, "spin_speed": 3.0, "ramp_lo": 0.6, "ramp_hi": 1.0, "delay_jitter": 0.9}))
	var hits := [[0.4, Vector3(-1.3, 0, 0.9), 0.6], [0.58, Vector3(1.25, 0, 0.6), 0.65], [0.74, Vector3(-0.2, 0, -0.9), 0.6],
		[1.0, Vector3(0, 0, 0.3), 1.0]]
	for h in hits:
		var th := float(h[0]); var p: Vector3 = h[1]; var s := float(h[2])
		var fall := 0.24
		_marker(th - fall - 0.1, fall + 0.12, p, 1.4 * s)
		ls.append(L(Proj, {"start": th - fall, "life": fall, "from": p + Vector3(-0.6, 6.0, -0.3), "to": p + Vector3(0, 0.3, 0), "arc_height": 0.0,
			"head_texture": "shard", "head_size": 0.9 * s, "head_spin": 0.0, "trail_len": 10, "trail_width": 0.4 * s, "halo_size": 0.7 * s,
			"additive": false, "ramp_lo": 0.5, "ramp_hi": 1.0}))
		flash(th, p + Vector3.UP * 0.4, 1.4 * s)
		impact(th, p + Vector3.UP * 0.5, 1.5 * s)
		ls.append(L(Crystals, {"start": th, "life": 0.55 + 0.4 * s, "count": int(3 + 5 * s), "center": p, "radius": 0.15 * s, "radius_jitter": 0.4,
			"height": 0.9 * s, "height_jitter": 0.4, "thickness": 0.3 * s, "lean_deg": 25.0, "grow": 0.07, "stagger": 0.012, "shatter_at": 0.8,
			"charge": 0.1, "ramp_lo_c": 0.45, "ramp_hi_c": 0.95}))
		decal(th, p, 2.2 * s, 1.2)
		ring(th, p, 2.6 * s, "shock", 0.32)
		ls.append(L(Debris, {"start": th, "life": 0.9, "shape": Debris.Shape.CRYSTAL, "count": int(3 + 6 * s), "origin": p + Vector3.UP * 0.2,
			"speed_min": 2.0, "speed_max": 5.0 * s + 1.0, "cone_deg": 60.0, "gravity": 15.0, "bounce": 0.3, "size": 0.12 * s + 0.04,
			"color_at": 0.72, "emission": 0.5}))
		shake(th, 0.05 + 0.1 * s, 0.2)
	var t := 1.0
	hit_flash(t)
	_fb(t, ["fb_cloud_sty1", "fb_cloud_sty2"], 0.6, Vector3(0, 0.7, 0.3), 2.2, 2.9, {"ramp_lo": 0.2, "ramp_hi": 0.9, "size_ease": 6.0})
	_dust_ring(t, Vector3(0, 0, 0.3), 1.6, 4.4, 0.6)
	motif(t + 0.05, Vector3(0, 0.6, 0.3), 14.0, 1.2, 1.2)
	glints(t + 0.2, Vector3(0, 0.9, 0.3), 6.0, 1.6)
	return [t + 1.0, t, Vector3(0, 0.9, 0.3)]


## Thunderstorm (lightning): a dark storm cloud gathers over the target and flickers, three bolts strike
## the ground around it, then a triple bolt hits the target itself.
func _hero_thunderstorm() -> Array:
	variant = "storm"
	var sky := Vector3(0, 3.2, 0.0)
	ls.append(L(Sprite, {"textures": ["darken"], "additive": false, "mode": Sprite.Mode.GROUND, "start": 0.0, "life": 1.9, "offset": Vector3(0, 0, 0.2),
		"size_from": 2.0, "size_to": 3.6, "size_ease": 0.8, "opacity": 0.45, "fade_in": 0.3, "fade_out": 0.3, "ramp_lo": 0.0, "ramp_hi": 0.1}))
	ls.append(L(Sparks, {"textures": ["spark"], "start": 0.0, "life": 0.9, "life_min": 0.3, "count": 16, "origin": Vector3(0, 0.1, 0.2),
		"origin_radius": 1.6, "direction": Vector3.UP, "cone_deg": 60.0, "speed_min": 0.5, "speed_max": 1.5, "gravity": 2.0, "size": 0.05,
		"ramp_lo": 0.6, "ramp_hi": 1.0, "delay_jitter": 0.5}))
	var hits := [[0.45, Vector3(-1.2, 0, 0.8)], [0.62, Vector3(1.2, 0, 0.5)], [0.78, Vector3(0.3, 0, -0.9)]]
	for h in hits:
		var th := float(h[0]); var p: Vector3 = h[1]
		_marker(th - 0.22, 0.24, p, 1.2)
		ls.append(L(Bolt, {"additive": false, "start": th - 0.02, "life": 0.3, "from": sky + Vector3(p.x * 0.4, 1.0, 0), "to": p, "bolts": 2,
			"segments": 12, "jag": 0.45, "branches": 2, "thickness": 0.22, "refresh": 0.045, "ramp_lo": 0.42, "ramp_hi": 0.9, "fade_out": 0.4}))
		flash(th, p + Vector3.UP * 0.2, 1.2)
		impact(th, p + Vector3.UP * 0.3, 1.2)
		light(th, p + Vector3.UP * 0.5, 1.6, 2.4, 0.25)
		decal(th, p, 1.4, 1.0)
		ring(th, p, 1.8, "shock", 0.3)
		sparks(th, p + Vector3.UP * 0.1, 8.0, Vector3.UP, 70.0, 5.5)
		shake(th, 0.06, 0.15)
	var t := 1.02
	ls.append(L(Bolt, {"additive": false, "start": t - 0.03, "life": 0.45, "from": sky, "to": HIT, "bolts": 3, "segments": 14, "jag": 0.4,
		"branches": 3, "thickness": 0.42, "refresh": 0.04, "ramp_lo": 0.42, "ramp_hi": 0.9, "fade_out": 0.4}))
	_marker(t - 0.25, 0.27, Vector3(0, 0, 0.3), 1.8)
	flash(t, HIT, 1.9)
	hit_flash(t)
	impact(t, HIT, 2.2)
	light(t, HIT, 2.2, 3.0, 0.35)
	ls.append(L(HitFlash, {"start": t, "life": 0.2, "strength": 0.9, "near": HIT, "near_radius": 0.7}))
	ring(t, Vector3(0, 0, 0.3), 3.4, "shock", 0.4)
	decal(t, Vector3(0, 0, 0.3), 2.2, 1.0)
	_dust_ring(t, Vector3(0, 0, 0.3), 1.4, 4.0, 0.55)
	motif(t + 0.03, HIT, 10.0, 1.0, 1.0)
	sparks(t, HIT, 18.0, Vector3.UP, 80.0, 7.0)
	glints(t + 0.15, HIT, 5.0, 1.4)
	shake(t, 0.18, 0.35)
	return [t + 1.05, t, HIT]


## Thorn eruption (nature): thorns burst out of the ground in a line towards the target, each with a
## puff of dust and leaves, then a ring of big thorns snaps shut around it and breaks into leaves.
func _hero_thorn_eruption() -> Array:
	variant = "thorns"
	var a := Vector3(-1.5, 0, 1.3)
	var b := Vector3(0.0, 0, 0.3)
	var n := 5
	for i in n:
		var k := float(i) / float(n)
		var p := a.lerp(b, k) + Vector3(rng.randf_range(-0.12, 0.12), 0, rng.randf_range(-0.12, 0.12))
		var ti := 0.12 + 0.08 * i
		ls.append(L(Crystals, {"start": ti, "life": 0.7, "count": 4, "center": p, "radius": 0.18, "radius_jitter": 0.4, "height": 0.55 + 0.15 * k,
			"height_jitter": 0.35, "thickness": 0.16, "lean_deg": 30.0, "grow": 0.07, "stagger": 0.012, "shatter_at": 1.0, "ramp_lo_c": 0.35,
			"ramp_hi_c": 0.8}))
		_fb(ti, ["fb_dust_sty1", "fb_dust_sty2"], 0.5, p + Vector3.UP * 0.3, 1.1, 1.5, {"ramp_lo": 0.15, "ramp_hi": 0.4, "priority": -1})
		decal(ti, p, 1.3, 1.2, "crack_line")
		ls.append(L(Sparks, {"textures": ["leaf"], "orient": Sparks.Orient.FACE, "start": ti, "life": 0.8, "life_min": 0.5, "count": 3,
			"origin": p + Vector3.UP * 0.3, "direction": Vector3.UP, "cone_deg": 60.0, "speed_min": 1.5, "speed_max": 3.5, "gravity": 4.0,
			"drag": 2.0, "size": 0.28, "spin_speed": 7.0, "ramp_lo": 0.45, "ramp_hi": 0.9}))
		shake(ti, 0.04, 0.12)
	var t := 0.12 + 0.08 * n + 0.06
	decal(t - 0.05, b, 3.2, 1.6)
	ls.append(L(Crystals, {"start": t, "life": 1.0, "count": 10, "center": b, "radius": 0.75, "radius_jitter": 0.15, "height": 1.5,
		"height_jitter": 0.3, "thickness": 0.3, "lean_deg": -18.0, "grow": 0.09, "stagger": 0.01, "shatter_at": 0.85, "charge": 0.12,
		"ramp_lo_c": 0.35, "ramp_hi_c": 0.85}))
	flash(t, b + Vector3.UP * 0.9, 2.2)
	hit_flash(t)
	impact(t, b + Vector3.UP * 0.9, 2.0)
	ring(t, b, 4.0, "shock", 0.4)
	_dust_ring(t, b, 1.6, 4.4, 0.6)
	_fb(t, ["fb_dust_sty1", "fb_dust_sty2"], 0.6, b + Vector3.UP * 0.35, 2.4, 3.2, {"ramp_lo": 0.15, "ramp_hi": 0.42, "priority": -1})
	ls.append(L(Sparks, {"textures": ["leaf"], "orient": Sparks.Orient.FACE, "start": t + 0.85, "life": 1.0, "life_min": 0.6, "count": 20,
		"origin": b + Vector3.UP * 0.8, "origin_radius": 0.7, "direction": Vector3.UP, "cone_deg": 80.0, "speed_min": 2.0, "speed_max": 5.0,
		"gravity": 5.0, "drag": 2.0, "size": 0.3, "spin_speed": 8.0, "ramp_lo": 0.45, "ramp_hi": 0.9}))
	motif(t + 0.05, b + Vector3.UP * 0.6, 12.0, 1.2, 1.0)
	glints(t + 0.2, b + Vector3.UP * 1.0, 5.0, 1.4)
	shake(t, 0.12, 0.3)
	return [t + 1.6, t, b + Vector3.UP * 0.9]


## Real blizzard (frost): the wind picks up from the left, driving snow and gusts of snow smoke sweep
## across the whole plaza, snow swirls around the target, frost creeps over the ground, then a last
## big gust freezes the target solid in ice that cracks and shatters as the storm dies down.
func _hero_real_blizzard() -> Array:
	variant = "whiteout"
	var at := Vector3(0, 0, 0.2)
	var wind := Vector3(1.0, -0.12, 0.15).normalized()
	var tf := 1.25  # the freeze
	var te := 2.05  # storm over
	# ground: frost creeping out, pale cold light, drifts
	decal(0.1, at, 4.2, te)
	_ground_glow(0.0, te, at, 1.5, 4.0, 0.3)
	ls.append(L(Sprite, {"textures": ["puff0", "puff1", "puff2", "puff3"], "additive": false, "mode": Sprite.Mode.GROUND, "start": 0.2, "life": te - 0.2,
		"count": 7, "spread": 1.6, "offset": at + Vector3.UP * 0.01, "move_to": Vector3(0.6, 0, 0.1), "size_from": 0.4, "size_to": 1.2, "size_ease": 0.6,
		"size_jitter": 0.3, "ramp_lo": 0.3, "ramp_hi": 0.42, "opacity": 0.75, "fade_in": 0.3, "fade_out": 0.2, "erosion_to": 0.5, "erosion_ease": 3.0,
		"copy_delay": 0.08, "priority": -1}))
	# wind streaks: long thin lines racing across the screen
	ls.append(L(Sparks, {"textures": ["spark"], "start": 0.0, "life": 0.55, "life_min": 0.35, "count": 70, "origin": Vector3(-2.4, 1.3, 0.2),
		"origin_radius": 2.2, "direction": wind, "cone_deg": 5.0, "speed_min": 8.0, "speed_max": 12.0, "gravity": 0.0, "drag": 0.0,
		"size": 0.11, "size_jitter": 0.4, "stretch": 22.0, "ramp_lo": 0.7, "ramp_hi": 1.0, "brightness": 1.2, "heat_min": 0.8, "delay_jitter": te - 0.5}))
	# driving snow: dense flakes and dots, blown sideways, a little turbulence
	ls.append(L(Sparks, {"textures": ["snowflake", "glow_hard"], "orient": Sparks.Orient.FACE, "start": 0.0, "life": 1.0, "life_min": 0.6, "count": 260,
		"origin": Vector3(-2.6, 1.5, 0.2), "origin_radius": 2.5, "direction": wind, "cone_deg": 14.0, "speed_min": 4.5, "speed_max": 8.0,
		"gravity": 1.5, "drag": 0.2, "size": 0.15, "size_jitter": 0.6, "spin_speed": 6.0, "spiral": 3.0, "spiral_radius": 0.2,
		"ramp_lo": 0.65, "ramp_hi": 1.0, "delay_jitter": te - 0.9}))
	# gusts: walls of snow smoke sweeping through, three waves
	for g in 3:
		var tg := 0.05 + 0.42 * g
		ls.append(L(Sprite, {"textures": ["puff0", "puff1", "puff2", "puff3"], "additive": false, "start": tg, "life": 0.8, "count": 10,
			"spread": 1.5, "offset": Vector3(-3.0, 1.1, 0.2), "move_to": Vector3(6.0, -0.2, 0.4), "move_ease": 1.0, "size_from": 1.0, "size_to": 1.6,
			"size_jitter": 0.35, "ramp_lo": 0.28, "ramp_hi": 0.42, "opacity": 0.7, "fade_in": 0.2, "fade_out": 0.3, "noise_amount": 0.4,
			"erosion_to": 0.6, "erosion_ease": 2.0, "spin_speed": 2.0, "copy_delay": 0.04, "toon": true, "outline": 0.2}))
	# snow devil around the target: low rings of puffs and flakes orbiting fast
	for k in 3:
		ls.append(L(Sprite, {"textures": ["puff0", "puff1", "puff2", "puff3"], "additive": false, "start": 0.25 + 0.08 * k, "life": tf - 0.2,
			"count": 4, "on_ring": true, "spread": 0.55 + 0.2 * k, "offset": at + Vector3.UP * (0.25 + 0.45 * k), "orbit": 7.0 - k,
			"size_from": 0.3, "size_to": 0.6 + 0.1 * k, "size_ease": 0.6, "ramp_lo": 0.3, "ramp_hi": 0.42, "opacity": 0.8, "fade_in": 0.2,
			"fade_out": 0.15, "noise_amount": 0.3, "erosion_to": 0.4, "erosion_ease": 3.0, "toon": true, "outline": 0.25}))
	ls.append(L(Sparks, {"textures": ["snowflake"], "orient": Sparks.Orient.FACE, "start": 0.3, "life": tf - 0.2, "life_min": 0.5, "count": 18,
		"origin": at + Vector3.UP * 0.2, "origin_radius": 0.4, "direction": Vector3.UP, "cone_deg": 15.0, "speed_min": 0.6, "speed_max": 1.4,
		"gravity": -0.3, "spiral": 9.0, "spiral_radius": 0.9, "size": 0.14, "size_jitter": 0.4, "ramp_lo": 0.65, "ramp_hi": 1.0, "delay_jitter": 0.4}))
	# frost creeping up the target's feet
	ls.append(L(Crystals, {"start": 0.55, "life": tf - 0.55, "count": 6, "center": at, "radius": 0.45, "radius_jitter": 0.3, "height": 0.4,
		"height_jitter": 0.4, "thickness": 0.18, "lean_deg": 35.0, "grow": 0.35, "stagger": 0.06, "shatter_at": 1.0, "ramp_lo_c": 0.5,
		"ramp_hi_c": 0.95}))
	shake(0.0, 0.03, te)
	# the freeze: last big gust, ice encases the target
	flash(tf, at + Vector3.UP * 0.9, 2.2)
	impact(tf, at + Vector3.UP * 0.9, 2.0)
	ls.append(L(Crystals, {"start": tf, "life": te - tf, "count": 9, "center": at, "radius": 0.55, "height": 1.6, "thickness": 0.42,
		"lean_deg": -12.0, "grow": 0.09, "stagger": 0.01, "shatter_at": 0.995, "charge": 0.15, "ramp_lo_c": 0.42, "ramp_hi_c": 0.95}))
	ls.append(L(HitFlash, {"start": tf, "life": te - tf, "strength": 0.6, "hold": true, "tint_at": 0.62}))
	_fb(tf, ["fb_cloud_sty1", "fb_cloud_sty2"], 0.6, at + Vector3.UP * 0.6, 2.0, 2.8, {"ramp_lo": 0.2, "ramp_hi": 0.9, "size_ease": 6.0})
	_dust_ring(tf, at, 1.6, 4.4, 0.6)
	ring(tf, at, 4.0, "shock", 0.4)
	shake(tf, 0.12, 0.3)
	glints(tf + 0.2, at + Vector3.UP * 1.0, 5.0, 1.0, 0.5, 0.2)
	# shatter as the storm dies
	flash(te, at + Vector3.UP * 0.9, 1.8)
	ls.append(L(Debris, {"start": te, "life": 1.0, "shape": Debris.Shape.CRYSTAL, "count": 14, "origin": at + Vector3.UP * 0.6,
		"speed_min": 2.5, "speed_max": 6.0, "cone_deg": 70.0, "gravity": 15.0, "bounce": 0.3, "size": 0.18, "size_jitter": 0.5,
		"color_at": 0.72, "emission": 0.5}))
	motif(te, at + Vector3.UP * 0.7, 12.0, 1.0, 1.0)
	hit_flash(te)
	shake(te, 0.1, 0.25)
	return [te + 0.8, tf, at + Vector3.UP * 0.9]


# =============================================================================================
## v14 "game roster" effects: one signature effect per hero ability and per new troop move in the
## game roster this was first made for (Nov 2026). Same storyboard rule:
## readable charge, one snap, layered aftermath. Kept lean: fewer, bigger layers (budget: heroes
## overdraw ~2.0 and <= 30 draw calls, troops ~1.2).

## Plus signs rising over a few ally spots (heal read without dummies).
func _ally_heals(t: float, spots: Array, size: float = 0.36) -> void:
	for i in spots.size():
		var p: Vector3 = spots[i]
		ls.append(L(Sprite, {"textures": ["plus"], "start": t + 0.05 * i, "life": 0.75, "count": 2, "spread": 0.25, "offset": p + Vector3.UP * 0.5,
			"rise": 1.0, "size_from": 0.0, "size_to": size, "pop": 0.7, "copy_delay": 0.08, "ramp_lo": 0.5, "ramp_hi": 0.9, "fade_out": 0.35,
			"random_spin": false, "min_tier": 1 if i > 0 else 0}))


const ALLY_SPOTS := [Vector3(-1.55, 0, 0.9), Vector3(1.6, 0, 0.7), Vector3(0.2, 0, -1.25)]


## Gold rain (gold mage, gold_rain): the mage raises a golden spoon, coins shoot up into the
## sky from it, a gold circle marks the 3.6 m radius, then a shower of coins slams down across the
## whole circle at once: one big gold burst on the target, coin pops all around, coins bounce and the
## allies inside get a golden heal.
func _hero_game_gold_rain() -> Array:
	variant = "gold_rain"
	var at := Vector3(0, 0, 0.2)
	var t := 0.55
	# charge: spoon glow over the hero (hero stands at the target dummy here) and a coin column going up
	_ground_glow(0.0, t + 0.1, at, 1.0, 3.6, 0.4)
	_marker(0.05, t - 0.03, at, 2.4)
	ls.append(L(Sprite, {"textures": ["glow_hard"], "start": 0.0, "life": t, "offset": at + Vector3(0.35, 1.9, 0), "size_from": 0.2, "size_to": 0.9,
		"size_ease": 0.5, "ramp_lo": 0.55, "ramp_hi": 1.0, "fade_in": 0.2, "fade_out": 0.1, "bob": 0.04}))
	ls.append(L(Sparks, {"textures": ["coin"], "orient": Sparks.Orient.FACE, "start": 0.05, "life": 0.45, "life_min": 0.3, "count": 14,
		"origin": at + Vector3(0.35, 1.8, 0), "origin_radius": 0.15, "direction": Vector3.UP, "cone_deg": 18.0, "speed_min": 6.0, "speed_max": 9.0,
		"gravity": -2.0, "drag": 0.2, "size": 0.24, "spin_speed": 8.0, "ramp_lo": 0.5, "ramp_hi": 1.0, "delay_jitter": 0.25, "additive": false, "toon": true}))
	# the rain: coins fall in a wide sheet from above, landing just on the snap
	ls.append(L(Sparks, {"textures": ["coin"], "orient": Sparks.Orient.FACE, "start": t - 0.36, "life": 0.4, "life_min": 0.34, "count": 40,
		"origin": at + Vector3(0, 3.3, 0), "origin_radius": 1.9, "direction": Vector3.DOWN, "cone_deg": 6.0, "speed_min": 7.5, "speed_max": 9.0,
		"gravity": 4.0, "size": 0.3, "size_jitter": 0.3, "spin_speed": 6.0, "stretch": 1.3, "ramp_lo": 0.5, "ramp_hi": 1.0, "delay_jitter": 0.08,
		"additive": false, "toon": true}))
	# snap: big burst on the target, coin pops around the circle
	flash(t, at + Vector3.UP * 0.8, 2.6)
	hit_flash(t)
	impact(t, at + Vector3.UP * 0.8, 2.4)
	_fb(t - 0.02, ["fb_burst_sty1", "fb_burst_sty2"], 0.6, at + Vector3.UP * 0.9, 2.2, 2.7, {"size_ease": 6.0})
	_fb(t + 0.02, ["fb_pop_sty1", "fb_pop_sty2"], 0.4, at + Vector3.UP * 0.35, 0.7, 1.0,
		{"ramp_lo": 0.3, "count": 5, "on_ring": true, "spread": 1.7, "copy_delay": 0.03, "delay_jitter": 0.03, "size_jitter": 0.25, "min_tier": 1})
	_dust_ring(t, at, 1.8, 5.0, 0.6)
	ring(t, at, 4.8, "shock", 0.4)
	decal(t, at, 3.2, 1.4, "gold_glyph")
	ls.append(L(Debris, {"start": t, "life": 1.3, "shape": Debris.Shape.COIN, "count": 16, "origin": at + Vector3.UP * 0.4, "speed_min": 3.0,
		"speed_max": 6.0, "cone_deg": 60.0, "gravity": 15.0, "bounce": 0.45, "size": 0.16, "color_at": 0.72, "metallic": 0.9, "emission": 0.25}))
	sparks(t, at + Vector3.UP * 0.7, 18.0, Vector3.UP, 75.0, 8.0)
	shake(t, 0.18, 0.35)
	# aftermath: golden heal on allies and the hero, twinkles
	_ally_heals(t + 0.2, ALLY_SPOTS)
	ls.append(L(Shape, {"kind": Shape.Kind.PILLAR, "texture": "band_soft", "start": t + 0.15, "life": 0.7, "offset": at, "radius_from": 0.5, "radius_to": 0.7,
		"width": 0.3, "width_to": 1.8, "uv_scroll": Vector2(0.2, 0), "ramp_lo": 0.5, "ramp_hi": 0.9, "brightness": 0.6, "fade_in": 0.1, "fade_out": 0.5,
		"min_tier": 1}))
	glints(t + 0.15, at + Vector3.UP * 1.1, 6.0, 2.0)
	return [t + 1.3, t, at + Vector3.UP * 0.8]


## Blessing (twin casters, dodo_random_buff): the small caster (behind, left) spins up a wobbling orb
## and lobs it onto the big one, it bursts into the boon. One recipe, three looks by element:
## holy/nature = full heal, fire = +100% damage, lightning = 2x speed.
func _hero_game_dodo_blessing() -> Array:
	variant = "blessing"
	var src := Vector3(-1.55, 1.35, -0.3)
	var at := Vector3(0, 0, 0.2)
	var t0 := 0.32
	var fly := 0.34
	var t := t0 + fly
	# Dodo's cast: a pulsing orb in the hand, a small ring
	ls.append(L(Sprite, {"textures": ["glow_hard"], "start": 0.0, "life": t0 + 0.04, "offset": src, "size_from": 0.15, "size_to": 0.75,
		"size_ease": 0.5, "ramp_lo": 0.55, "ramp_hi": 1.0, "fade_in": 0.3, "fade_out": 0.1, "bob": 0.05}))
	ls.append(L(Sprite, {"textures": ["ring"], "start": t0 - 0.12, "life": 0.2, "offset": src, "size_from": 1.2, "size_to": 0.2, "size_ease": 0.5,
		"ramp_lo": 0.5, "ramp_hi": 1.0, "fade_in": 0.3, "fade_out": 0.1, "random_spin": false}))
	# the lob
	ls.append(L(Proj, {"start": t0, "life": fly, "from": src, "to": at + Vector3.UP * 1.0, "arc_height": 1.1, "head_texture": "glow_hard",
		"head_size": 0.6, "trail_len": 12, "trail_width": 0.4, "halo_size": 0.75, "additive": false, "ramp_lo": 0.5, "ramp_hi": 1.0}))
	_marker(t0, fly + 0.02, at, 1.3)
	# the boon lands
	flash(t, at + Vector3.UP * 1.0, 2.0)
	impact(t, at + Vector3.UP * 1.0, 1.8)
	hit_flash(t)
	ring(t, at, 3.2, "ring", 0.45)
	ls.append(L(Shape, {"kind": Shape.Kind.PILLAR, "texture": "band", "start": t, "life": 0.5, "offset": at, "radius_from": 0.35, "radius_to": 0.6,
		"width": 0.5, "width_to": 1.9, "pop": 0.25, "uv_scroll": Vector2(0.4, -1.0), "ramp_lo": 0.55, "ramp_hi": 1.0, "brightness": 0.6,
		"fade_out": 0.7, "noise_amount": 0.5}))
	_ground_glow(t, 1.0, at, 1.2, 2.6, 0.45)
	match el:
		"fire":  # +100% damage: a red burst, flames licking up around the feet
			_fb(t, ["fb_pop_sty1", "fb_pop_sty2"], 0.5, at + Vector3.UP * 0.4, 0.8, 1.2,
				{"count": 4, "on_ring": true, "spread": 0.7, "copy_delay": 0.05, "min_tier": 1})
			ls.append(L(Sprite, {"textures": ["impact0"], "start": t, "life": 0.25, "offset": at + Vector3.UP * 1.0, "size_from": 1.0, "size_to": 2.2,
				"size_ease": 3.0, "ramp_lo": 0.5, "ramp_hi": 1.0, "fade_out": 0.6, "random_spin": false}))
		"lightning":  # 2x speed: zaps around the body, streaks racing up
			ls.append(L(Bolt, {"additive": false, "start": t, "life": 0.6, "from": at + Vector3(-0.5, 0.2, 0.2), "to": at + Vector3(0.45, 1.6, 0.1),
				"bolts": 2, "segments": 9, "jag": 0.5, "branches": 1, "thickness": 0.12, "refresh": 0.05, "ramp_lo": 0.55, "ramp_hi": 1.0, "fade_out": 0.4}))
			ls.append(L(Sparks, {"textures": ["spark"], "start": t, "life": 0.5, "life_min": 0.3, "count": 16, "origin": at + Vector3.UP * 0.1,
				"origin_radius": 0.6, "direction": Vector3.UP, "cone_deg": 8.0, "speed_min": 5.0, "speed_max": 8.0, "gravity": 0.0, "size": 0.07,
				"stretch": 6.0, "ramp_lo": 0.6, "ramp_hi": 1.0, "delay_jitter": 0.4}))
		_:  # full heal
			_ally_heals(t + 0.05, [at], 0.5)
	motif(t + 0.05, at + Vector3.UP * 0.6, 10.0, 0.9, 0.9)
	glints(t + 0.15, at + Vector3.UP * 1.2, 5.0, 1.2)
	shake(t, 0.08, 0.2)
	return [t + 1.05, t, at + Vector3.UP * 1.0]


## Heil-Aura (royal_heal_aura), one look per hero. All share: a charge at the hero, one snap, a
## healing wave that rolls out to the 3.8 m radius, plus signs on the allies it reaches.
func _heal_wave(t: float, at: Vector3, tex: String = "ring") -> void:
	ls.append(L(Sprite, {"textures": [tex], "additive": false, "mode": Sprite.Mode.GROUND, "start": t, "life": 0.55, "offset": at,
		"size_from": 0.6, "size_to": 5.2, "size_ease": 2.5, "ramp_lo": 0.5, "ramp_hi": 0.95, "brightness": 0.9, "fade_out": 0.6, "random_spin": false}))
	_ground_glow(t, 1.1, at, 1.6, 4.6, 0.35)
	_ally_heals(t + 0.18, ALLY_SPOTS)


## Spark-Paladin (holy): he plants the sword, a beam of light drops onto him, a holy sigil burns
## into the ground and a wave of light rolls out; feathers drift down after.
func _hero_game_heal_paladin() -> Array:
	variant = "paladin"
	var at := Vector3(0, 0, 0.2)
	var t := 0.42
	_marker(0.0, t + 0.02, at, 1.6)
	ls.append(L(Shape, {"kind": Shape.Kind.PILLAR, "texture": "band_soft", "additive": false, "start": 0.05, "life": t - 0.03, "offset": at,
		"radius_from": 0.1, "radius_to": 0.2, "width": 5.0, "width_to": 5.0, "uv_scroll": Vector2(0, -1.5), "ramp_lo": 0.6, "ramp_hi": 1.0,
		"brightness": 0.6, "fade_in": 0.6, "fade_out": 0.05}))
	# snap: wide pillar of light, sigil, wave
	ls.append(L(Shape, {"kind": Shape.Kind.PILLAR, "texture": "band", "additive": false, "start": t, "life": 0.36, "offset": at, "radius_from": 0.55,
		"radius_to": 0.25, "radius_ease": 3.0, "width": 4.2, "width_to": 4.2, "pop": 0.25, "uv_scroll": Vector2(0.3, -2.0), "ramp_lo": 0.62,
		"ramp_hi": 0.95, "brightness": 0.9, "fade_out": 0.55, "noise_amount": 0.4}))
	flash(t, at + Vector3.UP * 0.9, 2.2)
	hit_flash(t)
	impact(t, at + Vector3.UP * 0.8, 1.9)
	light(t, at + Vector3.UP * 1.0, 1.8, 3.0, 0.4)
	decal(t, at, 3.0, 1.4, "circle_holy")
	_heal_wave(t, at)
	ls.append(L(Sprite, {"textures": ["rays"], "start": t, "life": 0.3, "offset": at + Vector3.UP * 0.9, "size_from": 1.4, "size_to": 3.0,
		"size_ease": 3.0, "ramp_lo": 0.6, "ramp_hi": 1.0, "brightness": 0.6, "fade_out": 0.7, "min_tier": 1}))
	motif(t + 0.1, at + Vector3.UP * 1.4, 10.0, 1.2, 0.6)
	glints(t + 0.2, at + Vector3.UP * 1.1, 5.0, 1.6)
	shake(t, 0.08, 0.2)
	return [t + 1.25, t, at + Vector3.UP * 0.9]


## Archmage warden (arcane): no stars or swirls (gallery feedback). A rune circle draws itself under him,
## a ring of arcane crystals grows at the circle edge, pulses, then the crystals shatter outward as
## the healing wave, leaving a fading rune ring.
func _hero_game_heal_warden() -> Array:
	variant = "warden"
	var at := Vector3(0, 0, 0.2)
	var t := 0.5
	ls.append(L(Sprite, {"textures": ["magic_circle"], "mode": Sprite.Mode.GROUND, "start": 0.0, "life": t + 0.9, "offset": at + Vector3(0, 0.01, 0),
		"size_from": 0.0, "size_to": 2.8, "size_ease": 0.5, "ramp_lo": 0.45, "ramp_hi": 0.9, "brightness": 0.8, "fade_in": 0.05, "fade_out": 0.35,
		"spin_speed": 0.6, "random_spin": false}))
	ls.append(L(Crystals, {"start": 0.08, "life": t + 0.02 - 0.08, "count": 8, "center": at, "radius": 1.2, "radius_jitter": 0.05, "height": 0.7,
		"height_jitter": 0.2, "thickness": 0.22, "lean_deg": 20.0, "grow": 0.18, "stagger": 0.02, "shatter_at": 0.98, "charge": 0.2,
		"ramp_lo_c": 0.45, "ramp_hi_c": 0.95}))
	ls.append(L(Sprite, {"textures": ["glow_hard"], "start": 0.1, "life": t - 0.1, "offset": at + Vector3.UP * 1.0, "size_from": 0.2, "size_to": 0.7,
		"size_ease": 0.5, "ramp_lo": 0.55, "ramp_hi": 0.95, "fade_in": 0.3, "fade_out": 0.05, "bob": 0.04}))
	# snap
	flash(t, at + Vector3.UP * 0.9, 2.2)
	hit_flash(t)
	impact(t, at + Vector3.UP * 0.9, 2.3)
	ring(t, at, 3.4, "shock", 0.35)
	ls.append(L(Debris, {"start": t, "life": 0.9, "shape": Debris.Shape.CRYSTAL, "count": 12, "origin": at + Vector3.UP * 0.4, "speed_min": 3.0,
		"speed_max": 6.0, "cone_deg": 75.0, "gravity": 14.0, "bounce": 0.3, "size": 0.14, "size_jitter": 0.4, "color_at": 0.62, "emission": 0.6}))
	ls.append(L(Shape, {"kind": Shape.Kind.PILLAR, "texture": "band", "start": t, "life": 0.35, "offset": at, "radius_from": 0.3, "radius_to": 0.7,
		"width": 0.5, "width_to": 1.8, "pop": 0.2, "uv_scroll": Vector2(0.5, -0.5), "ramp_lo": 0.55, "ramp_hi": 1.0, "brightness": 0.7,
		"fade_out": 0.8, "noise_amount": 0.5}))
	_heal_wave(t, at)
	ls.append(L(Sprite, {"textures": ["rune"], "start": t + 0.1, "life": 0.8, "count": 6, "on_ring": true, "spread": 1.2, "offset": at + Vector3.UP * 0.5,
		"rise": 0.6, "size_from": 0.0, "size_to": 0.4, "pop": 0.6, "copy_delay": 0.04, "ramp_lo": 0.55, "ramp_hi": 1.0, "fade_out": 0.35,
		"random_spin": false}))
	shake(t, 0.08, 0.2)
	return [t + 1.2, t, at + Vector3.UP * 0.9]


## Donner-Champion (lightning): he raises the weapon, the sky answers with a bolt into him, he
## glows charged, then arcs jump from him to every ally in the radius (the heal) and a crackling
## ring sweeps out.
func _hero_game_heal_storm() -> Array:
	variant = "storm_heal"
	var at := Vector3(0, 0, 0.2)
	var c := at + Vector3.UP * 1.0
	var t := 0.38
	_marker(0.0, t + 0.02, at, 1.5)
	ls.append(L(Sprite, {"textures": ["darken"], "additive": false, "mode": Sprite.Mode.GROUND, "start": 0.0, "life": t + 0.8, "offset": at,
		"size_from": 1.4, "size_to": 2.4, "size_ease": 0.8, "opacity": 0.4, "fade_in": 0.3, "fade_out": 0.4, "ramp_lo": 0.0, "ramp_hi": 0.1}))
	ls.append(L(Bolt, {"additive": false, "start": t - 0.03, "life": 0.3, "from": Vector3(0.2, 3.5, 0.0), "to": c + Vector3.UP * 0.6, "bolts": 2,
		"segments": 12, "jag": 0.4, "branches": 2, "thickness": 0.36, "refresh": 0.04, "ramp_lo": 0.42, "ramp_hi": 0.9, "fade_out": 0.4}))
	flash(t, c, 2.0)
	hit_flash(t)
	impact(t, c, 2.0)
	light(t, c, 2.0, 3.0, 0.35)
	decal(t, at, 2.0, 1.2)
	# arcs to the allies, one after another
	for i in ALLY_SPOTS.size():
		var p: Vector3 = ALLY_SPOTS[i] + Vector3.UP * 0.8
		var ti := t + 0.08 + 0.07 * i
		ls.append(L(Bolt, {"additive": false, "start": ti, "life": 0.28, "from": c, "to": p, "bolts": 1, "segments": 10, "jag": 0.45,
			"branches": 0, "thickness": 0.2, "refresh": 0.045, "ramp_lo": 0.45, "ramp_hi": 0.95, "fade_out": 0.4}))
		ls.append(L(Sprite, {"textures": ["spikes"], "start": ti, "life": 0.16, "offset": p, "size_from": 0.3, "size_to": 0.8, "pop": 0.35,
			"ramp_lo": 0.5, "ramp_hi": 0.95, "fade_out": 0.4}))
	_heal_wave(t + 0.05, at)
	motif(t + 0.05, c, 5.0, 0.6, 0.8)
	glints(t + 0.2, c, 4.0, 1.2)
	shake(t, 0.12, 0.25)
	return [t + 1.15, t, c]


# ---------------------------------------------------------------------------------------------
# New troop moves (lean: troop budget)

## Tresor-Ritter leap (vault_knight, air 0.65 s, slam 1.8 m): crouch puff, a heavy arc from the
## left, landing marker, then the vault-steel slam: crater, coins and stone chunks, dust ring.
func _hero_game_vault_leap() -> Array:
	variant = "leap"
	var a := Vector3(-2.0, 0, 1.2)
	var at := Vector3(0, 0, 0.2)
	var t0 := 0.12
	var air := 0.65
	var t := t0 + air
	_fb(0.0, ["fb_dust_sty1", "fb_dust_sty2"], 0.45, a + Vector3.UP * 0.3, 1.0, 1.4, {"ramp_lo": 0.15, "ramp_hi": 0.4, "priority": -1})
	ls.append(L(Proj, {"start": t0, "life": air, "from": a + Vector3.UP * 0.6, "to": at + Vector3.UP * 0.5, "arc_height": 1.8, "head_texture": "glow_hard",
		"head_size": 0.35, "trail_len": 14, "trail_width": 0.35, "halo_size": 0.0, "additive": false, "ramp_lo": 0.45, "ramp_hi": 0.9}))
	_marker(t0 + 0.15, air - 0.13, at, 1.8)
	_ground_glow(t0 + 0.15, air - 0.1, at, 0.6, 2.2, 0.35)
	flash(t, at + Vector3.UP * 0.4, 1.9)
	impact(t, at + Vector3.UP * 0.4, 2.0)
	hit_flash(t)
	_dust_ring(t, at, 1.4, 4.2, 0.6)
	ring(t, at, 3.8, "shock", 0.35)
	crack(t, at, 2.8)
	ls.append(L(Debris, {"start": t, "life": 1.0, "shape": Debris.Shape.COIN, "count": 8, "origin": at + Vector3.UP * 0.3, "speed_min": 3.0,
		"speed_max": 5.5, "cone_deg": 55.0, "gravity": 15.0, "bounce": 0.45, "size": 0.14, "color_at": 0.72, "metallic": 0.9, "emission": 0.2}))
	ls.append(L(Debris, {"start": t, "life": 0.9, "shape": 0, "count": 6, "origin": at + Vector3.UP * 0.1, "speed_min": 2.0, "speed_max": 4.5,
		"cone_deg": 50.0, "gravity": 15.0, "bounce": 0.3, "size": 0.11, "color_at": 0.12, "min_tier": 1}))
	shake(t, 0.16, 0.3)
	glints(t + 0.1, at + Vector3.UP * 0.6, 3.0, 1.2)
	return [t + 0.85, t, at + Vector3.UP * 0.5]


## Sparschwein-Moerser shell (coin_mortar, splash 1.2 m): a long high lob from off screen, a
## shadow marker that tightens, then a coin-bank blast: burst, coins spray, scorch.
func _hero_game_piggy_shell() -> Array:
	variant = "mortar"
	var at := Vector3(0, 0, 0.2)
	var fly := 0.7
	var t := fly + 0.05
	ls.append(L(Proj, {"start": 0.05, "life": fly, "from": Vector3(-3.4, 1.5, 1.6), "to": at + Vector3.UP * 0.3, "arc_height": 3.0, "head_texture": "coin",
		"head_size": 0.55, "head_spin": 8.0, "trail_len": 10, "trail_width": 0.25, "halo_size": 0.5, "additive": false, "ramp_lo": 0.45, "ramp_hi": 1.0}))
	_marker(0.25, fly - 0.18, at, 1.4)
	flash(t, at + Vector3.UP * 0.5, 1.8)
	impact(t, at + Vector3.UP * 0.5, 1.8)
	hit_flash(t)
	_fb(t - 0.02, ["fb_burst_sty1", "fb_burst_sty2"], 0.55, at + Vector3.UP * 0.7, 1.7, 2.1, {"size_ease": 6.0})
	ring(t, at, 2.8, "shock", 0.35)
	decal(t, at, 2.0, 1.2, "scorch_soft")
	ls.append(L(Debris, {"start": t, "life": 1.2, "shape": Debris.Shape.COIN, "count": 12, "origin": at + Vector3.UP * 0.3, "speed_min": 3.5,
		"speed_max": 6.5, "cone_deg": 50.0, "gravity": 15.0, "bounce": 0.45, "size": 0.15, "color_at": 0.72, "metallic": 0.9, "emission": 0.25}))
	sparks(t, at + Vector3.UP * 0.5, 12.0, Vector3.UP, 75.0, 7.0)
	shake(t, 0.12, 0.25)
	glints(t + 0.1, at + Vector3.UP * 0.7, 4.0, 1.2)
	return [t + 0.9, t, at + Vector3.UP * 0.6]


## Zinseszins-Drache beam (compound_dragon, +10 % per hit, up to 5x): the beam from the dragon
## above starts thin and pale, every tick it gets thicker and hotter and the hit spark grows;
## at the cap a coin burst pops. Compound interest you can see.
func _hero_game_interest_beam() -> Array:
	variant = "ramp"
	var src := Vector3(-1.3, 2.4, -0.4)
	var ticks := 6
	var dt := 0.2
	for i in ticks:
		var k := float(i) / float(ticks - 1)
		var ti := 0.1 + dt * i
		ls.append(L(Bolt, {"additive": false, "start": ti, "life": dt + 0.03, "from": src, "to": HIT, "bolts": 1, "segments": 8,
			"jag": 0.08 + 0.1 * k, "branches": 0, "thickness": 0.08 + 0.28 * k, "refresh": 0.05, "ramp_lo": 0.45 + 0.1 * k,
			"ramp_hi": 0.8 + 0.2 * k, "brightness": 0.7 + 0.4 * k, "fade_out": 0.1}))
		ls.append(L(Sprite, {"textures": ["spikes"], "start": ti, "life": 0.14, "offset": HIT, "size_from": 0.3 + 0.4 * k, "size_to": 0.7 + 0.9 * k,
			"pop": 0.35, "ramp_lo": 0.5, "ramp_hi": 1.0, "fade_out": 0.4, "min_tier": 1 if i % 2 == 1 else 0}))
	var t := 0.1 + dt * (ticks - 1)
	ls.append(L(Sprite, {"textures": ["glow_hard"], "start": 0.1, "life": t, "offset": HIT, "size_from": 0.3, "size_to": 1.0, "size_ease": 1.6,
		"ramp_lo": 0.55, "ramp_hi": 1.0, "fade_in": 0.1, "fade_out": 0.1}))
	flash(t, HIT, 1.8)
	impact(t, HIT, 1.8)
	hit_flash(t)
	ls.append(L(Sparks, {"textures": ["coin"], "orient": Sparks.Orient.FACE, "start": t, "life": 1.0, "life_min": 0.7, "count": 10, "origin": HIT,
		"direction": Vector3.UP, "cone_deg": 60.0, "speed_min": 3.0, "speed_max": 5.5, "gravity": 14.0, "drag": 0.3, "size": 0.24, "spin_speed": 5.0,
		"bounce": 0.45, "ramp_lo": 0.5, "ramp_hi": 1.0, "additive": false, "toon": true}))
	decal(t, Vector3(0, 0, 0.35), 1.4, 1.0, "scorch_soft")
	shake(t, 0.08, 0.2)
	glints(t + 0.08, HIT, 4.0, 1.0)
	return [t + 0.9, t, HIT]


## Eis-Prokurist (frost_clerk): three frost shards hit and leave a growing frost rim on the
## target (slow), the fourth freezes it into a short ice block that cracks open.
func _hero_game_frost_clerk() -> Array:
	variant = "chill"
	var src := Vector3(-1.6, 1.0, 1.0)
	var at := Vector3(0, 0, 0.2)
	var fly := 0.18
	var hits := [0.2, 0.4, 0.6, 0.8]
	for i in hits.size():
		var th := float(hits[i])
		var last := i == hits.size() - 1
		ls.append(L(Proj, {"start": th - fly, "life": fly, "from": src, "to": HIT, "arc_height": 0.15, "head_texture": "shard", "head_size": 0.45,
			"trail_len": 8, "trail_width": 0.22, "halo_size": 0.4, "additive": false, "ramp_lo": 0.5, "ramp_hi": 1.0}))
		flash(th, HIT, 0.9 if not last else 1.8)
		ls.append(L(Sprite, {"textures": ["spikes2"], "start": th, "life": 0.16, "offset": HIT, "size_from": 0.4, "size_to": 1.1,
			"pop": 0.35, "ramp_lo": 0.5, "ramp_hi": 1.0, "fade_out": 0.4}))
		if not last:
			decal(th, at, 1.0 + 0.4 * i, 1.4 - 0.25 * i, "frost_decal")
			ls.append(L(Crystals, {"start": th, "life": 0.5, "count": 3 + i, "center": at, "radius": 0.35, "radius_jitter": 0.3, "height": 0.2 + 0.1 * i,
				"height_jitter": 0.4, "thickness": 0.12, "lean_deg": 35.0, "grow": 0.06, "stagger": 0.01, "shatter_at": 1.0, "ramp_lo_c": 0.5,
				"ramp_hi_c": 0.95, "min_tier": 1}))
	var t := float(hits[3])
	var tc := t + 0.45  # freeze (1 s in game, shortened for the capture)
	impact(t, at + Vector3.UP * 0.8, 1.8)
	ls.append(L(Crystals, {"start": t, "life": tc - t, "count": 7, "center": at, "radius": 0.5, "height": 1.4, "thickness": 0.38, "lean_deg": -10.0,
		"grow": 0.08, "stagger": 0.01, "shatter_at": 0.995, "charge": 0.15, "ramp_lo_c": 0.42, "ramp_hi_c": 0.95}))
	ls.append(L(HitFlash, {"start": t, "life": tc - t, "strength": 0.6, "hold": true, "tint_at": 0.62}))
	ring(t, at, 2.6, "shock", 0.35)
	shake(t, 0.08, 0.2)
	glints(t + 0.2, at + Vector3.UP * 1.0, 3.0, 0.8, 0.45, 0.2)
	flash(tc, at + Vector3.UP * 0.8, 1.5)
	ls.append(L(Debris, {"start": tc, "life": 0.8, "shape": Debris.Shape.CRYSTAL, "count": 10, "origin": at + Vector3.UP * 0.5, "speed_min": 2.0,
		"speed_max": 5.0, "cone_deg": 70.0, "gravity": 15.0, "bounce": 0.3, "size": 0.15, "size_jitter": 0.4, "color_at": 0.72, "emission": 0.5}))
	return [tc + 0.7, t, at + Vector3.UP * 0.9]


## Sparschwein-Reiter river jump (piggy_rider, air 0.55 s, buildings only): water splash at the
## take-off, a hop over the river, a skidding dust landing and a head-on ram with coins knocked loose.
func _hero_game_piggy_jump() -> Array:
	variant = "river_jump"
	var a := Vector3(-2.0, 0, 1.0)
	var land := Vector3(-0.6, 0, 0.6)
	var t0 := 0.1
	var air := 0.55
	var tl := t0 + air
	var t := tl + 0.22
	ls.append(L(Sparks, {"textures": ["drop"], "orient": Sparks.Orient.STREAK, "start": t0, "life": 0.6, "life_min": 0.4, "count": 14, "origin": a + Vector3.UP * 0.1,
		"direction": Vector3.UP, "cone_deg": 50.0, "speed_min": 2.5, "speed_max": 5.0, "gravity": 14.0, "drag": 0.5, "size": 0.12, "stretch": 1.8,
		"ramp_lo": 0.6, "ramp_hi": 1.0}))
	ring(t0, a, 1.6, "ring", 0.4)
	ls.append(L(Proj, {"start": t0, "life": air, "from": a + Vector3.UP * 0.5, "to": land + Vector3.UP * 0.5, "arc_height": 1.3, "head_texture": "glow_hard",
		"head_size": 0.3, "trail_len": 14, "trail_width": 0.45, "halo_size": 0.4, "additive": false, "ramp_lo": 0.5, "ramp_hi": 0.95}))
	_fb(tl, ["fb_dust_sty1", "fb_dust_sty2"], 0.5, land + Vector3.UP * 0.3, 1.0, 1.5, {"ramp_lo": 0.15, "ramp_hi": 0.4, "priority": -1})
	shake(tl, 0.06, 0.15)
	# ram
	flash(t, HIT, 1.6)
	impact(t, HIT, 1.9)
	hit_flash(t)
	ls.append(L(Sprite, {"textures": ["impact1"], "start": t, "life": 0.22, "offset": HIT, "size_from": 0.8, "size_to": 1.8, "size_ease": 3.0,
		"ramp_lo": 0.5, "ramp_hi": 1.0, "fade_out": 0.6, "random_spin": false}))
	ls.append(L(Debris, {"start": t, "life": 1.0, "shape": Debris.Shape.COIN, "count": 9, "origin": HIT, "speed_min": 2.5, "speed_max": 5.0,
		"cone_deg": 60.0, "gravity": 15.0, "bounce": 0.45, "size": 0.14, "color_at": 0.72, "metallic": 0.9, "emission": 0.2}))
	sparks(t, HIT, 10.0, Vector3(-1, 0.6, 0.3), 60.0, 6.0)
	shake(t, 0.12, 0.25)
	glints(t + 0.1, HIT, 3.0, 0.9)
	return [t + 0.8, t, HIT]


## Blitz-Kurier dash (dash_courier, 0.35 s, invulnerable, then a double hit): a lightning-fast
## streak with afterimages from the left, a crackle on arrival, then the double-damage strike.
func _hero_game_dash_courier() -> Array:
	variant = "dash"
	st = st.duplicate()
	st["impact"] = ["impact0", "impact1"]  # v18: toon star instead of the white-core shard burst on small electric hits
	var a := Vector3(-2.4, 0.7, 1.3)
	var b := Vector3(-0.45, 0.7, 0.5)
	var t0 := 0.08
	var dash := 0.35
	var t := t0 + dash + 0.12
	ls.append(L(Proj, {"start": t0, "life": dash, "from": a, "to": b, "arc_height": 0.0, "head_texture": "glow_hard", "head_size": 0.55,
		"trail_len": 18, "trail_width": 0.9, "halo_size": 0.7, "additive": false, "ramp_lo": 0.45, "ramp_hi": 0.88}))
	ls.append(L(Sparks, {"textures": ["spark"], "start": t0, "life": 0.35, "life_min": 0.2, "count": 18, "origin": a, "origin_radius": 0.25,
		"direction": (b - a).normalized(), "cone_deg": 4.0, "speed_min": 6.0, "speed_max": 9.0, "gravity": 0.0, "size": 0.06, "stretch": 10.0,
		"ramp_lo": 0.6, "ramp_hi": 1.0, "delay_jitter": dash}))
	_fb(t0, ["fb_dust_sty1", "fb_dust_sty2"], 0.4, Vector3(a.x, 0.25, a.z), 0.8, 1.2, {"ramp_lo": 0.15, "ramp_hi": 0.4, "priority": -1})
	ls.append(L(Bolt, {"additive": false, "start": t0 + dash, "life": 0.18, "from": b + Vector3(-0.3, 0.4, 0), "to": b + Vector3(0.2, -0.5, 0.1),
		"bolts": 1, "segments": 6, "jag": 0.6, "branches": 1, "thickness": 0.08, "refresh": 0.04, "ramp_lo": 0.55, "ramp_hi": 1.0}))
	# double-damage strike
	flash(t, HIT, 0.7)
	impact(t, HIT, 1.8)
	hit_flash(t)
	ls.append(L(Sprite, {"textures": ["impact1"], "start": t, "life": 0.2, "offset": HIT, "size_from": 0.6, "size_to": 1.3, "pop": 0.3,
		"ramp_lo": 0.42, "ramp_hi": 0.78, "fade_out": 0.5}))
	sparks(t, HIT, 10.0, Vector3(1, 0.3, 0), 70.0, 7.0)
	ring(t, Vector3(0, 0, 0.35), 2.0, "shock", 0.3)
	decal(t, Vector3(0, 0, 0.35), 1.3, 0.9)
	shake(t, 0.12, 0.2)
	motif(t + 0.03, HIT, 6.0, 0.6, 0.8)
	return [t + 0.75, t, HIT]


## Tresor-Wachen shield (shield_guards, 190 shield points): two hits glance off a hex shield in
## front of the guard, the third breaks it into shards.
func _hero_game_shield_break() -> Array:
	variant = "shield"
	var c := Vector3(0, 0.85, 0.75)
	var hits := [0.2, 0.5, 0.82]
	ls.append(L(Shape, {"kind": Shape.Kind.DOME, "texture": "hex", "start": 0.0, "life": float(hits[2]), "offset": Vector3(0, 0, 0.25),
		"radius_from": 0.8, "radius_to": 0.8, "pop": 0.3, "width": 1.25, "width_to": 1.25, "fresnel": 0.9, "uv_scroll": Vector2(0.05, 0.1),
		"ramp_lo": 0.45, "ramp_hi": 1.0, "brightness": 0.6, "fade_in": 0.15, "fade_out": 0.02, "noise_amount": 0.3}))
	for i in 2:
		var th := float(hits[i])
		flash(th, c, 1.1)
		ls.append(L(Sprite, {"textures": ["hex"], "start": th, "life": 0.2, "offset": c, "size_from": 0.5, "size_to": 1.1, "pop": 0.4,
			"ramp_lo": 0.55, "ramp_hi": 1.0, "fade_out": 0.6, "random_spin": false}))
		sparks(th, c, 6.0, Vector3(0, 0.4, 1), 70.0, 4.5)
		shake(th, 0.04, 0.1)
	var t := float(hits[2])
	flash(t, c, 2.0)
	impact(t, c, 1.8)
	hit_flash(t)
	ls.append(L(Sparks, {"textures": ["shard"], "orient": Sparks.Orient.FACE, "start": t, "life": 0.7, "life_min": 0.45, "count": 16,
		"origin": c, "origin_radius": 0.5, "direction": Vector3(0, 0.6, 1), "cone_deg": 70.0, "speed_min": 2.5, "speed_max": 5.5, "gravity": 11.0,
		"drag": 0.8, "size": 0.32, "size_jitter": 0.4, "spin_speed": 9.0, "ramp_lo": 0.55, "ramp_hi": 1.0, "shrink": 0.6}))
	ring(t, Vector3(0, 0, 0.5), 2.2, "shock", 0.3)
	shake(t, 0.1, 0.2)
	glints(t + 0.05, c, 3.0, 0.9)
	return [t + 0.8, t, c]


## Spardosen-Ballon pop (piggy_balloon, splash 1.2 m, drops 3 Mini-Cubes): the balloon swells and
## wobbles over the building, bursts into a coin shower and three little poofs where the Mini-Cubes land.
func _hero_game_balloon_pop() -> Array:
	variant = "pop"
	var top := Vector3(0, 2.1, 0.2)
	var at := Vector3(0, 0, 0.2)
	var t := 0.4
	ls.append(L(Sprite, {"textures": ["glow_hard"], "start": 0.0, "life": t, "offset": top, "size_from": 0.4, "size_to": 1.1, "size_ease": 0.5,
		"ramp_lo": 0.5, "ramp_hi": 0.95, "fade_in": 0.2, "fade_out": 0.05, "bob": 0.08}))
	_marker(0.05, t - 0.03, at, 1.2)
	flash(t, top, 2.0)
	impact(t, top, 1.9)
	hit_flash(t)
	_fb(t - 0.02, ["fb_pop_sty1", "fb_pop_sty2"], 0.4, top, 1.6, 2.0, {"size_ease": 6.0, "ramp_lo": 0.32})
	ls.append(L(Sparks, {"textures": ["coin"], "orient": Sparks.Orient.FACE, "start": t, "life": 1.1, "life_min": 0.7, "count": 16, "origin": top,
		"direction": Vector3.UP, "cone_deg": 80.0, "speed_min": 2.0, "speed_max": 4.5, "gravity": 13.0, "drag": 0.3, "size": 0.26, "spin_speed": 5.0,
		"bounce": 0.45, "ramp_lo": 0.5, "ramp_hi": 1.0, "additive": false, "toon": true}))
	ring(t + 0.05, at, 2.6, "shock", 0.35)
	decal(t + 0.1, at, 1.6, 1.0, "gold_glyph")
	# three Mini-Cubes drop in: small poofs on the ground
	var spots := [Vector3(-0.7, 0, 0.6), Vector3(0.75, 0, 0.5), Vector3(0.05, 0, -0.55)]
	for i in spots.size():
		var p: Vector3 = spots[i]
		var tp := t + 0.32 + 0.06 * i
		_fb(tp, ["fb_puff_sty1", "fb_puff_sty2"], 0.4, p + Vector3.UP * 0.25, 0.6, 0.9, {"ramp_lo": 0.2, "ramp_hi": 0.6})
		ring(tp, p, 1.0, "ring", 0.3)
	shake(t, 0.1, 0.2)
	glints(t + 0.1, top, 4.0, 1.0)
	return [t + 1.1, t, top]


# ---------------------------------------------------------------------------------------------
# v18: the original eight troops, one signature hit each (lean troop budget)

## Mini-Cube (3er-Rudel, 0.72 s): three cubes jab one after another, a small pop each, the last one
## a touch bigger.
func _hero_game_minicube_jabs() -> Array:
	variant = "jabs"
	var offs := [Vector3(-0.3, 0.1, 0), Vector3(0.3, -0.05, 0.05), Vector3(0.0, 0.15, 0.08)]
	var t := 0.0
	for i in 3:
		t = 0.12 + 0.14 * i
		var p: Vector3 = HIT + offs[i]
		var big := 1.0 if i == 2 else 0.7
		flash(t, p, 0.6 * big)
		ls.append(L(Sprite, {"textures": st["impact"], "start": t, "life": 0.16, "offset": p, "size_from": 0.5 * big, "size_to": 1.3 * big,
			"pop": 0.35, "ramp_lo": 0.45, "ramp_hi": 0.85, "fade_out": 0.5}))
		sparks(t, p, 5.0 + 3.0 * i, Vector3(0, 0.4, 1), 70.0, 4.5)
		ls.append(L(HitFlash, {"start": t, "life": 0.08, "strength": 0.5 * big}))
		shake(t, 0.03 + 0.02 * i, 0.1)
	ring(t, Vector3(0, 0, 0.35), 1.6, "shock", 0.28)
	return [t + 0.6, t, HIT]


## Sky-Cube plasma (flying, 3.15 m): a plasma orb drops in from the hovering cube, a tight
## blue-white pop with a ring and a few crackles.
func _hero_game_sky_plasma() -> Array:
	variant = "plasma"
	st = st.duplicate()
	st["impact"] = ["impact0", "impact1"]  # v18: toon star instead of the white-core shard burst on small electric hits
	var src := Vector3(-1.6, 2.5, 0.6)
	var fly := 0.2
	var t := 0.12 + fly
	ls.append(L(Sprite, {"textures": ["glow_hard"], "start": 0.0, "life": 0.14, "offset": src, "size_from": 0.2, "size_to": 0.6, "ramp_lo": 0.55,
		"ramp_hi": 1.0, "fade_in": 0.3, "fade_out": 0.3}))
	ls.append(L(Proj, {"start": 0.12, "life": fly, "from": src, "to": HIT, "arc_height": 0.0, "head_texture": "glow_hard", "head_size": 0.45,
		"trail_len": 10, "trail_width": 0.3, "halo_size": 0.55, "additive": false, "ramp_lo": 0.5, "ramp_hi": 1.0}))
	flash(t, HIT, 0.8)
	impact(t, HIT, 1.4)
	ls.append(L(HitFlash, {"start": t, "life": 0.1, "strength": 0.6}))
	ls.append(L(Sprite, {"textures": ["ring"], "start": t, "life": 0.2, "offset": HIT, "size_from": 0.3, "size_to": 1.4, "size_ease": 3.0,
		"ramp_lo": 0.55, "ramp_hi": 1.0, "fade_out": 0.6, "random_spin": false}))
	ls.append(L(Bolt, {"additive": false, "start": t + 0.02, "life": 0.2, "from": HIT + Vector3(-0.35, 0.3, 0), "to": HIT + Vector3(0.3, -0.45, 0.1),
		"bolts": 1, "segments": 6, "jag": 0.6, "branches": 1, "thickness": 0.07, "refresh": 0.04, "ramp_lo": 0.55, "ramp_hi": 1.0}))
	sparks(t, HIT, 8.0, (HIT - src).normalized(), 60.0, 5.0)
	decal(t, Vector3(0, 0, 0.35), 1.0, 0.8, "scorch_soft")
	shake(t, 0.05, 0.12)
	return [t + 0.65, t, HIT]


## Riesen-Skelett (every 3rd blow 175 % in 1.45 m): two club swings, then an overhead smash with
## a crater, a dust ring and bone-grey chunks.
func _hero_game_skeleton_smash() -> Array:
	variant = "club3"
	var at := Vector3(0, 0, 0.3)
	for i in 2:
		var ti := 0.15 + 0.3 * i
		ls.append(L(Shape, {"kind": Shape.Kind.ARC, "texture": "slash", "additive": false, "start": ti - 0.08, "life": 0.22, "sweep_in": 0.3,
			"radius_from": 1.0, "radius_to": 1.15, "width": 0.3, "taper": 1.0, "arc_deg": 110.0, "yaw_deg": 40.0 if i == 0 else -40.0,
			"tilt_deg": view_tilt, "face_cam": true, "offset": HIT + Vector3(0, 0.1, 0), "sweep": true, "sweep_tail": 0.6, "ramp_lo": 0.45,
			"ramp_hi": 0.9, "fade_out": 0.3}))
		flash(ti, HIT, 0.9)
		ls.append(L(Sprite, {"textures": st["impact"], "start": ti, "life": 0.16, "offset": HIT, "size_from": 0.5, "size_to": 1.2, "pop": 0.35,
			"ramp_lo": 0.45, "ramp_hi": 0.95, "fade_out": 0.5}))
		shake(ti, 0.04, 0.1)
	var t := 0.95
	ls.append(L(Shape, {"kind": Shape.Kind.ARC, "texture": "slash", "additive": false, "start": t - 0.12, "life": 0.26, "sweep_in": 0.4,
		"radius_from": 1.3, "radius_to": 1.4, "width": 0.38, "taper": 1.0, "arc_deg": 150.0, "yaw_deg": 90.0, "tilt_deg": 10.0, "face_cam": true,
		"offset": at + Vector3.UP * 0.9, "sweep": true, "sweep_tail": 0.7, "ramp_lo": 0.45, "ramp_hi": 0.95, "fade_out": 0.3}))
	_ground_glow(t - 0.25, 0.3, at, 0.6, 2.0, 0.35)
	flash(t, at + Vector3.UP * 0.4, 1.8)
	impact(t, at + Vector3.UP * 0.4, 2.0)
	hit_flash(t)
	_dust_ring(t, at, 1.2, 3.6, 0.6)
	ring(t, at, 3.0, "shock", 0.35)
	_stone_crack(t, at, 2.4)
	ls.append(L(Debris, {"start": t, "life": 0.9, "shape": 0, "count": 8, "origin": at + Vector3.UP * 0.1, "speed_min": 2.5, "speed_max": 5.0,
		"cone_deg": 50.0, "gravity": 15.0, "bounce": 0.3, "size": 0.12, "color_at": 0.3}))
	shake(t, 0.14, 0.25)
	return [t + 0.8, t, at + Vector3.UP * 0.5]


## Mega-Cube siege ram (prioritises defences): a short wind-up, then a heavy shoulder ram into the
## building: a big impact star, stone and metal chips, sparks scraping off.
func _hero_game_megacube_ram() -> Array:
	variant = "ram"
	var t := 0.3
	_fb(0.0, ["fb_dust_sty1", "fb_dust_sty2"], 0.4, Vector3(-0.5, 0.25, 1.0), 0.8, 1.2, {"ramp_lo": 0.15, "ramp_hi": 0.4, "priority": -1})
	flash(t, HIT, 1.1)
	impact(t, HIT, 2.0)
	hit_flash(t)
	ls.append(L(Sprite, {"textures": ["impact1"], "start": t, "life": 0.24, "offset": HIT, "size_from": 0.9, "size_to": 1.8, "size_ease": 3.0,
		"ramp_lo": 0.42, "ramp_hi": 0.85, "fade_out": 0.6, "random_spin": false}))
	ls.append(L(Debris, {"start": t, "life": 0.9, "shape": 0, "count": 9, "origin": HIT, "speed_min": 2.5, "speed_max": 5.5, "cone_deg": 60.0,
		"gravity": 15.0, "bounce": 0.3, "size": 0.12, "color_at": 0.15}))
	sparks(t, HIT, 14.0, Vector3(0.3, 0.5, 1), 70.0, 7.0)
	_fb(t, ["fb_dust_sty1", "fb_dust_sty2"], 0.5, Vector3(0, 0.35, 0.5), 1.2, 1.4, {"ramp_lo": 0.15, "ramp_hi": 0.4, "priority": -1})
	shake(t, 0.16, 0.25)
	return [t + 0.85, t, HIT]


## Spark-Schuetzen (duo, 3.8 m, hits air too): two plasma arrows a beat apart, each a thin streak
## and a sharp spark pop.
func _hero_game_archer_duo() -> Array:
	variant = "duo"
	st = st.duplicate()
	st["impact"] = ["impact0", "impact1"]  # v18: toon star instead of the white-core shard burst on small electric hits
	var srcs := [Vector3(-1.8, 1.0, 1.2), Vector3(-1.4, 1.0, 1.7)]
	var fly := 0.16
	var t := 0.0
	for i in 2:
		var ts := 0.08 + 0.16 * i
		t = ts + fly
		var p: Vector3 = HIT + Vector3(0.12 * (i * 2 - 1), 0.08 * i, 0)
		ls.append(L(Proj, {"start": ts, "life": fly, "from": srcs[i], "to": p, "arc_height": 0.2, "head_texture": "glow_hard", "head_size": 0.3,
			"trail_len": 12, "trail_width": 0.18, "halo_size": 0.35, "additive": false, "ramp_lo": 0.5, "ramp_hi": 1.0}))
		flash(t, p, 0.5)
		ls.append(L(Sprite, {"textures": ["impact0"], "start": t, "life": 0.15, "offset": p, "size_from": 0.4, "size_to": 1.0, "pop": 0.35,
			"ramp_lo": 0.45, "ramp_hi": 0.8, "fade_out": 0.4}))
		sparks(t, p, 6.0, (p - srcs[i]).normalized(), 60.0, 5.0)
		ls.append(L(HitFlash, {"start": t, "life": 0.08, "strength": 0.5}))
		shake(t, 0.03, 0.1)
	return [t + 0.6, t, HIT]


## Pyro-Magier fireball (1.2 m splash): built on the fire blast you liked: a lobbed fireball, a
## stylised fire burst, scorch, embers.
func _hero_game_pyro_fireball() -> Array:
	variant = "fireball"
	var src := Vector3(-1.6, 1.3, 1.2)
	var at := Vector3(0, 0, 0.3)
	var fly := 0.3
	var t := 0.1 + fly
	ls.append(L(Sprite, {"textures": ["glow_hard"], "start": 0.0, "life": 0.14, "offset": src, "size_from": 0.2, "size_to": 0.7, "ramp_lo": 0.55,
		"ramp_hi": 1.0, "fade_in": 0.3, "fade_out": 0.3}))
	ls.append(L(Proj, {"start": 0.1, "life": fly, "from": src, "to": at + Vector3.UP * 0.4, "arc_height": 0.9, "head_texture": "glow_hard",
		"head_size": 0.6, "trail_len": 12, "trail_width": 0.45, "halo_size": 0.7, "additive": false, "ramp_lo": 0.5, "ramp_hi": 1.0}))
	flash(t, at + Vector3.UP * 0.5, 1.8)
	impact(t, at + Vector3.UP * 0.5, 1.8)
	hit_flash(t)
	_fb(t - 0.02, ["fb_burst_sty1", "fb_burst_sty2"], 0.55, at + Vector3.UP * 0.7, 1.6, 2.0, {"size_ease": 6.0})
	ring(t, at, 2.8, "shock", 0.35)
	decal(t, at, 2.0, 1.2, "scorch_soft")
	motif(t + 0.04, at + Vector3.UP * 0.4, 8.0, 0.6, 0.9)
	shake(t, 0.1, 0.22)
	return [t + 0.9, t, at + Vector3.UP * 0.6]


## Wirbel-Kaempfer 360 cleave (1.35 m): two fast horizontal whirls around the fighter, hits pop on
## every side, a dust ring kicks out.
func _hero_game_whirl() -> Array:
	variant = "whirl"
	var at := Vector3(0, 0, 0.2)
	var t := 0.32
	for k in 2:
		var tk := 0.08 + 0.2 * k
		ls.append(L(Shape, {"kind": Shape.Kind.ARC, "texture": "slash", "additive": false, "start": tk, "life": 0.26, "sweep_in": 0.55,
			"radius_from": 1.0 + 0.1 * k, "radius_to": 1.3 + 0.1 * k, "width": 0.3, "taper": 1.0, "arc_deg": 330.0, "yaw_deg": 90.0 * k,
			"tilt_deg": 0.0, "face_cam": false, "offset": at + Vector3.UP * (0.6 + 0.12 * k), "sweep": true, "sweep_tail": 0.8, "ramp_lo": 0.45,
			"ramp_hi": 0.95, "fade_out": 0.3}))
	var hits := [Vector3(-1.1, 0.7, 0.3), Vector3(1.1, 0.7, 0.4), Vector3(0.1, 0.7, 1.2)]
	for i in hits.size():
		var p: Vector3 = at + hits[i]
		var th := t + 0.04 * i
		ls.append(L(Sprite, {"textures": st["impact"], "start": th, "life": 0.16, "offset": p, "size_from": 0.4, "size_to": 1.0, "pop": 0.35,
			"ramp_lo": 0.45, "ramp_hi": 0.95, "fade_out": 0.5}))
		sparks(th, p, 5.0, (p - at).normalized(), 50.0, 4.5)
	flash(t, at + Vector3.UP * 0.7, 1.4)
	_dust_ring(t, at, 1.2, 3.4, 0.55)
	hit_flash(t)
	shake(t, 0.08, 0.2)
	return [t + 0.75, t, at + Vector3.UP * 0.7]


## Golem-Koloss stomp on a defence (1950 HP, slow and heavy): a long wind-up shadow, then a
## two-fisted slam: crater, cracks, a heavy dust ring and big rock chunks.
func _hero_game_golem_slam() -> Array:
	variant = "golem"
	var at := Vector3(0, 0, 0.3)
	var t := 0.5
	_marker(0.05, t - 0.03, at, 1.8)
	_ground_glow(0.05, t, at, 0.6, 2.2, 0.3)
	flash(t, at + Vector3.UP * 0.4, 2.0)
	impact(t, at + Vector3.UP * 0.4, 2.3)
	hit_flash(t)
	_dust_ring(t, at, 1.6, 4.4, 0.7)
	_fb(t, ["fb_dust_sty1", "fb_dust_sty2"], 0.6, at + Vector3.UP * 0.35, 2.0, 2.6, {"ramp_lo": 0.15, "ramp_hi": 0.42, "priority": -1})
	ring(t, at, 3.8, "shock", 0.4)
	_stone_crack(t, at, 3.2)
	ls.append(L(Debris, {"start": t, "life": 1.0, "shape": 0, "count": 12, "origin": at + Vector3.UP * 0.1, "speed_min": 3.0, "speed_max": 6.0,
		"cone_deg": 55.0, "gravity": 15.0, "bounce": 0.3, "size": 0.18, "size_jitter": 0.5, "color_at": 0.15}))
	shake(t, 0.22, 0.4)
	return [t + 0.95, t, at + Vector3.UP * 0.5]


## v18: dark stone crack (no coloured glow) for physical slams.
func _stone_crack(t: float, at: Vector3, size: float) -> void:
	ls.append(L(Sprite, {"textures": [_pv("crack")], "spin_deg": rng.randf() * 360.0, "additive": false, "mode": Sprite.Mode.GROUND, "start": t,
		"life": 1.1, "offset": Vector3(at.x, 0.0, at.z), "size_from": size * 0.82, "size_to": size, "size_ease": 8.0, "ramp_lo": 0.0, "ramp_hi": 0.22,
		"fade_in": 0.02, "fade_out": 0.25, "noise_amount": 0.2, "erosion_to": 0.7, "erosion_ease": 0.4, "random_spin": false}))
