extends SceneTree
## Writes the bundled library meshes of the mesh layer (engine/meshes/lib_mesh_*.glb, docs/mesh-materials.md): small
## procedural meshes with UVs laid out for scrolling materials, made here so they are free and reproducible. Any .glb
## made in Blender (or by a 3D model) can join them; the layer reads them the same way.
## usage: godot --headless --path engine -s tools/make_lib_meshes.gd

const OUT := "res://meshes"


func _init() -> void:
	DirAccess.make_dir_recursive_absolute(ProjectSettings.globalize_path(OUT))
	_write("lib_mesh_crystal_cluster", _crystals())
	_write("lib_mesh_rock_shard", _shard())
	_write("lib_mesh_swirl_ribbon", _swirl())
	quit(0)


func _write(name: String, mesh: ArrayMesh) -> void:
	var root := Node3D.new()
	root.name = name
	var mi := MeshInstance3D.new()
	mi.name = "Mesh"
	mi.mesh = mesh
	root.add_child(mi)
	mi.owner = root
	var doc := GLTFDocument.new()
	var state := GLTFState.new()
	doc.append_from_scene(root, state)
	var path := ProjectSettings.globalize_path("%s/%s.glb" % [OUT, name])
	var err := doc.write_to_filesystem(state, path)
	root.free()
	print("MESH ", name, " ", "ok" if err == OK else "error %d" % err)


## A pointed six-sided crystal: radius 1 at the base, tip at y = h, facets flat; U around, V up.
static func _crystal(st: SurfaceTool, xf: Transform3D, h: float) -> void:
	var n := 6
	for i in n:
		var a0 := float(i) / n * TAU
		var a1 := float(i + 1) / n * TAU
		var b0 := Vector3(cos(a0), 0.0, sin(a0))
		var b1 := Vector3(cos(a1), 0.0, sin(a1))
		var s0 := b0 * 0.85 + Vector3.UP * h * 0.7
		var s1 := b1 * 0.85 + Vector3.UP * h * 0.7
		var tip := Vector3.UP * h
		var u0 := float(i) / n
		var u1 := float(i + 1) / n
		for tri in [[b0, b1, s1, Vector2(u0, 0), Vector2(u1, 0), Vector2(u1, 0.7)],
				[b0, s1, s0, Vector2(u0, 0), Vector2(u1, 0.7), Vector2(u0, 0.7)],
				[s0, s1, tip, Vector2(u0, 0.7), Vector2(u1, 0.7), Vector2((u0 + u1) * 0.5, 1.0)]]:
			var p := [xf * (tri[0] as Vector3), xf * (tri[1] as Vector3), xf * (tri[2] as Vector3)]
			var nrm: Vector3 = ((p[2] - p[0]) as Vector3).cross(p[1] - p[0]).normalized()
			for k in 3:
				st.set_normal(nrm)
				st.set_uv(tri[3 + k])
				st.add_vertex(p[k])


func _crystals() -> ArrayMesh:
	var st := SurfaceTool.new()
	st.begin(Mesh.PRIMITIVE_TRIANGLES)
	var parts := [[Vector3.ZERO, 0.0, 0.0, 0.32, 2.2], [Vector3(0.35, 0, 0.1), 0.0, -0.45, 0.2, 1.4],
		[Vector3(-0.3, 0, 0.2), 0.8, 0.4, 0.18, 1.2], [Vector3(0.05, 0, -0.35), 2.0, -0.35, 0.16, 1.0],
		[Vector3(-0.15, 0, -0.2), 4.0, 0.55, 0.13, 0.8]]
	for p in parts:
		var b := Basis(Vector3.UP, p[1]) * Basis(Vector3.FORWARD, p[2]) * Basis.from_scale(Vector3(p[3], 1.0, p[3]))
		_crystal(st, Transform3D(b, p[0]), p[4] / 1.0)
	return st.commit()


func _shard() -> ArrayMesh:
	var st := SurfaceTool.new()
	st.begin(Mesh.PRIMITIVE_TRIANGLES)
	_crystal(st, Transform3D(Basis(Vector3.FORWARD, 0.2) * Basis.from_scale(Vector3(0.45, 1.0, 0.3)), Vector3.ZERO), 1.0)
	_crystal(st, Transform3D(Basis(Vector3.FORWARD, PI + 0.2) * Basis.from_scale(Vector3(0.45, 1.0, 0.3)), Vector3.ZERO), 0.45)
	return st.commit()


## A wide ribbon wound twice around Y, rising and widening: U along the ribbon, V across it.
func _swirl() -> ArrayMesh:
	var st := SurfaceTool.new()
	st.begin(Mesh.PRIMITIVE_TRIANGLES)
	var n := 160
	var turns := 2.0
	for i in n:
		var quad := []
		for k in [[i, 0], [i + 1, 0], [i, 1], [i + 1, 1]]:
			var u := float(k[0]) / n
			var a := u * TAU * turns
			var r := lerpf(0.35, 1.0, u)
			var w := lerpf(0.15, 0.45, u)
			var y := u * 1.6 + (w if k[1] == 1 else 0.0)
			quad.append([Vector3(cos(a) * r, y, sin(a) * r), Vector2(u * turns, float(k[1])), Vector3(cos(a), 0, sin(a))])
		for idx in [0, 2, 1, 1, 2, 3]:
			st.set_normal(quad[idx][2])
			st.set_uv(quad[idx][1])
			st.add_vertex(quad[idx][0])
	return st.commit()
