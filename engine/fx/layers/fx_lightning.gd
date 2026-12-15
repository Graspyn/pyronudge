extends "res://fx/layers/fx_layer.gd"
## Jagged lightning bolts from `from` to `to` with side branches (v5 "reference look"):
## - core ribbon with the bolt_hd strip: white-hot centre, thin light band, saturated ragged edge;
## - per-point width that pinches and swells, branches taper to a point, joints are mitred (no notches);
## - a wide soft halo ribbon under it in the element colour (alpha-blended, so it tints instead of washing out).
## The shape is re-randomised every `refresh` seconds (flicker) from the instance seed, so captures repeat.

@export var from := Vector3(0, 6, 0)
@export var to := Vector3.ZERO
## format 0.2: the anchor the `to` end follows (`from` follows `anchor`); none = `to` stays in the layer's frame
@export_enum("none", "root", "ground", "hips", "chest", "head", "hand_l", "hand_r", "weapon_grip", "weapon_tip", "foot_l",
	"foot_r", "target:root", "target:ground", "target:hips", "target:chest", "target:head", "target:hand_l",
	"target:hand_r", "target:weapon_grip", "target:weapon_tip", "target:foot_l", "target:foot_r") var anchor_to: String = "none"
@export var bolts := 2
@export var segments := 14
@export var jag := 0.35
@export var branches := 3
@export var thickness := 0.22
@export var refresh := 0.05
@export var fade_out := 0.5
@export var texture := "bolt_hd"
@export var halo := 2.4           ## halo ribbon width as a multiple of the core width (0 = none)
@export var halo_opacity := 0.42
@export var taper := 0.55          ## main bolt: width at `to` relative to `from`


func build(inst) -> Node3D:
	var root := Node3D.new()
	if halo > 0.0:
		var hmi := MeshInstance3D.new()
		var was := additive
		additive = false
		var hm := make_material(inst, inst.lib.tex("bolt_halo"))
		additive = was
		hm.set_shader_parameter("ramp_lo", 0.0); hm.set_shader_parameter("ramp_hi", 1.0)
		hm.set_shader_parameter("brightness", 1.0)
		hm.set_shader_parameter("opacity", halo_opacity)
		hm.render_priority = -1
		hmi.material_override = hm
		hmi.name = "Halo"
		hmi.cast_shadow = GeometryInstance3D.SHADOW_CASTING_SETTING_OFF
		root.add_child(hmi)
	var mi := MeshInstance3D.new()
	var m := make_material(inst, inst.lib.tex(texture))
	if texture == "bolt_hd":  # the strip carries its own colour bands: map 0..1 straight onto the ramp
		m.set_shader_parameter("ramp_lo", 0.0); m.set_shader_parameter("ramp_hi", 1.0)
	mi.material_override = m
	mi.name = "Core"
	mi.cast_shadow = GeometryInstance3D.SHADOW_CASTING_SETTING_OFF
	root.add_child(mi)
	root.set_meta("seed", inst.rng.randi())
	root.set_meta("gen", -1)
	return root


func _path(rng: RandomNumberGenerator, a: Vector3, b: Vector3, n: int, amp: float) -> PackedVector3Array:
	var pts := PackedVector3Array()
	var d := b - a
	var side := d.cross(Vector3.FORWARD).normalized()
	if side.length() < 0.1:
		side = Vector3.RIGHT
	var side2 := d.cross(side).normalized()
	for i in n + 1:
		var u := float(i) / n
		var w := sin(u * PI)
		pts.append(a + d * u + (side * rng.randf_range(-1, 1) + side2 * rng.randf_range(-1, 1)) * amp * w * d.length() * 0.15)
	return pts


## Mitred camera-facing strip; widths[i] is the half width at point i.
func _ribbon(st: SurfaceTool, pts: PackedVector3Array, widths: PackedFloat32Array, cam: Vector3) -> void:
	var n := pts.size()
	var left := PackedVector3Array(); var right := PackedVector3Array()
	for i in n:
		var dir := (pts[mini(i + 1, n - 1)] - pts[maxi(i - 1, 0)]).normalized()
		var side := dir.cross((cam - pts[i]).normalized()).normalized() * widths[i]
		left.append(pts[i] - side); right.append(pts[i] + side)
	for i in n - 1:
		var u0 := float(i) / (n - 1); var u1 := float(i + 1) / (n - 1)
		var quad := [[left[i], Vector2(u0, 0)], [right[i], Vector2(u0, 1)], [right[i + 1], Vector2(u1, 1)],
			[left[i], Vector2(u0, 0)], [right[i + 1], Vector2(u1, 1)], [left[i + 1], Vector2(u1, 0)]]
		for q in quad:
			st.set_uv(q[1]); st.add_vertex(q[0])


func _widths(rng: RandomNumberGenerator, n: int, w0: float, w1: float) -> PackedFloat32Array:
	var ws := PackedFloat32Array()
	for i in n:
		var u := float(i) / maxf(n - 1, 1)
		ws.append(lerpf(w0, w1, u) * rng.randf_range(0.7, 1.15))
	return ws


func update(inst, node: Node3D, t: float) -> void:
	var gen := int(t / refresh)
	var k := t / life
	var sc: float = inst.scale_mul
	var core := node.get_node("Core") as MeshInstance3D
	var halo_mi: MeshInstance3D = node.get_node_or_null("Halo")
	if gen != int(node.get_meta("gen")):
		node.set_meta("gen", gen)
		var rng := RandomNumberGenerator.new()
		rng.seed = int(node.get_meta("seed")) + gen * 7919
		var st := SurfaceTool.new(); st.begin(Mesh.PRIMITIVE_TRIANGLES)
		var sh := SurfaceTool.new(); sh.begin(Mesh.PRIMITIVE_TRIANGLES)
		var cam: Vector3 = node.global_transform.affine_inverse() * (inst.camera.global_position as Vector3)
		for bi in bolts:
			var a := from * sc + Vector3(rng.randf_range(-0.4, 0.4), 0, rng.randf_range(-0.4, 0.4)) * sc
			var pts := _path(rng, a, to * sc, segments, jag)
			var w := thickness * sc * (1.0 if bi == 0 else 0.55)
			var ws := _widths(rng, pts.size(), w, w * taper)
			_ribbon(st, pts, ws, cam)
			if halo > 0.0 and bi == 0:
				var hw := PackedFloat32Array()
				for x in ws:
					hw.append(x * halo)
				_ribbon(sh, pts, hw, cam)
			for br in branches:
				var i0 := rng.randi_range(2, segments - 3)
				var p0 := pts[i0]
				var end := p0 + (Vector3(rng.randf_range(-1, 1), rng.randf_range(-0.8, 0.2), rng.randf_range(-1, 1)).normalized() * rng.randf_range(0.6, 1.4) * sc)
				var bp := _path(rng, p0, end, 6, jag)
				var bw := ws[i0] * 0.6
				_ribbon(st, bp, _widths(rng, bp.size(), bw, bw * 0.08), cam)
		core.mesh = st.commit()
		if halo_mi != null:
			halo_mi.mesh = sh.commit()
	var flick := 0.8 + 0.2 * sin(t * 90.0)
	var a := fade(k, 0.0, fade_out)
	var m := core.material_override as ShaderMaterial
	m.set_shader_parameter("alpha_mul", a * flick)
	m.set_shader_parameter("fx_time", t)
	if halo_mi != null:
		var hm := halo_mi.material_override as ShaderMaterial
		hm.set_shader_parameter("alpha_mul", a)
		hm.set_shader_parameter("fx_time", t)
