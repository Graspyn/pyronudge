extends "res://fx/layers/fx_layer.gd"
## Common base of the bright-range layers (trail, lightning2, flare): strips built into meshes, the ribbon shader
## (fx_ribbon.gdshaderinc) with the palette ramp, `intensity`, scrolling, per-vertex erosion and soft edges.
## Usable by every style pack; with `style_pack: realistic` the player and captures add a glow pass, so colours with
## intensity above 1 bloom.

const SHADER_ADD := preload("res://fx/fx_ribbon_add.gdshader")
const SHADER_MIX := preload("res://fx/fx_ribbon_mix.gdshader")


func _init() -> void:
	additive = true


func ribbon_material(inst, tex_name: String, soft: float, radial := false) -> ShaderMaterial:
	var m := ShaderMaterial.new()
	m.shader = SHADER_ADD if additive else SHADER_MIX
	if tex_name != "":
		m.set_shader_parameter("main_tex", inst.lib.tex(tex_name))
	m.set_shader_parameter("ramp_tex", inst.ramp)
	m.set_shader_parameter("noise_tex", inst.lib.tex("noise_fbm"))
	m.set_shader_parameter("ramp_lo", ramp_lo)
	m.set_shader_parameter("ramp_hi", ramp_hi)
	m.set_shader_parameter("brightness", brightness * intensity)
	m.set_shader_parameter("opacity", opacity)
	m.set_shader_parameter("soft", soft)
	m.set_shader_parameter("radial", 1.0 if radial else 0.0)
	m.render_priority = (1 if additive else 0) + priority + (2 if on_top else 0)
	return m


static func mesh_child(root: Node3D, node_name: String, mat: Material) -> MeshInstance3D:
	var mi := MeshInstance3D.new()
	mi.name = node_name
	mi.material_override = mat
	mi.cast_shadow = GeometryInstance3D.SHADOW_CASTING_SETTING_OFF
	mi.extra_cull_margin = 16384.0
	root.add_child(mi)
	return mi


## Appends a strip along `pts` to `st` (PRIMITIVE_TRIANGLES). Half widths per point. `normal` = Vector3.ZERO: the strip
## faces the eye `eye`; else it lies across `normal` (width along cross(direction, normal)). `side` given per point
## (non-empty) overrides both: the strip spans p - side .. p + side (a blade sweep). cols[i]: r ramp value, g erosion, a alpha.
## `st` is a Tris (fast, see Tris) or a SurfaceTool begun with PRIMITIVE_TRIANGLES; both get the same vertices.
static func strip(st, pts: PackedVector3Array, half: PackedFloat32Array, cols: PackedColorArray,
		eye: Vector3, normal := Vector3.ZERO, side := PackedVector3Array()) -> void:
	var n := pts.size()
	if n < 2:
		return
	var l := PackedVector3Array()
	var r := PackedVector3Array()
	for i in n:
		var s: Vector3
		if side.size() == n:
			s = side[i]
		else:
			var d := pts[mini(i + 1, n - 1)] - pts[maxi(i - 1, 0)]
			s = d.cross(normal if normal != Vector3.ZERO else eye - pts[i])
			s = (s.normalized() if s.length_squared() > 1e-12 else Vector3.UP) * half[i]
		l.append(pts[i] - s)
		r.append(pts[i] + s)
	# two triangles per segment, written out: this runs for every point of every trail each frame, and building the
	# corners as arrays first cost more than the vertices themselves
	var inv := 1.0 / (n - 1)
	if st is Tris:
		_strip_tris(st, l, r, cols, n, inv)
		return
	for i in n - 1:
		var u0 := float(i) * inv
		var u1 := float(i + 1) * inv
		var c0: Color = cols[i]
		var c1: Color = cols[i + 1]
		st.set_color(c0)
		st.set_uv(Vector2(u0, 0))
		st.add_vertex(l[i])
		st.set_uv(Vector2(u0, 1))
		st.add_vertex(r[i])
		st.set_color(c1)
		st.set_uv(Vector2(u1, 1))
		st.add_vertex(r[i + 1])
		st.set_color(c0)
		st.set_uv(Vector2(u0, 0))
		st.add_vertex(l[i])
		st.set_color(c1)
		st.set_uv(Vector2(u1, 1))
		st.add_vertex(r[i + 1])
		st.set_uv(Vector2(u1, 0))
		st.add_vertex(l[i + 1])


## strip()'s triangles into a Tris: the same corners in the same order, written by index into arrays sized once.
static func _strip_tris(tr: Tris, l: PackedVector3Array, r: PackedVector3Array, cols: PackedColorArray, n: int,
		inv: float) -> void:
	# taken out of `tr` while written, so each array has one owner and resize() / writes do not copy it
	var v := tr.v
	var c := tr.c
	var uv := tr.uv
	tr.v = PackedVector3Array()
	tr.c = PackedColorArray()
	tr.uv = PackedVector2Array()
	var o := v.size()
	var add := (n - 1) * 6
	v.resize(o + add)
	c.resize(o + add)
	uv.resize(o + add)
	for i in n - 1:
		var u0 := float(i) * inv
		var u1 := float(i + 1) * inv
		var c0: Color = cols[i]
		var c1: Color = cols[i + 1]
		var l0 := l[i]
		var r1 := r[i + 1]
		v[o] = l0; c[o] = c0; uv[o] = Vector2(u0, 0)
		v[o + 1] = r[i]; c[o + 1] = c0; uv[o + 1] = Vector2(u0, 1)
		v[o + 2] = r1; c[o + 2] = c1; uv[o + 2] = Vector2(u1, 1)
		v[o + 3] = l0; c[o + 3] = c0; uv[o + 3] = Vector2(u0, 0)
		v[o + 4] = r1; c[o + 4] = c1; uv[o + 4] = Vector2(u1, 1)
		v[o + 5] = l[i + 1]; c[o + 5] = c1; uv[o + 5] = Vector2(u1, 0)
		o += 6
	tr.v = v
	tr.c = c
	tr.uv = uv


## A camera-facing quad (flash sprites, light streaks): `right` and `up` are half extents.
static func quad(st: SurfaceTool, c: Vector3, right: Vector3, up: Vector3, col: Color) -> void:
	var p := [c - right - up, c + right - up, c + right + up, c - right + up]
	var uv := [Vector2(0, 1), Vector2(1, 1), Vector2(1, 0), Vector2(0, 0)]
	for k in [0, 1, 2, 0, 2, 3]:
		st.set_color(col)
		st.set_uv(uv[k])
		st.add_vertex(p[k])


## A triangle list for strip() and quad(), built straight into packed arrays: SurfaceTool's per-vertex calls cost
## more than the strips' own maths (a trail with 22 copies writes about 17 000 vertices a frame). commit() gives the
## same mesh SurfaceTool.commit() gives for the same vertices (positions, colours, UVs; no normals, no index).
class Tris:
	var v := PackedVector3Array()
	var c := PackedColorArray()
	var uv := PackedVector2Array()

	func is_empty() -> bool:
		return v.is_empty()

	func commit() -> ArrayMesh:
		var m := ArrayMesh.new()
		if v.is_empty():
			return m
		var a := []
		a.resize(Mesh.ARRAY_MAX)
		a[Mesh.ARRAY_VERTEX] = v
		a[Mesh.ARRAY_COLOR] = c
		a[Mesh.ARRAY_TEX_UV] = uv
		m.add_surface_from_arrays(Mesh.PRIMITIVE_TRIANGLES, a)
		return m
