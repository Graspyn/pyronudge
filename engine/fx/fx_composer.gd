extends RefCounted
## FX Composer: builds a recipe from   archetype  x  element  x  character profile  x  seed.
##
##   archetype  what happens (melee_hit, heavy_slam, projectile, aoe_blast, ...), i.e. the timing and
##              the shape hierarchy: anticipation -> impact (1-2 frames) -> recovery.
##   element    the look: palette, motif textures, smoke, decal, debris, secondary particles.
##   profile    who does it: weight (0 light, 1 medium, 2 heavy), power (0..4, rarity / level),
##              weapon (blade, blunt, claw, magic, ranged), size. Light = fast and thin, heavy = slow,
##              big, debris and shake. Power adds detail layers and size, never just brightness.
##   seed       variation: slash angles, motif picks, counts, timing jitter, sub-variants.
##
## Quality rules baked in (from the research): the main read happens in the first ~25% of the
## effect; one primary shape, secondary support, tertiary detail; additive only for small hot parts,
## alpha-blended bodies/smoke for value contrast; hard + soft edges; short tails.

const Crystals := preload("res://fx/layers/fx_crystals.gd")
const Sprite := preload("res://fx/layers/fx_sprite.gd")
const Sparks := preload("res://fx/layers/fx_sparks.gd")
const Debris := preload("res://fx/layers/fx_debris.gd")
const Shape := preload("res://fx/layers/fx_shape.gd")
const Bolt := preload("res://fx/layers/fx_lightning.gd")
const Proj := preload("res://fx/layers/fx_projectile.gd")
const Shake := preload("res://fx/layers/fx_shake.gd")
const Light := preload("res://fx/layers/fx_light.gd")
const HitFlash := preload("res://fx/layers/fx_hitflash.gd")

## Quality switches (v3 detail pass). Turn off to compare with v2.
var hq := true
const Recipe := preload("res://fx/fx_recipe.gd")
const SoundCues := preload("res://fx/fx_sound.gd")

const ARCHETYPES := ["melee_hit", "heavy_slam", "projectile", "aoe_blast", "lightning_strike", "buff_aura",
	"heal_pulse", "level_up", "summon", "death_poof", "coin_burst", "shield_dome", "stun_stars"]

## Element styles. motif = secondary particle kind, decal = ground mark, debris = chunk shape (-1 none),
## smoke = 0..1 how much alpha smoke, fb = big flipbook for blasts, head = projectile head texture.
const STYLE := {
	"fire": {"motif": "embers", "decal": "scorch_soft", "debris": 0, "debris_col": 0.12, "smoke": 1.0, "fb": "fb_burst", "head": "glow_hard", "impact": ["impact0", "impact1", "impact2"]},
	"frost": {"motif": "shards", "decal": "frost_decal", "debris": 1, "debris_col": 0.72, "smoke": 0.35, "fb": "fb_cloud", "head": "shard", "impact": ["spikes2", "spikes"]},
	"toxic": {"motif": "bubbles", "decal": "puddle", "debris": -1, "debris_col": 0.5, "smoke": 0.9, "fb": "fb_cloud", "head": "bubble", "impact": ["impact2", "impact3"]},
	"gold": {"motif": "coins", "decal": "gold_glyph", "debris": 2, "debris_col": 0.72, "smoke": 0.2, "fb": "fb_burst2", "head": "coin", "impact": ["impact0", "impact1"]},
	"arcane": {"motif": "runes", "decal": "magic_circle", "debris": 1, "debris_col": 0.62, "smoke": 0.4, "fb": "fb_burst2", "head": "glow_hard", "impact": ["spikes", "spikes2"]},
	"lightning": {"motif": "zaps", "decal": "burn_zap", "debris": -1, "debris_col": 0.5, "smoke": 0.3, "fb": "fb_burst2", "head": "glint", "impact": ["spikes", "spikes2"]},
	"holy": {"motif": "glows", "decal": "circle_holy", "debris": -1, "debris_col": 0.8, "smoke": 0.1, "fb": "fb_cloud", "head": "glow_hard", "impact": ["impact0", "impact3"]},
	"shadow": {"motif": "wisps", "decal": "crack", "debris": 1, "debris_col": 0.3, "smoke": 1.0, "fb": "fb_swirl", "head": "glow_hard", "impact": ["impact2", "impact3"]},
	"nature": {"motif": "leaves", "decal": "grass_ring", "debris": -1, "debris_col": 0.5, "smoke": 0.3, "fb": "fb_cloud", "head": "leaf", "impact": ["impact1", "impact3"]},
	"sakura": {"motif": "leaves", "decal": "grass_ring", "debris": -1, "debris_col": 0.5, "smoke": 0.2, "fb": "fb_cloud", "head": "leaf", "impact": ["impact1", "impact3"]},  # pink petals (palette sakura)
	"blood": {"motif": "drops", "decal": "puddle", "debris": -1, "debris_col": 0.5, "smoke": 0.3, "fb": "fb_puff", "head": "drop", "impact": ["impact2", "impact0"]},
	"team_blue": {"motif": "glows", "decal": "crack", "debris": 0, "debris_col": 0.15, "smoke": 0.6, "fb": "fb_burst2", "head": "glow_hard", "impact": ["impact0", "impact1", "impact2", "impact3"]},
	"team_red": {"motif": "embers", "decal": "crack", "debris": 0, "debris_col": 0.15, "smoke": 0.6, "fb": "fb_burst", "head": "glow_hard", "impact": ["impact0", "impact1", "impact2", "impact3"]},
}

const HIT := Vector3(0, 0.95, 0.35)  # where a hit lands on the target dummy (front, chest height)

var rng := RandomNumberGenerator.new()
var ls: Array = []
var st: Dictionary
var el := ""
var power := 2
var weight := 1
var weapon := "blade"
var pw := 1.0      # size multiplier from power
var cnt := 1.0     # particle count multiplier from power
var variant := ""


## v19 blend rule (RULES.md, "Blend modes"): alpha blend is the default for every body. A layer that does not say
## `additive` itself becomes additive only when it is a small white-hot highlight: a hot texture AND (small OR nearly white).
const HOT_TEX := ["glow_hard", "glint", "glint_ck", "sparkle", "spark", "spark_ck"]


static func _auto_additive(script: Script, props: Dictionary) -> bool:
	var tex := ""
	if props.has("textures") and props["textures"].size() > 0:
		tex = str(props["textures"][0])
	elif props.has("texture"):
		tex = str(props["texture"])
	elif script.resource_path.ends_with("fx_sparks.gd"):
		tex = "spark"
	var hot := tex in HOT_TEX or tex.ends_with("_glow") or tex.begins_with("fal_flare")
	if not hot:
		return false
	var size := maxf(float(props.get("size_to", 0.0)), maxf(float(props.get("size_from", 0.0)), float(props.get("size", 0.0))))
	return size <= 1.5 or float(props.get("ramp_lo", 0.0)) >= 0.7


static func L(script: Script, props: Dictionary) -> Resource:
	var r: Resource = script.new()
	if not props.has("additive") and "additive" in r:
		r.set("additive", _auto_additive(script, props))
	for k in props:
		var v = props[k]
		if v is Array:
			v = PackedStringArray(v)
		r.set(k, v)
	# A layer that was written for the old additive default and is alpha blended now: "brightness < 1" meant "fainter"
	# there but means "darker and muddy" in alpha, and deep colours that glowed when added look brown. Turn the dimming
	# into opacity and lift the colour range one step.
	if not props.has("additive") and "additive" in r and not r.additive and not script.resource_path.ends_with("fx_lightning.gd"):
		if r.brightness < 1.0:
			r.opacity *= sqrt(r.brightness)
			r.brightness = 1.0
		if r.ramp_lo >= 0.4 and r.ramp_lo < 0.62:
			r.ramp_lo = minf(r.ramp_lo + 0.14, 0.7)
			r.ramp_hi = minf(maxf(r.ramp_hi, 0.92), 1.0)
	return r


## profile: {weight, power, weapon, size}. Returns a recipe whose tags describe what was built.
func compose(archetype: String, element: String, profile: Dictionary, seed: int) -> Resource:
	rng.seed = seed * 7919 + archetype.hash() + element.hash()
	ls = []
	el = element
	st = STYLE.get(element, STYLE["fire"])
	power = int(profile.get("power", 2))
	weight = int(profile.get("weight", 1))
	weapon = str(profile.get("weapon", "blade"))
	pw = 0.85 + 0.06 * power
	cnt = 0.7 + 0.2 * power
	variant = ""
	resid_end = 0.0
	fx_class = _class_of(archetype)
	var info: Array = call("_" + archetype)  # [length, impact, focus]
	var tm: float = [0.85, 1.0, 1.15][weight]
	var r := Recipe.new()
	r.id = "%s__%s__w%d_p%d_%s__%d" % [archetype, element, weight, power, weapon, seed]
	r.length = maxf(float(info[0]), resid_end + 0.05) * tm  # v6: lingering residue extends the effect
	r.impact = float(info[1]) * tm
	r.focus = info[2]
	r.tags = PackedStringArray([archetype, element, "w%d" % weight, "p%d" % power, weapon, variant, "class_" + fx_class])
	_rules(float(info[1]), info[2])
	for l in ls:
		if hq:
			_hq_style(l)
		l.start *= tm
		l.life *= tm
		r.layers.append(l)
	r.cues = SoundCues.cues(r.layers, r.impact, r.length)
	return r


## World direction of the middle of a camera-facing arc (face_cam basis) - used to make arcs cross the target.
const CAM_RIGHT := Vector3(1, 0, 0)  # forge camera: from (0, 4.3, 5.3) towards (0, 0.9, 0)
## v19: the view the effects are built for. Default = the game's fight camera (64 deg down). forge_capture sets the
## old showcase values (57, (0, 0.842, -0.54)) for FX_CAM=beauty.
var view_tilt := 26.0
var view_up := Vector3(0, 0.438, -0.899)
var _cres := {}


## Sidecar of a painted crescent texture (tools/imagegen/prep_crescent.py): start, span, head_at_end, radius_uv.
func _crescent(name: String) -> Dictionary:
	if not _cres.has(name):
		var d = JSON.parse_string(FileAccess.get_file_as_string("res://tex/%s.json" % name))
		_cres[name] = d if d is Dictionary else {"start": 0.0, "span": 1.0, "head_at_end": true, "radius_uv": 0.4}
	return _cres[name]


static func arc_mid(yaw_deg: float, tilt_deg: float) -> Vector3:
	return Basis(Vector3.RIGHT, deg_to_rad(tilt_deg)) * Basis(Vector3.UP, deg_to_rad(yaw_deg)) * Vector3.RIGHT


## v3 detail pass: cel rims on alpha-blended bodies and colour-over-life, applied by texture family.
func _hq_style(l: Resource) -> void:
	if l.additive:
		return
	var tex := ""
	if "textures" in l and l.textures.size() > 0:
		tex = l.textures[0]
	elif "texture" in l:
		tex = l.texture
	if tex.begins_with("puffc"):
		return  # v19 chunky puffs carry their own painted rim and shading
	if tex.begins_with("puff"):
		l.toon = true
		l.outline = 0.32
		l.cool = 0.06
	elif tex in ["slash", "slash_rough", "smear", "slash_thin", "slash_paint", "slash_paint2"]:
		l.toon = true
		l.outline = 0.28
		l.cool = 0.2
	elif tex in ["ring", "ring_broken", "band"]:
		l.toon = true
		l.outline = 0.25
		l.cool = 0.15
	elif tex in ["shard", "leaf", "coin", "star5", "plus", "drop", "bubble"]:
		l.toon = true
		l.outline = 0.2


## v19 effect classes and budgets (RULES.md, "Layer budget per effect class").
var fx_class := "medium"
const CLASS := {"melee_hit": "tick", "coin_burst": "light", "projectile": "light", "death_poof": "light", "stun_stars": "light",
	"ev_jab": "tick", "ev_arrow_hit": "tick", "ev_plasma_hit": "tick", "ev_salvo_hit": "tick", "ev_frost_hit": "tick", "ev_beam_tick": "tick",
	"ev_club": "tick", "ev_heal_plus": "light", "ev_land_dust": "light", "ev_splash": "light", "ev_piggy_ram": "light",
	"hero_game_minicube_jabs": "light", "hero_game_sky_plasma": "light", "hero_game_archer_duo": "light", "hero_game_megacube_ram": "light",
	"hero_game_shield_break": "light", "hero_game_piggy_jump": "light", "hero_game_dash_courier": "light"}
const GLINT_CAP := {"tick": 0, "light": 2, "medium": 3, "heavy": 4, "hero": 6}


func _class_of(archetype: String) -> String:
	if CLASS.has(archetype):
		return CLASS[archetype]
	if archetype.begins_with("hero_game_") or archetype.begins_with("ev_"):
		return "medium"
	if archetype.begins_with("hero"):
		return "hero"
	return CLASS.get(archetype, "medium")


## v19 house rules, applied to every finished layer list (generator AND heroes), so no effect can ship hairlines,
## haze discs, eroding flat smoke or a glint shower again:
##  - rings / shockwaves use the chunky two-tone textures      - glints are fat and capped per class
##  - streak sparks are fat wedges, fewer of them              - smoke is shaded chunky puffs that shrink to die
##  - big soft "glow" ground discs become a crisp filled disc  - coins get the outlined coin, rays the fat fan
func _rules(impact_t: float = 0.0, focus: Vector3 = Vector3.ZERO) -> void:
	if OS.get_environment("FX_RULES") == "0":
		return
	var glints_left: int = GLINT_CAP[fx_class]
	var keep := []
	var anchored := false
	var ground_size := 0.0
	var ground_life := 0.0
	for l in ls:
		var scr: String = (l.get_script() as Script).resource_path.get_file()
		if scr == "fx_sprite.gd":
			var tx: String = l.textures[0] if l.textures.size() > 0 else ""
			if tx in ["ring", "shock", "ring_broken"]:
				l.textures = PackedStringArray([{"ring": "ring_ck", "shock": "shock_ck", "ring_broken": "ring_ck_rough"}[tx]])
				l.ramp_lo = 0.36   # rim = the palette's deep colour, not smoke grey
				l.ramp_hi = 1.0
				l.noise_amount = 0.0
				l.opacity = 0.7 if tx == "shock" else maxf(l.opacity, 0.85)
				l.additive = false
			elif tx in ["glint", "sparkle"]:
				var n: int = mini(l.count, glints_left)
				if n <= 0:
					continue
				glints_left -= n
				l.count = n
				l.textures = PackedStringArray(["glint_ck"])
				l.ramp_lo = minf(l.ramp_lo, 0.55)
				l.additive = false
				l.size_to = minf(l.size_to, 0.42)
				l.spin_speed = minf(l.spin_speed, 1.0)
			elif l.mode == Sprite.Mode.GROUND and ("circle" in tx or "glyph" in tx):
				# v20 cast circles: light lines on a dark disc (reads on meadow, stone AND gold), not thin additive lines
				l.additive = false
				l.opacity = 1.0
				l.brightness = 1.0
				l.ramp_lo = 0.6
				l.ramp_hi = 1.0
				l.erosion_to = minf(l.erosion_to, 0.5)
				keep.append(L(Sprite, {"textures": ["darken"], "additive": false, "mode": Sprite.Mode.GROUND, "start": l.start, "life": l.life,
					"offset": l.offset - Vector3(0, 0.006, 0), "size_from": l.size_from * 1.2, "size_to": l.size_to * 1.2, "pop": l.pop,
					"size_ease": l.size_ease, "ramp_lo": 0.0, "ramp_hi": 1.0, "opacity": 0.85, "fade_in": 0.08, "fade_out": maxf(l.fade_out, 0.3),
					"priority": -2, "random_spin": false}))
				anchored = true
			elif tx == "rays":
				l.textures = PackedStringArray(["rays_ck"])
				l.additive = false
				l.brightness = 1.0
				l.ramp_lo = 0.6
				l.ramp_hi = 1.0
				l.size_to *= 0.8
			elif tx == "glow" and not l.additive and l.opacity <= 0.5 and l.mode == Sprite.Mode.GROUND and maxf(l.size_from, l.size_to) > 1.4:
				l.textures = PackedStringArray(["disc_ck"])
				l.opacity = 0.75
				l.ramp_lo = 0.3   # v20: deep-to-mid fill, so the hot lines and motes on top of it keep their contrast
				l.ramp_hi = 0.7
			elif tx.begins_with("puff") and not tx.begins_with("puffc"):
				l.erosion_from = 0.0
				l.erosion_to = 0.0
				l.noise_amount = 0.0
				l.shrink_at = 0.4
				l.fade_out = 0.06
				if l.mode == Sprite.Mode.BILLBOARD:
					l.textures = PackedStringArray(["puffc0", "puffc1", "puffc2", "puffc3"])
					l.ramp_lo = l.ramp_lo * 0.15
					l.ramp_hi = minf(l.ramp_hi * 0.9, 0.33)
					l.size_from *= 1.25   # the chunky puff fills its quad less than the old blob
					l.size_to *= 1.25
					l.count = mini(l.count, 6)
					l.spin_speed = minf(l.spin_speed, 0.4)
		elif scr == "fx_sparks.gd":
			var tx: String = l.textures[0] if l.textures.size() > 0 else ""
			if tx == "spark" and l.orient == Sparks.Orient.STREAK:
				l.textures = PackedStringArray(["spark_ck"])
				l.size = maxf(l.size * 2.6, 0.2)
				l.stretch = minf(l.stretch, 2.4)
				l.ramp_lo = minf(l.ramp_lo, 0.3)
				if l.count > 6:
					l.count = maxi(6, int(ceil(l.count * 0.5)))
			elif tx == "coin":
				l.textures = PackedStringArray(["coin_ck"])
				l.ramp_lo = 0.0
				l.ramp_hi = 1.0
				l.additive = false
			elif tx in ["glint", "sparkle"]:
				l.textures = PackedStringArray(["glint_ck"])
				l.size = maxf(l.size * 1.6, 0.2)
				l.count = mini(l.count, maxi(3, glints_left + 3))
		elif scr == "fx_light.gd" and fx_class != "hero":
			continue  # dynamic lights are for hero effects only: on bright ground they only add a pale halo, and they cost
		elif scr == "fx_lightning.gd":
			l.branches = mini(l.branches, 2)
			l.bolts = mini(l.bolts, 1)
		if scr == "fx_sprite.gd" and l.mode == Sprite.Mode.GROUND:
			var tx0: String = l.textures[0] if l.textures.size() > 0 else ""
			if tx0.begins_with("darken") or (l.priority <= -2 and l.ramp_hi <= 0.1):
				anchored = true
			elif l.count == 1:
				ground_size = maxf(ground_size, maxf(l.size_from, l.size_to))
				ground_life = maxf(ground_life, l.start + l.life - impact_t)
		if fx_class in ["tick", "light"] and scr == "fx_sprite.gd" and l.textures.size() > 0 and (l.textures[0].begins_with("impact") or l.textures[0].begins_with("spikes")):
			l.size_to = maxf(l.size_to, 1.9 if fx_class == "tick" else 1.7)  # a hit star smaller than the unit it hits does not read on a phone
		if fx_class in ["tick", "light"] and scr == "fx_lightning.gd":
			l.thickness = maxf(l.thickness, 0.14)
		if fx_class in ["tick", "light"] and "on_top" in l:
			if scr == "fx_sparks.gd" or (scr == "fx_sprite.gd" and l.mode == Sprite.Mode.BILLBOARD):
				l.on_top = true
		keep.append(l)
	ls = keep
	# v20 dark anchor (a darken gradient): every effect with a ground part gets a soft dark disc under it, so
	# gold on the gold arena and pale colours on bright stone keep their contrast. Ticks stay without (too small, too many).
	if not anchored and ground_size > 1.2 and fx_class != "tick":
		ls.append(L(Sprite, {"textures": ["darken"], "additive": false, "mode": Sprite.Mode.GROUND, "start": impact_t, "life": clampf(ground_life, 0.45, 1.3),
			"offset": Vector3(focus.x, 0.002, focus.z), "size_from": ground_size * 0.8, "size_to": minf(ground_size * 1.1, 4.4), "size_ease": 5.0,
			"ramp_lo": 0.0, "ramp_hi": 1.0, "opacity": 0.75 if el in ["gold", "holy"] else 0.55, "fade_in": 0.04, "fade_out": 0.5, "priority": -2,
			"random_spin": false}))
	_trim()


## v20 layer budget: at no moment may more layers draw than the class allows. Over budget, the least important
## layers that are alive at the busiest moment go first: late glints, glow spots, ground shadows, coals, inner stars.
const BUDGET := {"tick": 5, "light": 8, "medium": 12, "heavy": 14, "hero": 20}


func _expendable(l: Resource) -> int:
	var scr: String = (l.get_script() as Script).resource_path.get_file()
	var tx := ""
	if "textures" in l and l.textures.size() > 0:
		tx = l.textures[0]
	elif "texture" in l:
		tx = str(l.texture)
	if scr == "fx_sprite.gd":
		if tx == "glint_ck" or tx == "pool":
			return 6
		if tx.begins_with("fb_burst") and maxf(l.size_from, l.size_to) <= 0.6:
			return 6  # little lingering flames
		if l.mode == Sprite.Mode.GROUND and l.priority <= -2 and l.ramp_hi <= 0.1 and not tx.begins_with("darken"):
			return 5  # smoke shadow
		if (tx.begins_with("impact") or tx.begins_with("spikes")) and l.ramp_lo >= 0.7:
			return 5  # inner star
		if tx.ends_with("_glow"):
			return 3
		if l.min_tier >= 1 and not tx.begins_with("puff") and not tx.begins_with("darken"):
			return 2
	elif scr == "fx_sparks.gd":
		if tx == "glint_ck":
			return 5
		if tx == "glow_hard" and l.min_tier >= 1:
			return 4  # coals
		if l.min_tier >= 1:
			return 2
	elif scr == "fx_lightning.gd" or scr == "fx_debris.gd":
		if l.min_tier >= 1:
			return 3
	return 0


func _trim() -> void:
	var budget: int = BUDGET[fx_class]
	for _i in 40:
		var drawn := []
		for l in ls:
			var scr: String = (l.get_script() as Script).resource_path.get_file()
			if not scr in ["fx_light.gd", "fx_shake.gd", "fx_hitflash.gd"]:
				drawn.append(l)
		var best_n := 0
		var best := []
		for a in drawn:
			var t: float = a.start + 0.001
			var act := []
			for b in drawn:
				if b.start <= t and t < b.start + b.life + b.tail():
					act.append(b)
			if act.size() > best_n:
				best_n = act.size()
				best = act
		if best_n <= budget:
			return
		var victim: Resource = null
		var vs := 0
		for b in best:
			var e := _expendable(b)
			if e > vs or (e == vs and e > 0 and b.start >= victim.start):
				vs = e
				victim = b
		if victim == null:
			return
		ls.erase(victim)


var resid_end := 0.0


func _n(base: float) -> int:
	return maxi(1, int(round(base * cnt * rng.randf_range(0.8, 1.2))))


func _j(v: float, amount: float = 0.15) -> float:
	return v * rng.randf_range(1.0 - amount, 1.0 + amount)


# ---------------------------------------------------------------------------------------------
# Building blocks. Every block is a small, well-tuned stack; archetypes combine them.

## Hit flash (v19): a white-hot core at full size on the first frame and a solid, saturated colour pop right behind it.
## Both are gone in ~120 ms. No soft halo and no ground haze any more: on bright arenas those only made things milky.
func flash(t: float, at: Vector3, size: float) -> void:
	size = maxf(size, 1.25 if fx_class in ["tick", "light"] else 0.95) * pw
	ls.append(L(Sprite, {"textures": ["glow_hard"], "additive": true, "start": t, "life": 0.09, "offset": at, "size_from": minf(size * 0.36, 0.75), "size_to": minf(size * 0.5, 1.0),
		"size_ease": 5.0, "ramp_lo": 0.8, "ramp_hi": 1.0, "brightness": 1.0, "fade_out": 0.7, "random_spin": false, "priority": 1, "on_top": true}))
	ls.append(L(Sprite, {"textures": ["glow_hard"], "additive": false, "start": t, "life": 0.14, "offset": at, "size_from": size * 0.55, "size_to": size * (0.85 if size < 1.7 else 0.7),
		"size_ease": 5.0, "ramp_lo": 0.6, "ramp_hi": 0.9, "opacity": 0.85 if size < 1.7 else 0.6, "fade_out": 0.6, "random_spin": false,
		"priority": 0 if size < 1.7 else -1}))
	if hq and size >= 1.7:
		light(t, at, 0.9 + 0.25 * weight + 0.1 * power, 1.2 + 0.45 * size)


## v6 aftermath, a common pattern in shipped mobile game effects: a big impact leaves (1) a dark anchor, a ground-darkening
## gradient that lasts seconds (a `darken_gradient`: contrast for bright cores on bright ground, instead of bloom)
## and (2) residue that outlives the spectacle on a 50 ms-grid stagger: coals that land and cool, ground glow spots,
## lingering flames. Low energy, so it never fights the impact for attention.
func aftermath(t: float, at: Vector3, size: float, residue_amt: float = 1.0, anchor_life: float = 2.0) -> void:
	var g := Vector3(at.x, 0.0, at.z)
	ls.append(L(Sprite, {"textures": ["darken"], "additive": false, "mode": Sprite.Mode.GROUND, "start": t, "life": anchor_life, "offset": g + Vector3(0, 0.002, 0),
		"size_from": size * 0.75 * pw, "size_to": size * pw, "size_ease": 6.0, "ramp_lo": 0.0, "ramp_hi": 1.0, "opacity": 0.62 if el != "holy" else 0.35,
		"fade_in": 0.02, "fade_out": 0.5, "priority": -2}))
	resid_end = maxf(resid_end, t + minf(1.4, anchor_life))
	if residue_amt <= 0.0:
		return
	if el in ["fire", "team_red", "gold", "blood"]:  # coals / embers: thrown, land, settle, cool from hot to dark
		ls.append(L(Sparks, {"textures": ["glow_hard"], "orient": Sparks.Orient.FACE, "start": t, "life": 1.6, "life_min": 1.0,
			"count": _n(10.0 * residue_amt), "origin": g + Vector3.UP * 0.35, "origin_radius": size * 0.12, "direction": Vector3.UP,
			"cone_deg": 75.0, "speed_min": 1.8, "speed_max": 4.2, "gravity": 13.0, "drag": 0.8, "bounce": 0.2, "friction": 0.6,
			"size": 0.075, "size_jitter": 0.45, "ramp_lo": 0.5, "ramp_hi": 1.0, "heat_min": 0.65, "heat_max": 1.0, "cool": 0.45,
			"shrink": 0.25, "min_tier": 1}))
		if el in ["fire", "team_red"]:  # lingering little flames at +300 ms (CR Fireball: continuousFire)
			ls.append(L(Sprite, {"textures": ["fb_burst"], "grid": Vector2i(8, 8), "frames": 64, "additive": false, "start": t + 0.25, "life": 0.7,
				"count": _n(2.0 * residue_amt), "spread": size * 0.2, "offset": g + Vector3.UP * 0.12, "rise": 0.35, "size_from": 0.3,
				"size_to": 0.5, "size_jitter": 0.35, "delay_jitter": 0.08, "random_spin": false, "ramp_lo": 0.42, "ramp_hi": 1.0,
				"fade_out": 0.3, "erosion_to": 0.6, "min_tier": 1}))
		resid_end = maxf(resid_end, t + 1.6)
	elif el in ["lightning", "arcane", "holy", "team_blue", "frost", "shadow", "nature", "sakura"]:  # glow spots that pulse out
		ls.append(L(Sprite, {"textures": ["pool"], "additive": false, "mode": Sprite.Mode.GROUND, "start": t + 0.15, "life": 1.2,
			"count": mini(3, _n(3.0 * residue_amt)), "spread": size * 0.32, "offset": g + Vector3(0, 0.008, 0), "size_from": 0.35, "size_to": 0.7,
			"size_jitter": 0.4, "size_ease": 3.0, "copy_delay": 0.05, "ramp_lo": 0.0, "ramp_hi": 1.0, "opacity": 0.6, "fade_out": 0.65,
			"priority": -1, "random_spin": false, "min_tier": 1}))
		resid_end = maxf(resid_end, t + 1.35)


## Coloured light blink on the ground (v19: brief and faint; it used to linger as a milky disc under everything).
func pool(t: float, at: Vector3, size: float, opacity: float = 0.45, life: float = 0.34) -> void:
	if opacity <= 0.02:
		return
	ls.append(L(Sprite, {"textures": ["pool"], "additive": false, "mode": Sprite.Mode.GROUND, "start": t, "life": minf(life, 0.22),
		"offset": Vector3(at.x, 0.012, at.z), "size_from": size * 0.6, "size_to": size, "size_ease": 4.0, "ramp_lo": 0.0, "ramp_hi": 1.0,
		"opacity": opacity * 0.6, "fade_out": 0.8, "random_spin": false, "min_tier": 1}))


## Impact light that lights the ground and the character in the effect's hot colour.
func light(t: float, at: Vector3, energy: float, rng_m: float, life: float = 0.22) -> void:
	ls.append(L(Light, {"min_tier": 2, "start": t, "life": life, "offset": at + Vector3(0, 0.3, 0.4), "energy": energy, "light_range": rng_m, "color_at": 0.72}))


## The struck character flashes white then hit colour for ~4 frames.
func hit_flash(t: float) -> void:
	if hq:
		ls.append(L(HitFlash, {"start": t, "life": 0.13, "strength": 0.8}))


## Cartoon impact star: hard-edged, pops past full size and shrinks back, dies in ~0.2 s.
func impact(t: float, at: Vector3, size: float) -> void:
	size *= pw
	var spiky: bool = str(st["impact"][0]).begins_with("spikes")  # v5 crystal-shard burst: carries its own white core + colour rim
	ls.append(L(Sprite, {"textures": st["impact"], "additive": false, "start": t, "life": _j(0.2, 0.1), "offset": at, "size_from": size * 0.35, "size_to": size,
		"pop": 0.35, "ramp_lo": 0.0 if spiky else 0.44, "ramp_hi": 1.0 if spiky else 0.9, "brightness": 1.0, "fade_out": 0.3, "erosion_from": 0.0,
		"erosion_to": 0.5, "noise_amount": 0.15 if spiky else 0.4, "noise_scale": 1.5, "toon": hq and not spiky, "outline": 0.22,
		"cool": 0.25 if spiky else (0.18 if hq else 0.0)}))
	if power >= 3:  # inner contrasting star, rotated, smaller and hotter
		ls.append(L(Sprite, {"textures": st["impact"], "start": t + 0.02, "life": 0.15, "offset": at + Vector3(0, 0, 0.05), "size_from": size * 0.2,
			"size_to": size * 0.5, "pop": 0.3, "ramp_lo": 0.72, "ramp_hi": 1.0, "brightness": 0.8, "fade_out": 0.5}))


## Streak sparks (hot, fast, gravity). dir = main throw direction.
func sparks(t: float, at: Vector3, n: float, dir: Vector3, cone: float, speed: float, size: float = 0.07) -> void:
	ls.append(L(Sparks, {"start": t, "life": _j(0.55 + 0.1 * weight), "life_min": 0.22, "count": _n(n), "origin": at, "direction": dir,
		"cone_deg": cone, "speed_min": speed * 0.45, "speed_max": speed, "gravity": 11.0, "drag": 2.2, "size": size * pw,
		"stretch": 4.5 + (2.0 if weight == 0 else 0.0), "ramp_lo": 0.55, "ramp_hi": 1.0, "brightness": 1.1, "heat_min": 0.55, "bounce": 0.3}))


## v20 "inner light" for auras, heals and domes: one soft additive pool of the hot colour on the (darkened) ground.
## It is the only big additive thing these effects carry; the dark anchor under it keeps it from washing out.
func inner_light(t: float, at: Vector3, size: float, life: float, strength: float = 0.5) -> void:
	ls.append(L(Sprite, {"textures": ["glow"], "additive": true, "mode": Sprite.Mode.GROUND, "start": t, "life": life, "offset": Vector3(at.x, 0.02, at.z),
		"size_from": size * 0.6, "size_to": size, "size_ease": 4.0, "ramp_lo": 0.6, "ramp_hi": 0.92, "brightness": strength, "fade_in": 0.12,
		"fade_out": 0.5, "random_spin": false}))


## Ground ring / shockwave.
func ring(t: float, at: Vector3, size: float, tex: String = "shock", life: float = 0.4) -> void:
	ls.append(L(Sprite, {"textures": [tex], "additive": false, "mode": Sprite.Mode.GROUND, "start": t, "life": life, "offset": Vector3(at.x, 0.0, at.z),
		"size_from": size * 0.15, "size_to": size * pw, "size_ease": 3.0, "ramp_lo": 0.42, "ramp_hi": 0.8, "brightness": 1.0,
		"opacity": 0.85 if tex != "shock" else 0.6, "fade_out": 0.75, "noise_amount": 0.3, "noise_scale": 2.0}))


## Alpha-blended toon smoke puffs: give value contrast (dark under bright). Erode away, never just fade.
func smoke(t: float, at: Vector3, n: float, spread: float, size: float, outward: float = 0.6, rise: float = 0.4, ring_shape: bool = false) -> void:
	var amt: float = st["smoke"]
	if amt < 0.15:
		return
	ls.append(L(Sprite, {"textures": ["puff0", "puff1", "puff2", "puff3"], "additive": false, "start": t, "life": _j(0.42 + 0.08 * weight),
		"count": _n(n * amt * 0.7), "spread": spread, "on_ring": ring_shape, "offset": at, "outward": outward, "rise": rise,
		"size_from": size * 0.4 * pw, "size_to": size * 0.85 * pw, "size_ease": 3.0, "size_jitter": 0.3, "heat_jitter": 0.06,
		"erosion_from": 0.1, "erosion_to": 1.0, "erosion_ease": 1.6, "noise_amount": 0.9, "noise_scale": 1.4,
		"ramp_lo": 0.24, "ramp_hi": 0.4, "fade_out": 0.1, "copy_delay": 0.012, "spin_speed": 0.8, "min_tier": 1}))
	# v6 Shadow layer (smoke repeated as dark ground sprites): anchors the cloud to the ground
	ls.append(L(Sprite, {"textures": ["puff0", "puff1", "puff2", "puff3"], "additive": false, "mode": Sprite.Mode.GROUND, "start": t, "life": _j(0.6 + 0.12 * weight),
		"count": maxi(1, _n(n * amt * 0.3)), "spread": spread * 0.9, "on_ring": ring_shape, "offset": Vector3(at.x, 0.004, at.z), "outward": outward * 0.5,
		"size_from": size * 0.5 * pw, "size_to": size * 1.0 * pw, "size_ease": 3.0, "size_jitter": 0.3, "erosion_from": 0.1, "erosion_to": 1.0,
		"erosion_ease": 1.4, "noise_amount": 0.8, "noise_scale": 1.4, "ramp_lo": 0.0, "ramp_hi": 0.06, "opacity": 0.26, "fade_out": 0.2,
		"priority": -2, "min_tier": 1}))


## Light dust puffs (small hits): light smoke shades only, gone in ~0.4 s.
func dust(t: float, at: Vector3, n: float, spread: float, size: float) -> void:
	ls.append(L(Sprite, {"textures": ["puff0", "puff1", "puff2", "puff3"], "additive": false, "start": t, "life": 0.4, "count": _n(n),
		"spread": spread, "offset": at, "outward": 0.5, "rise": 0.25, "size_from": size * 0.4, "size_to": size, "size_ease": 3.0,
		"size_jitter": 0.3, "erosion_from": 0.15, "erosion_to": 1.0, "erosion_ease": 1.5, "noise_amount": 0.8, "noise_scale": 1.4,
		"ramp_lo": 0.27, "ramp_hi": 0.36, "fade_out": 0.1, "min_tier": 1}))


## Twinkles that pop on and off around a point, late (tertiary detail, "sparkle").
func glints(t: float, at: Vector3, n: float, spread: float, size: float = 0.5, rise: float = 0.4) -> void:
	ls.append(L(Sprite, {"textures": ["glint"], "start": t, "life": 0.32,
		"count": _n(n), "spread": spread, "offset": at, "rise": rise, "size_from": 0.0, "size_to": size * pw, "pop": 0.6, "size_jitter": 0.35,
		"copy_delay": 0.05, "delay_jitter": 0.06, "ramp_lo": 0.62, "ramp_hi": 1.0, "brightness": 1.0, "fade_out": 0.4, "spin_speed": 2.5,
		"min_tier": 1}))


## v10: painted variants are picked per effect (seeded rng) so ground marks differ between effects; tex/painted.json
## maps a texture name to its painted variants (written by tools/imagegen/paint_pipeline.py).
static var _painted := {}


func _pv(name: String) -> String:
	if OS.get_environment("FX_PAINTED_TEX") == "0":
		return name
	if _painted.is_empty():
		var f := FileAccess.open("res://tex/painted.json", FileAccess.READ)
		if f:
			var d = JSON.parse_string(f.get_as_text())
			if d is Dictionary:
				_painted = d
	var vs = _painted.get(name, [])
	return name if vs.is_empty() else str(vs[rng.randi() % vs.size()])


## Ground magic circle in the element's own style (holy sigil, treasure glyph, arcane circle), one painted variant.
func _circle() -> String:
	return _pv("circle_holy" if el == "holy" else ("gold_glyph" if el == "gold" else "magic_circle"))


func decal(t: float, at: Vector3, size: float, life: float = 1.2, tex: String = "") -> void:
	if tex == "":
		tex = st["decal"]
	if tex == "":
		return
	if tex.begins_with("crack"):
		crack(t, at, size * 1.1, tex, 0.0 if el in ["shadow"] else 0.7)
		return
	var additive := tex in ["magic_circle", "circle_holy", "gold_glyph"]
	var spin := rng.randf() * 360.0
	ls.append(L(Sprite, {"textures": [_pv(tex)], "additive": additive, "spin_deg": spin, "mode": Sprite.Mode.GROUND, "start": t, "life": life,
		"offset": Vector3(at.x, 0.0, at.z), "size_from": size * 0.65 * pw, "size_to": size * 0.8 * pw, "size_ease": 4.0, "opacity": 0.7,
		"ramp_lo": 0.0 if not additive else 0.45, "ramp_hi": 0.75 if not additive else 0.9, "brightness": 1.0 if not additive else 0.7,
		"fade_in": 0.04, "fade_out": 0.3, "noise_amount": 0.35, "noise_scale": 1.3, "erosion_from": 0.0, "erosion_to": 0.85, "random_spin": false,
		"erosion_ease": 0.5}))


## Ground crack (HD, v4): fissures with depth painted from a height field (dark gap, lit/shadowed walls,
## dusty broken edges, crater, rubble chips) + a molten seam glow inside that cools off fast.
## tex "crack" has a crater in the middle (slams, blasts), "crack_line" is a few long fissures (heavy hits).
## Not spun at random: the painted light comes from the far left, like the scene's sun.
func crack(t: float, at: Vector3, size: float, tex: String = "crack", seam: float = 1.0) -> void:
	tex = _pv(tex)
	var spin := rng.randf() * 360.0
	ls.append(L(Sprite, {"textures": [tex], "spin_deg": spin, "additive": false, "mode": Sprite.Mode.GROUND, "start": t, "life": 1.15, "offset": Vector3(at.x, 0.0, at.z),
		"size_from": size * 0.82 * pw, "size_to": size * pw, "size_ease": 8.0, "ramp_lo": 0.0, "ramp_hi": 1.0, "fade_in": 0.02, "fade_out": 0.25,
		"noise_amount": 0.2, "erosion_from": 0.0, "erosion_to": 0.7, "erosion_ease": 0.4, "random_spin": false}))
	if seam > 0.0:
		ls.append(L(Sprite, {"textures": [tex + "_glow"], "spin_deg": spin, "mode": Sprite.Mode.GROUND, "start": t, "life": 0.7, "offset": Vector3(at.x, 0.0, at.z) + Vector3(0, 0.005, 0),
			"size_from": size * 0.82 * pw, "size_to": size * pw, "size_ease": 8.0, "ramp_lo": 0.0, "ramp_hi": 1.0, "brightness": seam,
			"fade_out": 0.8, "cool": 0.3, "random_spin": false, "min_tier": 1}))


func debris(t: float, at: Vector3, n: float, speed: float = 4.5) -> void:
	var shape: int = st["debris"]
	if shape < 0:
		return
	ls.append(L(Debris, {"start": t, "life": 1.0 + 0.2 * weight, "shape": shape, "count": _n(n), "origin": at, "speed_min": speed * 0.5,
		"speed_max": speed, "cone_deg": 50.0, "gravity": 15.0, "bounce": 0.35, "size": 0.12 * pw * (1.0 + 0.25 * weight),
		"color_at": st["debris_col"], "metallic": 0.8 if shape == 2 else 0.0, "emission": 0.6 if shape == 1 else 0.0, "min_tier": 1}))


func shake(t: float, amp: float, life: float = 0.25) -> void:
	ls.append(L(Shake, {"start": t, "life": life, "amplitude": amp * (0.6 + 0.4 * weight) * (0.8 + 0.1 * power)}))


## Element signature particles (secondary). This is what makes fire read as fire, frost as frost ...
func motif(t: float, at: Vector3, n: float, spread: float, up: float = 1.0) -> void:
	match str(st["motif"]):
		"embers":
			ls.append(L(Sparks, {"textures": ["glow_hard"], "orient": Sparks.Orient.FACE, "start": t, "life": 0.75, "life_min": 0.35,
				"count": _n(n), "origin": at, "origin_radius": spread * 0.4, "direction": Vector3.UP, "cone_deg": 50.0,
				"speed_min": 0.8 * up, "speed_max": 2.6 * up, "gravity": -1.6, "drag": 1.5, "size": 0.09, "size_jitter": 0.5,
				"spiral": 2.0, "spiral_radius": 0.25, "ramp_lo": 0.5, "ramp_hi": 0.95, "heat_min": 0.3, "heat_max": 0.8, "delay_jitter": 0.15, "shrink": 1.0}))
			if el == "fire":  # v9 painted motif
				ls.append(L(Sparks, {"textures": ["flame"], "orient": Sparks.Orient.FACE, "start": t + 0.04, "life": 0.7, "life_min": 0.4,
					"count": _n(n * 0.6), "origin": at, "origin_radius": spread * 0.45, "direction": Vector3.UP, "cone_deg": 40.0,
					"speed_min": 1.0 * up, "speed_max": 2.4 * up, "gravity": -2.0, "drag": 2.0, "size": 0.6, "size_jitter": 0.3,
					"ramp_lo": 0.5, "ramp_hi": 1.0, "delay_jitter": 0.1, "shrink": 0.6, "min_tier": 1}))
		"shards":
			ls.append(L(Sparks, {"textures": ["shard"], "orient": Sparks.Orient.FACE, "start": t, "life": 0.8, "life_min": 0.5,
				"count": _n(n), "origin": at, "origin_radius": 0.1, "direction": Vector3.UP, "cone_deg": 75.0,
				"speed_min": 2.5 * up, "speed_max": 5.5 * up, "gravity": 13.0, "drag": 1.2, "size": 0.26, "size_jitter": 0.4,
				"spin_speed": 9.0, "bounce": 0.25, "ramp_lo": 0.5, "ramp_hi": 0.95, "shrink": 0.8}))
			ls.append(L(Sparks, {"textures": ["glint"], "orient": Sparks.Orient.FACE, "start": t + 0.05, "life": 1.0, "life_min": 0.6,
				"count": _n(n * 0.8), "origin": at + Vector3.UP * 0.3, "origin_radius": spread * 0.5, "direction": Vector3.DOWN, "cone_deg": 60.0,
				"speed_min": 0.2, "speed_max": 0.7, "gravity": 0.6, "drag": 0.5, "size": 0.12, "ramp_lo": 0.65, "ramp_hi": 1.0, "min_tier": 1}))
			ls.append(L(Sparks, {"textures": ["snowflake"], "orient": Sparks.Orient.FACE, "start": t + 0.08, "life": 1.1, "life_min": 0.7,
				"count": _n(n * 0.4), "origin": at + Vector3.UP * 0.4, "origin_radius": spread * 0.6, "direction": Vector3.UP, "cone_deg": 70.0,
				"speed_min": 0.8, "speed_max": 2.0, "gravity": 1.0, "drag": 1.5, "size": 0.5, "size_jitter": 0.3, "spin_speed": 2.5,
				"ramp_lo": 0.6, "ramp_hi": 1.0, "delay_jitter": 0.1}))  # v9 painted motif
		"bubbles":
			ls.append(L(Sprite, {"textures": ["bubble"], "start": t, "life": 0.75, "count": _n(n), "spread": spread, "offset": at,
				"rise": 0.9 * up, "size_from": 0.05, "size_to": 0.24, "pop": 0.5, "size_jitter": 0.45, "delay_jitter": 0.2,
				"ramp_lo": 0.45, "ramp_hi": 0.95, "fade_out": 0.15, "bob": 0.06, "random_spin": false}))
			ls.append(L(Sparks, {"textures": ["drop"], "orient": Sparks.Orient.STREAK, "start": t, "life": 0.6, "life_min": 0.35,
				"count": _n(n * 0.6), "origin": at, "direction": Vector3.UP, "cone_deg": 60.0, "speed_min": 2.0, "speed_max": 4.0,
				"gravity": 14.0, "drag": 0.8, "size": 0.12, "stretch": 1.6, "ramp_lo": 0.45, "ramp_hi": 0.9}))
		"coins":
			ls.append(L(Sparks, {"textures": ["coin"], "orient": Sparks.Orient.FACE, "start": t, "life": 1.0, "life_min": 0.7,
				"count": _n(n), "origin": at, "direction": Vector3.UP, "cone_deg": 40.0, "speed_min": 3.5 * up, "speed_max": 6.0 * up,
				"gravity": 16.0, "drag": 0.4, "size": 0.26, "size_jitter": 0.2, "spin_speed": 4.0, "bounce": 0.45, "ramp_lo": 0.5,
				"ramp_hi": 1.0, "shrink": 0.3}))
		"runes":
			ls.append(L(Sprite, {"textures": ["rune"], "start": t, "life": 0.6, "count": _n(n * 0.5), "on_ring": true, "spread": spread,
				"offset": at, "orbit": 2.5, "rise": 0.5 * up, "size_from": 0.0, "size_to": 0.4, "pop": 0.6, "copy_delay": 0.04,
				"ramp_lo": 0.55, "ramp_hi": 1.0, "fade_out": 0.35, "random_spin": false}))
			ls.append(L(Sparks, {"textures": ["sparkle", "glow_hard"], "orient": Sparks.Orient.FACE, "start": t, "life": 0.8, "life_min": 0.4,
				"count": _n(n * 0.7), "origin": at, "origin_radius": spread * 0.3, "direction": Vector3.UP, "cone_deg": 90.0,
				"speed_min": 1.0, "speed_max": 3.0, "gravity": -0.5, "drag": 2.0, "size": 0.14,
				"ramp_lo": 0.6, "ramp_hi": 1.0, "spin_speed": 4.0}))
		"zaps":
			ls.append(L(Bolt, {"additive": false, "start": t, "life": 0.3, "from": at + Vector3(-spread, 0.2, 0), "to": at + Vector3(spread, -0.3, 0.2),
				"bolts": 1, "segments": 7, "jag": 0.5, "branches": 1, "thickness": 0.1, "refresh": 0.04, "ramp_lo": 0.55, "ramp_hi": 1.0}))
			ls.append(L(Bolt, {"additive": false, "start": t + 0.05, "life": 0.25, "from": at + Vector3(0.1, spread, -0.1), "to": at + Vector3(-0.2, -spread * 0.6, 0.3),
				"bolts": 1, "segments": 6, "jag": 0.6, "branches": 1, "thickness": 0.08, "refresh": 0.04, "ramp_lo": 0.55, "ramp_hi": 1.0, "min_tier": 1}))
			sparks(t, at, n * 0.8, Vector3.UP, 120.0, 7.0, 0.05)
		"glows":
			ls.append(L(Sparks, {"textures": ["glow_hard"], "orient": Sparks.Orient.FACE, "start": t, "life": 1.0, "life_min": 0.6,
				"count": _n(n), "origin": at, "origin_radius": spread * 0.5, "direction": Vector3.UP, "cone_deg": 25.0,
				"speed_min": 0.8 * up, "speed_max": 2.2 * up, "gravity": -0.6, "drag": 1.0, "size": 0.12, "size_jitter": 0.5,
				"ramp_lo": 0.6, "ramp_hi": 1.0, "delay_jitter": 0.2}))
			if el == "holy":  # v9 painted motif
				ls.append(L(Sparks, {"textures": ["feather"], "orient": Sparks.Orient.FACE, "start": t + 0.05, "life": 1.2, "life_min": 0.8,
					"count": _n(n * 0.45), "origin": at + Vector3.UP * 0.2, "origin_radius": spread * 0.4, "direction": Vector3.UP, "cone_deg": 75.0,
					"speed_min": 1.4, "speed_max": 3.0, "gravity": 1.2, "drag": 2.6, "size": 0.55, "size_jitter": 0.3, "spin_speed": 2.0,
					"spiral": 1.5, "spiral_radius": 0.25, "ramp_lo": 0.6, "ramp_hi": 1.0}))
		"wisps":
			ls.append(L(Sprite, {"textures": ["fb_swirl"], "grid": Vector2i(8, 8), "frames": 64, "additive": false, "start": t, "life": 0.8,
				"count": _n(n * 0.35), "spread": spread, "offset": at, "rise": 0.9 * up, "size_from": 0.6, "size_to": 1.1, "size_jitter": 0.3,
				"ramp_lo": 0.0, "ramp_hi": 0.75, "fade_out": 0.3, "delay_jitter": 0.12, "min_tier": 1}))
			ls.append(L(Sparks, {"textures": ["shard"], "orient": Sparks.Orient.FACE, "start": t, "life": 0.6, "life_min": 0.35,
				"count": _n(n * 0.6), "origin": at, "direction": Vector3.UP, "cone_deg": 85.0, "speed_min": 2.0, "speed_max": 5.0,
				"gravity": 4.0, "drag": 2.0, "size": 0.18, "spin_speed": 8.0, "ramp_lo": 0.45, "ramp_hi": 0.95}))
		"leaves":
			ls.append(L(Sparks, {"textures": ["leaf"], "orient": Sparks.Orient.FACE, "start": t, "life": 1.1, "life_min": 0.7,
				"count": _n(n), "origin": at, "origin_radius": 0.2, "direction": Vector3.UP, "cone_deg": 80.0,
				"speed_min": 1.5 * up, "speed_max": 4.0 * up, "gravity": 3.0, "drag": 2.5, "size": 0.22, "size_jitter": 0.35,
				"spin_speed": 5.0, "spiral": 2.5, "spiral_radius": 0.3, "ramp_lo": 0.45, "ramp_hi": 0.9}))
		"drops":
			ls.append(L(Sparks, {"textures": ["drop"], "orient": Sparks.Orient.STREAK, "start": t, "life": 0.7, "life_min": 0.4,
				"count": _n(n), "origin": at, "direction": Vector3.UP, "cone_deg": 70.0, "speed_min": 2.5, "speed_max": 5.0,
				"gravity": 15.0, "drag": 0.6, "size": 0.14, "stretch": 1.8, "ramp_lo": 0.42, "ramp_hi": 0.85}))


# ---------------------------------------------------------------------------------------------
# Archetypes. Each returns [length, impact_time, focus] and fills `ls`.

func _melee_hit() -> Array:
	var t := 0.06
	var at := HIT
	var side := -1.0 if rng.randf() < 0.5 else 1.0
	var throw := Vector3(-side * 0.8, 0.5, 0.6).normalized()
	match weapon:
		"blunt":
			variant = "smash"
			impact(t, at, 2.0)
			flash(t, at, 1.1)
			ring(t, at, 2.6, "ring_broken", 0.35)
			debris(t + 0.01, Vector3(at.x, 0.3, at.z), 5.0, 4.0)
			sparks(t, at, 10.0, Vector3.UP, 80.0, 6.0)
			if weight == 2:
				shake(t, 0.1)
			hit_flash(t)
			if weight == 2:
				crack(t, Vector3(at.x, 0, at.z + 0.1), 2.4, "crack_line", 0.8)
				aftermath(t, at, 1.8, 0.0, 0.6)  # melee: short anchor only, no residue (frequent effect, tight budget)
		"claw":
			variant = "claw"
			var yaw := 180.0 + rng.randf_range(30.0, 60.0) * side
			var mid := arc_mid(yaw, view_tilt)
			var perp := Vector3(-mid.y, mid.x, 0).normalized()
			for i in 3:
				var cen := at + Vector3(0, 0, 0.3) - mid * 1.15 * pw * 0.62 + perp * (i - 1) * 0.24
				ls.append(L(Shape, {"kind": Shape.Kind.ARC, "texture": "slash", "additive": false, "start": t * 0.3 + i * 0.03, "life": 0.28,
					"sweep_in": 0.3, "radius_from": 1.1 * pw, "radius_to": 1.25 * pw, "width": 0.28, "taper": 1.0, "arc_deg": 85.0, "yaw_deg": yaw,
					"tilt_deg": view_tilt, "face_cam": true, "offset": cen, "sweep": true, "sweep_tail": 0.6, "ramp_lo": 0.5, "ramp_hi": 0.95,
					"fade_out": 0.3}))
			impact(t + 0.06, at, 1.3)
			flash(t + 0.06, at, 1.0)
			sparks(t + 0.06, at, 10.0, throw, 55.0, 7.0, 0.06)
			hit_flash(t + 0.06)
		"magic":
			variant = "orb"
			flash(t, at, 1.8)
			impact(t, at, 1.6)
			ls.append(L(Sprite, {"textures": ["ring"], "start": t, "life": 0.3, "offset": at, "size_from": 0.2, "size_to": 2.2 * pw, "size_ease": 3.0,
				"ramp_lo": 0.5, "ramp_hi": 0.95, "fade_out": 0.8, "random_spin": false}))
			sparks(t, at, 10.0, Vector3(0, 0.3, 1), 100.0, 6.0)
			hit_flash(t)
		_:
			variant = ["slash_h", "slash_d", "slash_x"][rng.randi() % 3]
			# arc plane faces the camera (tilt ~57 deg for the forge camera); yaw picks the swing direction
			var yaw := (rng.randf_range(-20.0, 20.0) if variant == "slash_h" else rng.randf_range(25.0, 55.0) * side) + 180.0
			var tilt := view_tilt + rng.randf_range(-12.0, 12.0)
			var tex: String = ["slash_paint", "slash_paint2", "slash_rough"][rng.randi() % 3]  # v6b: painted slashes
			var painted := tex.begins_with("slash_paint")
			var n_sl := 2 if variant == "slash_x" else 1
			var rad := 1.0 * pw * (1.0 + 0.12 * weight)
			if OS.get_environment("FX_PAINTED") != "0":  # v7: image-model painted crescents as swept billboards
				var ptex: String = ["p_slash_a", "p_slash_test_01", "fal_slash_1"][rng.randi() % 3]
				var ci := _crescent(ptex)
				var phi_m := (float(ci.start) + 0.5 * float(ci.span) - 0.5) * TAU   # arc middle, as a uv angle
				var r_uv: float = ci.radius_uv
				var psi0 := 270.0 + (rng.randf_range(-20.0, 20.0) if variant == "slash_h" else rng.randf_range(30.0, 60.0) * side)  # arc below its centre: a swing that stays above the ground
				for i in n_sl:
					var psi := deg_to_rad(psi0 if i == 0 else 540.0 - psi0)   # screen angle from sprite centre to the arc middle
					var mir := (side > 0.0) != (i == 1)
					var spin := (psi - PI - phi_m) if mir else (psi + phi_m)
					var sz := rad * 0.85 / r_uv
					var cdir := CAM_RIGHT * cos(psi) + view_up * sin(psi)
					var cen := at + Vector3(0, 0.05, 0.3) - cdir * rad * 0.85 * 0.8
					var t0 := i * 0.07
					var base := {"textures": [ptex], "mode": Sprite.Mode.BILLBOARD, "random_spin": false, "spin_deg": rad_to_deg(spin), "mirror": mir,
						"offset": cen, "sweep": true, "polar": true, "polar_start": ci.start, "polar_span": ci.span, "polar_flip": not ci.head_at_end}
					var body := base.duplicate()
					body.merge({"additive": false, "start": t0, "life": 0.32, "sweep_in": 0.28, "sweep_tail": 0.8, "size_from": sz * 0.94, "size_to": sz * 1.06,
						"size_ease": 2.0, "ramp_lo": 0.0, "ramp_hi": 1.0, "cool": 0.12, "fade_out": 0.15, "erosion_from": 0.0, "erosion_to": 0.5,
						"erosion_ease": 2.0, "noise_amount": 0.2, "noise_scale": 2.0})
					ls.append(L(Sprite, body))
				n_sl = 0
			for i in n_sl:
				var tl := tilt
				var yw := yaw if i == 0 else 360.0 - yaw
				var t0 := i * 0.07
				var cen := at + Vector3(0, 0.05, 0.25) - arc_mid(yw, tl) * rad * 0.62
				# body: opaque crescent in deep..mid colours, sweeps in 4 frames, erodes away
				ls.append(L(Shape, {"kind": Shape.Kind.ARC, "texture": tex, "additive": false, "start": t0, "life": 0.3, "sweep_in": 0.25, "radius_from": rad * 0.92,
					"radius_to": rad * 1.08, "width": 0.5 + 0.08 * weight, "taper": 1.0, "arc_deg": rng.randf_range(150.0, 200.0), "yaw_deg": yw,
					"face_cam": true, "roll_deg": rng.randf_range(-15.0, 15.0), "tilt_deg": tl, "offset": cen, "sweep": true, "sweep_tail": 0.9,
					"ramp_lo": 0.0 if painted else 0.44, "ramp_hi": 1.0 if painted else 0.9, "cool": 0.12 if painted else 0.2,
					"brightness": 1.0, "fade_out": 0.15, "erosion_from": 0.0, "erosion_to": 0.45, "noise_amount": 0.25 if painted else 0.5}))
				if painted:  # v6b layered arcs: a thinner second stroke just outside the first, a frame later
					ls.append(L(Shape, {"kind": Shape.Kind.ARC, "texture": "slash_paint2" if tex == "slash_paint" else "slash_paint", "additive": false,
						"start": t0 + 0.03, "life": 0.26, "sweep_in": 0.25, "radius_from": rad * 1.08, "radius_to": rad * 1.2, "width": 0.24,
						"taper": 1.0, "arc_deg": 130.0, "yaw_deg": yw + 8.0, "face_cam": true, "tilt_deg": tl, "offset": cen + Vector3(0, 0, 0.01),
						"sweep": true, "sweep_tail": 0.7, "ramp_lo": 0.0, "ramp_hi": 1.0, "cool": 0.15, "fade_out": 0.2, "erosion_to": 0.5,
						"noise_amount": 0.3, "min_tier": 1}))
				# hot leading edge, additive, a frame behind
				ls.append(L(Shape, {"kind": Shape.Kind.ARC, "texture": "slash_thin", "start": t0 + 0.01, "life": 0.24, "sweep_in": 0.3,
					"radius_from": rad * 0.98, "radius_to": rad * 1.12, "width": 0.16, "taper": 1.0, "arc_deg": 170.0, "yaw_deg": yw, "tilt_deg": tl,
					"face_cam": true, "offset": cen + Vector3(0, 0, 0.02), "sweep": true, "sweep_tail": 0.5, "ramp_lo": 0.7, "ramp_hi": 1.0, "brightness": 0.9,
					"fade_out": 0.4}))
			if variant == "slash_x":
				t += 0.07
			impact(t, at, 1.6)
			flash(t, at, 1.0)
			sparks(t, at, 12.0, throw, 60.0, 7.5)
			hit_flash(t)
	# v19 tick class: slash + star + core + a handful of fat sparks. Nothing else on a hit that plays all match long;
	# element motifs only from power 3, a dust kick and a shock ring only for heavy characters.
	if power >= 3:
		motif(t + 0.02, at, 4.0, 0.4)
	if weight == 2:
		dust(t + 0.03, at - Vector3(0, 0.2, 0), 2.0, 0.3, 0.7)
		ring(t, at, 2.0, "shock", 0.3)
	return [0.5, t, at]


func _heavy_slam() -> Array:
	var t := 0.3 + 0.05 * weight
	var at := Vector3(0, 0.2, 0.4)
	# anticipation: energy gathers on the ground, shrinking ring
	ls.append(L(Sprite, {"textures": ["ring"], "additive": false, "mode": Sprite.Mode.GROUND, "start": 0.0, "life": t, "offset": at, "size_from": 3.6 * pw, "size_to": 0.8,
		"size_ease": 0.5, "ramp_lo": 0.45, "ramp_hi": 0.85, "brightness": 0.8, "fade_in": 0.5, "fade_out": 0.05}))
	ls.append(L(Sprite, {"textures": ["glow"], "additive": false, "opacity": 0.45, "mode": Sprite.Mode.GROUND, "start": 0.0, "life": t + 0.05, "offset": at, "size_from": 0.8, "size_to": 2.4 * pw,
		"ramp_lo": 0.42, "ramp_hi": 0.7, "brightness": 1.0, "fade_in": 0.7, "fade_out": 0.1}))
	variant = ["crater", "wave", "eruption"][rng.randi() % 3]
	flash(t, at + Vector3.UP * 0.4, 2.6)
	impact(t, at + Vector3.UP * 0.35, 2.8)
	ring(t, at, 4.4, "shock", 0.42)
	ring(t + 0.06, at, 3.4, "ring_broken", 0.4)
	crack(t, at, 3.6)
	aftermath(t, at, 3.0)
	debris(t, at, 10.0, 5.5)
	smoke(t + 0.03, at + Vector3.UP * 0.1, 6.0, 0.8, 1.0, 1.3, 0.25, true)
	sparks(t, at + Vector3.UP * 0.3, 18.0, Vector3.UP, 70.0, 9.0)
	if variant == "wave":
		ls.append(L(Shape, {"kind": Shape.Kind.WAVE, "texture": "band", "additive": false, "start": t, "life": 0.4, "offset": Vector3(at.x, 0, at.z), "radius_from": 0.4,
			"radius_to": 3.2 * pw, "width": 0.9, "width_to": 0.15, "uv_scroll": Vector2(0.4, 0), "ramp_lo": 0.45, "ramp_hi": 0.95,
			"fade_out": 0.7, "noise_amount": 0.6, "erosion_to": 0.5}))
	elif variant == "eruption":
		ls.append(L(Sprite, {"textures": [st["fb"]], "grid": Vector2i(8, 8), "frames": 64, "additive": false, "start": t, "life": 0.65,
			"offset": at + Vector3.UP * 0.8, "size_from": 2.2 * pw, "size_to": 2.8 * pw, "random_spin": false, "ramp_lo": 0.0, "fade_out": 0.35}))
	motif(t + 0.02, at + Vector3.UP * 0.3, 10.0, 0.8, 1.3)
	glints(t + 0.12, at + Vector3.UP * 0.5, 4.0, 1.4)
	shake(t, 0.2, 0.4)
	hit_flash(t)
	return [1.4, t, at + Vector3.UP * 0.4]


func _projectile() -> Array:
	var fly := _j(0.38, 0.1) * (1.15 if weight == 2 else (0.85 if weight == 0 else 1.0))
	var from := Vector3(-3.4, 1.4, 1.6)
	var to := HIT
	variant = ["arc", "straight"][rng.randi() % 2] if weapon != "ranged" else "straight"
	var head: String = st["head"]
	ls.append(L(Proj, {"start": 0.0, "life": fly, "from": from, "to": to, "arc_height": 1.4 if variant == "arc" else 0.15,
		"head_texture": head, "head_size": 0.75 * pw, "trail_len": 14, "trail_width": 0.5 * pw, "trail_texture": "trail_hd",
		"head_spin": 0.0 if head in ["shard", "drop", "leaf"] else 8.0, "additive": false, "halo_size": 1.5 * pw, "halo_additive": false,
		"halo_ramp": Vector2(0.56, 0.7), "halo_opacity": 0.5, "sparkle_size": (1.1 if head in ["glow_hard", "glint"] else 0.7) * pw,
		"ramp_lo": 0.45, "ramp_hi": 0.92, "brightness": 1.0}))
	if float(st["smoke"]) >= 0.6:  # v19: smoky elements leave a chunky puff tail (the optional Proj particle trail)
		ls[-1].puff_rate = 26.0
		ls[-1].puff_life = 0.3
		ls[-1].puff_size = 0.42 * pw
		ls[-1].puff_texture = "puffc1"
		ls[-1].puff_jitter = 0.05
		ls[-1].puff_rise = 0.25
		ls[-1].puff_heat = Vector2(0.34, 0.1)
		ls[-1].puff_additive = false
	var t := fly
	flash(t, to, 1.3)
	impact(t, to, 2.0)
	sparks(t, to, 12.0, (to - from).normalized() + Vector3.UP * 0.6, 65.0, 7.0)
	smoke(t + 0.03, to, 4.0, 0.3, 0.8)
	if power >= 3:
		aftermath(t, to, 1.5, 0.5)
	if power >= 2:
		motif(t, to, 5.0, 0.4)
	hit_flash(t)
	return [fly + 0.6, t, to]


func _aoe_blast() -> Array:
	var t := 0.34 + 0.04 * weight
	var at := Vector3(0, 0.0, 0.3)
	variant = ["meteor", "eruption", "nova"][rng.randi() % 3]
	# anticipation: target marker shrinks in
	ls.append(L(Sprite, {"textures": ["ring"], "additive": false, "mode": Sprite.Mode.GROUND, "start": 0.0, "life": t + 0.04, "offset": at, "size_from": 3.6 * pw,
		"size_to": 1.6 * pw, "size_ease": 0.6, "ramp_lo": 0.45, "ramp_hi": 0.9, "fade_in": 0.3, "fade_out": 0.1}))
	ls.append(L(Sprite, {"textures": ["glow"], "additive": false, "opacity": 0.45, "mode": Sprite.Mode.GROUND, "start": 0.0, "life": t + 0.1, "offset": at, "size_from": 1.0, "size_to": 3.4 * pw,
		"ramp_lo": 0.42, "ramp_hi": 0.7, "brightness": 1.0, "fade_in": 0.6, "fade_out": 0.15}))
	if variant == "meteor":
		ls.append(L(Proj, {"start": 0.0, "life": t, "from": at + Vector3(-1.6, 6.5, -0.8), "to": at + Vector3(0, 0.3, 0), "arc_height": 0.0,
			"head_texture": "glow_hard", "head_size": 1.1 * pw, "trail_len": 10, "trail_width": 0.8 * pw, "trail_texture": "trail_hd",
			"sparkle_size": 1.4 * pw, "ramp_lo": 0.5, "ramp_hi": 1.0}))
	elif variant == "nova":
		ls.append(L(Sprite, {"textures": ["glow_hard"], "start": 0.0, "life": t, "offset": at + Vector3.UP * 0.8, "size_from": 0.2, "size_to": 1.2 * pw,
			"size_ease": 0.6, "ramp_lo": 0.55, "ramp_hi": 1.0, "fade_in": 0.2, "fade_out": 0.0, "random_spin": false}))
		ls.append(L(Sparks, {"textures": ["glow_hard"], "orient": Sparks.Orient.FACE, "start": 0.0, "life": t, "life_min": t * 0.8,
			"count": _n(12.0), "origin": at + Vector3.UP * 0.8, "origin_radius": 0.05, "cone_deg": 180.0, "speed_min": 0.0, "speed_max": 0.0,
			"spiral": 6.0, "spiral_radius": 1.6, "gravity": 0.0, "size": 0.12, "ramp_lo": 0.6, "ramp_hi": 1.0}))
	var c := at + Vector3.UP * 0.9
	flash(t, c, 2.4)
	if el == "frost":  # v5: glowing ice spikes burst out of the ground (reference look) instead of a cloud
		ls.append(L(Crystals, {"start": t, "life": 1.0, "count": 12, "center": at, "radius": 1.0, "radius_jitter": 0.3, "height": 1.2,
			"height_jitter": 0.4, "thickness": 0.34, "lean_deg": 32.0, "grow": 0.09, "stagger": 0.008, "shatter_at": 0.8, "charge": 0.15,
			"ramp_lo_c": 0.45, "ramp_hi_c": 1.0}))
		ls.append(L(Crystals, {"start": t + 0.03, "life": 0.97, "count": 5, "center": at, "radius": 0.25, "radius_jitter": 0.2, "height": 1.9,
			"height_jitter": 0.25, "thickness": 0.42, "lean_deg": 10.0, "grow": 0.1, "stagger": 0.015, "shatter_at": 0.8, "charge": 0.15,
			"ramp_lo_c": 0.45, "ramp_hi_c": 1.0}))
		sparks(t + 0.78, at + Vector3.UP * 0.6, 18.0, Vector3.UP, 80.0, 6.0, 0.06)
	var smoky: bool = float(st["smoke"]) >= 0.5
	ls.append(L(Sprite, {"textures": [st["fb"]], "grid": Vector2i(8, 8), "frames": 64, "additive": false, "start": t - 0.02, "life": 0.62 if smoky else 0.4,
		"offset": at + Vector3.UP * 1.0, "size_from": 2.7 * pw, "size_to": 3.1 * pw, "size_ease": 2.0, "random_spin": false,
		"ramp_lo": 0.0 if smoky else 0.45, "ramp_hi": 1.0, "brightness": 1.0, "fade_out": 0.4, "erosion_to": 0.5, "erosion_ease": 0.5}))
	ring(t, at, 4.6, "shock", 0.42)
	sparks(t, c - Vector3.UP * 0.4, 24.0, Vector3.UP, 80.0, 9.5)
	decal(t, at, 3.4, 1.3)
	aftermath(t, at, 3.2)
	smoke(t + 0.06, at + Vector3.UP * 0.3, 6.0, 1.0, 1.0, 1.1, 0.3, true)
	debris(t, at, 4.0, 5.0)
	motif(t + 0.03, c, 8.0, 1.0, 1.2)
	if power >= 4:
		ls.append(L(Sprite, {"textures": ["rays"], "start": t, "life": 0.3, "offset": c, "size_from": 1.5, "size_to": 3.6 * pw, "size_ease": 3.0,
			"ramp_lo": 0.5, "ramp_hi": 0.95, "brightness": 0.7, "fade_out": 0.7, "min_tier": 1}))
	shake(t, 0.18, 0.4)
	hit_flash(t)
	return [t + 1.15, t, c]


func _lightning_strike() -> Array:
	var t := 0.22
	var at := Vector3(0, 0, 0.3)
	ls.append(L(Sprite, {"textures": ["pool"], "additive": false, "opacity": 0.6, "mode": Sprite.Mode.GROUND, "start": 0.0, "life": t + 0.05, "offset": at, "size_from": 0.6,
		"size_to": 2.4 * pw, "ramp_lo": 0.0, "ramp_hi": 0.9, "brightness": 1.0, "fade_in": 0.8, "fade_out": 0.1}))
	ls.append(L(Sparks, {"textures": ["spark"], "start": 0.0, "life": t, "life_min": t * 0.6, "count": _n(8.0), "origin": at + Vector3.UP * 0.1,
		"origin_radius": 0.6, "cone_deg": 20.0, "speed_min": 1.0, "speed_max": 3.0, "gravity": -2.0, "size": 0.05, "ramp_lo": 0.6, "ramp_hi": 1.0}))
	var strikes := 1 + (1 if power >= 2 else 0) + (1 if power >= 4 else 0)
	for i in strikes:
		ls.append(L(Bolt, {"additive": false, "start": t + i * 0.12, "life": 0.28, "from": at + Vector3(rng.randf_range(-0.8, 0.8), 6.5, rng.randf_range(-0.6, 0.2)),
			"to": at + Vector3(0, 0.05, 0), "bolts": 2, "segments": 16, "jag": 0.45, "branches": 4, "thickness": 0.36 * pw, "halo_opacity": 0.55,
			"refresh": 0.045, "ramp_lo": 0.55, "ramp_hi": 1.0, "brightness": 1.1, "fade_out": 0.5}))
		flash(t + i * 0.12, at + Vector3.UP * 0.4, 2.2 if i == 0 else 1.4)
		pool(t + i * 0.12, at, 3.4, 0.7, 0.6)
	impact(t, at + Vector3.UP * 0.3, 2.0)
	ring(t, at, 3.0, "shock", 0.3)
	sparks(t, at + Vector3.UP * 0.2, 22.0, Vector3.UP, 85.0, 9.0, 0.06)
	decal(t, at, 2.4, 1.0, "scorch_soft")
	aftermath(t, at, 2.4)
	smoke(t + 0.05, at + Vector3.UP * 0.2, 4.0, 0.6, 1.0, 0.9, 0.4, true)
	motif(t, at + Vector3.UP * 0.4, 8.0, 0.6)
	glints(t + 0.06, at + Vector3.UP * 0.6, 4.0, 1.0)
	shake(t, 0.12, 0.3)
	hit_flash(t)
	return [t + 0.95, t, at + Vector3.UP * 0.6]


func _buff_aura() -> Array:
	var at := Vector3(0, 0, 0)
	variant = ["runic", "flame", "swirl"][rng.randi() % 3]
	ls.append(L(Sprite, {"textures": [_circle() if variant == "runic" else "ring"], "mode": Sprite.Mode.GROUND, "start": 0.0, "life": 1.5,
		"offset": at, "size_from": 0.0, "size_to": 2.6 * pw, "pop": 0.4, "ramp_lo": 0.44, "ramp_hi": 0.75, "brightness": 1.0,
		"fade_out": 0.3, "spin_speed": 1.2, "random_spin": false}))
	ls.append(L(Sprite, {"textures": ["glow"], "additive": false, "opacity": 0.45, "mode": Sprite.Mode.GROUND, "start": 0.0, "life": 1.5, "offset": at, "size_from": 1.0, "size_to": 2.6 * pw,
		"ramp_lo": 0.42, "ramp_hi": 0.7, "brightness": 1.0, "fade_in": 0.2, "fade_out": 0.4}))
	ls.append(L(Shape, {"kind": Shape.Kind.PILLAR, "texture": "band_soft", "start": 0.0, "life": 1.4, "radius_from": 0.75 * pw, "radius_to": 0.85 * pw,
		"width": 0.4, "width_to": 1.9 * pw, "uv_scroll": Vector2(0.3, 0), "additive": true, "ramp_lo": 0.5, "ramp_hi": 0.95, "brightness": 0.6,
		"fade_in": 0.15, "fade_out": 0.4, "noise_amount": 0.45}))
	inner_light(0.0, at, 2.2 * pw, 1.45)
	if variant == "swirl" or power >= 3:
		ls.append(L(Shape, {"kind": Shape.Kind.SPIRAL, "texture": "band", "start": 0.05, "life": 1.2, "radius_from": 0.95 * pw, "radius_to": 0.95 * pw,
			"width": 0.3, "width_to": 2.1 * pw, "turns": 2.0, "spin_speed": 4.0, "uv_scroll": Vector2(-0.8, 0), "ramp_lo": 0.55,
			"ramp_hi": 1.0, "fade_in": 0.15, "fade_out": 0.4}))
	if variant == "flame":
		ls.append(L(Sprite, {"textures": ["fb_plume"], "grid": Vector2i(8, 8), "frames": 64, "start": 0.0, "life": 0.7, "count": 6, "on_ring": true,
			"spread": 0.7 * pw, "offset": at + Vector3.UP * 0.4, "rise": 0.6, "size_from": 0.7, "size_to": 1.0, "copy_delay": 0.12,
			"random_spin": false, "ramp_lo": 0.4, "ramp_hi": 1.0, "fade_out": 0.3}))
	motif(0.05, at + Vector3.UP * 0.2, 14.0, 1.4, 0.8)
	ls.append(L(Sprite, {"textures": ["glow_hard"], "start": 0.0, "life": 1.4, "count": _n(5.0), "on_ring": true, "spread": 0.9 * pw,
		"offset": at + Vector3.UP * 0.9, "orbit": 3.0, "bob": 0.2, "size_from": 0.0, "size_to": 0.34, "pop": 0.5, "ramp_lo": 0.6, "ramp_hi": 1.0,
		"fade_out": 0.3}))
	flash(0.0, at + Vector3.UP * 0.9, 1.2)
	glints(0.2, at + Vector3.UP * 1.0, 3.0, 1.0)
	return [1.55, 0.0, at + Vector3.UP * 0.9]


func _heal_pulse() -> Array:
	var at := Vector3(0, 0, 0)
	ring(0.0, at, 3.2, "ring", 0.6)
	ring(0.25, at, 2.6, "ring", 0.55)
	ls.append(L(Sprite, {"textures": ["glow"], "additive": false, "opacity": 0.45, "mode": Sprite.Mode.GROUND, "start": 0.0, "life": 1.1, "offset": at, "size_from": 1.2, "size_to": 2.8 * pw,
		"ramp_lo": 0.42, "ramp_hi": 0.7, "brightness": 1.0, "fade_in": 0.15, "fade_out": 0.5}))
	ls.append(L(Shape, {"kind": Shape.Kind.PILLAR, "texture": "band_soft", "start": 0.0, "life": 0.9, "radius_from": 0.6, "radius_to": 0.9 * pw,
		"width": 0.3, "width_to": 2.2 * pw, "uv_scroll": Vector2(0.2, 0), "additive": true, "ramp_lo": 0.5, "ramp_hi": 0.95, "brightness": 0.6, "fade_in": 0.1,
		"fade_out": 0.5, "noise_amount": 0.35}))
	inner_light(0.0, at, 2.3 * pw, 1.0)
	ls.append(L(Sprite, {"textures": ["plus"], "start": 0.08, "life": 0.85, "count": _n(6.0), "spread": 0.9, "offset": at + Vector3.UP * 0.5,
		"rise": 1.4, "size_from": 0.0, "size_to": 0.56 * pw, "pop": 0.7, "size_jitter": 0.3, "copy_delay": 0.06, "delay_jitter": 0.1,
		"ramp_lo": 0.5, "ramp_hi": 0.95, "fade_out": 0.3, "random_spin": false, "bob": 0.04}))
	motif(0.05, at + Vector3.UP * 0.3, 10.0, 1.0, 0.8)
	glints(0.2, at + Vector3.UP * 1.0, 5.0, 0.9)
	flash(0.0, at + Vector3.UP * 0.8, 1.2)
	return [1.25, 0.0, at + Vector3.UP * 0.8]


func _level_up() -> Array:
	var at := Vector3(0, 0, 0)
	var t := 0.85
	ring(0.0, at, 3.0, "ring", 0.5)
	ring(0.25, at, 3.0, "ring", 0.5)
	ls.append(L(Sprite, {"textures": [_circle()], "mode": Sprite.Mode.GROUND, "start": 0.0, "life": t + 0.3, "offset": at, "size_from": 0.0,
		"size_to": 2.8 * pw, "pop": 0.4, "ramp_lo": 0.45, "ramp_hi": 0.85, "brightness": 0.75, "fade_out": 0.3, "spin_speed": 1.5, "random_spin": false}))
	ls.append(L(Shape, {"kind": Shape.Kind.PILLAR, "texture": "band", "start": 0.05, "life": t + 0.2, "radius_from": 0.8, "radius_to": 1.0 * pw,
		"width": 0.5, "width_to": 3.4 * pw, "uv_scroll": Vector2(0.25, 0), "additive": true, "brightness": 0.7, "ramp_lo": 0.5, "ramp_hi": 0.95, "fade_in": 0.15, "fade_out": 0.4,
		"noise_amount": 0.5, "erosion_to": 0.6}))
	inner_light(0.0, at, 2.2 * pw, t + 0.3)
	ls.append(L(Sparks, {"textures": ["glint", "spark"], "start": 0.1, "life": t, "life_min": t * 0.6, "count": _n(18.0), "origin": at + Vector3.UP * 0.1,
		"direction": Vector3.UP, "cone_deg": 12.0, "speed_min": 2.0, "speed_max": 3.8, "gravity": -0.8, "drag": 0.4, "size": 0.08,
		"stretch": 2.5, "spiral": 3.5, "spiral_radius": 1.1, "delay_jitter": 0.5, "ramp_lo": 0.55, "ramp_hi": 1.0}))
	var top := at + Vector3.UP * 2.2
	flash(t, top, 1.8)
	impact(t, top, 1.8)
	ls.append(L(Sprite, {"textures": ["rays"], "start": t, "life": 0.35, "offset": top, "size_from": 1.0, "size_to": 4.2 * pw, "size_ease": 3.0,
		"ramp_lo": 0.5, "ramp_hi": 0.95, "brightness": 0.7, "fade_out": 0.7, "spin_speed": 0.6}))
	sparks(t, top, 20.0, Vector3.UP, 110.0, 6.5)
	ring(t, at, 3.8, "shock", 0.4)
	motif(t, top, 10.0, 0.8)
	glints(t + 0.05, top, 6.0, 1.4, 0.55, 0.6)
	shake(t, 0.05, 0.2)
	return [t + 0.85, t, top]


func _summon() -> Array:
	var at := Vector3(0, 0, 0.2)
	var t := 0.55
	ls.append(L(Sprite, {"textures": [_circle()], "mode": Sprite.Mode.GROUND, "start": 0.0, "life": t + 0.5, "offset": at, "size_from": 0.0,
		"size_to": 3.0 * pw, "pop": 0.5, "ramp_lo": 0.45, "ramp_hi": 0.85, "brightness": 0.8, "fade_out": 0.35, "spin_speed": -2.0, "random_spin": false}))
	ls.append(L(Shape, {"kind": Shape.Kind.SPIRAL, "texture": "band", "start": 0.1, "life": t, "radius_from": 1.3 * pw, "radius_to": 0.5,
		"width": 0.2, "width_to": 2.0, "turns": 2.5, "spin_speed": 7.0, "uv_scroll": Vector2(-1.0, 0), "ramp_lo": 0.5, "ramp_hi": 1.0,
		"fade_in": 0.2, "fade_out": 0.2}))
	ls.append(L(Shape, {"kind": Shape.Kind.PILLAR, "texture": "band", "start": t - 0.05, "life": 0.3, "additive": false, "radius_from": 0.3, "radius_to": 1.0 * pw,
		"width": 1.8, "width_to": 2.3, "pop": 0.3, "uv_scroll": Vector2(0.5, 0), "ramp_lo": 0.55, "ramp_hi": 1.0, "fade_out": 0.7}))
	flash(t, at + Vector3.UP * 0.9, 2.6)
	smoke(t, at + Vector3.UP * 0.2, 7.0, 0.8, 1.0, 1.2, 0.35, true)
	ring(t, at, 3.8, "shock", 0.4)
	sparks(t, at + Vector3.UP * 0.4, 16.0, Vector3.UP, 75.0, 7.5)
	motif(t, at + Vector3.UP * 0.6, 10.0, 0.8)
	glints(t + 0.08, at + Vector3.UP * 1.0, 5.0, 1.3)
	shake(t, 0.08)
	return [t + 0.9, t, at + Vector3.UP * 0.9]


func _death_poof() -> Array:
	var at := Vector3(0, 0.7, 0.1)
	var t := 0.04
	flash(t, at, 1.7)
	# v19: one fat cartoon cloud. Five shaded puffs pop to full size in 3 frames, drift apart a little and shrink away;
	# a dark blob on the ground under them; a few team-coloured motes jump out. No stars, no swirls, no glints.
	ls.append(L(Sprite, {"textures": ["puffc0", "puffc1", "puffc2", "puffc3"], "additive": false, "start": t, "life": 0.55, "count": 5, "spread": 0.3,
		"offset": at, "outward": 0.45, "rise": 0.3, "size_from": 0.7, "size_to": 1.35 * pw, "size_ease": 6.0, "size_jitter": 0.2,
		"shrink_at": 0.35, "ramp_lo": 0.15, "ramp_hi": 0.37, "brightness": 1.15, "fade_out": 0.05, "copy_delay": 0.012, "spin_speed": 0.3}))
	ls.append(L(Sprite, {"textures": ["puffc0", "puffc2"], "additive": false, "start": t + 0.03, "life": 0.5, "count": 4,
		"on_ring": true, "spread": 0.45, "offset": at - Vector3.UP * 0.35, "outward": 1.1, "rise": 0.15, "size_from": 0.4, "size_to": 0.8 * pw,
		"size_ease": 5.0, "shrink_at": 0.3, "ramp_lo": 0.13, "ramp_hi": 0.35, "fade_out": 0.05, "size_jitter": 0.25, "spin_speed": 0.3}))
	ls.append(L(Sprite, {"textures": ["puff0"], "additive": false, "mode": Sprite.Mode.GROUND, "start": t, "life": 0.5, "offset": Vector3(at.x, 0.004, at.z),
		"size_from": 1.2, "size_to": 1.9 * pw, "size_ease": 5.0, "shrink_at": 0.4, "ramp_lo": 0.0, "ramp_hi": 0.05, "opacity": 0.3,
		"fade_out": 0.2, "priority": -2}))
	ls.append(L(Sparks, {"textures": ["glow_hard"], "additive": false, "orient": Sparks.Orient.FACE, "start": t, "life": 0.55, "life_min": 0.35,
		"count": 5, "origin": at, "origin_radius": 0.15, "direction": Vector3.UP, "cone_deg": 70.0, "speed_min": 2.5, "speed_max": 4.5,
		"gravity": 12.0, "drag": 1.0, "size": 0.2, "size_jitter": 0.3, "ramp_lo": 0.55, "ramp_hi": 0.9, "heat_min": 0.7, "shrink": 0.9}))
	if power >= 3:
		motif(t, at, 4.0, 0.4)
	return [0.7, t, at]


func _coin_burst() -> Array:
	var at := Vector3(0, 0.3, 0.2)
	var t := 0.05
	flash(t, at + Vector3.UP * 0.4, 1.8)
	impact(t, at + Vector3.UP * 0.4, 1.7)
	ring(t, at, 3.0, "ring", 0.32)
	# v19: fewer, bigger, outlined coins that arc and bounce: they must read as coins at phone size
	ls.append(L(Sparks, {"textures": ["coin"], "orient": Sparks.Orient.FACE, "start": t, "life": 1.1, "life_min": 0.8, "count": _n(10.0), "origin": at,
		"direction": Vector3.UP, "cone_deg": 50.0, "speed_min": 3.5, "speed_max": 6.5, "gravity": 16.0, "drag": 0.3, "size": 0.4,
		"size_jitter": 0.15, "spin_speed": 3.0, "bounce": 0.5, "friction": 0.3, "ramp_lo": 0.0, "ramp_hi": 1.0, "shrink": 0.25}))
	sparks(t, at + Vector3.UP * 0.3, 10.0, Vector3.UP, 80.0, 6.0)
	glints(t + 0.12, at + Vector3.UP * 0.6, 2.0, 1.0, 0.6, 0.3)
	return [1.25, t, at + Vector3.UP * 0.4]


func _shield_dome() -> Array:
	var at := Vector3(0, 0, 0)
	flash(0.0, at + Vector3.UP * 0.8, 1.4)
	# v10: cast circle on the ground, so the dome reads as "cast here"
	ls.append(L(Sprite, {"textures": [_circle()], "mode": Sprite.Mode.GROUND, "start": 0.0, "life": 1.1, "offset": at + Vector3(0, 0.01, 0),
		"size_from": 0.4, "size_to": 3.2 * pw, "pop": 0.45, "ramp_lo": 0.45, "ramp_hi": 0.9, "brightness": 0.8, "fade_out": 0.45,
		"spin_speed": 0.8, "random_spin": false}))
	ls.append(L(Shape, {"kind": Shape.Kind.DOME, "texture": "hex", "start": 0.0, "life": 1.3, "radius_from": 0.3, "radius_to": 1.5 * pw, "pop": 0.35,
		"width": 0.3, "width_to": 1.6 * pw, "fresnel": 0.9, "uv_scroll": Vector2(0.05, 0.1), "additive": true, "ramp_lo": 0.5, "ramp_hi": 1.0, "brightness": 0.75,
		"fade_out": 0.3, "noise_amount": 0.3}))
	ls.append(L(Shape, {"kind": Shape.Kind.DOME, "texture": "band_soft", "additive": false, "start": 0.0, "life": 1.3, "radius_from": 0.3, "radius_to": 1.52 * pw,
		"pop": 0.35, "width": 0.3, "width_to": 1.62 * pw, "fresnel": 1.0, "ramp_lo": 0.6, "ramp_hi": 0.95, "opacity": 0.9, "fade_out": 0.3}))
	inner_light(0.0, at, 1.8 * pw, 1.2, 0.3)
	# glossy painted highlight on the upper left of the bubble
	ls.append(L(Sprite, {"textures": [_pv("dome_shine")], "start": 0.22, "life": 0.95, "offset": at + Vector3(-0.55, 1.15, 0.45) * pw,
		"size_from": 0.5 * pw, "size_to": 1.0 * pw, "pop": 0.4, "ramp_lo": 0.6, "ramp_hi": 1.0, "brightness": 0.9, "fade_in": 0.1,
		"fade_out": 0.35, "random_spin": false, "spin_deg": 15.0}))
	ring(0.0, at, 3.4, "ring", 0.45)
	ring(0.4, at, 3.6, "shock", 0.5)
	ls.append(L(Sprite, {"textures": ["glint"], "start": 0.15, "life": 0.3, "count": _n(5.0), "spread": 1.2, "offset": at + Vector3.UP * 1.2,
		"size_from": 0.0, "size_to": 0.5, "pop": 0.6, "copy_delay": 0.15, "ramp_lo": 0.6, "ramp_hi": 1.0, "fade_out": 0.4}))
	motif(0.05, at + Vector3.UP * 0.5, 8.0, 1.0, 0.7)
	# the dome shatters into shards as it ends instead of just fading
	var te := 1.0
	flash(te, at + Vector3.UP * 0.9, 1.4)
	ls.append(L(Sparks, {"textures": ["shard"], "orient": Sparks.Orient.FACE, "start": te, "life": 0.7, "life_min": 0.45, "count": _n(22.0),
		"origin": at + Vector3.UP * 0.8 * pw, "origin_radius": 1.1 * pw, "direction": Vector3.UP, "cone_deg": 85.0, "speed_min": 2.5,
		"speed_max": 6.0, "gravity": 11.0, "drag": 0.8, "size": 0.38, "size_jitter": 0.4, "spin_speed": 9.0, "ramp_lo": 0.55, "ramp_hi": 1.0,
		"shrink": 0.6}))
	glints(te + 0.05, at + Vector3.UP * 0.9, 4.0, 1.1)
	return [1.6, 0.0, at + Vector3.UP * 0.8]


func _stun_stars() -> Array:
	var head := Vector3(0, 1.75, 0)
	# v20: a "bonk" (star pop, flash), then a flat halo ring that spins over the head with three bright motes running
	# around it. No five-point stars and no dizzy swirl (gallery feedback: "dont like the stars and swirls").
	impact(0.0, head, 1.4)
	flash(0.0, head, 0.9)
	var c := head + Vector3.UP * 0.3
	ls.append(L(Sprite, {"textures": ["ring_ck"], "additive": false, "mode": Sprite.Mode.GROUND, "start": 0.05, "life": 1.3, "offset": c, "size_from": 0.3,
		"size_to": 1.3, "pop": 0.6, "ramp_lo": 0.36, "ramp_hi": 1.0, "opacity": 0.9, "fade_out": 0.15, "spin_speed": 3.0, "random_spin": false, "on_top": true}))
	ls.append(L(Sprite, {"textures": ["glow_hard"], "additive": false, "start": 0.05, "life": 1.3, "count": 3, "on_ring": true, "spread": 0.6,
		"offset": c + Vector3.UP * 0.05, "orbit": 6.0, "bob": 0.05, "size_from": 0.0, "size_to": 0.4, "pop": 0.7, "ramp_lo": 0.7,
		"ramp_hi": 1.0, "fade_out": 0.15, "random_spin": false, "on_top": true}))
	return [1.4, 0.0, head]
