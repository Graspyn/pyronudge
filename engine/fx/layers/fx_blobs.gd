extends "res://fx/layers/fx_layer.gd"
## Blobs layer (docs/any-shape-any-motion.md, step 2): metaballs, up to 16 spheres that merge and split as one smooth
## surface (goo, water bulges, lava, flesh), drawn by marching rays in the shader (fx_blobs.gdshader), so they run in the
## web player and look solid from every side.
##
## Where the blobs are (`mode`, round `offset`, or the anchor `center_from` read every frame):
## - erupt: thrown up and out in a cone of `cone_deg` at `speed`, falling with `gravity`, squashed on the floor
## - orbit: circling at `spread` m, `orbit_speed` degrees per second, at seeded heights up to `height`
## - rise: rising from the floor at `speed`, swaying `spread` m
## - cluster: a seeded clump of `spread` m that wobbles in place
## - curve: evenly along `curves` (fx_curves.gd), sliding by `flow_along` (lengths per second): a body of goo
## `gather` keys ([[k, 0 .. 1], ...]) pull every blob back to the centre (1 = one ball, `gather_grow` larger): goo that
## erupts and draws back into a ball. Size `radius` x seeded `size_jitter`, grown over `grow_in` and shrunk over
## `shrink_out` (shares of the life). `wobble` m of seeded noise per blob. Surface: `merge` (metres over which blobs melt
## together), `bumps` and `bump_scale` (noise on the surface), lit by the stage (`shading`), `clarity` for water.
## Events: `floor` where erupted blobs land.

const Curves := preload("res://fx/fx_curves.gd")
const MatStack := preload("res://fx/fx_material.gd")
const SHADER := preload("res://fx/fx_blobs.gdshader")
const MAX := 16

@export var count := 8
@export var offset := Vector3(0, 0.4, 0)
@export_enum("none", "root", "ground", "hips", "chest", "head", "hand_l", "hand_r", "weapon_grip", "weapon_tip", "foot_l",
	"foot_r", "target:root", "target:ground", "target:hips", "target:chest", "target:head", "target:hand_l",
	"target:hand_r", "target:weapon_grip", "target:weapon_tip", "target:foot_l", "target:foot_r") var center_from: String = "none"
@export_enum("erupt", "orbit", "rise", "cluster", "curve") var mode: String = "cluster"
@export var radius := 0.3
@export_range(0.0, 1.0) var size_jitter := 0.35
@export_range(0.0, 1.0) var grow_in := 0.15
@export_range(0.0, 1.0) var shrink_out := 0.2
@export var speed := 4.0
@export var cone_deg := 35.0
@export var gravity := 9.0
@export var spread := 0.6
@export var orbit_speed := 120.0
@export var height := 1.0
@export var curves: Array = []
@export var flow_along := 0.0
## [[k, 0 .. 1], ...] pull to the centre over the life
@export var gather: Array = []
@export var gather_grow := 0.8
@export var wobble := 0.08
@export var wobble_speed := 1.5
@export var merge := 0.35
@export var bumps := 0.02
@export var bump_scale := 5.0
@export var flow := 0.6
@export_enum("lit", "unshaded") var shading: String = "lit"
@export var roughness := 0.25
@export var specular := 0.7
@export var rim := 0.4
@export var rim_value := 0.9
@export var fill := 0.25
@export_range(0.0, 1.0) var clarity := 0.0
@export var fade_in := 0.0
@export var fade_out := 0.1


func build(inst) -> Node3D:
	var root := Node3D.new()
	var mi := MeshInstance3D.new()
	mi.name = "Blobs"
	var box := BoxMesh.new()
	box.size = Vector3.ONE
	mi.mesh = box
	mi.top_level = true
	var m := ShaderMaterial.new()
	m.shader = SHADER
	m.set_shader_parameter("ramp_tex", inst.ramp if inst != null else null)
	m.set_shader_parameter("ramp_lo", ramp_lo)
	m.set_shader_parameter("ramp_hi", ramp_hi)
	m.set_shader_parameter("brightness", brightness * intensity)
	m.set_shader_parameter("unlit", 1.0 if shading == "unshaded" else 0.0)
	m.set_shader_parameter("roughness_v", roughness)
	m.set_shader_parameter("specular_v", specular)
	m.set_shader_parameter("rim", rim)
	m.set_shader_parameter("rim_value", rim_value)
	m.set_shader_parameter("fill", fill)
	m.set_shader_parameter("clarity", clarity)
	m.set_shader_parameter("merge", merge)
	m.set_shader_parameter("bumps", bumps)
	m.set_shader_parameter("bump_scale", bump_scale)
	m.set_shader_parameter("flow", flow)
	m.render_priority = priority
	mi.material_override = m
	mi.cast_shadow = GeometryInstance3D.SHADOW_CASTING_SETTING_OFF
	root.add_child(mi)
	root.set_meta("mesh", mi)
	var rng := RandomNumberGenerator.new()
	rng.seed = (inst.rng.seed if inst != null else 0) + 7717
	var info := []
	for i in mini(count, MAX):
		var a := rng.randf() * TAU
		var c := deg_to_rad(cone_deg) * sqrt(rng.randf())
		info.append({"dir": Vector3(sin(c) * cos(a), cos(c), sin(c) * sin(a)), "size": 1.0 + (rng.randf() * 2.0 - 1.0) * size_jitter,
			"sp": 0.7 + 0.6 * rng.randf(), "ph": rng.randf() * TAU, "h": rng.randf(), "r": rng.randf(),
			"off": Vector3(rng.randf() * 2.0 - 1.0, rng.randf() * 2.0 - 1.0, rng.randf() * 2.0 - 1.0).limit_length(1.0),
			"delay": rng.randf()})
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


## The blobs at local time `t`: Array of Vector4 (position in the layer's frame, radius), before the effect's scale.
func blobs_at(inst, node: Node3D, t: float) -> Array:
	var k := clampf(t / maxf(life, 0.001), 0.0, 1.0)
	var info: Array = node.get_meta("info")
	var ctx := _ctx(inst, node, t)
	var c := offset
	if center_from != "none":
		c = ctx.anchor(center_from) + offset
	var g := clampf(float(MatStack.sample(gather, k, 0.0)), 0.0, 1.0) if not gather.is_empty() else 0.0
	var env := 1.0
	if grow_in > 0.0:
		env = minf(env, ease_k(clampf(k / grow_in, 0.0, 1.0), 2.0))
	if shrink_out > 0.0:
		env = minf(env, clampf((1.0 - k) / shrink_out, 0.0, 1.0))
	var along := []
	if mode == "curve":
		for spec in curves:
			if spec is Dictionary:
				for ci in Curves.copies(spec):
					along.append(Curves.evaluate(spec, ctx, 32, ci))
	var out := []
	var n := info.size()
	for i in n:
		var d: Dictionary = info[i]
		var p := c
		var r := radius * float(d["size"])
		match mode:
			"erupt":
				var tt := maxf(t - float(d["delay"]) * 0.12, 0.0)
				var v: Vector3 = (d["dir"] as Vector3) * speed * float(d["sp"])
				p = c + v * tt + Vector3.DOWN * 0.5 * gravity * tt * tt
				if p.y < r * 0.35:
					p.y = r * 0.35
					r *= 1.15
			"orbit":
				var a: float = float(d["ph"]) + deg_to_rad(orbit_speed) * t * (0.8 + 0.4 * float(d["sp"]))
				p = c + Vector3(cos(a) * spread, float(d["h"]) * height, sin(a) * spread)
			"rise":
				var y := fposmod(float(d["h"]) * height + speed * 0.3 * t * float(d["sp"]), maxf(height, 0.01))
				p = c + Vector3(sin(t * 1.3 + float(d["ph"])) * spread * 0.5 * float(d["r"]), y, cos(t * 1.1 + float(d["ph"])) * spread * 0.5 * float(d["r"]))
			"cluster":
				p = c + (d["off"] as Vector3) * spread
			"curve":
				if not along.is_empty():
					var per := ceili(float(n) / float(along.size()))
					var co: Curves.Out = along[mini(i / maxi(per, 1), along.size() - 1)]
					var j := i % maxi(per, 1)
					var u := fposmod((float(j) + 0.5) / float(per) + flow_along * t, 1.0)
					if co.visible and co.pts.size() > 1:
						var x := u * float(co.pts.size() - 1)
						var j0 := mini(int(x), co.pts.size() - 2)
						p = co.pts[j0].lerp(co.pts[j0 + 1], x - float(j0))
					else:
						r = 0.0
		if wobble > 0.0:
			var q := Vector3(float(d["ph"]) * 3.0, t * wobble_speed, float(i) * 1.7)
			p += Vector3(Curves.noise3(q), Curves.noise3(q + Vector3(13.1, 0, 0)), Curves.noise3(q + Vector3(0, 0, 29.3))) * wobble
		if g > 0.0:
			p = p.lerp(c, g)
			r *= 1.0 + gather_grow * g
		out.append(Vector4(p.x, p.y, p.z, r * env))
	return out


func update(inst, node: Node3D, t: float) -> void:
	var k := clampf(t / maxf(life, 0.001), 0.0, 1.0)
	var mi: MeshInstance3D = node.get_meta("mesh")
	var m := mi.material_override as ShaderMaterial
	var sm: float = inst.scale_mul if inst != null else 1.0
	var xf: Transform3D = node.global_transform if node.is_inside_tree() else node.transform
	var bl := blobs_at(inst, node, t)
	var arr := PackedVector4Array()
	arr.resize(MAX)
	var lo := Vector3(INF, INF, INF)
	var hi := -lo
	var pad := merge + bumps * 2.0 + 0.02
	var n := 0
	for b in bl:
		var w: Vector3 = xf * (Vector3(b.x, b.y, b.z) * sm)
		var r: float = b.w * sm
		arr[n] = Vector4(w.x, w.y, w.z, r)
		n += 1
		if r > 0.0:
			lo = lo.min(w - Vector3.ONE * (r + pad * sm))
			hi = hi.max(w + Vector3.ONE * (r + pad * sm))
	if lo.x > hi.x:
		lo = xf.origin
		hi = lo + Vector3.ONE * 0.01
	mi.global_transform = Transform3D(Basis.from_scale(hi - lo), (lo + hi) * 0.5)
	m.set_shader_parameter("blobs", arr)
	m.set_shader_parameter("blob_count", n)
	m.set_shader_parameter("box_min", lo)
	m.set_shader_parameter("box_max", hi)
	m.set_shader_parameter("merge", merge * sm)
	m.set_shader_parameter("bumps", bumps * sm)
	m.set_shader_parameter("bump_scale", bump_scale / maxf(sm, 0.0001))
	m.set_shader_parameter("fx_time", t)
	m.set_shader_parameter("alpha_mul", fade(k, fade_in, fade_out) * opacity)


func events(inst, node: Node3D, kind: String) -> Array:
	if kind != "floor" or mode != "erupt":
		return []
	var sm: float = inst.scale_mul if inst != null else 1.0
	var out := []
	var info: Array = node.get_meta("info")
	var c := offset
	for d in info:
		var v: Vector3 = (d["dir"] as Vector3) * speed * float(d["sp"])
		# when the blob comes down to the floor: c.y + v.y t - g t^2 / 2 = 0
		var disc := v.y * v.y + 2.0 * gravity * maxf(c.y, 0.0)
		var tt := (v.y + sqrt(disc)) / maxf(gravity, 0.001) + float(d["delay"]) * 0.12
		if tt < life:
			var p := c + v * tt
			out.append({"t": tt, "p": Vector3(p.x, 0.0, p.z) * sm, "at": tt})
	return out
