extends SceneTree
## The space meter: where an effect is in 3D, frame by frame, and how big that reads from every named camera, without
## rendering a picture. The effect agent iterates on these numbers instead of on frames from one camera, so an effect
## is built to work from every angle; pictures are for the end.
## usage: xvfb-run godot --rendering-driver opengl3 --path engine -s tools/measure_space.gd -- <file.fx.json> [out.json]
## (FX_SPACE_FPS=15, FX_SPACE_SIZE=1280x720; FX_TEX_DIR / FX_MESH_DIR / FX_CODE_DIR as for renders.)
##
## The effect plays from its start to its end on the stage of its graph. Each sampled frame, each playing layer's
## world-space bounds (metres; y up, the floor at 0, the attack line along x, the target at the origin by default):
## - pieces of a MultiMesh (sparks, debris, crystals, puffs, instances): each live instance's position and size;
## - GPU particles: the emitter's visibility box (loose: `loose` true in the answer);
## - every other drawn node (sprites, meshes, ribbons, decals): its box in world space.
## Lights, shakes and full-screen passes have no shape and are left out. After the play, each frame's boxes are projected
## through the cameras of the named views (game, three_quarter, side, front, top, iso, framed as stage_shots.gd frames
## them): the share of the screen each box covers and its thinnest side on screen, so a card seen edge-on or a ring that
## shrinks to a line from the side shows as a number.
## The answer is one JSON object (stdout line starting with SPACE, and `out.json` when given).

const Player := preload("res://player.tscn")
const Instance := preload("res://fx/fx_instance.gd")
const Graph := preload("res://fx/fx_graph.gd")
const ViewFrame := preload("res://tools/view_frame.gd")

const VIEWS := ["game", "three_quarter", "side", "front", "top", "iso"]
## Layer kinds without a shape in space.
const NO_SHAPE := {"light": true, "shake": true, "hitflash": true, "stylize": true, "grade": true, "sound": true}

var _size := Vector2i(1280, 720)


func _init() -> void:
	_run.call_deferred()


func _run() -> void:
	var args := OS.get_cmdline_user_args()
	if args.is_empty():
		push_error("usage: measure_space.gd -- <file.fx.json> [out.json]")
		quit(2)
		return
	var sz := OS.get_environment("FX_SPACE_SIZE").split("x")
	if sz.size() == 2:
		_size = Vector2i(int(sz[0]), int(sz[1]))
	root.size = _size
	var fps := float(OS.get_environment("FX_SPACE_FPS")) if OS.get_environment("FX_SPACE_FPS") != "" else 15.0
	var g: Dictionary = Graph.load_file(args[0])
	if g.is_empty():
		push_error("measure_space: cannot read " + args[0])
		quit(2)
		return
	var p = Player.instantiate()
	root.add_child(p)
	await process_frame
	Instance.ignore_hitstop = true
	Instance.fixed_step = 1.0 / fps
	p._set_graph(g)
	p.seek(0.0)
	await process_frame
	var inst = p._current
	var length := float(g.get("length", 1.0))
	var n := int(floor(length * fps)) + 1
	# per frame: t, the union box, and each layer's box (by index)
	var frames := []
	var kinds := {}
	var facing := {}
	for f in n:
		if inst == null or not is_instance_valid(inst):
			break
		if f > 0:
			inst._process(0.0)
		if not is_instance_valid(inst):
			break
		p.stage.pose(inst.time)
		var boxes := {}
		var loose := {}
		for pair in inst._nodes:
			var layer = pair[0]
			var node: Node3D = pair[1]
			if not node.visible:
				continue
			var idx: int = inst.recipe.layers.find(layer)
			if idx < 0 and layer.has_meta("template"):
				idx = int(layer.get_meta("template"))
			var kind: String = Graph.kind_of(layer)
			kinds[idx] = kind
			if NO_SHAPE.has(kind):
				continue
			var acc := {"box": AABB(), "have": false, "loose": false, "faces": false}
			_walk(node, acc)
			if not acc["have"]:
				continue
			var key := idx
			if boxes.has(key):
				boxes[key] = (boxes[key] as AABB).merge(acc["box"])
			else:
				boxes[key] = acc["box"]
			if acc["loose"]:
				loose[key] = true
			if acc["faces"]:
				facing[idx] = true
		frames.append({"t": snappedf(inst.time, 0.001), "boxes": boxes, "loose": loose})

	# the stage: where the characters stand
	var info: Dictionary = p.stage.info
	var stage := {"role": str(info.get("role", "")),
		"performer": {"position": _arr3(info["performer"]["position"]), "shown": str(info["performer"]["shown"])},
		"target": {"position": _arr3(info["target"]["position"]), "shown": str(info["target"]["shown"])}}

	# the views: the player's camera as each view sets it, rebuilt here without smoothing or shake
	var cam := Camera3D.new()
	root.add_child(cam)
	var views := {}
	for v in VIEWS:
		ViewFrame.frame_view(p, v)
		var yaw := deg_to_rad(p._yaw)
		var pitch := deg_to_rad(p._pitch)
		var dir := Vector3(sin(yaw) * cos(pitch), sin(pitch), cos(yaw) * cos(pitch))
		cam.fov = p.GAME_FOV
		cam.position = p._tgt + dir * p._dist
		cam.look_at(p._tgt, Vector3.UP if absf(dir.y) < 0.999 else Vector3.FORWARD)
		views[v] = {"yaw": snappedf(p._yaw, 0.1), "pitch": snappedf(p._pitch, 0.1), "distance": snappedf(p._dist, 0.01)}
		for fr in frames:
			var on := {}
			var all := AABB()
			var have := false
			for key in fr["boxes"]:
				var b: AABB = fr["boxes"][key]
				on[key] = _screen(cam, b)
				all = b if not have else all.merge(b)
				have = true
			fr[v] = on
			fr[v + "_all"] = _screen(cam, all) if have else [0.0, 0.0, 0.0, 0.0]

	var out := {"format": "fxspace", "name": str(g.get("name", "")), "style_pack": str(g.get("style_pack", "stylized-mobile")),
		"length": length, "impact": float(g.get("impact", 0.0)), "fps": fps, "size": [_size.x, _size.y], "stage": stage,
		"views": views, "kinds": _str_keys(kinds), "facing": _str_keys(facing), "frames": frames.map(func(fr): return _frame_json(fr))}
	var text := JSON.stringify(out)
	print("SPACE ", text)
	if args.size() > 1:
		var fo := FileAccess.open(args[1], FileAccess.WRITE)
		fo.store_string(text)
		fo.close()
	quit(0)


## The world box of everything a layer's node draws.
func _walk(n: Node, acc: Dictionary) -> void:
	if n is Light3D or n is CanvasItem:
		return
	if n is MultiMeshInstance3D:
		var mmi := n as MultiMeshInstance3D
		if mmi.is_visible_in_tree() and mmi.multimesh != null:
			var mm := mmi.multimesh
			var unit := mm.mesh.get_aabb() if mm.mesh != null else AABB(Vector3(-0.5, -0.5, -0.5), Vector3.ONE)
			var bb := _billboard(_material_of(mmi))
			var cnt := mm.visible_instance_count if mm.visible_instance_count >= 0 else mm.instance_count
			for i in cnt:
				var xf := mmi.global_transform * mm.get_instance_transform(i)
				var s := xf.basis.get_scale()
				if s.x * s.y < 0.000001 or xf.origin.y < -100.0:
					continue
				_add(acc, _box(xf, unit, bb), bb)
	elif n is GPUParticles3D:
		var gp := n as GPUParticles3D
		if gp.is_visible_in_tree():
			_add(acc, gp.global_transform * gp.visibility_aabb, false)
			acc["loose"] = true
	elif n is GeometryInstance3D:
		var gi := n as GeometryInstance3D
		if gi.is_visible_in_tree():
			var bb := gi.get_aabb()
			if bb.size.length() > 0.0001 and bb.size.is_finite():
				var faces := _billboard(_material_of(gi))
				_add(acc, _box(gi.global_transform, bb, faces), faces)
	for c in n.get_children():
		_walk(c, acc)


func _add(acc: Dictionary, b: AABB, faces: bool) -> void:
	if not b.size.is_finite() or b.size.length() > 500.0:
		return  # a huge helper (a sky, a full-screen quad): not a shape in the scene
	acc["box"] = b if not acc["have"] else (acc["box"] as AABB).merge(b)
	acc["have"] = true
	if faces:
		acc["faces"] = true


## A local box in world space. A billboard turns to every camera, so its box is a cube as wide as its widest side
## (from any view it covers about what it covers from the game camera); everything else keeps its real orientation.
func _box(xf: Transform3D, local: AABB, faces: bool) -> AABB:
	var b := xf * local
	if not faces:
		return b
	var s := xf.basis.get_scale()
	var r := maxf(local.size.x * s.x, maxf(local.size.y * s.y, local.size.z * s.z)) * 0.5
	return AABB(b.get_center() - Vector3(r, r, r), Vector3(r, r, r) * 2.0)


## The shader of a drawn node says whether it turns to the camera: the engine's sprite shaders take a `billboard`
## parameter, Godot's own materials a billboard mode.
func _billboard(m: Material) -> bool:
	if m is ShaderMaterial:
		var v = (m as ShaderMaterial).get_shader_parameter("billboard")
		return v != null and (v is bool and v or (not (v is bool) and float(v) > 0.5))
	if m is BaseMaterial3D:
		return (m as BaseMaterial3D).billboard_mode != BaseMaterial3D.BILLBOARD_DISABLED
	return false


func _material_of(gi: GeometryInstance3D) -> Material:
	if gi.material_override != null:
		return gi.material_override
	if gi is MultiMeshInstance3D:
		var mm := (gi as MultiMeshInstance3D).multimesh
		return mm.mesh.surface_get_material(0) if mm != null and mm.mesh != null and mm.mesh.get_surface_count() > 0 else null
	if gi is MeshInstance3D:
		var mi := gi as MeshInstance3D
		if mi.get_surface_override_material_count() > 0 and mi.get_surface_override_material(0) != null:
			return mi.get_surface_override_material(0)
		if mi.mesh != null and mi.mesh.get_surface_count() > 0:
			return mi.mesh.surface_get_material(0)
	return null


## A box on screen from `cam`: [share of the screen its projected rectangle covers, its width and height as shares of
## the screen's height, the share of its rectangle inside the screen]. Corners behind the camera are left out.
func _screen(cam: Camera3D, b: AABB) -> Array:
	var lo := Vector2(INF, INF)
	var hi := Vector2(-INF, -INF)
	var any := false
	for i in 8:
		var c := b.get_endpoint(i)
		if cam.is_position_behind(c):
			continue
		any = true
		var s := cam.unproject_position(c)
		lo = lo.min(s)
		hi = hi.max(s)
	if not any:
		return [0.0, 0.0, 0.0, 0.0]
	var full := maxf(0.0, hi.x - lo.x) * maxf(0.0, hi.y - lo.y)
	var clo := lo.clamp(Vector2.ZERO, Vector2(_size))
	var chi := hi.clamp(Vector2.ZERO, Vector2(_size))
	var inside := maxf(0.0, chi.x - clo.x) * maxf(0.0, chi.y - clo.y)
	var h := float(_size.y)
	return [snappedf(inside / float(_size.x * _size.y), 0.0001), snappedf((hi.x - lo.x) / h, 0.0001), snappedf((hi.y - lo.y) / h, 0.0001),
		snappedf(inside / full if full > 0.0 else 0.0, 0.001)]


func _frame_json(fr: Dictionary) -> Dictionary:
	var layers := {}
	for key in fr["boxes"]:
		var b: AABB = fr["boxes"][key]
		var e := {"min": _r3(b.position), "max": _r3(b.end)}
		if fr["loose"].has(key):
			e["loose"] = true
		var sc := {}
		for v in VIEWS:
			sc[v] = fr[v][key]
		e["screen"] = sc
		layers[str(key)] = e
	var all := {}
	for v in VIEWS:
		all[v] = fr[v + "_all"]
	return {"t": fr["t"], "layers": layers, "screen": all}


func _r3(v: Vector3) -> Array:
	return [snappedf(v.x, 0.001), snappedf(v.y, 0.001), snappedf(v.z, 0.001)]


func _arr3(v) -> Array:
	return [float(v[0]), float(v[1]), float(v[2])] if v is Array and v.size() >= 3 else [0.0, 0.0, 0.0]


func _str_keys(d: Dictionary) -> Dictionary:
	var o := {}
	for k in d:
		o[str(k)] = d[k]
	return o
