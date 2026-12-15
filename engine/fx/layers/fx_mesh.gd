extends "res://fx/layers/fx_layer.gd"
## Mesh layer (docs/mesh-materials.md): a built-in shape (fx_meshes.gd) or a .glb mesh, posed over its life and drawn
## with the material stack (fx_material.gd): scrolling, masked, distorted, eroding noise materials on shaped meshes.
##
## Pose: `size` (m, per axis) x `grow` (uniform, `grow_from` -> `grow_to`, ease-out `grow_ease`, or an overshoot `pop`)
## x `stretch` (per axis, `stretch_from` -> `stretch_to`), turned by `rotate_deg` (degrees: X tilt, Y yaw, Z roll,
## applied yaw, then tilt, then roll) and spun by `spin` (degrees per second about the same axes), placed at `offset`.
## `face` turns the mesh to the camera (`camera`: its +Z looks at the camera; `upright`: yaw only). `aim` (an anchor)
## points the mesh's +Z at that point and stretches Z to reach it (a beam from the hand to the target's chest).

const Meshes := preload("res://fx/fx_meshes.gd")
const MatStack := preload("res://fx/fx_material.gd")
const Deform := preload("res://fx/fx_deform.gd")

@export_enum("crescent", "half_sphere", "sphere", "cylinder", "cone", "torus", "tornado", "spike", "wings", "beam", "disc", "quad")
var shape: String = "crescent"
## a library mesh (`lib_mesh_...`, engine/meshes) or a project mesh (`asset:<id>`); when set it replaces `shape`
@export var glb := ""
@export var segments := 48
@export var rings := 12
## -1 = the shape's own (crescent 150, others a full turn)
@export var arc_deg := -1.0
## crescent band width, torus tube radius, disc hole (share of the radius); -1 = the shape's own
@export var inner := -1.0
## radius at the top (cylinder 1, cone 0, tornado 1, beam end 1); -1 = the shape's own
@export var top := -1.0
## tornado: turns of twist from the floor to the top; -1 = the shape's own (0.6)
@export var twist := -1.0
## the mesh repeated on a ring (a cluster of ground spikes), `copy_radius` m out (before `size`), seeded `copy_jitter`
@export var copies := 1
@export var copy_radius := 0.0
@export_range(0.0, 1.0) var copy_jitter := 0.0
## each copy's own scale (the ring keeps its radius): small spikes on a wide ring
@export var piece_size := Vector3.ONE
@export var offset := Vector3.ZERO
@export var rotate_deg := Vector3.ZERO
@export var size := Vector3.ONE
@export var grow_from := 1.0
@export var grow_to := 1.0
@export var grow_ease := 2.0
@export var pop := 0.0
@export var stretch_from := Vector3.ONE
@export var stretch_to := Vector3.ONE
@export var stretch_ease := 2.0
@export var spin := Vector3.ZERO
## a hinge (spec 95a): the turn is about this point (m, the layer's frame, from `offset`) instead of the mesh's origin, so
## a lid swings about its back edge, a door about its side, a lever about its foot
@export var pivot := Vector3.ZERO
## the turn keyed over the life: [[k, [x, y, z]], ...] in degrees like `rotate_deg` (which it replaces while set),
## optionally [k, [x, y, z], "back" | "elastic" | "bounce", amount] for a swing that overshoots and settles
@export var rotate_keys: Array = []
@export_enum("none", "camera", "upright") var face: String = "none"
@export_enum("none", "root", "ground", "hips", "chest", "head", "hand_l", "hand_r", "weapon_grip", "weapon_tip", "foot_l",
	"foot_r", "target:root", "target:ground", "target:hips", "target:chest", "target:head", "target:hand_l",
	"target:hand_r", "target:weapon_grip", "target:weapon_tip", "target:foot_l", "target:foot_r") var aim: String = "none"
## share of the life spent fading in and out
@export var fade_in := 0.0
@export var fade_out := 0.3
## a head that runs along U over `sweep_in` of the life, then a tail of soft length `sweep_tail` catches up (the slash
## of the shape layer's arc; on a crescent U runs along the arc)
@export var sweep := false
@export var sweep_in := 0.35
@export var sweep_tail := 0.7
## the material stack: {"base": {...}, "mask": {...}, "distort": {...}, "erode": {...}, "fresnel": {...},
## "gradient": {...}, "vertex": {...}, "edges": {...}, "soft": {...}, "keys": {...}} (docs/mesh-materials.md)
@export var material := {}
## deformers (fx_deform.gd, docs/any-shape-any-motion.md): [{"type": "bend", "amount": 60, ...}, ...], run on the
## vertices in the shader; a `shatter` breaks the mesh into cells that fly apart; also on `.glb` meshes
@export var deform: Array = []


func build(inst) -> Node3D:
	var root := Node3D.new()
	var mi := MeshInstance3D.new()
	mi.name = "Mesh"
	var m: Mesh = null
	if glb != "":
		m = inst.lib.mesh(glb)
	else:
		m = Meshes.build(shape, segments, rings, arc_deg, inner, top, twist)
	if m != null:
		m = Meshes.copies(m, copies, copy_radius, copy_jitter, inst.rng.seed + copies * 7919, piece_size)
	var sh := Deform.shatter_of(deform)
	if m != null and not sh.is_empty():
		m = Deform.fracture(m, int(sh.get("cells", 24)), inst.rng.seed + 1301)
	mi.mesh = m
	mi.material_override = MatStack.make(inst, self, MatStack.resolve(material), "", Deform.active(deform))
	mi.cast_shadow = GeometryInstance3D.SHADOW_CASTING_SETTING_OFF
	mi.extra_cull_margin = 64.0
	root.add_child(mi)
	root.set_meta("mesh", mi)
	return root


## The pose at local time `t`, in the layer's frame (before the effect's scale): used by update() and the tests.
func pose(inst, node: Node3D, t: float) -> Transform3D:
	var k := clampf(t / maxf(life, 0.001), 0.0, 1.0)
	var g: float = lerpf(grow_from, grow_to, ease_back(k, pop) if pop > 0.0 else ease_k(k, grow_ease))
	var sv: Vector3 = stretch_from.lerp(stretch_to, ease_k(k, stretch_ease))
	var sc: Vector3 = size * sv * g
	var rot := rotate_deg
	if not rotate_keys.is_empty():
		var rk = MatStack.sample(rotate_keys, k, [rotate_deg.x, rotate_deg.y, rotate_deg.z])
		if rk is Array and rk.size() >= 3:
			rot = Vector3(float(rk[0]), float(rk[1]), float(rk[2]))
	var turn := (rot + spin * t) * PI / 180.0
	var b := Basis(Vector3.UP, turn.y) * Basis(Vector3.RIGHT, turn.x) * Basis(Vector3.FORWARD, turn.z)
	var origin := offset
	if aim != "none" and inst != null and inst.has_anchors():
		var p: Vector3 = inst.anchor_point(aim, inst.time)
		inst.restore_pose()
		var to: Vector3 = node.transform.affine_inverse() * p / maxf(inst.scale_mul, 0.0001) - origin
		if to.length() > 0.001:
			var z := to.normalized()
			var up := Vector3.UP if absf(z.dot(Vector3.UP)) < 0.98 else Vector3.RIGHT
			var x := up.cross(z).normalized()
			b = Basis(x, z.cross(x), z) * Basis(Vector3.FORWARD, turn.z)
			sc.z *= to.length()
	elif face != "none" and inst != null and inst.camera != null:
		var eye: Vector3 = node.global_transform.affine_inverse() * (inst.camera.global_position as Vector3)
		var z := eye - origin
		if face == "upright":
			z.y = 0.0
		if z.length() > 0.001:
			z = z.normalized()
			var up := Vector3.UP if absf(z.dot(Vector3.UP)) < 0.98 else Vector3.BACK
			var x := up.cross(z).normalized()
			b = Basis(x, z.cross(x), z) * b
	if pivot != Vector3.ZERO:
		origin += pivot - b * pivot
	return Transform3D(b * Basis.from_scale(sc), origin)


func update(inst, node: Node3D, t: float) -> void:
	var mi: MeshInstance3D = node.get_meta("mesh")
	var xf := pose(inst, node, t)
	mi.transform = Transform3D(xf.basis * inst.scale_mul, xf.origin * inst.scale_mul)
	var k := clampf(t / maxf(life, 0.001), 0.0, 1.0)
	var m := mi.material_override as ShaderMaterial
	m.set_shader_parameter("fx_time", t)
	m.set_shader_parameter("alpha_mul", fade(k, fade_in, fade_out))
	MatStack.apply(m, k)
	if not deform.is_empty() and mi.mesh != null:
		Deform.apply(m, deform, k, t, life, mi.mesh.get_aabb(), Deform.curve_in_mesh(deform, inst, node, mi, self, t),
			Deform.scale_of(mi, inst.scale_mul))
	if sweep:
		m.set_shader_parameter("sweep_tail", sweep_tail)
		m.set_shader_parameter("sweep_head", ease_k(clampf(k / sweep_in, 0.0, 1.0), 2.0) * 1.05)
		m.set_shader_parameter("sweep_from", lerpf(-sweep_tail, 1.0, ease_k(clampf((k - sweep_in) / (1.0 - sweep_in), 0.0, 1.0), 0.6)))
