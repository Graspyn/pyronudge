extends "res://fx/layers/fx_layer.gd"
## Instances layer (docs/any-shape-any-motion.md, section 2): one mesh repeated along animated curves (fx_curves.gd):
## vertebrae, thorns, suckers, scales and chain links along a body, beads flowing along a rope, a swarm of shards that
## flies together into a shape (`assemble`) and bursts apart (`disperse`).
##
## `count` pieces per curve copy, evenly along the curve's whole length (`flow` slides them along it, lengths per
## second). A piece shows only while its place on the curve is visible (grow and retract of the curve), popping in over
## `appear` of the length. Size `size` x `size_keys` along the length ([[u, factor], ...]) x seeded `size_jitter`.
## `orient`: tangent (the piece's +Y along the curve), up, outward (+Y away from the curve's middle), random, camera.
## `roll` turns every other piece about the tangent (chain links: 90).
##
## assemble: from `assemble_start` over `assemble` (shares of the life) each piece flies from a seeded spot in a ball of
## `scatter_radius` round `scatter_center` (or the anchor `scatter_from`) to its place, `assemble_stagger` spreads the
## arrivals. disperse: from `disperse_at` (share, -1 = never) the pieces fly apart from the shape's middle at
## `disperse_speed`, fall with `disperse_gravity`, tumble `disperse_spin` degrees per second and stop on the floor.

const MatStack := preload("res://fx/fx_material.gd")
const Curves := preload("res://fx/fx_curves.gd")
const Meshes := preload("res://fx/fx_meshes.gd")
const Deform := preload("res://fx/fx_deform.gd")

@export var curves: Array = [{"source": "orbit", "center": [0, 1, 0], "radius": 1.0}]
@export var count := 12
@export_enum("crescent", "half_sphere", "sphere", "cylinder", "cone", "torus", "tornado", "spike", "wings", "beam", "disc", "quad")
var shape: String = "spike"
## a library mesh (`lib_mesh_...`) or a project mesh (`asset:<id>`); replaces `shape`
@export var glb := ""
@export var size := Vector3(0.12, 0.25, 0.12)
@export var size_keys: Array = []
@export_range(0.0, 1.0) var size_jitter := 0.2
@export_enum("tangent", "up", "outward", "random", "camera") var orient: String = "tangent"
@export var rotate_deg := Vector3.ZERO
@export var spin := Vector3.ZERO
@export var roll := 0.0
## metres of seeded offset round the curve (a loose swarm instead of a neat row)
@export var spread := 0.0
@export var flow := 0.0
@export var appear := 0.08
@export_range(0.0, 1.0) var assemble := 0.0
@export_range(0.0, 1.0) var assemble_start := 0.0
@export_range(0.0, 1.0) var assemble_stagger := 0.5
@export var scatter_radius := 3.0
@export var scatter_center := Vector3(0, 1, 0)
@export_enum("none", "root", "ground", "hips", "chest", "head", "hand_l", "hand_r", "weapon_grip", "weapon_tip", "foot_l",
	"foot_r", "target:root", "target:ground", "target:hips", "target:chest", "target:head", "target:hand_l",
	"target:hand_r", "target:weapon_grip", "target:weapon_tip", "target:foot_l", "target:foot_r") var scatter_from: String = "none"
@export var disperse_at := -1.0
@export var disperse_speed := 4.0
@export var disperse_gravity := 7.0
@export var disperse_spin := 400.0
@export var segments := 64
## lit: shaded by the stage's lights; unshaded: the palette as it is. A material with a `cel` group (steps above 0) draws
## its own cel tones, rim, core and outline whatever `shading` says (spec 97b): the stage's soft light would wash the
## hard steps into one flat tone, as on a mesh layer with `cel`.
@export_enum("lit", "unshaded") var shading: String = "lit"
@export var roughness := 0.35
@export var specular := 0.6
@export var rim := 0.3
@export var rim_value := 0.6
@export var fill := 0.3
@export var fade_in := 0.0
@export var fade_out := 0.15
@export var material := {}
## deformers (fx_deform.gd) on every piece, in the piece's own units (a bend, a twist, a wave)
@export var deform: Array = []


func build(inst) -> Node3D:
	var root := Node3D.new()
	var m: Mesh = inst.lib.mesh(glb) if glb != "" and inst != null else Meshes.build(shape, 16, 8, -1.0, -1.0, -1.0, -1.0)
	var n := 0
	for c in curves:
		if c is Dictionary:
			n += Curves.copies(c) * maxi(count, 1)
	var mm := MultiMesh.new()
	mm.transform_format = MultiMesh.TRANSFORM_3D
	mm.use_colors = true
	mm.mesh = m
	mm.instance_count = n
	var mmi := MultiMeshInstance3D.new()
	mmi.name = "Pieces"
	mmi.multimesh = mm
	var dfm := Deform.active(deform)
	var stack := MatStack.resolve(material)
	var mat := MatStack.make(inst, self, stack, "", dfm)
	if shading == "lit" and float(stack["cel"]["steps"]) < 0.5:
		mat.shader = MatStack.SHADERS["lit_def" if dfm else "lit"]
		mat.set_shader_parameter("lit_roughness", roughness)
		mat.set_shader_parameter("lit_specular", specular)
		mat.set_shader_parameter("lit_rim", rim)
		mat.set_shader_parameter("lit_rim_value", rim_value)
		mat.set_shader_parameter("lit_fill", fill)
	mmi.material_override = mat
	mmi.cast_shadow = GeometryInstance3D.SHADOW_CASTING_SETTING_OFF
	mmi.extra_cull_margin = 64.0
	root.add_child(mmi)
	root.set_meta("mm", mmi)
	# per piece: seeded size, scatter spot, spread offset, random turn, stagger
	var rng := RandomNumberGenerator.new()
	rng.seed = (inst.rng.seed if inst != null else 0) + 4049
	var info := []
	for i in n:
		var dirv := Vector3(rng.randf() * 2.0 - 1.0, rng.randf() * 2.0 - 1.0, rng.randf() * 2.0 - 1.0)
		var sp := Vector3(rng.randf() * 2.0 - 1.0, rng.randf() * 2.0 - 1.0, rng.randf() * 2.0 - 1.0)
		info.append({"size": 1.0 + (rng.randf() * 2.0 - 1.0) * size_jitter, "scatter": dirv.limit_length(1.0),
			"spread": sp.limit_length(1.0), "turn": Vector3(rng.randf(), rng.randf(), rng.randf()) * TAU,
			"stagger": rng.randf(), "axis": Vector3(rng.randf() - 0.5, rng.randf() - 0.5, rng.randf() - 0.5).normalized()})
	root.set_meta("info", info)
	root.set_meta("seed", inst.rng.seed if inst != null else 0)
	return root


func _ctx(inst, node: Node3D, t: float) -> Curves.Ctx:
	var ctx := Curves.Ctx.new()
	ctx.inst = inst
	ctx.node = node
	ctx.life = life
	ctx.start = start
	ctx.t = t
	ctx.seed = int(node.get_meta("seed", 0)) if node != null else 0
	return ctx


## Where each piece sits at local time `t` (layer frame, before scale): Array of [position, basis, scale, visible].
func places(inst, node: Node3D, t: float) -> Array:
	var ctx := _ctx(inst, node, t)
	var nseg := maxi(segments, 4)
	var out := []
	var cnt := maxi(count, 1)
	var info: Array = node.get_meta("info")
	var pi := 0
	for c in curves:
		if not (c is Dictionary):
			continue
		for ci in Curves.copies(c):
			var co := Curves.evaluate(c, ctx, nseg, ci)
			var fr := Curves.frames(co.pts, co.hint)
			var mid := Vector3.ZERO
			for p in co.pts:
				mid += p
			mid /= maxf(float(co.pts.size()), 1.0)
			var ua: float = co.u[0]
			var ub: float = co.u[nseg]
			for i in cnt:
				var u := fposmod((float(i) + 0.5) / float(cnt) + flow * t, 1.0)
				var vis := co.visible and u >= ua - 0.0001 and u <= ub + 0.0001
				var pop := 1.0
				if appear > 0.0 and ub < 0.999:
					pop = clampf((ub - u) / appear, 0.0, 1.0)
				# position on the visible part by its u
				var x := clampf((u - ua) / maxf(ub - ua, 0.000001), 0.0, 1.0) * float(nseg)
				var j := mini(int(x), nseg - 1)
				var f := x - float(j)
				var p: Vector3 = co.pts[j].lerp(co.pts[j + 1], f)
				var tan: Vector3 = (fr[0][j] as Vector3).lerp(fr[0][j + 1], f).normalized()
				var nrm: Vector3 = (fr[1][j] as Vector3).lerp(fr[1][j + 1], f).normalized()
				var inf: Dictionary = info[pi]
				if spread > 0.0:
					p += (inf["spread"] as Vector3) * spread
				var b := Basis.IDENTITY
				match orient:
					"tangent":
						var xa := nrm.cross(tan).normalized()
						b = Basis(xa, tan, xa.cross(tan))
					"outward":
						var o := p - mid
						o = o.normalized() if o.length() > 0.001 else Vector3.UP
						var xa := tan.cross(o).normalized() if absf(tan.dot(o)) < 0.99 else o.cross(Vector3.RIGHT).normalized()
						b = Basis(xa, o, xa.cross(o))
					"random":
						b = Basis.from_euler(inf["turn"])
					"camera":
						if inst != null and inst.camera != null:
							var eye: Vector3 = node.global_transform.affine_inverse() * (inst.camera.global_position as Vector3)
							var z := (eye - p).normalized()
							var xa := Vector3.UP.cross(z).normalized() if absf(z.dot(Vector3.UP)) < 0.98 else Vector3.RIGHT
							b = Basis(xa, z.cross(xa), z)
				if roll != 0.0 and i % 2 == 1:
					b = Basis(tan, deg_to_rad(roll)) * b
				b = b * Basis.from_euler((rotate_deg + spin * t) * PI / 180.0)
				var s := float(inf["size"]) * pop
				if not size_keys.is_empty():
					s *= float(MatStack.sample(size_keys, u, 1.0))
				out.append([p, b, size * s, vis, mid])
				pi += 1
	return out


func update(inst, node: Node3D, t: float) -> void:
	var k := clampf(t / maxf(life, 0.001), 0.0, 1.0)
	var mmi: MultiMeshInstance3D = node.get_meta("mm")
	var mm := mmi.multimesh
	var info: Array = node.get_meta("info")
	var pl := places(inst, node, t)
	var sm: float = inst.scale_mul if inst != null else 1.0
	var dis := disperse_at >= 0.0 and k > disperse_at
	var base: Array = places(inst, node, disperse_at * life) if dis else []
	var sc_ctr := scatter_center
	if scatter_from != "none":
		sc_ctr = _ctx(inst, node, t).anchor(scatter_from) + scatter_center
	for i in mini(pl.size(), mm.instance_count):
		var e: Array = pl[i]
		var inf: Dictionary = info[i]
		var p: Vector3 = e[0]
		var b: Basis = e[1]
		var s: Vector3 = e[2]
		var vis: bool = e[3]
		if assemble > 0.0:
			var w0 := assemble_start + float(inf["stagger"]) * assemble * assemble_stagger
			var w := (k - w0) / maxf(assemble * (1.0 - assemble_stagger * 0.999), 0.001)
			var a := ease_k(clampf(w, 0.0, 1.0), 2.2)
			var from: Vector3 = sc_ctr + (inf["scatter"] as Vector3) * scatter_radius
			var arc := Vector3.UP * sin(PI * a) * 0.4 * scatter_radius * (0.3 + float(inf["stagger"]))
			p = from.lerp(p, a) + arc
			b = Basis(inf["axis"], (1.0 - a) * 6.0).orthonormalized() * b
			vis = vis or a > 0.0
			if a <= 0.0:
				vis = false
		if dis:
			var e0: Array = base[i]
			var dt := (k - disperse_at) * life
			var mid: Vector3 = e0[4]
			var dir: Vector3 = (e0[0] as Vector3) - mid
			dir = (dir.normalized() if dir.length() > 0.001 else Vector3.UP) + (inf["spread"] as Vector3) * 0.5
			var v := dir.normalized() * disperse_speed * (0.6 + 0.8 * float(inf["stagger"])) + Vector3.UP * disperse_speed * 0.4
			p = (e0[0] as Vector3) + v * dt + Vector3.DOWN * 0.5 * disperse_gravity * dt * dt
			if p.y < 0.02:
				p.y = 0.02
			b = Basis(inf["axis"], deg_to_rad(disperse_spin) * dt).orthonormalized() * (e0[1] as Basis)
			s = e0[2]
			vis = e0[3]
		if not vis or s.length() < 0.00001:
			mm.set_instance_transform(i, Transform3D(Basis.from_scale(Vector3.ONE * 0.00001), p * sm))
			continue
		mm.set_instance_transform(i, Transform3D(b.scaled_local(s) * sm, p * sm))
		mm.set_instance_color(i, Color(1, 1, 1, 1))
	var m := mmi.material_override as ShaderMaterial
	m.set_shader_parameter("fx_time", t)
	m.set_shader_parameter("alpha_mul", fade(k, fade_in, fade_out))
	MatStack.apply(m, k)
	if not deform.is_empty() and mm.mesh != null:
		Deform.apply(m, deform, k, t, life, mm.mesh.get_aabb(), [], size)


## Events: `hit` where each piece lands in its place at the end of assembling, `floor` where dispersed pieces land.
func events(inst, node: Node3D, kind: String) -> Array:
	var sm: float = inst.scale_mul if inst != null else 1.0
	var out := []
	if kind == "hit" and assemble > 0.0:
		var tt := minf((assemble_start + assemble) * life, life)
		var pl := places(inst, node, tt)
		var step := maxi(pl.size() / 6, 1)
		for i in range(0, pl.size(), step):
			out.append({"t": tt, "p": (pl[i][0] as Vector3) * sm, "at": tt})
	elif kind == "floor" and disperse_at >= 0.0:
		var tt := minf(disperse_at * life + 0.4, life)
		var pl := places(inst, node, disperse_at * life)
		var step := maxi(pl.size() / 6, 1)
		for i in range(0, pl.size(), step):
			var p: Vector3 = pl[i][0]
			out.append({"t": tt, "p": Vector3(p.x, 0.0, p.z) * sm, "at": tt})
	return out
