extends "res://fx/layers/fx_layer.gd"
## Procedural mesh FX. ARC: slash band with a sweeping head. WAVE: expanding shock wall. PILLAR: light
## column. DOME: shield / blast bubble with fresnel edge. SPIRAL: helix ribbon (tornado, level-up).
## CONE: upward funnel. Mesh is unit-sized; radius/height animate through the transform.

enum Kind { ARC, WAVE, PILLAR, DOME, SPIRAL, CONE }

@export var kind := Kind.ARC
@export var texture := "slash"
@export var radius_from := 1.0
@export var radius_to := 1.0
@export var radius_ease := 2.0
@export var pop := 0.0
@export var width := 0.4  ## ARC: band width (share of radius); others: height
@export var width_to := -1.0
@export var arc_deg := 180.0
@export var yaw_deg := 0.0
@export var tilt_deg := 0.0
@export var roll_deg := 0.0
@export var offset := Vector3.ZERO
@export var sweep := false
@export var sweep_tail := 0.7  ## soft length of the tail end
@export var sweep_in := 0.35  ## share of life the head needs to cross the arc; then the tail catches up
@export var uv_scroll := Vector2.ZERO
@export var spin_speed := 0.0
@export var turns := 2.0  ## SPIRAL
@export var fresnel := 0.0
@export var fade_in := 0.0
@export var fade_out := 0.4
@export var erosion_from := 0.0
@export var erosion_to := 0.0
@export var noise_amount := 0.0
@export var segments := 40
@export var face_cam := false  ## ARC: plane tilted towards the camera, yaw = in-plane rotation
@export var taper := 0.0  ## ARC: 1 = crescent (thick middle, pointed ends)
## the material stack (docs/mesh-materials.md); empty = the layer's own shader as before. With a stack, `texture`,
## `uv_scroll` and `fresnel` are its defaults for base.tex, base.scroll and fresnel.amount, `erosion_from` ->
## `erosion_to` drives erode.amount unless the stack keys it, and `noise_amount` is not used.
@export var material := {}

const MatStack := preload("res://fx/fx_material.gd")


func build(inst) -> Node3D:
	var mi := MeshInstance3D.new()
	mi.mesh = _mesh()
	if not material.is_empty():
		var over := {"base": {"tex": texture, "scroll": [uv_scroll.x, uv_scroll.y]}, "fresnel": {"amount": fresnel}}
		var ms := MatStack.make(inst, self, MatStack.resolve(material, over))
		if sweep:
			ms.set_shader_parameter("sweep_tail", sweep_tail)
		mi.material_override = ms
		mi.cast_shadow = GeometryInstance3D.SHADOW_CASTING_SETTING_OFF
		mi.set_meta("yaw0", inst.rng.randf_range(-15.0, 15.0))
		return mi
	var m := make_material(inst, inst.lib.tex(texture))
	m.set_shader_parameter("uv_scroll", uv_scroll)
	m.set_shader_parameter("noise_amount", noise_amount)
	m.set_shader_parameter("noise_scale", Vector2(3, 1))
	m.set_shader_parameter("noise_scroll", Vector2(0.3, -0.6))
	m.set_shader_parameter("fresnel", fresnel)
	if sweep:
		m.set_shader_parameter("sweep_tail", sweep_tail)
	mi.material_override = m
	mi.cast_shadow = GeometryInstance3D.SHADOW_CASTING_SETTING_OFF
	mi.set_meta("yaw0", inst.rng.randf_range(-15.0, 15.0))
	return mi


func _mesh() -> ArrayMesh:
	var st := SurfaceTool.new()
	st.begin(Mesh.PRIMITIVE_TRIANGLES)
	var n := segments
	if kind == Kind.DOME:
		var rings := 10
		for j in rings:
			for i in n:
				var quad := [[i, j], [i + 1, j], [i, j + 1], [i + 1, j], [i + 1, j + 1], [i, j + 1]]
				for q in quad:
					var u := float(q[0]) / n
					var v := float(q[1]) / rings
					var a := u * TAU
					var el := v * PI * 0.5
					var p := Vector3(cos(a) * cos(el), sin(el), sin(a) * cos(el))
					st.set_normal(p)
					st.set_uv(Vector2(u * 3.0, 1.0 - v))
					st.add_vertex(p)
		return st.commit()
	var verts: Array[Vector3] = []
	var uvs: Array[Vector2] = []
	var span := deg_to_rad(arc_deg) if kind == Kind.ARC else TAU
	var steps := n * (3 if kind == Kind.SPIRAL else 1)
	for i in steps + 1:
		var u := float(i) / steps
		match kind:
			Kind.ARC:
				var a := -span / 2 + span * u
				var c := Vector3(cos(a), 0, sin(a))
				verts.append(c); uvs.append(Vector2(u, 0.0))
				var wt := width * lerpf(1.0, pow(sin(u * PI), 0.7), taper)
				verts.append(c * (1.0 - wt)); uvs.append(Vector2(u, 1.0))
			Kind.SPIRAL:
				var a := u * TAU * turns
				var c := Vector3(cos(a), u, sin(a)) * Vector3(1.0 - 0.5 * u, 1.0, 1.0 - 0.5 * u)
				verts.append(c); uvs.append(Vector2(u * turns, 1.0))
				verts.append(c + Vector3.UP * 0.18); uvs.append(Vector2(u * turns, 0.0))
			_:
				var a := u * TAU
				var c := Vector3(cos(a), 0, sin(a))
				var top := 1.0
				if kind == Kind.WAVE:
					top = 1.12
				elif kind == Kind.CONE:
					top = 2.2
				verts.append(c); uvs.append(Vector2(u * 3.0, 1.0))
				verts.append(c * top + Vector3.UP); uvs.append(Vector2(u * 3.0, 0.0))
	for i in steps:
		var a0 := i * 2
		for idx in [a0, a0 + 1, a0 + 2, a0 + 1, a0 + 3, a0 + 2]:
			st.set_uv(uvs[idx])
			st.add_vertex(verts[idx])
	return st.commit()


func update(inst, node: Node3D, t: float) -> void:
	var k := t / life
	var mi := node as MeshInstance3D
	var e: float = ease_back(k, pop) if pop > 0.0 else ease_k(k, radius_ease)
	var r: float = lerpf(radius_from, radius_to, e) * inst.scale_mul
	var w: float = lerpf(width, width_to if width_to >= 0.0 else width, ease_k(k, 2.0)) * inst.scale_mul
	var yaw := deg_to_rad(yaw_deg + float(mi.get_meta("yaw0"))) + spin_speed * t
	var b := Basis(Vector3.UP, yaw) * Basis(Vector3.RIGHT, deg_to_rad(tilt_deg)) * Basis(Vector3.FORWARD, deg_to_rad(roll_deg))
	if face_cam:
		b = Basis(Vector3.UP, deg_to_rad(roll_deg)) * Basis(Vector3.RIGHT, deg_to_rad(tilt_deg)) * Basis(Vector3.UP, yaw)
	if kind == Kind.ARC:
		b = b * Basis.from_scale(Vector3(r, 1, r))
	elif kind == Kind.DOME:
		b = b * Basis.from_scale(Vector3(r, w, r))
	else:
		b = b * Basis.from_scale(Vector3(r, w, r))
	mi.transform = Transform3D(b, offset * inst.scale_mul)
	var m := mi.material_override as ShaderMaterial
	m.set_shader_parameter("fx_time", t)
	m.set_shader_parameter("alpha_mul", fade(k, fade_in, fade_out))
	if not material.is_empty():
		MatStack.apply(m, clampf(k, 0.0, 1.0))
		if not (material.get("keys", {}) as Dictionary).has("erode.amount") and not (material.get("erode", {}) as Dictionary).has("amount"):
			m.set_shader_parameter("erosion", lerpf(erosion_from, erosion_to, k))
	else:
		m.set_shader_parameter("erosion", lerpf(erosion_from, erosion_to, k))
	if sweep:
		m.set_shader_parameter("sweep_head", ease_k(clampf(k / sweep_in, 0.0, 1.0), 2.0) * 1.05)
		m.set_shader_parameter("sweep_from", lerpf(-sweep_tail, 1.0, ease_k(clampf((k - sweep_in) / (1.0 - sweep_in), 0.0, 1.0), 0.6)))
