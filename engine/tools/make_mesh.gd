extends SceneTree
## Builds a procedural mesh from a JSON recipe (spec 92d, docs/make-mesh.md, fx/fx_mesh_ops.gd) and writes it as .glb.
## usage: xvfb-run godot --rendering-driver opengl3 --path engine -s tools/make_mesh.gd -- <recipe.json> <out.glb> [preview.png]
## Prints "MESH OK {json}" (triangles, pieces, size) or "MESH REFUSED <why>". The preview shows the mesh lit from four
## sides (three-quarter, front, side, top) on a dark plate, 256 px each, pieces pulled apart a little when fractured.

const Ops := preload("res://fx/fx_mesh_ops.gd")
const TILE := 256


func _init() -> void:
	_run.call_deferred()


func _run() -> void:
	var args := OS.get_cmdline_user_args()
	if args.size() < 2:
		print("MESH REFUSED usage: <recipe.json> <out.glb> [preview.png]")
		quit(2)
		return
	var spec = JSON.parse_string(FileAccess.get_file_as_string(args[0]))
	if not spec is Dictionary:
		print("MESH REFUSED the recipe is not a JSON object")
		quit(1)
		return
	var why := Ops.problem(spec)
	if why != "":
		print("MESH REFUSED ", why)
		quit(1)
		return
	var t0 := Time.get_ticks_msec()
	var meshes: Array = await Ops.build(spec, root)
	if meshes.is_empty():
		print("MESH REFUSED the parts make no mesh (a subtract or intersect that leaves nothing?)")
		quit(1)
		return
	var tris := Ops.triangles(meshes)
	if tris > Ops.MAX_TRIS:
		print("MESH REFUSED %d triangles, at most %d: fewer segments, rings or smooth steps" % [tris, Ops.MAX_TRIS])
		quit(1)
		return
	var bytes := Ops.glb(meshes)
	if bytes.is_empty():
		print("MESH REFUSED the mesh could not be written")
		quit(1)
		return
	var f := FileAccess.open(args[1], FileAccess.WRITE)
	f.store_buffer(bytes)
	f.close()
	var box := AABB()
	for i in meshes.size():
		box = (meshes[i] as Mesh).get_aabb() if i == 0 else box.merge((meshes[i] as Mesh).get_aabb())
	var info := {"triangles": tris, "pieces": meshes.size(), "bytes": bytes.size(), "ms": Time.get_ticks_msec() - t0,
		"size": [snappedf(box.size.x, 0.001), snappedf(box.size.y, 0.001), snappedf(box.size.z, 0.001)],
		"center": [snappedf(box.get_center().x, 0.001), snappedf(box.get_center().y, 0.001), snappedf(box.get_center().z, 0.001)]}
	if args.size() > 2 and args[2] != "":
		await _preview(meshes, box, args[2])
	print("MESH OK ", JSON.stringify(info))
	quit(0)


func _preview(meshes: Array, box: AABB, path: String) -> void:
	root.size = Vector2i(TILE * 2, TILE * 2)
	var env := WorldEnvironment.new()
	env.environment = Environment.new()
	env.environment.background_mode = Environment.BG_COLOR
	env.environment.background_color = Color(0.07, 0.075, 0.09)
	env.environment.ambient_light_source = Environment.AMBIENT_SOURCE_COLOR
	env.environment.ambient_light_color = Color(0.35, 0.37, 0.42)
	root.add_child(env)
	var sun := DirectionalLight3D.new()
	sun.rotation_degrees = Vector3(-50, -35, 0)
	root.add_child(sun)
	var mat := StandardMaterial3D.new()
	mat.albedo_color = Color(0.78, 0.74, 0.7)
	mat.vertex_color_use_as_albedo = true  # parts with a colour show it (spec 95a); others are white, so the grey stays
	mat.roughness = 0.6
	var views := [Vector3(1, 0.7, 1), Vector3(0, 0, 1), Vector3(1, 0, 0), Vector3(0, 1, 0.001)]
	var vps: Array = []
	var ext := maxf(box.size.length(), 0.001)
	for i in views.size():
		var vp := SubViewport.new()
		vp.size = Vector2i(TILE, TILE)
		vp.own_world_3d = true
		vp.render_target_update_mode = SubViewport.UPDATE_ALWAYS
		root.add_child(vp)
		var e2 := WorldEnvironment.new()
		e2.environment = env.environment
		vp.add_child(e2)
		var l2 := DirectionalLight3D.new()
		l2.rotation_degrees = sun.rotation_degrees
		vp.add_child(l2)
		for m in meshes:
			var mi := MeshInstance3D.new()
			mi.mesh = m
			mi.material_override = mat
			if meshes.size() > 1:  # pieces pulled apart a little, so the cuts show
				mi.position = ((m as Mesh).get_aabb().get_center() - box.get_center()) * 0.25
			vp.add_child(mi)
		var cam := Camera3D.new()
		cam.projection = Camera3D.PROJECTION_ORTHOGONAL
		cam.size = ext * 1.15
		vp.add_child(cam)
		cam.look_at_from_position(box.get_center() + (views[i] as Vector3).normalized() * ext * 2.0, box.get_center())
		cam.make_current()
		vps.append(vp)
	for k in 4:
		await process_frame
	await RenderingServer.frame_post_draw
	var img := Image.create(TILE * 2, TILE * 2, false, Image.FORMAT_RGB8)
	for i in vps.size():
		var shot: Image = (vps[i] as SubViewport).get_texture().get_image()
		shot.convert(Image.FORMAT_RGB8)
		img.blit_rect(shot, Rect2i(0, 0, TILE, TILE), Vector2i((i % 2) * TILE, (i / 2) * TILE))
	img.save_png(path)
