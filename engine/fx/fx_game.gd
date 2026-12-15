extends "res://fx/fx_heroes.gd"
## In-game events: the lab's game storyboards cut into the moments the game actually fires (one hit,
## one cast, one landing). Local frame: origin = ground under the target (or under the caster for a
## cast), the attack travels along +X, the hit sits at `hy` above the ground. The snap of each event is
## within the first ~0.1 s, because the game calls them when the hit lands.
## Profile keys read here: h (hit height), r (gameplay radius), k (0..1, beam stack), d (dash length).

var prof := {}
var hy := 0.9
var no_allies := false


func compose(archetype: String, element: String, profile: Dictionary, seed: int) -> Resource:
	prof = profile
	hy = float(profile.get("h", 0.9))
	no_allies = bool(profile.get("no_allies", false))
	return super.compose(archetype, element, profile, seed)


func _ally_heals(t: float, spots: Array, size: float = 0.36) -> void:
	if no_allies:
		return
	super._ally_heals(t, spots, size)


func _hp() -> Vector3:
	return Vector3(0, hy, 0)


# ---------------------------------------------------------------------------------------------
# Heroes

## Goldregen as cast in the game: the full storyboard, allies get their own plus signs.
func _ev_gold_rain() -> Array:
	no_allies = true
	return _hero_game_gold_rain()


## Spark-Paladin heal aura, the wave sized to the gameplay radius.
func _ev_heal_paladin() -> Array:
	no_allies = true
	var info: Array = _hero_game_heal_paladin()
	_resize_waves(float(prof.get("r", 3.8)))
	return info


## Grows every ground wave (ring sprite reaching 5.2) to the real radius.
func _resize_waves(radius: float) -> void:
	for l in ls:
		if l.get_script() == Sprite and l.mode == Sprite.Mode.GROUND and is_equal_approx(l.size_to, 5.2):
			l.size_to = radius * 2.0


## The small caster's boon landing on the big one (the orb itself is the game's projectile). holy = heal, fire = damage,
## lightning = speed.
func _ev_dodo_land() -> Array:
	variant = "boon"
	var at := Vector3.ZERO
	var t := 0.04
	flash(t, at + Vector3.UP * 1.0, 1.8)
	impact(t, at + Vector3.UP * 1.0, 1.6)
	ring(t, at, 3.0, "ring", 0.45)
	ls.append(L(Shape, {"kind": Shape.Kind.PILLAR, "texture": "band", "start": t, "life": 0.8, "offset": at, "radius_from": 0.35, "radius_to": 0.6,
		"width": 0.6, "width_to": 2.2, "pop": 0.25, "uv_scroll": Vector2(0.4, -1.0), "ramp_lo": 0.5, "ramp_hi": 1.0, "brightness": 0.75,
		"fade_out": 0.5, "noise_amount": 0.5}))
	_ground_glow(t, 0.9, at, 1.2, 2.4, 0.45)
	match el:
		"fire":
			_fb(t, ["fb_pop_sty1", "fb_pop_sty2"], 0.5, at + Vector3.UP * 0.4, 0.8, 1.2,
				{"count": 4, "on_ring": true, "spread": 0.7, "copy_delay": 0.05, "min_tier": 1})
			ls.append(L(Sprite, {"textures": ["impact0"], "start": t, "life": 0.25, "offset": at + Vector3.UP * 1.0, "size_from": 1.0, "size_to": 2.0,
				"size_ease": 3.0, "ramp_lo": 0.5, "ramp_hi": 1.0, "fade_out": 0.6, "random_spin": false}))
		"lightning":
			ls.append(L(Bolt, {"additive": false, "start": t, "life": 0.6, "from": at + Vector3(-0.5, 0.2, 0.2), "to": at + Vector3(0.45, 1.6, 0.1),
				"bolts": 2, "segments": 9, "jag": 0.5, "branches": 1, "thickness": 0.12, "refresh": 0.05, "ramp_lo": 0.55, "ramp_hi": 1.0, "fade_out": 0.4}))
			ls.append(L(Sparks, {"textures": ["spark"], "start": t, "life": 0.5, "life_min": 0.3, "count": 14, "origin": at + Vector3.UP * 0.1,
				"origin_radius": 0.6, "direction": Vector3.UP, "cone_deg": 8.0, "speed_min": 5.0, "speed_max": 8.0, "gravity": 0.0, "size": 0.07,
				"stretch": 6.0, "ramp_lo": 0.6, "ramp_hi": 1.0, "delay_jitter": 0.4}))
		_:
			no_allies = false
			_ally_heals(t + 0.05, [at], 0.5)
	motif(t + 0.05, at + Vector3.UP * 0.6, 8.0, 0.9, 0.9)
	glints(t + 0.15, at + Vector3.UP * 1.2, 5.0, 1.2)
	return [t + 1.0, t, at + Vector3.UP * 1.0]


## Plus signs rising from one healed ally (gold rain, heal aura, Dodo's heal).
func _ev_heal_plus() -> Array:
	variant = "plus"
	var t := 0.0
	ls.append(L(Sprite, {"textures": ["plus"], "start": t, "life": 0.75, "count": 2, "spread": 0.25, "offset": Vector3.UP * 0.5,
		"rise": 1.0, "size_from": 0.0, "size_to": 0.36, "pop": 0.7, "copy_delay": 0.08, "ramp_lo": 0.5, "ramp_hi": 0.9, "fade_out": 0.35,
		"random_spin": false}))
	_ground_glow(t, 0.6, Vector3.ZERO, 0.6, 1.3, 0.35)
	return [t + 0.85, t + 0.1, Vector3.UP * 0.6]


## Arkan-Salve cast (Erzmagier-Waechter): the rune circle snaps open under him, a ring of crystals
## bursts out of it and the bolts leave from the staff; no stars or swirls.
func _ev_salvo_cast() -> Array:
	variant = "salvo"
	var at := Vector3.ZERO
	var staff := Vector3(0, 1.15, 0)
	var t := 0.12
	ls.append(L(Sprite, {"textures": ["magic_circle"], "mode": Sprite.Mode.GROUND, "start": 0.0, "life": 0.95, "offset": at + Vector3(0, 0.01, 0),
		"size_from": 0.6, "size_to": 3.2, "size_ease": 4.0, "ramp_lo": 0.45, "ramp_hi": 0.9, "brightness": 0.8, "fade_out": 0.4,
		"spin_speed": 0.8, "random_spin": false}))
	ls.append(L(Crystals, {"start": 0.0, "life": t + 0.02, "count": 7, "center": at, "radius": 1.0, "radius_jitter": 0.05, "height": 0.6,
		"height_jitter": 0.2, "thickness": 0.2, "lean_deg": 20.0, "grow": 0.08, "stagger": 0.01, "shatter_at": 0.95, "charge": 0.2,
		"ramp_lo_c": 0.45, "ramp_hi_c": 0.95}))
	flash(t, staff, 1.8)
	impact(t, staff, 1.5)
	ls.append(L(Debris, {"start": t, "life": 0.8, "shape": Debris.Shape.CRYSTAL, "count": 10, "origin": at + Vector3.UP * 0.4, "speed_min": 3.0,
		"speed_max": 5.5, "cone_deg": 75.0, "gravity": 14.0, "bounce": 0.3, "size": 0.13, "size_jitter": 0.4, "color_at": 0.62, "emission": 0.6,
		"min_tier": 1}))
	ring(t, at, 3.4, "ring", 0.4)
	ls.append(L(Sprite, {"textures": ["rune"], "start": t + 0.05, "life": 0.7, "count": 5, "on_ring": true, "spread": 1.0, "offset": at + Vector3.UP * 0.4,
		"rise": 0.6, "size_from": 0.0, "size_to": 0.36, "pop": 0.6, "copy_delay": 0.04, "ramp_lo": 0.55, "ramp_hi": 1.0, "fade_out": 0.35,
		"random_spin": false, "min_tier": 1}))
	return [t + 0.85, t, staff]


## One arcane bolt landing: a sharp shard star, a small rune ring and a few crystal flecks.
func _ev_salvo_hit() -> Array:
	variant = "salvo_hit"
	var p := _hp()
	var t := 0.0
	flash(t, p, 0.9)
	ls.append(L(Sprite, {"textures": ["spikes", "spikes2"], "start": t, "life": 0.18, "offset": p, "size_from": 0.4, "size_to": 1.2, "pop": 0.35,
		"ramp_lo": 0.5, "ramp_hi": 1.0, "fade_out": 0.4}))
	ls.append(L(Sprite, {"textures": ["ring"], "start": t, "life": 0.22, "offset": p, "size_from": 0.3, "size_to": 1.2, "size_ease": 3.0,
		"ramp_lo": 0.55, "ramp_hi": 1.0, "fade_out": 0.6, "random_spin": false}))
	sparks(t, p, 6.0, Vector3(1, 0.4, 0), 70.0, 4.5)
	return [t + 0.55, t, p]


# ---------------------------------------------------------------------------------------------
# Troop hits (team colours unless the troop has its own element)

## One small melee jab (Mini-Cube, and the plain hits of the ability troops).
func _ev_jab() -> Array:
	variant = "jab"
	var p := _hp()
	var t := 0.0
	flash(t, p, 0.6)
	ls.append(L(Sprite, {"textures": st["impact"], "start": t, "life": 0.16, "offset": p, "size_from": 0.5, "size_to": 1.2,
		"pop": 0.35, "ramp_lo": 0.45, "ramp_hi": 0.85, "fade_out": 0.5}))
	sparks(t, p, 6.0, Vector3(1, 0.4, 0), 70.0, 4.5)
	return [t + 0.5, t, p]


## Sky-Cube plasma orb landing: a tight pop, a ring and one crackle.
func _ev_plasma_hit() -> Array:
	variant = "plasma"
	st = st.duplicate()
	st["impact"] = ["impact0", "impact1"]
	var p := _hp()
	var t := 0.0
	flash(t, p, 0.8)
	impact(t, p, 1.3)
	ls.append(L(Sprite, {"textures": ["ring"], "start": t, "life": 0.2, "offset": p, "size_from": 0.3, "size_to": 1.3, "size_ease": 3.0,
		"ramp_lo": 0.55, "ramp_hi": 1.0, "fade_out": 0.6, "random_spin": false}))
	ls.append(L(Bolt, {"additive": false, "start": t + 0.02, "life": 0.2, "from": p + Vector3(-0.35, 0.3, 0), "to": p + Vector3(0.3, -0.45, 0.1),
		"bolts": 1, "segments": 6, "jag": 0.6, "branches": 1, "thickness": 0.07, "refresh": 0.04, "ramp_lo": 0.55, "ramp_hi": 1.0, "min_tier": 1}))
	sparks(t, p, 7.0, Vector3(1, -0.3, 0), 60.0, 5.0)
	return [t + 0.55, t, p]


## Spark-Schuetzen arrow: a thin spark pop.
func _ev_arrow_hit() -> Array:
	variant = "arrow"
	var p := _hp()
	var t := 0.0
	flash(t, p, 0.5)
	ls.append(L(Sprite, {"textures": ["impact0"], "start": t, "life": 0.15, "offset": p, "size_from": 0.4, "size_to": 1.0, "pop": 0.35,
		"ramp_lo": 0.45, "ramp_hi": 0.8, "fade_out": 0.4}))
	sparks(t, p, 6.0, Vector3(1, 0.2, 0), 60.0, 5.0)
	return [t + 0.5, t, p]


## Riesen-Skelett club swing.
func _ev_club() -> Array:
	variant = "club"
	var p := _hp()
	var t := 0.06
	ls.append(L(Shape, {"kind": Shape.Kind.ARC, "texture": "slash", "additive": false, "start": 0.0, "life": 0.2, "sweep_in": 0.3,
		"radius_from": 1.0, "radius_to": 1.15, "width": 0.3, "taper": 1.0, "arc_deg": 110.0, "yaw_deg": 40.0 if (int(prof.get("seed", 0)) % 2) == 0 else -40.0,
		"tilt_deg": view_tilt, "face_cam": true, "offset": p + Vector3(0, 0.1, 0), "sweep": true, "sweep_tail": 0.6, "ramp_lo": 0.45,
		"ramp_hi": 0.9, "fade_out": 0.3}))
	flash(t, p, 0.9)
	ls.append(L(Sprite, {"textures": st["impact"], "start": t, "life": 0.16, "offset": p, "size_from": 0.5, "size_to": 1.2, "pop": 0.35,
		"ramp_lo": 0.45, "ramp_hi": 0.95, "fade_out": 0.5}))
	return [t + 0.5, t, p]


## Riesen-Skelett every-third-blow smash (175 % in 1.45 m).
func _ev_club_smash() -> Array:
	variant = "smash"
	var at := Vector3.ZERO
	var t := 0.1
	ls.append(L(Shape, {"kind": Shape.Kind.ARC, "texture": "slash", "additive": false, "start": 0.0, "life": 0.22, "sweep_in": 0.4,
		"radius_from": 1.3, "radius_to": 1.4, "width": 0.38, "taper": 1.0, "arc_deg": 150.0, "yaw_deg": 90.0, "tilt_deg": 10.0, "face_cam": true,
		"offset": at + Vector3.UP * 0.9, "sweep": true, "sweep_tail": 0.7, "ramp_lo": 0.45, "ramp_hi": 0.95, "fade_out": 0.3}))
	flash(t, at + Vector3.UP * 0.4, 1.8)
	impact(t, at + Vector3.UP * 0.4, 2.0)
	_dust_ring(t, at, 1.2, 3.6, 0.6)
	ring(t, at, 3.0, "shock", 0.35)
	_stone_crack(t, at, 2.4)
	ls.append(L(Debris, {"start": t, "life": 0.9, "shape": 0, "count": 8, "origin": at + Vector3.UP * 0.1, "speed_min": 2.5, "speed_max": 5.0,
		"cone_deg": 50.0, "gravity": 15.0, "bounce": 0.3, "size": 0.12, "color_at": 0.3, "min_tier": 1}))
	return [t + 0.8, t, at + Vector3.UP * 0.5]


## Mega-Cube ram into a building.
func _ev_ram() -> Array:
	variant = "ram"
	var p := _hp()
	var t := 0.0
	flash(t, p, 1.1)
	impact(t, p, 1.9)
	ls.append(L(Sprite, {"textures": ["impact1"], "start": t, "life": 0.24, "offset": p, "size_from": 0.9, "size_to": 1.7, "size_ease": 3.0,
		"ramp_lo": 0.42, "ramp_hi": 0.85, "fade_out": 0.6, "random_spin": false}))
	ls.append(L(Debris, {"start": t, "life": 0.9, "shape": 0, "count": 8, "origin": p, "speed_min": 2.5, "speed_max": 5.5, "cone_deg": 60.0,
		"gravity": 15.0, "bounce": 0.3, "size": 0.12, "color_at": 0.15, "min_tier": 1}))
	sparks(t, p, 12.0, Vector3(-1, 0.5, 0), 70.0, 7.0)
	_fb(t, ["fb_dust_sty1", "fb_dust_sty2"], 0.5, Vector3(-0.3, 0.35, 0), 1.1, 1.3, {"ramp_lo": 0.15, "ramp_hi": 0.4, "priority": -1, "min_tier": 1})
	return [t + 0.85, t, p]


## Pyro-Magier fireball landing (1.2 m splash).
func _ev_fireball_hit() -> Array:
	variant = "fireball"
	var at := Vector3.ZERO
	var t := 0.02
	flash(t, at + Vector3.UP * 0.5, 1.7)
	impact(t, at + Vector3.UP * 0.5, 1.6)
	_fb(t - 0.02, ["fb_burst_sty1", "fb_burst_sty2"], 0.5, at + Vector3.UP * 0.7, 1.5, 1.9, {"size_ease": 6.0})
	ring(t, at, 2.6, "shock", 0.35)
	decal(t, at, 1.8, 1.2, "scorch_soft")
	motif(t + 0.04, at + Vector3.UP * 0.4, 7.0, 0.6, 0.9)
	return [t + 0.85, t, at + Vector3.UP * 0.6]


## Wirbel-Kaempfer 360 cleave around the fighter (origin = the fighter).
func _ev_whirl() -> Array:
	variant = "whirl"
	var at := Vector3.ZERO
	var t := 0.16
	for k in 2:
		var tk := 0.1 * k
		ls.append(L(Shape, {"kind": Shape.Kind.ARC, "texture": "slash", "additive": false, "start": tk, "life": 0.24, "sweep_in": 0.55,
			"radius_from": 1.0 + 0.1 * k, "radius_to": 1.3 + 0.1 * k, "width": 0.3, "taper": 1.0, "arc_deg": 330.0, "yaw_deg": 90.0 * k,
			"tilt_deg": 0.0, "face_cam": false, "offset": at + Vector3.UP * (0.6 + 0.12 * k), "sweep": true, "sweep_tail": 0.8, "ramp_lo": 0.45,
			"ramp_hi": 0.95, "fade_out": 0.3, "min_tier": k}))
	var hits := [Vector3(-1.1, 0.7, 0.3), Vector3(1.1, 0.7, 0.4), Vector3(0.1, 0.7, 1.2)]
	for i in hits.size():
		var p: Vector3 = at + hits[i]
		var th := t + 0.04 * i
		ls.append(L(Sprite, {"textures": st["impact"], "start": th, "life": 0.16, "offset": p, "size_from": 0.4, "size_to": 1.0, "pop": 0.35,
			"ramp_lo": 0.45, "ramp_hi": 0.95, "fade_out": 0.5, "min_tier": 1 if i > 0 else 0}))
	_dust_ring(t, at, 1.2, 3.2, 0.5)
	return [t + 0.6, t, at + Vector3.UP * 0.7]


## Golem-Koloss two-fisted slam on a defence.
func _ev_golem_slam() -> Array:
	variant = "golem"
	var at := Vector3.ZERO
	var t := 0.04
	flash(t, at + Vector3.UP * 0.4, 2.0)
	impact(t, at + Vector3.UP * 0.4, 2.2)
	_dust_ring(t, at, 1.6, 4.2, 0.7)
	_fb(t, ["fb_dust_sty1", "fb_dust_sty2"], 0.6, at + Vector3.UP * 0.35, 2.0, 2.5, {"ramp_lo": 0.15, "ramp_hi": 0.42, "priority": -1, "min_tier": 1})
	ring(t, at, 3.6, "shock", 0.4)
	_stone_crack(t, at, 3.0)
	ls.append(L(Debris, {"start": t, "life": 1.0, "shape": 0, "count": 10, "origin": at + Vector3.UP * 0.1, "speed_min": 3.0, "speed_max": 6.0,
		"cone_deg": 55.0, "gravity": 15.0, "bounce": 0.3, "size": 0.17, "size_jitter": 0.5, "color_at": 0.15}))
	return [t + 0.95, t, at + Vector3.UP * 0.5]


## Sparschwein-Moerser shell landing: a coin-bank blast.
func _ev_shell_blast() -> Array:
	variant = "shell"
	var at := Vector3.ZERO
	var t := 0.02
	flash(t, at + Vector3.UP * 0.5, 1.8)
	impact(t, at + Vector3.UP * 0.5, 1.7)
	_fb(t - 0.02, ["fb_burst_sty1", "fb_burst_sty2"], 0.55, at + Vector3.UP * 0.7, 1.6, 2.0, {"size_ease": 6.0})
	ring(t, at, 2.6, "shock", 0.35)
	decal(t, at, 1.8, 1.2, "scorch_soft")
	ls.append(L(Debris, {"start": t, "life": 1.1, "shape": Debris.Shape.COIN, "count": 10, "origin": at + Vector3.UP * 0.3, "speed_min": 3.5,
		"speed_max": 6.0, "cone_deg": 50.0, "gravity": 15.0, "bounce": 0.45, "size": 0.15, "color_at": 0.72, "metallic": 0.9, "emission": 0.25}))
	glints(t + 0.1, at + Vector3.UP * 0.7, 3.0, 1.0)
	return [t + 0.9, t, at + Vector3.UP * 0.6]


## Zinseszins-Drache beam tick: the hit spark grows with the interest (k = 0..1); at the cap coins pop.
func _ev_beam_tick() -> Array:
	variant = "tick"
	var k := clampf(float(prof.get("k", 0.0)), 0.0, 1.0)
	var p := _hp()
	var t := 0.0
	ls.append(L(Sprite, {"textures": ["spikes"], "start": t, "life": 0.16, "offset": p, "size_from": 0.3 + 0.4 * k, "size_to": 0.7 + 0.9 * k,
		"pop": 0.35, "ramp_lo": 0.5, "ramp_hi": 1.0, "fade_out": 0.4}))
	ls.append(L(Sprite, {"textures": ["glow_hard"], "start": t, "life": 0.2, "offset": p, "size_from": 0.4 + 0.5 * k, "size_to": 0.2,
		"ramp_lo": 0.55, "ramp_hi": 1.0, "fade_out": 0.5}))
	if k >= 0.99:
		flash(t, p, 1.4)
		ls.append(L(Sparks, {"textures": ["coin"], "orient": Sparks.Orient.FACE, "start": t, "life": 0.9, "life_min": 0.6, "count": 7, "origin": p,
			"direction": Vector3.UP, "cone_deg": 60.0, "speed_min": 3.0, "speed_max": 5.0, "gravity": 14.0, "drag": 0.3, "size": 0.22, "spin_speed": 5.0,
			"bounce": 0.45, "ramp_lo": 0.5, "ramp_hi": 1.0, "additive": false, "toon": true}))
	return [t + (0.9 if k >= 0.99 else 0.3), t, p]


## Tresor-Ritter landing slam (slam radius 1.8 m).
func _ev_leap_land() -> Array:
	variant = "leap"
	var at := Vector3.ZERO
	var t := 0.02
	flash(t, at + Vector3.UP * 0.4, 1.9)
	impact(t, at + Vector3.UP * 0.4, 2.0)
	_dust_ring(t, at, 1.4, 4.0, 0.6)
	ring(t, at, 3.6, "shock", 0.35)
	_stone_crack(t, at, 2.6)
	ls.append(L(Debris, {"start": t, "life": 1.0, "shape": Debris.Shape.COIN, "count": 8, "origin": at + Vector3.UP * 0.3, "speed_min": 3.0,
		"speed_max": 5.5, "cone_deg": 55.0, "gravity": 15.0, "bounce": 0.45, "size": 0.14, "color_at": 0.72, "metallic": 0.9, "emission": 0.2}))
	ls.append(L(Debris, {"start": t, "life": 0.9, "shape": 0, "count": 5, "origin": at + Vector3.UP * 0.1, "speed_min": 2.0, "speed_max": 4.5,
		"cone_deg": 50.0, "gravity": 15.0, "bounce": 0.3, "size": 0.11, "color_at": 0.12, "min_tier": 1}))
	glints(t + 0.1, at + Vector3.UP * 0.6, 3.0, 1.2)
	return [t + 0.85, t, at + Vector3.UP * 0.5]


## Eis-Prokurist shard hit: an ice star and a frost rim on the ground.
func _ev_frost_hit() -> Array:
	variant = "chill"
	var p := _hp()
	var t := 0.0
	flash(t, p, 0.9)
	ls.append(L(Sprite, {"textures": ["spikes2"], "start": t, "life": 0.16, "offset": p, "size_from": 0.4, "size_to": 1.1,
		"pop": 0.35, "ramp_lo": 0.5, "ramp_hi": 1.0, "fade_out": 0.4}))
	decal(t, Vector3.ZERO, 1.2, 1.0, "frost_decal")
	return [t + 1.0, t, p]


## Eis-Prokurist freeze (every 4th shot, 1 s): crystals lock the target in, then crack open.
func _ev_freeze() -> Array:
	variant = "freeze"
	var at := Vector3.ZERO
	var t := 0.0
	var tc := t + float(prof.get("hold", 1.0))
	impact(t, at + Vector3.UP * 0.8, 1.6)
	ls.append(L(Crystals, {"start": t, "life": tc - t, "count": 7, "center": at, "radius": 0.5, "height": 1.4, "thickness": 0.38, "lean_deg": -10.0,
		"grow": 0.08, "stagger": 0.01, "shatter_at": 0.995, "charge": 0.15, "ramp_lo_c": 0.42, "ramp_hi_c": 0.95}))
	ring(t, at, 2.4, "shock", 0.35)
	glints(t + 0.2, at + Vector3.UP * 1.0, 3.0, 0.8, 0.45, 0.2)
	flash(tc, at + Vector3.UP * 0.8, 1.4)
	ls.append(L(Debris, {"start": tc, "life": 0.8, "shape": Debris.Shape.CRYSTAL, "count": 9, "origin": at + Vector3.UP * 0.5, "speed_min": 2.0,
		"speed_max": 5.0, "cone_deg": 70.0, "gravity": 15.0, "bounce": 0.3, "size": 0.15, "size_jitter": 0.4, "color_at": 0.72, "emission": 0.5}))
	return [tc + 0.7, t, at + Vector3.UP * 0.9]


## Sparschwein-Reiter take-off over the river: a water splash.
func _ev_splash() -> Array:
	variant = "splash"
	var t := 0.0
	ls.append(L(Sparks, {"textures": ["drop"], "orient": Sparks.Orient.STREAK, "start": t, "life": 0.6, "life_min": 0.4, "count": 12, "origin": Vector3.UP * 0.1,
		"direction": Vector3.UP, "cone_deg": 50.0, "speed_min": 2.5, "speed_max": 5.0, "gravity": 14.0, "drag": 0.5, "size": 0.12, "stretch": 1.8,
		"ramp_lo": 0.6, "ramp_hi": 1.0}))
	ring(t, Vector3.ZERO, 1.6, "ring", 0.4)
	return [t + 0.7, t + 0.05, Vector3.UP * 0.3]


## A landing after a jump: a dust puff that skids along +X.
func _ev_land_dust() -> Array:
	variant = "land"
	var t := 0.0
	_fb(t, ["fb_dust_sty1", "fb_dust_sty2"], 0.5, Vector3.UP * 0.3, 1.0, 1.4, {"ramp_lo": 0.15, "ramp_hi": 0.4, "priority": -1})
	return [t + 0.55, t, Vector3.UP * 0.3]


## Sparschwein-Reiter ram into a building: impact star and coins knocked loose.
func _ev_piggy_ram() -> Array:
	variant = "piggy_ram"
	var p := _hp()
	var t := 0.0
	flash(t, p, 1.4)
	impact(t, p, 1.7)
	ls.append(L(Sprite, {"textures": ["impact1"], "start": t, "life": 0.22, "offset": p, "size_from": 0.8, "size_to": 1.6, "size_ease": 3.0,
		"ramp_lo": 0.5, "ramp_hi": 1.0, "fade_out": 0.6, "random_spin": false}))
	ls.append(L(Debris, {"start": t, "life": 1.0, "shape": Debris.Shape.COIN, "count": 7, "origin": p, "speed_min": 2.5, "speed_max": 5.0,
		"cone_deg": 60.0, "gravity": 15.0, "bounce": 0.45, "size": 0.14, "color_at": 0.72, "metallic": 0.9, "emission": 0.2}))
	sparks(t, p, 8.0, Vector3(-1, 0.6, 0.3), 60.0, 6.0)
	return [t + 0.8, t, p]


## Blitz-Kurier dash: a lightning streak from -X*d to the origin with afterimage sparks, a crackle on
## arrival. Played at the dash start, it runs as long as the dash (0.35 s).
func _ev_dash() -> Array:
	variant = "dash"
	var d := float(prof.get("d", 4.0))
	var a := Vector3(-d, 0.6, 0)
	var b := Vector3(0, 0.6, 0)
	var dash := float(prof.get("dur", 0.35))
	ls.append(L(Proj, {"start": 0.0, "life": dash, "from": a, "to": b, "arc_height": 0.0, "head_texture": "glow_hard", "head_size": 0.45,
		"trail_len": 16, "trail_width": 0.6, "halo_size": 0.5, "additive": false, "ramp_lo": 0.5, "ramp_hi": 1.0}))
	ls.append(L(Sparks, {"textures": ["spark"], "start": 0.0, "life": 0.35, "life_min": 0.2, "count": 14, "origin": a, "origin_radius": 0.25,
		"direction": Vector3(1, 0, 0), "cone_deg": 4.0, "speed_min": d * 1.5, "speed_max": d * 2.2, "gravity": 0.0, "size": 0.06, "stretch": 10.0,
		"ramp_lo": 0.6, "ramp_hi": 1.0, "delay_jitter": dash, "min_tier": 1}))
	_fb(0.0, ["fb_dust_sty1", "fb_dust_sty2"], 0.4, Vector3(a.x, 0.25, 0), 0.8, 1.2, {"ramp_lo": 0.15, "ramp_hi": 0.4, "priority": -1, "min_tier": 1})
	ls.append(L(Bolt, {"additive": false, "start": dash, "life": 0.18, "from": b + Vector3(-0.3, 0.4, 0), "to": b + Vector3(0.2, -0.5, 0.1),
		"bolts": 1, "segments": 6, "jag": 0.6, "branches": 1, "thickness": 0.08, "refresh": 0.04, "ramp_lo": 0.55, "ramp_hi": 1.0}))
	return [dash + 0.3, dash, b]


## Blitz-Kurier double-damage strike after the dash.
func _ev_dash_hit() -> Array:
	variant = "dash_hit"
	st = st.duplicate()
	st["impact"] = ["impact0", "impact1"]
	var p := _hp()
	var t := 0.0
	flash(t, p, 1.6)
	impact(t, p, 1.9)
	ls.append(L(Sprite, {"textures": ["spikes"], "start": t, "life": 0.2, "offset": p, "size_from": 0.6, "size_to": 1.6, "pop": 0.3,
		"ramp_lo": 0.5, "ramp_hi": 1.0, "fade_out": 0.5}))
	sparks(t, p, 12.0, Vector3(1, 0.3, 0), 70.0, 7.0)
	ring(t, Vector3.ZERO, 1.8, "shock", 0.3)
	return [t + 0.7, t, p]


## Tresor-Wachen shield breaks: hex shards burst outward.
func _ev_shield_break() -> Array:
	variant = "shield"
	var c := Vector3(0, 0.85, 0)
	var t := 0.0
	flash(t, c, 1.8)
	impact(t, c, 1.6)
	ls.append(L(Sprite, {"textures": ["hex"], "start": t, "life": 0.25, "offset": c, "size_from": 0.8, "size_to": 1.6, "pop": 0.4,
		"ramp_lo": 0.55, "ramp_hi": 1.0, "fade_out": 0.6, "random_spin": false}))
	ls.append(L(Sparks, {"textures": ["shard"], "orient": Sparks.Orient.FACE, "start": t, "life": 0.7, "life_min": 0.45, "count": 14,
		"origin": c, "origin_radius": 0.5, "direction": Vector3.UP, "cone_deg": 80.0, "speed_min": 2.5, "speed_max": 5.0, "gravity": 11.0,
		"drag": 0.8, "size": 0.3, "size_jitter": 0.4, "spin_speed": 9.0, "ramp_lo": 0.55, "ramp_hi": 1.0, "shrink": 0.6}))
	ring(t, Vector3.ZERO, 2.0, "shock", 0.3)
	glints(t + 0.05, c, 3.0, 0.9)
	return [t + 0.8, t, c]


## Spardosen-Ballon bursts over its building: coin shower and three poofs where the Mini-Cubes land.
func _ev_balloon_pop() -> Array:
	variant = "pop"
	var top := Vector3(0, float(prof.get("top", 2.1)), 0)
	var at := Vector3.ZERO
	var t := 0.02
	flash(t, top, 1.9)
	impact(t, top, 1.8)
	_fb(t - 0.02, ["fb_pop_sty1", "fb_pop_sty2"], 0.45, top, 1.5, 1.9, {"size_ease": 6.0})
	ls.append(L(Sparks, {"textures": ["coin"], "orient": Sparks.Orient.FACE, "start": t, "life": 1.0, "life_min": 0.7, "count": 14, "origin": top,
		"direction": Vector3.UP, "cone_deg": 80.0, "speed_min": 2.0, "speed_max": 4.5, "gravity": 13.0, "drag": 0.3, "size": 0.26, "spin_speed": 5.0,
		"bounce": 0.45, "ramp_lo": 0.5, "ramp_hi": 1.0, "additive": false, "toon": true}))
	ring(t + 0.05, at, 2.6, "shock", 0.35)
	var spots := [Vector3(-0.7, 0, 0.6), Vector3(0.75, 0, 0.5), Vector3(0.05, 0, -0.55)]
	for i in spots.size():
		var p: Vector3 = spots[i]
		var tp := t + 0.32 + 0.06 * i
		_fb(tp, ["fb_puff_sty1", "fb_puff_sty2"], 0.4, p + Vector3.UP * 0.25, 0.6, 0.9, {"ramp_lo": 0.2, "ramp_hi": 0.6, "min_tier": 1})
	glints(t + 0.1, top, 3.0, 1.0)
	return [t + 1.05, t, top]
