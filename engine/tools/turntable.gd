extends SceneTree
## A character's turntable picture for the project page (docs/archive/specs/50-character-first.md, section 4): 8 views, 45 degrees
## apart, side by side in one PNG with a transparent background, the character standing in its idle pose (or the first
## frame of its first move).
## usage: xvfb-run -a godot --rendering-driver opengl3 --path engine -s tools/turntable.gd -- <request.json> <out.png>
##   request: {"character": "default:humanoid" | "asset:<id>", "glb": "/abs/file.glb", "mapping": {anchor: bone},
##             "size": [width, height] of one view (default 160 x 200)}
## exit code 0 = written, 1 = refused (the reason is printed)

const Stage := preload("res://fx/fx_stage.gd")
const VIEWS := 8


func _init() -> void:
	_run.call_deferred()


func _fail(why: String) -> void:
	print("TURNTABLE ERROR ", why)
	quit(1)


func _run() -> void:
	var args := OS.get_cmdline_user_args()
	if args.size() < 2:
		_fail("usage: -- <request.json> <out.png>")
		return
	var req = JSON.parse_string(FileAccess.get_file_as_string(args[0]))
	if not req is Dictionary:
		_fail("the request is not JSON")
		return
	var character := str(req.get("character", "default:humanoid"))
	var shown := "default:fighter"
	var height := 1.7
	if character != "default:humanoid":
		var bytes := FileAccess.get_file_as_bytes(str(req.get("glb", "")))
		if bytes.is_empty():
			_fail("the character file could not be read")
			return
		var rep := Stage.add_user_character(character, bytes, {"mapping": req.get("mapping", {})})
		if not rep["ok"]:
			_fail(str(rep["error"]))
			return
		shown = character
		height = float(Stage.user_characters[character]["info"].get("height", 1.7))
	var moves := Stage.moves_of(shown)
	var anim := "idle" if moves.has("idle") else (str(moves.keys()[0]) if not moves.is_empty() else "idle")
	var size: Array = req.get("size", [160, 200]) if req.get("size") is Array else [160, 200]
	root.size = Vector2i(int(size[0]), int(size[1]))
	root.transparent_bg = true

	var st = Stage.new()
	root.add_child(st)
	st.build({"role": "buff", "impact": 0.0, "layers": [], "stage": {
		"performer": {"character": shown, "animation": anim, "start": 0.0, "position": [0, 0, 0], "facing": 0.0},
		"target": {"character": "none"}}})
	st.pose(0.0)
	var body: Node3D = st._slots[0][1]
	for i in range(1, st._slots.size()):  # only the performer: the empty target slot's invisible stand-in goes too
		(st._slots[i][1] as Node3D).visible = false

	var env := WorldEnvironment.new()
	env.environment = Environment.new()
	env.environment.background_mode = Environment.BG_CLEAR_COLOR
	env.environment.ambient_light_source = Environment.AMBIENT_SOURCE_COLOR
	env.environment.ambient_light_color = Color(0.75, 0.78, 0.85)
	env.environment.ambient_light_energy = 0.7
	root.add_child(env)
	var sun := DirectionalLight3D.new()
	sun.rotation_degrees = Vector3(-40, -35, 0)
	sun.light_energy = 1.2
	root.add_child(sun)
	var fill := DirectionalLight3D.new()  # from the camera's side, so no view is lit only from behind
	fill.rotation_degrees = Vector3(-15, 10, 0)
	fill.light_energy = 0.6
	root.add_child(fill)
	var cam := Camera3D.new()
	cam.fov = 30.0
	var aspect := float(size[0]) / float(size[1])
	var half := height * 0.58  # the character's height with a margin, fitted to the narrower side
	var dist := half / tan(deg_to_rad(cam.fov * 0.5)) / minf(1.0, aspect)
	cam.position = Vector3(0, height * 0.52, dist)
	cam.look_at(Vector3(0, height * 0.5, 0))
	root.add_child(cam)
	cam.current = true

	var strip := Image.create_empty(int(size[0]) * VIEWS, int(size[1]), false, Image.FORMAT_RGBA8)
	for k in VIEWS:
		# view 0 shows the character's front three-quarters; then it turns by 45 degrees
		body.rotation.y = deg_to_rad(-60.0 + 45.0 * k)
		for f in 3:
			await process_frame
		await RenderingServer.frame_post_draw
		var img := root.get_texture().get_image()
		img.convert(Image.FORMAT_RGBA8)
		strip.blit_rect(img, Rect2i(Vector2i.ZERO, img.get_size()), Vector2i(int(size[0]) * k, 0))
	var err := strip.save_png(args[1])
	print("TURNTABLE ", args[1], " ", err)
	quit(0 if err == OK else 1)
