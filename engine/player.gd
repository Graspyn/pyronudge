extends Node3D
## Effect player: plays one effect graph in a loop, in real time, on the capture stage (game view: camera, light,
## meadow ground, plaza, target dummy, props; copied from forge_capture.gd). It is the live preview for the web app.
##
## Graph source:
## - web export: JavaScript calls window.fxPlayer.load(jsonString) and window.fxPlayer.restart(); on start the
##   default graph bundled in the export plays. window.fxPlayer.seek(seconds) holds the effect at that time (a
##   timeline scrub), window.fxPlayer.play() lets it run on.
## - desktop: the first user argument (after `--`) may be a path to a .fx.json file.
##
## Camera: an orbit camera around a target (yaw, pitch, distance, target), moved with the mouse inside the canvas:
## left-drag orbits, wheel / pinch zoom toward the cursor, right-drag / Shift-drag / two-finger drag moves the target
## on the ground, double click resets. window.fxPlayer: getCamera(), setCamera({yaw, pitch, distance, target}),
## setView('game'|'top'|'side'|'front'|'fit'), resetCamera(); canFit is true (older builds read 'fit' as 'game');
## the event `fxplayercamera` fires on window when the user finishes a move. Loading, restart, seek and play never touch the camera. (forge_capture.gd has its own fixed camera.)
## Effect camera (work package 33): setEffectCamera(true) plays the graph's `camera` track (fx_camera.gd) instead of the
## free camera; hasEffectCamera says whether the graph has one, effectCamera whether it plays. Off by default, and
## any move of the free camera (mouse, touch, setCamera, setView, resetCamera) turns it off, so nobody's view jumps.
##
## Stage (docs/fxgraph-0.2.md): the characters come from the graph's `stage` / `role` (fx_stage.gd) and are posed from
## the effect's time, so seek(t) holds their pose too. Before each loop the stage plays a short pre-roll (at most 1 s)
## so a strike's windup is seen; the effect itself still starts at its time 0. FX_STAGE=legacy shows today's box
## figure for graphs without `stage` and `role`. window.fxPlayer.stageJson describes what the stage shows and why.
##
## For the test page the player also writes a few read-only values on window.fxPlayer: ready, name, loads, error,
## frames, fps, processMs (the engine's script time per frame, Performance.TIME_PROCESS, averaged over the last 30 frames:
## what the effect's layers cost on the CPU, apart from drawing), firstFrameMs (performance.now() when the first frame with the effect was drawn). buildInfo is the
## content of build-info.json next to player.html (engine hash, Godot version, date; written by tools/export_web.sh).

const Lib := preload("res://fx/fx_library.gd")
const Graph := preload("res://fx/fx_graph.gd")
const Instance := preload("res://fx/fx_instance.gd")
const Stage := preload("res://fx/fx_stage.gd")
const Look := preload("res://fx/fx_look.gd")
const EffectCamera := preload("res://fx/fx_camera.gd")
const Gpu := preload("res://fx/fx_gpu.gd")
const DEFAULT_GRAPH := "res://player_default.fx.json"
const FX_LAYER := 2
const MEADOW := ["548f2f", "5c9a36"]
const GAME_DIST := 40.0
const GAME_FOV := 6.2
## pause between two loops of the effect, seconds
const LOOP_GAP := 0.4
const CAM_PITCH_MIN := -5.0
const CAM_PITCH_MAX := 89.0
const CAM_DIST_MIN := 1.5
## four times the game view's distance, so two characters and a performer at 3.4 m fit (the web app's limit is the same)
const CAM_DIST_MAX := GAME_DIST * 4.0
## Fit keeps this much room around the bounds
const FIT_MARGIN := 1.1
## the target stays within the stage (the ground is 400 x 400, the stage 40 x 40)
const CAM_STAGE := 18.0
const CAM_HEIGHT_MAX := 6.0
const CAM_TARGET_DEFAULT := Vector3(0, 0.9, 0)
## smoothing time constant: about 95 % of a step is done after 80 ms
const CAM_SMOOTH := 0.027
const ORBIT_DEG_PER_PX := 0.3
const ZOOM_STEP := 1.1
const WHEEL_DONE := 0.15

var lib
var cam: Camera3D
## camera state: goal values (what getCamera reports) and the smoothed values the camera shows
var game_pitch := rad_to_deg(atan2(41.0, 20.0))
var _yaw := 0.0
var _pitch := 0.0
var _dist := GAME_DIST
var _tgt := CAM_TARGET_DEFAULT
var _s_yaw := 0.0
var _s_pitch := 0.0
var _s_dist := GAME_DIST
var _s_tgt := CAM_TARGET_DEFAULT
var _drag := 0  # 0 none, 1 orbit, 2 move
var _touches := {}
var _multi := false
var _pinch_last := 0.0
var _wheel_idle := -1.0
var graph: Dictionary = {}
var _current: Node3D = null
var _extras: Array = []
var _gap := 0.0
var _held := false
var _frames := 0
var _proc_ms := 0.0
var stage: Node3D
var _guide: Node3D = null
## effect time the stage shows (negative during the pre-roll)
var _stage_t := 0.0
var _pre := 0.0
var _env: Environment
var _sun: DirectionalLight3D
var _rim: DirectionalLight3D
var _vignette: MeshInstance3D
var _scenery: Dictionary = {}
var _legacy_nodes: Array = []
var _first_frame_sent := false
var _js_obj = null
var _js_callbacks: Array = []  # keep the JavaScript callbacks alive
## the effect's camera track (fx_camera.gd), resolved at load; plays only while _effect_cam is on (the viewer's choice)
var _track: Dictionary = {}
var _effect_cam := false
## fxPlayer.setMeasure: the frame's own costs go to fxPlayer.perf
var _measure := false


func _ready() -> void:
	process_priority = 100  # after the effect: the camera follows this frame's shake
	lib = Lib.new()
	_build_scene()
	var g := {}
	var args := OS.get_cmdline_user_args()
	if args.size() > 0 and args[0].ends_with(".json"):
		g = Graph.load_file(args[0])
	if g.is_empty():
		g = Graph.load_file(DEFAULT_GRAPH)
	_setup_js()
	get_viewport().size_changed.connect(_fit_render_scale)
	_fit_render_scale()
	_set_graph(g)


## Renders the 3D scene at most MAX_RENDER_PIXELS: a full-panel preview on a high-density screen is several times
## that many device pixels, and the GPU pays for each (with 2x MSAA, twice). Above the cap the scene renders smaller
## and is scaled up; at or below it nothing changes. fxPlayer.renderScale says the scale in use.
const MAX_RENDER_PIXELS := 1920.0 * 1080.0
const MIN_RENDER_SCALE := 0.5


func _fit_render_scale() -> void:
	var vp := get_viewport()
	var size := vp.get_visible_rect().size
	var px := maxf(size.x * size.y, 1.0)
	vp.scaling_3d_scale = clampf(sqrt(MAX_RENDER_PIXELS / px), MIN_RENDER_SCALE, 1.0)
	if _js_obj != null:
		_js_obj.renderScale = snappedf(vp.scaling_3d_scale, 0.001)


func _setup_js() -> void:
	if not OS.has_feature("web"):
		return
	_js_obj = JavaScriptBridge.create_object("Object")
	var cb_load = JavaScriptBridge.create_callback(_js_load)
	var cb_restart = JavaScriptBridge.create_callback(_js_restart)
	var cb_seek = JavaScriptBridge.create_callback(_js_seek)
	var cb_play = JavaScriptBridge.create_callback(_js_play)
	var cb_tex = JavaScriptBridge.create_callback(_js_add_texture)
	var cb_set_cam = JavaScriptBridge.create_callback(_js_set_camera)
	var cb_view = JavaScriptBridge.create_callback(_js_set_view)
	var cb_reset_cam = JavaScriptBridge.create_callback(_js_reset_camera)
	var cb_char = JavaScriptBridge.create_callback(_js_add_character)
	var cb_guide = JavaScriptBridge.create_callback(_js_set_guide)
	var cb_fx_cam = JavaScriptBridge.create_callback(_js_set_effect_camera)
	var cb_mesh = JavaScriptBridge.create_callback(_js_add_mesh)
	var cb_code = JavaScriptBridge.create_callback(_js_add_code)
	var cb_measure = JavaScriptBridge.create_callback(_js_set_measure)
	var cb_gpu = JavaScriptBridge.create_callback(_js_set_gpu_particles)
	_js_callbacks = [cb_load, cb_restart, cb_seek, cb_play, cb_tex, cb_set_cam, cb_view, cb_reset_cam, cb_char, cb_guide, cb_fx_cam,
		cb_mesh, cb_code, cb_measure, cb_gpu]
	_js_obj.addCode = cb_code
	_js_obj.setMeasure = cb_measure
	_js_obj.setGpuParticles = cb_gpu
	_js_obj.gpuParticles = Gpu.supported()
	_js_obj.setEffectCamera = cb_fx_cam
	_js_obj.effectCamera = false
	_js_obj.hasEffectCamera = false
	_js_obj._setCamera = cb_set_cam
	_js_obj.setView = cb_view
	_js_obj.resetCamera = cb_reset_cam
	_js_obj.canFit = true
	_js_obj.load = cb_load
	_js_obj.restart = cb_restart
	_js_obj.seek = cb_seek
	_js_obj.play = cb_play
	_js_obj.addTexture = cb_tex
	_js_obj.addMesh = cb_mesh
	_js_obj._addCharacter = cb_char
	_js_obj._setGuide = cb_guide
	_js_obj.charactersJson = "{}"
	_js_obj.ready = true
	_js_obj.loads = 0
	_js_obj.error = ""
	_js_obj.frames = 0
	_js_obj.fps = 0
	var window = JavaScriptBridge.get_interface("window")
	window.fxPlayer = _js_obj
	_publish_camera()
	# callbacks cannot return values: getCamera reads the JSON the player keeps up to date. The page must not scroll
	# or open a menu while the user zooms or right-drags.
	JavaScriptBridge.eval("(function(){var p=window.fxPlayer;" +
		"p.getCamera=function(){return JSON.parse(p.cameraJson);};" +
		"p.setCamera=function(c){p._setCamera(JSON.stringify(c||{}));};" +
		"p.setGuide=function(g){p._setGuide(JSON.stringify(g||{}));};" +
		"p.addCharacter=function(id,glb,o){p._addCharacter(id,glb,JSON.stringify(o||{}));return JSON.parse(p.charactersJson)[id.indexOf('asset:')===0?id:'asset:'+id];};" +
		"Object.defineProperty(p,'characters',{get:function(){return JSON.parse(p.charactersJson);}});" +
		"document.addEventListener('wheel',function(e){e.preventDefault();},{passive:false});" +
		"document.addEventListener('contextmenu',function(e){e.preventDefault();});})()", true)
	JavaScriptBridge.eval("fetch('build-info.json').then(function(r){return r.json();}).then(function(j){" +
		"window.fxPlayer.buildInfo=j;}).catch(function(){})", true)
	JavaScriptBridge.eval("window.dispatchEvent(new Event('fxplayerready'))", true)


func _js_load(args: Array) -> void:
	var text := str(args[0]) if args.size() > 0 else ""
	var d = JSON.parse_string(text)
	if not (d is Dictionary) or str(d.get("format", "")) != Graph.FORMAT:
		_js_obj.error = "not an fxgraph JSON"
		push_error("fxPlayer.load: not an fxgraph JSON")
		return
	_js_obj.error = ""
	_set_graph(d)


func _js_add_texture(args: Array) -> void:
	if args.size() < 2:
		_js_obj.error = "addTexture(name, png)"
		return
	var data = args[1]
	var bytes := PackedByteArray()
	if typeof(data) == TYPE_STRING:
		bytes = Marshalls.base64_to_raw(data)
	elif data is JavaScriptObject:
		bytes = JavaScriptBridge.js_buffer_to_packed_byte_array(data.buffer if data.buffer != null else data)
	var img := Image.new()
	if bytes.is_empty() or img.load_png_from_buffer(bytes) != OK:
		_js_obj.error = "addTexture: not a PNG"
		push_error("fxPlayer.addTexture: not a PNG")
		return
	_js_obj.error = ""
	lib.add_texture(str(args[0]), img)


## fxPlayer.addMesh(name, glb bytes or base64): a mesh the mesh layer's `glb` can name (docs/mesh-materials.md), e.g.
## "asset:<id>". Load the graph (again) after adding it.
func _js_add_mesh(args: Array) -> void:
	if args.size() < 2:
		_js_obj.error = "addMesh(name, glb)"
		return
	var data = args[1]
	var bytes := PackedByteArray()
	if typeof(data) == TYPE_STRING:
		bytes = Marshalls.base64_to_raw(data)
	elif data is JavaScriptObject:
		bytes = JavaScriptBridge.js_buffer_to_packed_byte_array(data.buffer if data.buffer != null else data)
	if bytes.is_empty() or not lib.add_mesh(str(args[0]), bytes):
		_js_obj.error = "addMesh: not a readable .glb"
		push_error("fxPlayer.addMesh: not a readable .glb")
		return
	_js_obj.error = ""


## fxPlayer.addCode(name, text): a shader snippet (spec 92d, docs/shader-code.md) the material stack's `code` group or a
## shader layer can name, e.g. "asset:<id>". The app sends only snippets its validator passed. Load the graph (again)
## after adding it.
func _js_add_code(args: Array) -> void:
	if args.size() < 2 or not lib.add_code(str(args[0]), str(args[1])):
		_js_obj.error = "addCode: not a valid shader snippet"
		push_error("fxPlayer.addCode: not a valid shader snippet")
		return
	_js_obj.error = ""


## fxPlayer.setMeasure(true) (spec 92d, tools/measure_web.cjs): every frame the player writes its own costs to
## fxPlayer.perf: processMs (script time of the frame), renderCpuMs / renderGpuMs (the viewport's measured render
## times; GPU time is 0 where WebGL has no timer queries), drawCalls, objects and primitives of the frame, and effectMs
## (the playing effect's own update: its layers' script work, without waits on the GPU that processMs can hold).
func _js_set_measure(args: Array) -> void:
	_measure = args.size() > 0 and bool(args[0])
	RenderingServer.viewport_set_measure_render_time(get_viewport().get_viewport_rid(), _measure)
	if _measure:
		_js_obj.perf = JavaScriptBridge.create_object("Object")


## fxPlayer.setGpuParticles(false) runs the dense particle layers on the CPU (fx_gpu.gd) for the effects loaded or
## restarted after it, where a browser draws GPU particles wrong; true goes back. fxPlayer.gpuParticles says which.
func _js_set_gpu_particles(args: Array) -> void:
	Gpu.forced = 1 if args.size() > 0 and bool(args[0]) else 0
	_js_obj.gpuParticles = Gpu.supported()
	restart()


## fxPlayer.addCharacter(id, glb bytes, {mapping, loop, events}) (docs/fxgraph-0.2.md, section 7): the character can
## then stand in a slot as "asset:<id>". fxPlayer.characters reports every character added, with its anchors.
func _js_add_character(args: Array) -> void:
	var data = args[1] if args.size() > 1 else null
	var bytes := PackedByteArray()
	if typeof(data) == TYPE_STRING:
		bytes = Marshalls.base64_to_raw(data)
	elif data is JavaScriptObject:
		bytes = JavaScriptBridge.js_buffer_to_packed_byte_array(data.buffer if data.buffer != null else data)
	var options = JSON.parse_string(str(args[2])) if args.size() > 2 else {}
	var report := Stage.add_user_character(str(args[0]) if args.size() > 0 else "", bytes,
		options if options is Dictionary else {})
	var all = JSON.parse_string(str(_js_obj.charactersJson))
	all = all if all is Dictionary else {}
	all[report["id"]] = report
	_js_obj.charactersJson = JSON.stringify(all)
	_js_obj.error = "" if report["ok"] else "addCharacter: " + str(report["error"])
	if not graph.is_empty() and JSON.stringify(graph.get("stage", {})).contains(report["id"]):
		restart()


func _js_set_camera(args: Array) -> void:
	var d = JSON.parse_string(str(args[0])) if args.size() > 0 else null
	if d is Dictionary:
		set_camera(d)


func _js_set_guide(args: Array) -> void:
	var d = JSON.parse_string(str(args[0])) if args.size() > 0 else null
	set_guide(d if d is Dictionary else {})


## Guides drawn over the stage, in effect space, until replaced (the character page: the weapon tip's measured arc and
## a dot at every event). {"lines": [{"points": [[x, y, z], ...], "color": "#rrggbb"}], "markers": [{"p": [x, y, z],
## "color": "#rrggbb"}]}; {} clears them. They draw on top, unlit, and stay across graph loads.
func set_guide(d: Dictionary) -> void:
	if _guide != null:
		_guide.queue_free()
		_guide = null
	var lines: Array = (d.get("lines", []) if d.get("lines") is Array else []).filter(
		func(l): return l is Dictionary and l.get("points") is Array and (l["points"] as Array).size() >= 2)
	var markers: Array = (d.get("markers", []) if d.get("markers") is Array else []).filter(
		func(m): return m is Dictionary and m.get("p") is Array and (m["p"] as Array).size() >= 3)
	if lines.is_empty() and markers.is_empty():
		return
	_guide = Node3D.new()
	_guide.name = "Guide"
	add_child(_guide)
	for l in lines:
		var im := ImmediateMesh.new()
		var mat := _guide_material(Color.from_string(str(l.get("color", "#ffffff")), Color.WHITE))
		im.surface_begin(Mesh.PRIMITIVE_LINE_STRIP, mat)
		for p in l["points"]:
			im.surface_add_vertex(Vector3(float(p[0]), float(p[1]), float(p[2])))
		im.surface_end()
		var mi := MeshInstance3D.new()
		mi.mesh = im
		mi.cast_shadow = GeometryInstance3D.SHADOW_CASTING_SETTING_OFF
		_guide.add_child(mi)
	for m in markers:
		var dot := SphereMesh.new()
		dot.radius = 0.035
		dot.height = 0.07
		dot.radial_segments = 12
		dot.rings = 6
		dot.material = _guide_material(Color.from_string(str(m.get("color", "#ffffff")), Color.WHITE))
		var mi := MeshInstance3D.new()
		mi.mesh = dot
		mi.position = Vector3(float(m["p"][0]), float(m["p"][1]), float(m["p"][2]))
		mi.cast_shadow = GeometryInstance3D.SHADOW_CASTING_SETTING_OFF
		_guide.add_child(mi)


func _guide_material(c: Color) -> StandardMaterial3D:
	var mat := StandardMaterial3D.new()
	mat.shading_mode = BaseMaterial3D.SHADING_MODE_UNSHADED
	mat.albedo_color = c
	mat.no_depth_test = true
	mat.render_priority = 10
	return mat


func _js_set_view(args: Array) -> void:
	set_view(str(args[0]) if args.size() > 0 else "game")


func _js_set_effect_camera(args: Array) -> void:
	set_effect_camera(bool(args[0]) if args.size() > 0 else false)


func _js_reset_camera(_args: Array) -> void:
	reset_camera()


func _js_restart(_args: Array) -> void:
	restart()


func _js_seek(args: Array) -> void:
	seek(float(args[0]) if args.size() > 0 else 0.0)


func _js_play(_args: Array) -> void:
	play()


## Holds the effect at `t` seconds from its start (clamped to its length) until play() or restart().
func seek(t: float) -> void:
	if graph.is_empty():
		return
	# Always a fresh instance: sparks and debris integrate their motion from the start and cannot run backwards.
	_stop_current()
	_start()
	_held = true
	_current.set_process(false)
	_current.time = clampf(t, 0.0, float(_current.recipe.length))
	_current._process(0.0)  # poses every layer at that time (the player never sets a fixed step)
	_pre = 0.0
	_stage_t = _current.time
	stage.pose(_stage_t)


## Holds the effect at `w` seconds on screen from its start: what a viewer of the playing effect sees then, hit-stop
## holds included (spec 93c; a seek counts effect time and skips them). The frames of a clip in real time.
func seek_screen(w: float) -> void:
	if graph.is_empty():
		return
	seek(0.0)
	_current._advance(maxf(w, 0.0))
	_current.time = minf(_current.time, float(_current.recipe.length))
	_current._process(0.0)
	_stage_t = _current.time
	stage.pose(_stage_t)


## Removes the playing effect before its end. Layers that are still active get their finish() call, as at the end of
## their life: a hit flash must not leave its overlay on the target.
func _stop_current() -> void:
	if _current != null and is_instance_valid(_current):
		for pair in _current._nodes:
			if pair[1].visible:
				pair[0].finish(_current, pair[1])
		_current.queue_free()
	_current = null


func play() -> void:
	_held = false
	if _current != null and is_instance_valid(_current):
		_current.set_process(true)


func _set_graph(g: Dictionary) -> void:
	graph = g
	_track = EffectCamera.resolve(g) if EffectCamera.has_track(g) else {}
	if _js_obj != null:
		_js_obj.hasEffectCamera = not _track.is_empty()
	if _js_obj != null:
		_js_obj.name = str(g.get("name", g.get("id", "")))
		_js_obj.loads = int(_js_obj.loads) + 1
	restart()


## Stops the effect that plays and starts the current graph from its beginning.
func restart() -> void:
	_stop_current()
	for x in _extras:
		x.queue_free()
	_extras = []
	_gap = 0.0
	_held = false
	if graph.is_empty():
		return
	stage.build(graph, OS.get_environment("FX_STAGE") == "legacy")
	_apply_backdrop()
	Look.apply(_env, graph)  # glow pass for style_pack realistic; other packs keep the scene as built
	_publish_stage()
	if stage.is_legacy():
		for e in graph.get("extras", []):  # extra enemy dummies for multi-target effects
			_extras.append_array(_dummy(Vector3(float(e[0]), 0, float(e[1])), 0.85, Color(0.7, 0.22, 0.2)))
	_begin_loop()


## One loop: the stage's pre-roll (if any), then the effect from its time 0.
func _begin_loop() -> void:
	_pre = 0.0 if stage.is_legacy() else float(stage.info.get("preroll", 0.0))
	_stage_t = -_pre
	stage.pose(_stage_t)
	if _pre <= 0.0:
		_start()


func _start() -> void:
	# fresh layers each loop (layers keep per-play state); event-relative starts resolved to seconds first
	var recipe = Graph.to_recipe(Stage.resolve_graph(graph)["graph"])
	var pal_id: String = lib.palette_for(graph)  # the look's own version of the palette (spec 95a), else the graph's
	if not lib.palettes.has(pal_id):
		push_warning("fxPlayer: unknown palette '%s', using fire" % pal_id)
		pal_id = "fire"
	lib._pick.clear()  # painted texture variants: same picks every loop, like a fresh capture run
	var inst := Instance.new()
	add_child(inst)
	inst.stage = stage
	inst.setup(lib, recipe, lib.palettes[pal_id], cam, int(graph.get("seed", 0)), float(graph.get("scale", 1.0)),
		int(graph.get("tier", 2)), FX_LAYER)
	inst.finished.connect(_on_finished.bind(inst))
	_current = inst


func _on_finished(inst: Node3D) -> void:
	if inst == _current:
		_current = null
		_gap = LOOP_GAP


# ---- camera ----------------------------------------------------------------------------------------------------
func get_camera() -> Dictionary:
	return {"yaw": snappedf(wrapf(_yaw, -180.0, 180.0), 0.0001), "pitch": snappedf(_pitch, 0.0001),
		"distance": snappedf(_dist, 0.0001), "target": [snappedf(_tgt.x, 0.0001), snappedf(_tgt.y, 0.0001), snappedf(_tgt.z, 0.0001)]}


## Sets the given fields (missing ones keep their value), clamped to the limits.
func set_camera(d: Dictionary) -> void:
	set_effect_camera(false)
	if d.has("yaw") and d["yaw"] != null:
		# the short way round from where the camera is now
		_yaw = _s_yaw + wrapf(float(d["yaw"]) - _s_yaw, -180.0, 180.0)
	if d.has("pitch") and d["pitch"] != null:
		_pitch = float(d["pitch"])
	if d.has("distance") and d["distance"] != null:
		_dist = float(d["distance"])
	var t = d.get("target", null)
	if t is Array and t.size() >= 3:
		_tgt = Vector3(float(t[0]), float(t[1]), float(t[2]))
	_clamp_camera()
	_publish_camera()


func set_view(view: String) -> void:
	match view:
		"top":
			set_camera({"yaw": 0.0, "pitch": CAM_PITCH_MAX})
		"side":
			set_camera({"yaw": 90.0, "pitch": 0.0})
		"front":
			set_camera({"yaw": 0.0, "pitch": 0.0})
		"fit":
			fit_view()
		_:
			reset_camera()


## World-space bounds of what is on the stage: the characters (invisible ghosts left out) and the effect's layers.
## Returns an empty AABB when there is nothing to frame.
func _stage_bounds() -> AABB:
	var roots: Array = []
	if stage != null:
		roots.append(stage)
	if _current != null and is_instance_valid(_current):
		roots.append(_current)
	for x in _extras + _legacy_nodes:
		if is_instance_valid(x):
			roots.append(x)
	var box := AABB()
	var have := false
	for r in roots:
		var nodes: Array = r.find_children("*", "VisualInstance3D", true, false)
		if r is VisualInstance3D:
			nodes.append(r)
		for n in nodes:
			var v := n as VisualInstance3D
			if not v.is_visible_in_tree():
				continue
			var local := v.get_aabb()
			if local.size == Vector3.ZERO or not local.size.is_finite():
				continue
			var wb: AABB = v.global_transform * local
			if wb.size.length() > 500.0:  # a huge helper (ground, sky): not part of the subject
				continue
			box = wb if not have else box.merge(wb)
			have = true
	return box if have else AABB()


## Frames the stage's characters and the effect's layers at the current yaw and pitch, with 10 percent margin. Same
## yaw, pitch and bounds give the same camera, so a second Fit changes nothing.
func fit_view() -> void:
	var box := _stage_bounds()
	if box.size == Vector3.ZERO:
		return
	var yaw := deg_to_rad(_yaw)
	var pitch := deg_to_rad(_pitch)
	var back := Vector3(sin(yaw) * cos(pitch), sin(pitch), cos(yaw) * cos(pitch))  # from the target to the camera
	var right := Vector3(cos(yaw), 0, -sin(yaw))
	var up := back.cross(right).normalized()
	var centre := box.get_center()
	var half_w := 0.0
	var half_h := 0.0
	for i in 8:
		var d := box.get_endpoint(i) - centre
		half_w = maxf(half_w, absf(d.dot(right)))
		half_h = maxf(half_h, absf(d.dot(up)))
	var size := get_viewport().get_visible_rect().size
	var aspect := maxf(size.x, 1.0) / maxf(size.y, 1.0)
	var t := tan(deg_to_rad(GAME_FOV) * 0.5)  # vertical field of view
	var dist := maxf(half_h / t, half_w / (t * aspect)) * FIT_MARGIN
	# the target stays within the stage; the distance leaves room for the bounds' depth in front of the centre
	set_camera({"distance": dist + box.size.length() * 0.5,
		"target": [centre.x, centre.y, centre.z]})


func reset_camera() -> void:
	set_camera({"yaw": 0.0, "pitch": game_pitch, "distance": GAME_DIST,
		"target": [CAM_TARGET_DEFAULT.x, CAM_TARGET_DEFAULT.y, CAM_TARGET_DEFAULT.z]})


func _clamp_camera() -> void:
	_pitch = clampf(_pitch, CAM_PITCH_MIN, CAM_PITCH_MAX)
	_dist = clampf(_dist, CAM_DIST_MIN, CAM_DIST_MAX)
	_tgt = Vector3(clampf(_tgt.x, -CAM_STAGE, CAM_STAGE), clampf(_tgt.y, 0.0, CAM_HEIGHT_MAX), clampf(_tgt.z, -CAM_STAGE, CAM_STAGE))


func _publish_camera() -> void:
	if _js_obj != null:
		_js_obj.cameraJson = JSON.stringify(get_camera())


## The user finished a move: tell the page.
func _camera_done() -> void:
	if _js_obj != null:
		JavaScriptBridge.eval("window.dispatchEvent(new CustomEvent('fxplayercamera',{detail:window.fxPlayer.getCamera()}))", true)


func _input(ev: InputEvent) -> void:
	if ev is InputEventScreenTouch:
		_touch(ev)
	elif ev is InputEventScreenDrag:
		_touch_drag(ev)
	elif ev is InputEventMagnifyGesture:
		_zoom_at(ev.position, 1.0 / maxf(ev.factor, 0.01))
		_wheel_idle = WHEEL_DONE
	elif ev is InputEventPanGesture:
		_move(-ev.delta * 6.0)
		_wheel_idle = WHEEL_DONE
	elif _multi:
		return  # mouse events emulated from a two-finger touch
	elif ev is InputEventMouseButton:
		_mouse_button(ev)
	elif ev is InputEventMouseMotion and _drag != 0:
		if _drag == 1:
			_yaw -= ev.relative.x * ORBIT_DEG_PER_PX
			_pitch += ev.relative.y * ORBIT_DEG_PER_PX
			_clamp_camera()
			_publish_camera()
		else:
			_move(ev.relative)


func _mouse_button(ev: InputEventMouseButton) -> void:
	match ev.button_index:
		MOUSE_BUTTON_LEFT:
			if ev.pressed:
				if ev.double_click:
					_drag = 0
					reset_camera()
					_camera_done()
				else:
					_drag = 2 if ev.shift_pressed else 1
			elif _drag != 0:
				_drag = 0
				_camera_done()
		MOUSE_BUTTON_RIGHT, MOUSE_BUTTON_MIDDLE:
			if ev.pressed:
				_drag = 2
			elif _drag != 0:
				_drag = 0
				_camera_done()
		MOUSE_BUTTON_WHEEL_UP, MOUSE_BUTTON_WHEEL_DOWN:
			if ev.pressed:
				var n := ev.factor if ev.factor > 0.0 else 1.0
				var f := pow(ZOOM_STEP, n)
				_zoom_at(ev.position, 1.0 / f if ev.button_index == MOUSE_BUTTON_WHEEL_UP else f)
				_wheel_idle = WHEEL_DONE


func _touch(ev: InputEventScreenTouch) -> void:
	if ev.pressed:
		_touches[ev.index] = ev.position
	else:
		_touches.erase(ev.index)
	if _touches.size() >= 2:
		_multi = true
		_drag = 0
		var p: Array = _touches.values()
		_pinch_last = (p[0] as Vector2).distance_to(p[1])
	elif _touches.is_empty() and _multi:
		_multi = false
		_camera_done()


func _touch_drag(ev: InputEventScreenDrag) -> void:
	if not _multi or not _touches.has(ev.index):
		return
	var before := _touch_centre()
	_touches[ev.index] = ev.position
	var p: Array = _touches.values()
	var span: float = (p[0] as Vector2).distance_to(p[1])
	if _pinch_last > 1.0 and span > 1.0:
		_zoom_at(_touch_centre(), _pinch_last / span)
	_pinch_last = span
	_move(_touch_centre() - before)


func _touch_centre() -> Vector2:
	var c := Vector2.ZERO
	for v in _touches.values():
		c += v
	return c / maxf(_touches.size(), 1)


## Moves the target on the ground plane so the scene follows the pointer by `rel` pixels.
func _move(rel: Vector2) -> void:
	var h := maxf(get_viewport().get_visible_rect().size.y, 1.0)
	var per_px := 2.0 * _dist * tan(deg_to_rad(GAME_FOV) * 0.5) / h
	var yaw := deg_to_rad(_yaw)
	var right := Vector3(cos(yaw), 0, -sin(yaw))
	var fwd := Vector3(-sin(yaw), 0, -cos(yaw))
	var depth := per_px / maxf(sin(deg_to_rad(_pitch)), 0.25)  # the ground is foreshortened when seen from the side
	_tgt += -right * rel.x * per_px + fwd * rel.y * depth
	_clamp_camera()
	_publish_camera()


## Zooms by `factor` (< 1 comes closer) and keeps the ground point under `pos` where it is.
func _zoom_at(pos: Vector2, factor: float) -> void:
	var old := _dist
	_dist = clampf(old * factor, CAM_DIST_MIN, CAM_DIST_MAX)
	if is_equal_approx(_dist, old):
		return
	var hit = Plane(Vector3.UP, _tgt.y).intersects_ray(cam.project_ray_origin(pos), cam.project_ray_normal(pos))
	if hit != null:
		var s := _dist / old
		_tgt.x += (hit.x - _tgt.x) * (1.0 - s)
		_tgt.z += (hit.z - _tgt.z) * (1.0 - s)
	_clamp_camera()
	_publish_camera()


## Plays the effect's camera track instead of the free camera (when the graph has one). The free camera keeps its state
## and comes back as it was when this is turned off.
func set_effect_camera(on: bool) -> void:
	_effect_cam = on
	if _js_obj != null:
		_js_obj.effectCamera = on


func is_effect_camera() -> bool:
	return _effect_cam and not _track.is_empty()


func _update_effect_camera(off: Vector3) -> void:
	var c := EffectCamera.sample(_track, _stage_t, stage)
	stage.pose(_stage_t)  # anchors of the keys posed the stage at other times
	cam.fov = c["fov"] * _zoom()
	cam.position = (c["position"] as Vector3) + off
	var to: Vector3 = (c["target"] as Vector3) + off * 0.5
	if cam.position.distance_to(to) > 0.001:
		cam.look_at(to, Vector3.UP if absf((to - cam.position).normalized().y) < 0.999 else Vector3.FORWARD)


## The playing effect's camera punch (the shake layer's `zoom`, spec 93c): 1 = the field of view as set.
func _zoom() -> float:
	if _current != null and is_instance_valid(_current):
		return clampf(_current.cam_zoom, 0.5, 1.5)
	return 1.0


func _update_camera(delta: float, off: Vector3) -> void:
	var a := 1.0 - exp(-delta / CAM_SMOOTH)
	_s_yaw = lerpf(_s_yaw, _yaw, a)
	_s_pitch = lerpf(_s_pitch, _pitch, a)
	_s_dist = lerpf(_s_dist, _dist, a)
	_s_tgt = _s_tgt.lerp(_tgt, a)
	cam.fov = GAME_FOV * _zoom()
	var yaw := deg_to_rad(_s_yaw)
	var pitch := deg_to_rad(_s_pitch)
	var dir := Vector3(sin(yaw) * cos(pitch), sin(pitch), cos(yaw) * cos(pitch))
	cam.position = _s_tgt + dir * _s_dist + off
	cam.look_at(_s_tgt + off * 0.5)


func _process(delta: float) -> void:
	if _wheel_idle >= 0.0:
		_wheel_idle -= delta
		if _wheel_idle < 0.0:
			_camera_done()
	if _current == null and _gap > 0.0 and not _held:
		_gap -= delta
		if _gap <= 0.0:
			_begin_loop()
	if not _held and stage != null:
		if _pre > 0.0:
			_pre -= delta
			_stage_t = -maxf(_pre, 0.0)
			if _pre <= 0.0:
				_start()
		elif _current != null and is_instance_valid(_current):
			_stage_t = _current.time
		else:
			_stage_t += delta  # the loop gap: the characters finish their moves
		stage.pose(_stage_t)
	var off := Vector3.ZERO
	if _current != null and is_instance_valid(_current):
		off = _current.shake_offset
	if _effect_cam and (_drag != 0 or _wheel_idle >= 0.0 or not _touches.is_empty()):
		set_effect_camera(false)  # the viewer took the camera
	if is_effect_camera():
		_update_effect_camera(off)
	else:
		_update_camera(delta, off)
	_frames += 1
	if _js_obj != null:
		_js_obj.frames = _frames
		_js_obj.fps = Engine.get_frames_per_second()
		_proc_ms = lerpf(_proc_ms, Performance.get_monitor(Performance.TIME_PROCESS) * 1000.0, 1.0 / 30.0)
		_js_obj.processMs = snappedf(_proc_ms, 0.01)
		if _measure:
			var vp := get_viewport().get_viewport_rid()
			var pf = _js_obj.perf
			pf.processMs = Performance.get_monitor(Performance.TIME_PROCESS) * 1000.0
			pf.effectMs = (_current.update_usec / 1000.0) if _current != null and is_instance_valid(_current) else 0.0
			pf.renderCpuMs = RenderingServer.viewport_get_measured_render_time_cpu(vp)
			pf.renderGpuMs = RenderingServer.viewport_get_measured_render_time_gpu(vp)
			pf.drawCalls = Performance.get_monitor(Performance.RENDER_TOTAL_DRAW_CALLS_IN_FRAME)
			pf.objects = Performance.get_monitor(Performance.RENDER_TOTAL_OBJECTS_IN_FRAME)
			pf.primitives = Performance.get_monitor(Performance.RENDER_TOTAL_PRIMITIVES_IN_FRAME)
		if not _first_frame_sent and _current != null:
			_first_frame_sent = true
			_mark_first_frame.call_deferred()


func _mark_first_frame() -> void:
	await RenderingServer.frame_post_draw
	JavaScriptBridge.eval("window.fxPlayer.firstFrameMs = performance.now()", true)


## Stage: the game view of forge_capture.gd (fight-camera pitch, no bloom, meadow ground) without the capture parts.
func _build_scene() -> void:
	_yaw = 0.0
	_pitch = game_pitch
	_s_pitch = game_pitch
	var env := WorldEnvironment.new()
	var e := Environment.new()
	e.background_mode = Environment.BG_COLOR
	e.background_color = Color(0.27, 0.43, 0.17)
	e.ambient_light_source = Environment.AMBIENT_SOURCE_COLOR
	e.ambient_light_color = Color(0.8, 0.85, 0.95)
	e.ambient_light_energy = 0.4
	e.tonemap_mode = Environment.TONE_MAPPER_LINEAR
	env.environment = e
	_env = e
	add_child(env)
	var sun := DirectionalLight3D.new()
	sun.rotation_degrees = Vector3(-55, -35, 0)
	sun.light_energy = 0.6
	sun.shadow_enabled = true
	add_child(sun)
	_sun = sun
	# the dark set's cool back light: from behind and above the stage towards the default views, so the figures'
	# edges read against the black before the effect lights them (off on every other stage)
	_rim = DirectionalLight3D.new()
	_rim.name = "RimKey"
	_rim.rotation_degrees = Vector3(-32, 165, 0)
	_rim.light_color = Look.DARK_SET["rim_color"]
	_rim.light_energy = Look.DARK_SET["rim"]
	_rim.light_cull_mask = 0xFFFFF & ~4  # not the ground (layer 3): the floor stays black, only the figures get an edge
	_rim.visible = false
	add_child(_rim)
	cam = Camera3D.new()
	cam.fov = GAME_FOV
	cam.cull_mask = 1 | FX_LAYER | 4
	cam.far = 2000.0  # the farthest view is 160 units out, seen down to the horizon
	add_child(cam)
	_vignette = _make_vignette()
	cam.add_child(_vignette)
	var ground := _box(Vector3(0, -0.05, 0), Vector3(400, 0.1, 400), Color.html(MEADOW[0]))  # no edge in sight from 160 units out
	ground.layers = 4
	var plaza := MeshInstance3D.new()
	var cyl := CylinderMesh.new()
	cyl.top_radius = 2.4; cyl.bottom_radius = 2.4; cyl.height = 0.03
	plaza.mesh = cyl
	plaza.material_override = _mat(Color.html(MEADOW[1]))
	plaza.layers = 4
	add_child(plaza)
	# legacy stage (FX_STAGE=legacy, graphs without stage and role): the box figure, ~1.7 units tall
	_legacy_nodes = _dummy(Vector3.ZERO, 1.0, Color(0.2, 0.36, 0.7))
	_legacy_nodes.append(_box(Vector3(0, 0.7, 0), Vector3(0.72, 0.1, 0.72), Color(0.45, 0.3, 0.16)))
	# a few props for context (tree stumps / rocks)
	var props := [_box(Vector3(-2.9, 0.25, -1.6), Vector3(0.6, 0.5, 0.6), Color(0.5, 0.48, 0.45)),
		_box(Vector3(3.0, 0.35, -2.2), Vector3(0.5, 0.7, 0.5), Color(0.45, 0.32, 0.2))]
	_scenery = {"ground": ground, "ground_mat": ground.material_override, "plaza": plaza, "props": props}
	stage = Stage.new()
	stage.name = "stage"
	add_child(stage)


## Backdrop and ground of the stage (meadow = today's look, dark, neutral; grit and calm, the look-aware sets of spec 93a,
## Look.GROUND_SETS; ground none hides the ground).
func _apply_backdrop() -> void:
	var legacy: bool = stage.is_legacy()
	for n in _legacy_nodes:
		n.visible = legacy
		if legacy:
			n.add_to_group("fx_target")
		elif n.is_in_group("fx_target"):
			n.remove_from_group("fx_target")
	var bd := str(stage.info.get("backdrop", "meadow"))
	var gr := str(stage.info.get("ground", bd))
	_env.background_color = {"meadow": Color(0.27, 0.43, 0.17), "dark": Color(0.06, 0.07, 0.09),
		"neutral": Color(0.42, 0.43, 0.45)}.get(bd, Color(0.27, 0.43, 0.17))
	var ground: MeshInstance3D = _scenery["ground"]
	ground.visible = gr != "none"
	var gm := _scenery["ground_mat"] as StandardMaterial3D
	ground.material_override = gm
	gm.roughness = Look.floor_roughness(graph, 0.9)
	gm.albedo_color = {"meadow": Color.html(MEADOW[0]),
		"dark": Color(0.09, 0.1, 0.13), "neutral": Color(0.5, 0.5, 0.5)}.get(gr, Color.html(MEADOW[0]))
	# the dark set of the realistic pack: the effect's own lights carry the scene (Look.dark_set)
	var dark_set := Look.dark_set(graph, bd)
	_sun.light_energy = Look.DARK_SET["sun"] if dark_set else 0.6
	_sun.light_color = Color(1, 1, 1)
	_env.ambient_light_energy = Look.DARK_SET["ambient"] if dark_set else 0.4
	_vignette.visible = dark_set
	_rim.visible = dark_set
	_env.ambient_light_color = Look.DARK_SET["ambient_color"] if dark_set else Color(0.8, 0.85, 0.95)
	var vm := _vignette.material_override as ShaderMaterial
	vm.set_shader_parameter("amount", Look.DARK_SET["vignette"])
	vm.set_shader_parameter("inner", Look.DARK_SET["vignette_inner"])
	if dark_set:
		_env.background_color = Look.DARK_SET["background"]
		if gr == "dark":
			gm.albedo_color = Look.DARK_SET["floor"]
			gm.roughness = Look.DARK_SET["floor_roughness"]
			gm.metallic_specular = Look.DARK_SET["floor_specular"]
	else:
		gm.metallic_specular = 0.5
	(_scenery["plaza"] as Node3D).visible = gr == "meadow"
	for p in _scenery["props"]:
		(p as Node3D).visible = gr == "meadow"
	# the look-aware sets (spec 93a): their own light and backdrop; their ground only where the ground is theirs too
	if Look.GROUND_SETS.has(bd):
		var set_b: Dictionary = Look.GROUND_SETS[bd]
		_env.background_color = set_b["background"]
		_sun.light_energy = set_b["sun"]
		_sun.light_color = set_b["sun_color"]
		_env.ambient_light_energy = set_b["ambient"]
		_env.ambient_light_color = set_b["ambient_color"]
		_rim.visible = set_b.has("rim")
		if set_b.has("rim"):
			_rim.light_energy = set_b["rim"]
		_vignette.visible = set_b.has("vignette")
		if set_b.has("vignette"):
			vm.set_shader_parameter("amount", set_b["vignette"])
			vm.set_shader_parameter("inner", set_b["vignette_inner"])
	else:
		_rim.light_energy = Look.DARK_SET["rim"]
	if Look.GROUND_SETS.has(gr):
		ground.material_override = _ground_material(gr)


## The ground of a look-aware set (fx_stage_ground.gdshader), made once per set.
func _ground_material(gr: String) -> ShaderMaterial:
	var key := "ground_" + gr
	if _scenery.has(key):
		return _scenery[key]
	var set_g: Dictionary = Look.GROUND_SETS[gr]
	var m := ShaderMaterial.new()
	m.shader = preload("res://fx/fx_stage_ground.gdshader")
	m.set_shader_parameter("noise_tex", preload("res://tex/stage/stage_soft_noise.png"))
	if gr == "grit":
		m.set_shader_parameter("mode", 0)
		m.set_shader_parameter("albedo_tex", preload("res://tex/stage/stage_grit_albedo.png"))
		m.set_shader_parameter("normal_tex", preload("res://tex/stage/stage_grit_normal.png"))
		m.set_shader_parameter("tint", set_g["tint"])
		m.set_shader_parameter("normal_depth", set_g["normal_depth"])
	else:
		m.set_shader_parameter("mode", 1)
		for k in ["tone_a", "tone_b", "disc_color", "fade_color"]:
			m.set_shader_parameter(k, set_g[k])
	_scenery[key] = m
	return m


## The vignette of the dark set: the frame's edges darkened, drawn over everything (clip-space quad, any camera).
func _make_vignette() -> MeshInstance3D:
	var m := ShaderMaterial.new()
	m.shader = preload("res://fx/fx_impact_vignette.gdshader")
	m.set_shader_parameter("amount", Look.DARK_SET["vignette"])
	m.set_shader_parameter("inner", Look.DARK_SET["vignette_inner"])
	m.render_priority = 98
	var q := QuadMesh.new()
	q.size = Vector2.ONE
	var mi := MeshInstance3D.new()
	mi.name = "Vignette"
	mi.mesh = q
	mi.material_override = m
	mi.cast_shadow = GeometryInstance3D.SHADOW_CASTING_SETTING_OFF
	mi.extra_cull_margin = 16384.0
	mi.position = Vector3(0, 0, -1)
	mi.visible = false
	return mi


func _publish_stage() -> void:
	if _js_obj == null:
		return
	var d: Dictionary = stage.info.duplicate(true)
	(d["warnings"] as Array).append_array(Stage.resolve_graph(graph)["warnings"])
	for k in ["performer", "target"]:
		if d.get(k) is Dictionary:
			(d[k] as Dictionary).erase("shown")
	_js_obj.stageJson = JSON.stringify(d)


func _dummy(p: Vector3, s: float, col: Color) -> Array:
	var body := MeshInstance3D.new()
	var cap := CapsuleMesh.new()
	cap.radius = 0.34 * s; cap.height = 1.2 * s
	body.mesh = cap
	body.position = p + Vector3(0, 0.62 * s, 0)
	body.material_override = _mat(col)
	body.add_to_group("fx_target")
	add_child(body)
	var head := MeshInstance3D.new()
	var sph := SphereMesh.new()
	sph.radius = 0.27 * s; sph.height = 0.54 * s
	head.mesh = sph
	head.position = p + Vector3(0, 1.44 * s, 0)
	head.material_override = _mat(Color(0.93, 0.74, 0.58))
	head.add_to_group("fx_target")
	add_child(head)
	return [body, head]


func _mat(c: Color) -> StandardMaterial3D:
	var m := StandardMaterial3D.new()
	m.albedo_color = c
	m.roughness = 0.9
	return m


func _box(p: Vector3, s: Vector3, c: Color) -> MeshInstance3D:
	var mi := MeshInstance3D.new()
	var b := BoxMesh.new()
	b.size = s
	mi.mesh = b
	mi.material_override = _mat(c)
	mi.position = p
	add_child(mi)
	return mi
