extends SceneTree
## Compile check and preview of a custom shader snippet (spec 92d, docs/shader-code.md).
## usage: xvfb-run godot --rendering-driver opengl3 --path engine -s tools/check_code.gd -- <snippet.fxcode> [preview.png] [palette]
## Builds the material stack with the snippet in both blends (mix and add) on a camera-facing quad, draws them, and
## writes a preview: the snippet at life 0.15, 0.5 and 0.85 (time = life in seconds) on a dark plate, 256 px each.
## Prints "CODE OK" or "CODE REFUSED <why>". A snippet that does not compile makes the engine print "SHADER ERROR" lines
## before "CODE DRAWN"; the caller (app/api/src/tools/shader-code.ts) reads them from the output.

const Lib := preload("res://fx/fx_library.gd")
const MatStack := preload("res://fx/fx_material.gd")
const Instance := preload("res://fx/fx_instance.gd")
const ShaderLayer := preload("res://fx/layers/fx_shader.gd")

const LIVES := [0.15, 0.5, 0.85]
const TILE := 256


func _init() -> void:
	_run.call_deferred()


func _run() -> void:
	var args := OS.get_cmdline_user_args()
	if args.is_empty():
		print("CODE REFUSED no snippet file")
		quit(2)
		return
	var text := FileAccess.get_file_as_string(args[0])
	var why := Lib.code_problem(text)
	if why != "":
		print("CODE REFUSED ", why)
		quit(1)
		return
	var lib = Lib.new()
	lib.add_code("check", text)
	var pal := args[2] if args.size() > 2 and lib.palettes.has(args[2]) else "fire"
	var inst = Instance.new()
	inst.lib = lib
	inst.ramp = lib.ramp(lib.palettes[pal])
	root.size = Vector2i(TILE * LIVES.size(), TILE * 2)
	var env := WorldEnvironment.new()
	env.environment = Environment.new()
	env.environment.background_mode = Environment.BG_COLOR
	env.environment.background_color = Color(0.07, 0.075, 0.09)
	root.add_child(env)
	var cam := Camera3D.new()
	cam.projection = Camera3D.PROJECTION_ORTHOGONAL
	cam.size = 2.0
	cam.position = Vector3(float(LIVES.size() - 1) * 0.5, 0.5, 5.0)
	root.add_child(cam)
	cam.make_current()
	var mats := []
	for row in 2:  # mix above, add below
		var layer = ShaderLayer.new()
		layer.additive = row == 1
		for i in LIVES.size():
			var m: ShaderMaterial = MatStack.make(inst, layer, MatStack.resolve({"code": {"shader": "check"}}))
			m.set_shader_parameter("fx_life", 1.0)
			m.set_shader_parameter("fx_time", LIVES[i])
			var q := MeshInstance3D.new()
			var qm := QuadMesh.new()
			qm.size = Vector2(0.96, 0.96)
			q.mesh = qm
			q.material_override = m
			q.position = Vector3(float(i), 1.0 - float(row), 0.0)
			root.add_child(q)
			mats.append(m)
	print("CODE OK cost ", lib.code_cost("check"))
	for f in 4:
		await process_frame
	await RenderingServer.frame_post_draw
	if args.size() > 1 and args[1] != "":
		root.get_texture().get_image().save_png(args[1])
	print("CODE DRAWN")
	inst.free()
	quit(0)
