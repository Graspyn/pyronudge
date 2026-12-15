extends "res://fx/layers/fx_layer.gd"
## Faceted crystals that burst out of the ground (ring or cluster), hold, charge up and shatter.
## One MultiMesh with a cel-shaded crystal shader. Pair it with debris/sparks at `shatter_at` for the break.

@export var count := 9
@export var center := Vector3.ZERO
@export var radius := 0.8          ## ring radius (0 = cluster around center)
@export var radius_jitter := 0.25
@export var height := 1.4
@export var height_jitter := 0.35
@export var thickness := 0.32
@export var lean_deg := 28.0        ## lean outwards from the center
@export var grow := 0.12            ## seconds to burst out (overshoots)
@export var stagger := 0.03         ## delay between crystals
@export var shatter_at := 0.8       ## share of life when they break (1 = never, just sink)
@export var ramp_lo_c := 0.45
@export var ramp_hi_c := 0.97
@export var charge := 0.15          ## seconds of glow ramp before the shatter


static func crystal_mesh() -> Mesh:
	# hexagonal column with a pointed tip and a slightly narrower root, flat shaded
	var st := SurfaceTool.new()
	st.begin(Mesh.PRIMITIVE_TRIANGLES)
	st.set_smooth_group(-1)
	var n := 6
	var rings := [[0.0, 0.7], [0.68, 1.0], [1.0, 0.0]]  # [height, radius scale]
	var pts := []
	for r in rings:
		var ring := []
		for i in n:
			var a := TAU * i / n
			ring.append(Vector3(cos(a) * 0.5 * r[1], r[0], sin(a) * 0.5 * r[1]))
		pts.append(ring)
	for j in 2:
		for i in n:
			var a: Vector3 = pts[j][i]; var b: Vector3 = pts[j][(i + 1) % n]
			var c: Vector3 = pts[j + 1][(i + 1) % n]; var d: Vector3 = pts[j + 1][i]
			st.add_vertex(a); st.add_vertex(c); st.add_vertex(b)
			if j == 0:
				st.add_vertex(a); st.add_vertex(d); st.add_vertex(c)
	st.generate_normals()
	return st.commit()


func build(inst) -> Node3D:
	var rng: RandomNumberGenerator = inst.rng
	var mm := MultiMesh.new()
	mm.transform_format = MultiMesh.TRANSFORM_3D
	mm.mesh = crystal_mesh()
	mm.instance_count = count
	var mmi := MultiMeshInstance3D.new()
	mmi.multimesh = mm
	var mat := ShaderMaterial.new()
	mat.shader = load("res://fx/fx_crystal.gdshader")
	mat.set_shader_parameter("ramp_tex", inst.ramp)
	mat.set_shader_parameter("ramp_lo", ramp_lo_c)
	mat.set_shader_parameter("ramp_hi", ramp_hi_c)
	mmi.material_override = mat
	mmi.cast_shadow = GeometryInstance3D.SHADOW_CASTING_SETTING_OFF
	var parts := []
	for i in count:
		var a := TAU * i / count + rng.randf_range(-0.25, 0.25)
		var r := radius * (1.0 + rng.randf_range(-radius_jitter, radius_jitter))
		if radius <= 0.0:
			r = rng.randf_range(0.0, 0.35)
		var p := center + Vector3(cos(a) * r, 0.0, sin(a) * r)
		var out := Vector3(cos(a), 0, sin(a))
		var lean := deg_to_rad(lean_deg * rng.randf_range(0.6, 1.3))
		var axis := out.cross(Vector3.UP).normalized() * -1.0
		var b := Basis(axis, lean) * Basis(Vector3.UP, rng.randf() * TAU)
		parts.append({"p": p, "b": b, "h": height * (1.0 + rng.randf_range(-height_jitter, height_jitter)),
			"w": thickness * rng.randf_range(0.75, 1.25), "d": i * stagger + rng.randf_range(0.0, stagger)})
	mmi.set_meta("parts", parts)
	mmi.set_meta("mat", mat)
	return mmi


func update(inst, node: Node3D, t: float) -> void:
	var mmi := node as MultiMeshInstance3D
	var parts: Array = mmi.get_meta("parts")
	var ts := shatter_at * life
	var mat: ShaderMaterial = mmi.get_meta("mat")
	mat.set_shader_parameter("glow", clampf(1.0 - (ts - t) / maxf(charge, 0.001), 0.0, 1.0) if shatter_at < 1.0 else 0.0)
	var sc: float = inst.scale_mul
	for i in count:
		var s: Dictionary = parts[i]
		var k := clampf((t - float(s["d"])) / grow, 0.0, 1.0)
		var g := ease_back(k, 0.25) if k > 0.0 else 0.0
		if shatter_at < 1.0 and t >= ts:
			g = 0.0
		elif shatter_at >= 1.0:
			g *= clampf((life - t) / (life * 0.25), 0.0, 1.0)
		var w: float = float(s["w"]) * maxf(g, 0.001)
		var hh: float = float(s["h"]) * maxf(g, 0.001)
		var b: Basis = (s["b"] as Basis) * Basis.from_scale(Vector3(w, hh, w))
		mmi.multimesh.set_instance_transform(i, Transform3D(b * sc, (s["p"] as Vector3) * sc + Vector3.DOWN * 0.05))
