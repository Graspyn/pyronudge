extends "res://fx/layers/fx_layer.gd"
## Tendril layer (docs/tendrils-water-pull.md): tapered 3D tubes that grow out of the ground on a ring, bend along an
## animated spine, wiggle, can seek an anchor and can coil round a character in a helix that follows its anchors.
##
## Every frame each tendril's spine is built by walking `segments` steps of equal length from its root: the direction
## leans in by `lean`, curls in towards the tip by `curl`, and waves travel along it (`wiggle` radians at the tip,
## `wiggle_freq` waves over the length, `wiggle_speed` per second; the root moves `wiggle_root` of that). `seek` bends the
## spine towards an anchor from `seek_from` (share of the life). The tube around the spine is `thickness` at the root and
## `tip` at the end (`taper` bends the profile), with `pulse` bulges travelling up it. Tendrils rise out of the floor
## over `grow_in` of the life (tip first, the part still underground is not drawn) and sink back over the last `retract`.
##
## Wrapping: the `wrap_count` tendrils nearest to `wrap_from` coil round the line `wrap_from` -> `wrap_to` (two anchors,
## e.g. target:hips and target:chest, read every frame, so the coil follows the body and a pull of the stage) from
## `wrap_start` over `wrap_in` of the life: the last `wrap_share` of the tendril becomes a helix of `wrap_radius` m and
## `wrap_turns` turns, the rest of the spine bends to meet it.
##
## The tube carries the material stack (fx_material.gd). Empty `material` = wet flesh: the `lib_tentacle_skin` texture
## (suckers on the underside, wrinkles) coloured by the `flesh` ramp whatever the effect's palette (dark wine to crimson to a
## wet pink; a `material` of its own goes back to the palette), lit by the stage (`shading: lit`) with `roughness`, `specular`, a back-light `rim` and a
## `fill` that keeps the shadow side from going black; the side facing the centre is paler, the back darker (`back_value`). `shading: unshaded` draws it like a mesh layer.
## Events: `floor` where each tendril breaks the ground, `hit` where a wrapping tendril reaches the body.

const MatStack := preload("res://fx/fx_material.gd")
const Curves := preload("res://fx/fx_curves.gd")
const Tube := preload("res://fx/fx_tube.gd")
const ANCHORS := ["none", "root", "ground", "hips", "chest", "head", "hand_l", "hand_r", "weapon_grip", "weapon_tip", "foot_l",
	"foot_r", "target:root", "target:ground", "target:hips", "target:chest", "target:head", "target:hand_l",
	"target:hand_r", "target:weapon_grip", "target:weapon_tip", "target:foot_l", "target:foot_r"]
const SKIN := {"base": {"tex": "lib_tentacle_skin", "scale": [1.0, 5.0], "r_alpha": 0.0}, "gradient": {"tex": "palette:flesh"}}

@export var count := 6
@export var offset := Vector3.ZERO
## ring of roots: radius (m) and its seeded jitter (share), turn of the ring (degrees), angle jitter (share of the spacing)
@export var radius := 1.6
@export_range(0.0, 1.0) var radius_jitter := 0.2
@export var angle_deg := 0.0
@export_range(0.0, 1.0) var angle_jitter := 0.35
@export var length := 2.6
@export_range(0.0, 1.0) var length_jitter := 0.25
@export var thickness := 0.2
@export var tip := 0.015
## profile: radius = tip + (thickness - tip) * (1 - s) ^ taper (s = 0 root, 1 tip)
@export var taper := 0.9
@export var segments := 40
@export var sides := 12
## lean towards the ring's centre at the root and the extra bend towards the tip (degrees)
@export var lean := 12.0
@export var curl := 70.0
@export var wiggle := 0.5
@export var wiggle_freq := 1.2
@export var wiggle_speed := 0.9
@export_range(0.0, 1.0) var wiggle_root := 0.15
## bulges running up the tube: share of the radius, per second
@export var pulse := 0.0
@export var pulse_speed := 1.5
## shares of the life: rising out of the floor, sinking back; seconds of seeded delay between tendrils
@export var grow_in := 0.25
@export var grow_ease := 2.5
@export var retract := 0.2
@export var stagger := 0.15
@export_enum("none", "root", "ground", "hips", "chest", "head", "hand_l", "hand_r", "weapon_grip", "weapon_tip", "foot_l",
	"foot_r", "target:root", "target:ground", "target:hips", "target:chest", "target:head", "target:hand_l",
	"target:hand_r", "target:weapon_grip", "target:weapon_tip", "target:foot_l", "target:foot_r") var seek: String = "none"
@export_range(0.0, 1.0) var seek_amount := 0.0
@export_range(0.0, 1.0) var seek_from := 0.2
@export var wrap_count := 0
@export_enum("none", "root", "ground", "hips", "chest", "head", "hand_l", "hand_r", "weapon_grip", "weapon_tip", "foot_l",
	"foot_r", "target:root", "target:ground", "target:hips", "target:chest", "target:head", "target:hand_l",
	"target:hand_r", "target:weapon_grip", "target:weapon_tip", "target:foot_l", "target:foot_r") var wrap_from: String = "target:hips"
@export_enum("none", "root", "ground", "hips", "chest", "head", "hand_l", "hand_r", "weapon_grip", "weapon_tip", "foot_l",
	"foot_r", "target:root", "target:ground", "target:hips", "target:chest", "target:head", "target:hand_l",
	"target:hand_r", "target:weapon_grip", "target:weapon_tip", "target:foot_l", "target:foot_r") var wrap_to: String = "target:chest"
@export_range(0.0, 1.0) var wrap_start := 0.35
@export_range(0.0, 1.0) var wrap_in := 0.15
@export var wrap_radius := 0.3
@export var wrap_turns := 1.75
@export_range(0.1, 0.9) var wrap_share := 0.45
## where along wrap_from -> wrap_to the coils sit (shares; beyond 1 goes past wrap_to)
@export var wrap_low := -0.1
@export var wrap_high := 1.1
@export_enum("lit", "unshaded") var shading: String = "lit"
@export var roughness := 0.3
@export var specular := 0.7
@export var rim := 0.35
@export var rim_value := 0.3
## share of its own colour the tube shows on its unlit side (the dark set has almost no ambient light)
@export var fill := 0.08
## light from the eye (a round read from every side) and a wet highlight along the side facing the camera
@export var facing := 0.45
@export var gloss := 0.35
@export_range(0.0, 1.0) var back_value := 0.55
@export var fade_in := 0.0
@export var fade_out := 0.0
@export var material := {}


class Strand:
	var root := Vector3.ZERO
	var inward := Vector3.FORWARD
	var length := 1.0
	var ph1 := 0.0
	var ph2 := 0.0
	var delay := 0.0
	var wrap := -1  # order among the wrapping tendrils, -1 = free
	var spin := 1.0


func _stack() -> Dictionary:
	return material if not material.is_empty() else SKIN


func build(inst) -> Node3D:
	var root := Node3D.new()
	var strands: Array = []
	var n := maxi(count, 1)
	for i in n:
		var s := Strand.new()
		var a: float = deg_to_rad(angle_deg) + TAU * (float(i) + (inst.rng.randf() - 0.5) * angle_jitter) / float(n)
		var r: float = radius * (1.0 + (inst.rng.randf() * 2.0 - 1.0) * radius_jitter)
		s.root = offset + Vector3(cos(a) * r, 0.0, sin(a) * r)
		s.inward = Vector3(-cos(a), 0.0, -sin(a)) if r > 0.001 else Vector3.FORWARD
		s.length = length * (1.0 + (inst.rng.randf() * 2.0 - 1.0) * length_jitter)
		s.ph1 = inst.rng.randf() * TAU
		s.ph2 = inst.rng.randf() * TAU
		s.delay = inst.rng.randf() * stagger
		s.spin = 1.0 if inst.rng.randf() < 0.5 else -1.0
		strands.append(s)
	root.set_meta("strands", strands)
	root.set_meta("wrap_set", false)
	var mi := MeshInstance3D.new()
	mi.name = "Tendrils"
	mi.mesh = ArrayMesh.new()
	var mat := MatStack.make(inst, self, MatStack.resolve(_stack()))
	if shading == "lit":
		mat.shader = MatStack.SHADERS["lit"]
		mat.set_shader_parameter("lit_roughness", roughness)
		mat.set_shader_parameter("lit_specular", specular)
		mat.set_shader_parameter("lit_rim", rim)
		mat.set_shader_parameter("lit_rim_value", rim_value)
		mat.set_shader_parameter("lit_fill", fill)
		mat.set_shader_parameter("lit_facing", facing)
		mat.set_shader_parameter("lit_gloss", gloss)
		mat.set_shader_parameter("floor_clip", 1.0)
	mi.material_override = mat
	mi.cast_shadow = GeometryInstance3D.SHADOW_CASTING_SETTING_OFF
	mi.extra_cull_margin = 64.0
	root.add_child(mi)
	root.set_meta("mesh", mi)
	root.set_meta("index", _indices(n))
	return root


## The same triangles every frame: (segments x sides) quads per tendril.
func _indices(n: int) -> PackedInt32Array:
	return Tube.indices(n, segments, sides + 1)


## Which tendrils wrap: the `wrap_count` whose roots are nearest to wrap_from at the layer's start.
func _choose_wraps(inst, node: Node3D, strands: Array) -> void:
	node.set_meta("wrap_set", true)
	if wrap_count <= 0 or wrap_from == "none":
		return
	var at: Vector3 = _local(inst, node, wrap_from, start)
	var order := range(strands.size())
	order.sort_custom(func(x, y): return (strands[x].root as Vector3).distance_to(at) < (strands[y].root as Vector3).distance_to(at))
	for j in mini(wrap_count, strands.size()):
		strands[order[j]].wrap = j


## An anchor in the layer's frame (before the effect's scale) at effect time `t`.
func _local(inst, node: Node3D, name: String, t: float) -> Vector3:
	if inst == null or not inst.has_anchors() or name == "none":
		return offset + Vector3(0, 1.0, 0)
	var p: Vector3 = inst.anchor_point(name, t)
	inst.restore_pose()
	return node.transform.affine_inverse() * p / maxf(inst.scale_mul, 0.0001)


## The spine of one tendril at local time `t`: segments + 1 points in the layer's frame.
func spine(s: Strand, t: float, seek_p, wrap_a, wrap_b, nwrap: int) -> PackedVector3Array:
	var k := clampf(t / maxf(life, 0.001), 0.0, 1.0)
	var ti := maxf(t - s.delay, 0.0)
	var g := ease_k(clampf(ti / maxf(grow_in * life, 0.001), 0.0, 1.0), grow_ease)
	var back := 0.0
	if retract > 0.0:
		back = clampf((k - (1.0 - retract)) / retract, 0.0, 1.0)
		back = back * back
	var ks := 0.0
	if seek_p != null and seek_amount > 0.0:
		ks = seek_amount * ease_k(clampf((k - seek_from) / 0.25, 0.0, 1.0), 2.0)
	var pts := Curves.strand_spine(self, s.root, s.inward, s.length, s.ph1, s.ph2, t, g, back, segments, seek_p, ks)
	if s.wrap < 0 or wrap_a == null:
		return pts
	var c := ease_k(clampf((k - wrap_start) / maxf(wrap_in, 0.001), 0.0, 1.0), 2.0) * (1.0 - back)
	c *= ease_k(clampf(ti / maxf(grow_in * life, 0.001), 0.0, 1.0), 1.0)
	if c <= 0.0:
		return pts
	# the helix round wrap_from -> wrap_to, this tendril's share of it, turning its own way
	return Curves.wrap_helix(pts, wrap_a, wrap_b, c, s.wrap, nwrap, segments, wrap_share, wrap_low, wrap_high, wrap_turns,
		wrap_radius, s.ph1, s.ph2, s.spin, t)


func update(inst, node: Node3D, t: float) -> void:
	var strands: Array = node.get_meta("strands")
	if not node.get_meta("wrap_set"):
		_choose_wraps(inst, node, strands)
	var et: float = inst.time if inst != null else start + t
	var seek_p = _local(inst, node, seek, et) if seek != "none" and seek_amount > 0.0 else null
	var nwrap := 0
	for s in strands:
		if s.wrap >= 0:
			nwrap += 1
	var wa = null
	var wb = null
	if nwrap > 0:
		wa = _local(inst, node, wrap_from, et)
		wb = _local(inst, node, wrap_to if wrap_to != "none" else wrap_from, et)
		if wrap_to == "none":
			wb = (wa as Vector3) + Vector3.UP * 0.6
	var sm: float = inst.scale_mul if inst != null else 1.0
	var ring := sides + 1
	var verts := PackedVector3Array()
	var norms := PackedVector3Array()
	var uvs := PackedVector2Array()
	var cols := PackedColorArray()
	var total := strands.size() * (segments + 1) * ring
	verts.resize(total)
	norms.resize(total)
	uvs.resize(total)
	cols.resize(total)
	var prof := Tube.profile("circle", sides)
	var radii := PackedFloat32Array()
	var vco := PackedFloat32Array()
	radii.resize(segments + 1)
	vco.resize(segments + 1)
	var vi := 0
	for s in strands:
		var pts := spine(s, t, seek_p, wa, wb, nwrap)
		for j in segments + 1:
			var sj := float(j) / float(segments)
			var rad := tip + (thickness - tip) * pow(1.0 - sj, taper)
			if pulse > 0.0:
				rad *= 1.0 + pulse * maxf(sin(TAU * (2.5 * sj - pulse_speed * t) + s.ph2), 0.0)
			radii[j] = rad
			vco[j] = sj
		vi = Tube.write(pts, s.inward, radii, vco, prof, PackedFloat32Array(), sm, verts, norms, uvs, cols, vi, back_value)
	var mi: MeshInstance3D = node.get_meta("mesh")
	var am := mi.mesh as ArrayMesh
	am.clear_surfaces()
	var arr := []
	arr.resize(Mesh.ARRAY_MAX)
	arr[Mesh.ARRAY_VERTEX] = verts
	arr[Mesh.ARRAY_NORMAL] = norms
	arr[Mesh.ARRAY_TEX_UV] = uvs
	arr[Mesh.ARRAY_COLOR] = cols
	arr[Mesh.ARRAY_INDEX] = node.get_meta("index")
	am.add_surface_from_arrays(Mesh.PRIMITIVE_TRIANGLES, arr)
	var k := clampf(t / maxf(life, 0.001), 0.0, 1.0)
	var m := mi.material_override as ShaderMaterial
	m.set_shader_parameter("fx_time", t)
	m.set_shader_parameter("alpha_mul", fade(k, fade_in, fade_out))
	if shading == "lit":
		m.set_shader_parameter("floor_y", (inst.global_position.y if inst != null and inst.is_inside_tree() else 0.0) - 0.01)
	MatStack.apply(m, k)


func events(inst, node: Node3D, kind: String) -> Array:
	var strands: Array = node.get_meta("strands")
	var sm: float = inst.scale_mul if inst != null else 1.0
	var out := []
	match kind:
		"floor":
			for s in strands:
				out.append({"t": s.delay + grow_in * life * 0.15, "p": s.root * sm, "at": 0.0})
		"hit":
			_choose_wraps(inst, node, strands)
			for s in strands:
				if s.wrap < 0:
					continue
				var tt: float = wrap_start * life + wrap_in * life * 0.5
				out.append({"t": tt, "p": _local(inst, node, wrap_from, start + tt) * sm, "at": tt})
	return out
