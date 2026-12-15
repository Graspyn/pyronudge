extends Resource
## Base of every FX building block. Starts at `start` s into the effect and lives `life` s.
## `min_tier` hides it on weaker quality tiers (0 = always, 2 = High only). build() makes its nodes
## once, update() poses them as a pure function of local time, so effects are repeatable and testable.

@export var start := 0.0
@export var life := 0.5
## v19: alpha blend is the default. Additive is only for small white-hot highlights (see RULES.md, blend modes);
## the composer's L() turns it on by itself for those.
@export var additive := false
@export var min_tier := 0
@export var ramp_lo := 0.0
@export var ramp_hi := 1.0
## The layer's own palette (a name from effects/elements, e.g. "frost"): its colours instead of the effect's; empty = the effect's.
@export var palette := ""
@export var brightness := 1.0
## Bright range (format 0.2, realistic pack): multiplies the colour; above 1 it feeds the glow pass that the player and
## the captures add for `style_pack: realistic`. 1 = today's look in every pack.
@export var intensity := 1.0
@export var opacity := 1.0
@export var cool := 0.0  ## colour over life: ramp drop from birth to death
@export var toon := false  ## cel cut-out with a dark rim (alpha-blended layers)
@export var outline := 0.3
@export var on_top := false  ## v19: draw over units (an "above units" layer): hit flash, impact star, sparks of small hits
@export var priority := 0  ## v6 sort band: -2 Shadow/anchor, -1 Ground glow, 0 body, +1 Above (additive adds 1)
## Format 0.2 (docs/fxgraph-0.2.md, 4.2 and 5.3): the point of a character the layer is attached to. `none` = the effect
## origin (format 0.1 behaviour). Positions of the layer (offset, origin, center, from, ...) are read in the anchor's
## frame: world = anchor + R * offset, R from anchor_orient. The player moves the layer's node; layers stay unaware.
@export_enum("none", "root", "ground", "hips", "chest", "head", "hand_l", "hand_r", "weapon_grip", "weapon_tip", "foot_l",
	"foot_r", "target:root", "target:ground", "target:hips", "target:chest", "target:head", "target:hand_l",
	"target:hand_r", "target:weapon_grip", "target:weapon_tip", "target:foot_l", "target:foot_r") var anchor: String = "none"
## spawn: the anchor is read once, at the layer's start; continuous: every frame
@export_enum("spawn", "continuous") var anchor_follow: String = "spawn"
## none: effect space axes; facing: the anchor's yaw only (stays upright); full: the anchor's whole rotation
@export_enum("none", "facing", "full") var anchor_orient: String = "none"
## the event `start` counts from (resolved to plain seconds before playing, fx_stage.gd resolve_graph)
@export_custom(PROPERTY_HINT_ENUM, ",impact,windup,contact,release,recover,target:windup,target:contact,target:release,target:recover")
var start_at: String = ""
## Events between layers (plan D1): `id` names this layer so others can refer to it. A layer with `spawn_from` set to
## another layer's id is not played on its own: a copy of it plays at each event of that layer, placed where the event
## happened, `start` seconds after it (`start_at` and the anchor do not apply). `spawn_on`: hit = each piece's first
## contact (a spark or chunk reaching the floor, a projectile or beam reaching its target), floor = every floor
## contact (bounces too), death = where each piece ends its life. Sparks, debris, projectile and beam layers have
## events. At most `spawn_max` copies, spread evenly over the events in time order.
@export var id := ""
@export var spawn_from := ""
@export_enum("hit", "floor", "death") var spawn_on: String = "hit"
@export var spawn_max := 6
## Bouncy timing (spec 92c, fx_bounce.gd), for every layer: the whole layer scales round `pop_pivot` (layer space).
## `pop_in` s: grows from `pop_from` to full size with `pop_ease` (back, elastic, bounce, pop, out, in, in_out, linear),
## overshooting by `pop_amount`. `pop_out` s: a small swell, then shrinks to nothing at the end of its life.
## `squash`: squash and stretch on spawn (0.3 = starts 30 % stretched along `squash_axis`, then squashes and settles,
## volume kept); `squash_impact`: a squash first, then a stretch, at the effect's impact. `squash_speed` 1 = settles in
## about 0.4 s. All 0 = off: the layer plays exactly as without them.
@export var pop_in := 0.0
@export var pop_from := 0.0
@export_enum("back", "elastic", "bounce", "pop", "out", "in", "in_out", "linear") var pop_ease: String = "back"
@export var pop_amount := 0.3
@export var pop_out := 0.0
@export var squash := 0.0
@export var squash_impact := 0.0
@export var squash_speed := 1.0
@export var squash_axis := Vector3.UP
@export var pop_pivot := Vector3.ZERO


func build(_inst) -> Node3D:
	return null


func update(_inst, _node: Node3D, _t: float) -> void:
	pass


## True for layers that lie on the floor (ground marks): a copy spawned at an event in the air is put on the floor below it.
func on_ground() -> bool:
	return false


## The layer's events of one kind (`spawn_on` values), for layers spawned from it: an Array of
## {"t": local time, "p": position in the layer node's space (scale applied), "at": local time whose anchor frame
## places the point (the piece's birth for sparks that stay where they were born)}. `node` is what build() made.
## Must not change the node: it is called once, after build, before the first update.
func events(_inst, _node: Node3D, _kind: String) -> Array:
	return []


## Extra time after `life` during which the layer still draws (e.g. a particle trail finishing after the
## projectile landed). Impact timing keeps using `life`.
func tail() -> float:
	return 0.0


## How fast the effect's clock runs while this layer is at local time `lt` (1 = normal). The instance runs at the
## slowest rate any layer asks for (work package 80b: hit-stop of the impact_frame layer).
func time_scale(_lt: float) -> float:
	return 1.0


## Hit-stop (spec 93c): (seconds on screen, speed). Once the effect's clock reaches this layer's start it runs at that
## speed (0 = frozen) for that long on screen (fx_instance.gd). (0, 0) = no hold.
func hitstop_hold() -> Vector2:
	return Vector2.ZERO


## Called once when the layer's life is over (undo side effects on the scene).
func finish(_inst, _node: Node3D) -> void:
	pass


func make_material(inst, tex: Texture2D) -> ShaderMaterial:
	var m := ShaderMaterial.new()
	if on_top:
		m.shader = inst.lib.shader_add_top if additive else inst.lib.shader_mix_top
	else:
		m.shader = inst.lib.shader_add if additive else inst.lib.shader_mix
	m.set_shader_parameter("main_tex", tex)
	m.set_shader_parameter("ramp_tex", inst.ramp)
	m.set_shader_parameter("noise_tex", inst.lib.tex("noise_fbm"))
	m.set_shader_parameter("ramp_lo", ramp_lo)
	m.set_shader_parameter("ramp_hi", ramp_hi)
	m.set_shader_parameter("brightness", brightness * intensity)
	m.set_shader_parameter("opacity", opacity)
	m.set_shader_parameter("fx_life", life)
	m.set_shader_parameter("cool", cool)
	m.set_shader_parameter("toon", 1.0 if toon else 0.0)
	m.set_shader_parameter("outline", outline)
	if cell_clamp_for(inst):
		m.set_shader_parameter("cell_clamp", true)
	m.render_priority = (1 if additive else 0) + priority + (2 if on_top else 0)
	return m


## Flipbook cells without the edge seam (fx_uber.gdshaderinc cell_clamp): every style pack but stylized-mobile, whose
## regression captures stay as they are (a sprite turns it on for the lib_cel_ sheets in any pack, fx_sprite.gd).
static func cell_clamp_for(inst) -> bool:
	if inst == null or inst.recipe == null or not ("top" in inst.recipe):
		return false
	return str(inst.recipe.top.get("style_pack", "stylized-mobile")) != "stylized-mobile"


static func fade(k: float, fin: float, fout: float) -> float:
	var a := 1.0
	if fin > 0.0:
		a = minf(a, clampf(k / fin, 0.0, 1.0))
	if fout > 0.0:
		a = minf(a, clampf((1.0 - k) / fout, 0.0, 1.0))
	return a


## Ease out (p > 1) or in (p < 1).
static func ease_k(k: float, p: float) -> float:
	if p >= 1.0:
		return 1.0 - pow(1.0 - clampf(k, 0.0, 1.0), p)
	return pow(clampf(k, 0.0, 1.0), 1.0 / maxf(p, 0.01))


## Overshoot ease ("pop"): passes 1 by `amount` and settles back.
static func ease_back(k: float, amount: float) -> float:
	var c := 1.0 + amount * 2.5
	var x := clampf(k, 0.0, 1.0) - 1.0
	return 1.0 + (c + 1.0) * x * x * x + c * x * x


static func pick(rng: RandomNumberGenerator, names: PackedStringArray) -> String:
	return names[rng.randi() % names.size()]
