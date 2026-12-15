extends "res://fx/layers/fx_layer.gd"
## Sweep layer (docs/any-shape-any-motion.md, section 2): a profile swept along animated curves (fx_curves.gd). One
## layer covers tentacles, vines, roots, chains of light, serpents, whips, energy ropes and horns (a circle or star along
## a bent curve), a vortex funnel, rings and crowns (a lathe: a circle along a straight line, its radius from
## `width_keys`) and extruded shapes (a star or custom polygon along a short line, with `caps`).
##
## `curves` is a list of curve specs; each may make `count` copies. Every frame each curve is evaluated (grow, wiggle,
## seek, coil ... are curve mods) and a tube is built round it: radius `width` at the root to `tip` at the end
## (`taper` bends the profile), times `width_keys` along the length ([[u, factor], ...], u 0 root to 1 tip), with
## `pulse` bulges running along it and `twist` degrees of turn along the length (plus `twist_speed` per second). While a
## curve grows (an `extend` grow), its front is rounded over `front` of the length. A curve with a `travel` mod is a body
## moving along a path (a serpent): its widths run from the tail to the head of the visible body.
##
## Shading: `lit` (default) is a solid lit by the stage (wet specular, back-light rim, `fill`), `unshaded` draws like a
## mesh layer (blend by `additive`). The material stack (docs/mesh-materials.md) colours it; U runs round the profile,
## V along the length (`tile` repeats over the whole curve).
##
## `head` (off when empty) puts a creature head on the tip of every curve, so a travelling body reads as a serpent or a
## dragon: {"kind": "serpent" | "dragon" (two swept-back horns), "size": head length in metres (0 = three times the body's
## radius near the tip), "width": its width as a share of that, "jaw": degrees the mouth stands open, "jaw_keys":
## [[k, degrees], ...] over the life, "eyes": palette value of the glowing eyes and fangs (below 0 = none), "eye_glow":
## their brightness}. The head takes the body's material, the eyes are drawn additive.

const MatStack := preload("res://fx/fx_material.gd")
const Curves := preload("res://fx/fx_curves.gd")
const Tube := preload("res://fx/fx_tube.gd")
const Deform := preload("res://fx/fx_deform.gd")
const Heads := preload("res://fx/fx_heads.gd")

## curve specs (fx_curves.gd): [{"source": ..., "mods": [...], "keys": {...}, "count": n}, ...]
@export var curves: Array = [{"source": "path", "from": [0, 0, 0], "to": [2, 0, 0], "arc": 1.2}]
@export_enum("circle", "blade", "star", "square", "ribbon", "poly") var profile: String = "circle"
@export var sides := 10
## star: points and inner radius (share); blade: thickness as a share of the width; poly: [[x, y], ...]
@export var star_points := 5
@export var star_inner := 0.5
@export var aspect := 0.3
@export var custom_profile: Array = []
## radius (m) at the root and at the tip, the profile between them: tip + (width - tip) * (1 - u) ^ taper
@export var width := 0.12
@export var tip := 0.02
@export var taper := 1.0
## [[u, factor], ...] along the length, multiplies the radius (a lathe profile, a bulb, a blade's belly)
@export var width_keys: Array = []
## share of the length rounded off at a growing front
@export var front := 0.06
@export var twist := 0.0
@export var twist_speed := 0.0
## bulges running from root to tip: share of the radius, bulges over the length, per second
@export var pulse := 0.0
@export var pulse_freq := 2.5
@export var pulse_speed := 1.5
## alpha along the length: the root end and the tip end fade over these shares (0 = hard)
@export_range(0.0, 1.0) var soft_root := 0.0
@export_range(0.0, 1.0) var soft_tip := 0.0
## which way a flat profile (ribbon, blade) lies (spec 95a): `curve` its curve's own frame (as before; a ribbon along
## a ground path can stand up as a wall), `up` flat on the ground (a crack, a stream along the floor), `camera` its
## width across the view, so it never shows edge-on
@export_enum("curve", "up", "camera") var face: String = "curve"
@export var segments := 48
@export var caps := false
@export var tile := 1.0
@export_enum("lit", "unshaded") var shading: String = "lit"
@export var roughness := 0.35
@export var specular := 0.6
@export var rim := 0.3
@export var rim_value := 0.6
@export var fill := 0.3
## colour of the back of the tube (vertex colour, the side away from the curve's first normal): 1 = even
@export_range(0.0, 1.0) var back_value := 1.0
@export var fade_in := 0.0
@export var fade_out := 0.15
## keyed layer values over the life: {"width": [[k, v], ...], "tip": ..., "twist": ..., "pulse": ...}
@export var keys := {}
@export var material := {}
## deformers (fx_deform.gd) on the built tube, e.g. a melt or a noise; ranges in the layer's metres
@export var deform: Array = []
## a creature head on each curve's tip (see above); {} = none
@export var head := {}

const HEAD := {"kind": "serpent", "size": 0.0, "width": 1.0, "jaw": 18.0, "jaw_keys": [], "eyes": 0.97, "eye_glow": 1.6}


func _stack() -> Dictionary:
	return material


func build(inst) -> Node3D:
	var root := Node3D.new()
	var mi := MeshInstance3D.new()
	mi.name = "Sweep"
	mi.mesh = ArrayMesh.new()
	var dfm := Deform.active(deform)
	var mat := MatStack.make(inst, self, MatStack.resolve(_stack()), "", dfm)
	if shading == "lit":
		mat.shader = MatStack.SHADERS["lit_def" if dfm else "lit"]
		mat.set_shader_parameter("lit_roughness", roughness)
		mat.set_shader_parameter("lit_specular", specular)
		mat.set_shader_parameter("lit_rim", rim)
		mat.set_shader_parameter("lit_rim_value", rim_value)
		mat.set_shader_parameter("lit_fill", fill)
		mat.set_shader_parameter("floor_clip", 1.0)
	mi.material_override = mat
	mi.cast_shadow = GeometryInstance3D.SHADOW_CASTING_SETTING_OFF
	mi.extra_cull_margin = 64.0
	root.add_child(mi)
	root.set_meta("mesh", mi)
	var n := 0
	for c in curves:
		if c is Dictionary:
			n += Curves.copies(c)
	var prof := Tube.profile(profile, maxi(sides, 3), star_points, star_inner, aspect, custom_profile)
	root.set_meta("prof", prof)
	root.set_meta("strands", n)
	root.set_meta("index", Tube.indices(n, maxi(segments, 2), (prof[0] as Array).size(), caps))
	root.set_meta("seed", inst.rng.seed if inst != null else 0)
	if not head.is_empty():
		_build_heads(inst, root, mat, n)
	return root


func _hv(name: String):
	return head.get(name, HEAD[name])


## One skull, jaw and pair of eyes per strand, hidden until the first update places them.
func _build_heads(inst, root: Node3D, mat: ShaderMaterial, n: int) -> void:
	var parts := Heads.parts(str(_hv("kind")))
	var eye_mat: ShaderMaterial = null
	if float(_hv("eyes")) >= 0.0:
		eye_mat = MatStack.make(inst, self, MatStack.resolve({}), "add")
		eye_mat.set_shader_parameter("ramp_lo", float(_hv("eyes")))
		eye_mat.set_shader_parameter("ramp_hi", float(_hv("eyes")))
		eye_mat.set_shader_parameter("brightness", float(_hv("eye_glow")) * intensity)
		eye_mat.render_priority = mat.render_priority + 1
	var heads := []
	for i in n:
		var h := Node3D.new()
		h.name = "Head%d" % i
		h.visible = false
		for part in ["skull", "jaw", "glow"]:
			if part == "glow" and eye_mat == null:
				continue
			var m := MeshInstance3D.new()
			m.name = part
			m.mesh = parts[part]
			m.material_override = eye_mat if part == "glow" else mat
			m.cast_shadow = GeometryInstance3D.SHADOW_CASTING_SETTING_OFF
			if part == "jaw":
				m.position = Vector3(0.0, Heads.HINGE.y, Heads.HINGE.x)
			h.add_child(m)
		root.add_child(h)
		heads.append(h)
	root.set_meta("heads", heads)
	root.set_meta("eye_mat", eye_mat)


## Places each head on its curve's tip: looking along the tip's direction, upright (the curve's own normal when the tip
## points straight up or down), sized by the body's widest radius near the tip.
func _place_heads(node: Node3D, outs: Array, head_r: PackedFloat32Array, sm: float, k: float, t: float, alpha: float) -> void:
	var heads: Array = node.get_meta("heads")
	var jaw := float(_hv("jaw"))
	var jk: Array = _hv("jaw_keys")
	if not jk.is_empty():
		jaw = float(MatStack.sample(jk, k, jaw))
	var hs := float(_hv("size"))
	var hw := float(_hv("width"))
	for i in heads.size():
		var h: Node3D = heads[i]
		var co: Curves.Out = outs[i] if i < outs.size() else null
		if co == null or not co.visible or co.pts.size() < 2 or head_r[i] <= 0.0001:
			h.visible = false
			continue
		var n := co.pts.size() - 1
		var tip: Vector3 = co.pts[n]
		var fwd: Vector3 = tip - co.pts[maxi(n - 3, 0)]
		if fwd.length() < 0.0001:
			h.visible = false
			continue
		fwd = fwd.normalized()
		var up_ref := Vector3.UP
		if absf(fwd.dot(Vector3.UP)) > 0.97:
			var fr: Array = Curves.frames(co.pts, co.hint)
			up_ref = (fr[1] as PackedVector3Array)[n]
		var x := up_ref.cross(fwd).normalized()
		var y := fwd.cross(x).normalized()
		var r: float = (hs / Heads.LENGTH) if hs > 0.0 else head_r[i]
		# the head grows in with the body: full size once a body of four head radii shows
		r *= smoothstep(0.0, 1.0, co.length / maxf(r * 4.0, 0.0001))
		if r <= 0.0001:
			h.visible = false
			continue
		var b := Basis(x * r * hw, y * r, fwd * r) * sm
		h.transform = Transform3D(b, (tip - fwd * r * 0.7) * sm)
		var jm := h.get_node_or_null("jaw") as MeshInstance3D
		if jm != null:
			jm.rotation = Vector3(deg_to_rad(jaw), 0.0, 0.0)
		h.visible = alpha > 0.001
	var em = node.get_meta("eye_mat")
	if em != null:
		(em as ShaderMaterial).set_shader_parameter("fx_time", t)
		(em as ShaderMaterial).set_shader_parameter("alpha_mul", alpha)


func _kv(name: String, k: float) -> float:
	var v: float = get(name)
	if keys.has(name):
		v = float(MatStack.sample(keys[name], k, v))
	return v


## The curves at local time `t`: an Array of Curves.Out (one per copy), in the layer's frame.
func evaluate(inst, node: Node3D, t: float) -> Array:
	var ctx := Curves.Ctx.new()
	ctx.inst = inst
	ctx.node = node
	ctx.life = life
	ctx.start = start
	ctx.t = t
	ctx.seed = int(node.get_meta("seed", 0)) if node != null else 0
	var out := []
	var nseg := maxi(segments, 2)
	for c in curves:
		if not (c is Dictionary):
			continue
		for ci in Curves.copies(c):
			out.append(Curves.evaluate(c, ctx, nseg, ci))
	return out


func update(inst, node: Node3D, t: float) -> void:
	var k := clampf(t / maxf(life, 0.001), 0.0, 1.0)
	var prof: Array = node.get_meta("prof")
	var ring := (prof[0] as Array).size()
	var nseg := maxi(segments, 2)
	var outs := evaluate(inst, node, t)
	var sm: float = inst.scale_mul if inst != null else 1.0
	var per := (nseg + 1) * ring + (2 if caps else 0)
	var verts := PackedVector3Array()
	var norms := PackedVector3Array()
	var uvs := PackedVector2Array()
	var cols := PackedColorArray()
	verts.resize(outs.size() * per)
	norms.resize(outs.size() * per)
	uvs.resize(outs.size() * per)
	cols.resize(outs.size() * per)
	var w0 := _kv("width", k)
	var w1 := _kv("tip", k)
	var tw := deg_to_rad(_kv("twist", k))
	var tws := deg_to_rad(twist_speed) * t
	var pl := _kv("pulse", k)
	var radii := PackedFloat32Array()
	var vco := PackedFloat32Array()
	var twa := PackedFloat32Array()
	var alpha := PackedFloat32Array()
	radii.resize(nseg + 1)
	vco.resize(nseg + 1)
	alpha.resize(nseg + 1)
	if tw != 0.0 or tws != 0.0:
		twa.resize(nseg + 1)
	var vi := 0
	var with_head := not head.is_empty()
	var head_r := PackedFloat32Array()
	for o in outs:
		var co := o as Curves.Out
		var u_start: float = co.u[0]
		var u_end: float = co.u[nseg]
		var growing := u_end < 0.999 and not co.body
		# a travelling body thickens in with its length, so a body that has only just set out is not a flat disc
		var body_k := smoothstep(0.0, 1.0, co.length / maxf(6.0 * maxf(w0, w1), 0.001)) if co.body else 1.0
		for j in nseg + 1:
			var u: float = co.u[j]
			if co.body:
				u = (u - u_start) / maxf(u_end - u_start, 0.0001)
			var r := w1 + (w0 - w1) * pow(clampf(1.0 - u, 0.0, 1.0), taper)
			if not width_keys.is_empty():
				r *= float(MatStack.sample(width_keys, u, 1.0))
			if pl > 0.0:
				r *= 1.0 + pl * maxf(sin(TAU * (pulse_freq * u - pulse_speed * t)), 0.0)
			if growing and front > 0.0:
				r *= sqrt(clampf((u_end - u) / front, 0.0, 1.0))
			radii[j] = r * body_k if co.visible else 0.0
			vco[j] = u * tile
			var a := 1.0
			if soft_root > 0.0:
				a *= smoothstep(0.0, soft_root, u)
			if soft_tip > 0.0:
				a *= smoothstep(0.0, soft_tip, 1.0 - u)
			alpha[j] = a
			if not twa.is_empty():
				twa[j] = tw * u + tws
		if with_head:
			# the widest radius near the tip, and never under half the body's widest (a tapered tip keeps a real head)
			var hr := 0.0
			var hm := 0.0
			for j in nseg + 1:
				hm = maxf(hm, radii[j])
				if j >= int(nseg * 0.7):
					hr = maxf(hr, radii[j])
			head_r.append(maxf(hr, hm * 0.5))
		vi = Tube.write(co.pts, _first_normal(inst, node, co, sm), radii, vco, prof, twa, sm, verts, norms, uvs, cols, vi, back_value, caps, alpha)
	var mi: MeshInstance3D = node.get_meta("mesh")
	Tube.commit(mi, verts, norms, uvs, cols, node.get_meta("index"))
	var m := mi.material_override as ShaderMaterial
	m.set_shader_parameter("fx_time", t)
	m.set_shader_parameter("alpha_mul", fade(k, fade_in, fade_out))
	if with_head:
		_place_heads(node, outs, head_r, sm, k, t, fade(k, fade_in, fade_out))
	if shading == "lit":
		m.set_shader_parameter("floor_y", (inst.global_position.y if inst != null and inst.is_inside_tree() else 0.0) - 0.01)
	MatStack.apply(m, k)
	if not deform.is_empty():
		Deform.apply(m, deform, k, t, life, mi.mesh.get_aabb(), Deform.curve_in_mesh(deform, inst, node, mi, self, t))


## The frame's first normal (the profile's width runs along it): the curve's own, or by `face` across the curve
## horizontally (the profile lies flat) or across the view (its width faces the camera).
func _first_normal(inst, node: Node3D, co, sm: float) -> Vector3:
	if face == "curve" or co.pts.size() < 2:
		return co.hint
	var tan: Vector3 = co.pts[mini(2, co.pts.size() - 1)] - co.pts[0]
	if tan.length() < 0.00001:
		return co.hint
	tan = tan.normalized()
	var across := Vector3.UP
	if face == "camera" and inst != null and inst.camera != null and node != null and node.is_inside_tree():
		var eye: Vector3 = node.global_transform.affine_inverse() * (inst.camera.global_position as Vector3) / maxf(sm, 0.0001)
		var mid: Vector3 = co.pts[co.pts.size() / 2]
		across = (eye - mid).normalized()
	var n := tan.cross(across)
	if n.length() < 0.001:
		return co.hint
	return n.normalized()


## Events: `hit` where each curve's tip is at the end of its growth (or at the layer's middle), `floor` at each root.
func events(inst, node: Node3D, kind: String) -> Array:
	var sm: float = inst.scale_mul if inst != null else 1.0
	var out := []
	var tt := life * 0.5
	for c in curves:
		if c is Dictionary:
			for m in c.get("mods", []):
				if m is Dictionary and str(m.get("type", "")) == "grow":
					tt = life * (float(m.get("start", 0.0)) + float(m.get("in", 0.3)))
	var outs := evaluate(inst, node, minf(tt, life))
	for o in outs:
		var co := o as Curves.Out
		if co.pts.is_empty():
			continue
		match kind:
			"hit":
				out.append({"t": minf(tt, life), "p": co.pts[co.pts.size() - 1] * sm, "at": minf(tt, life)})
			"floor":
				out.append({"t": 0.0, "p": co.pts[0] * sm, "at": 0.0})
	return out
