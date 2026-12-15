extends Node3D
## Plays an effect made in PyroNudge (an .fx.json effect graph) in a Godot 4.7 game.
##
## Needs the PyroNudge runtime at the root of the project: the folders fx/, tex/, meshes/ and characters/ (res://fx/...).
## The Godot package from the studio's Export brings them when "Include the runtime" is ticked; copy them once per game.
##
## The effect plays at this node: put the node where the hit lands (on the ground under the target) and turn it so its
## +X axis points along the attack. Layers that follow a character's bones in the studio start at this node instead.
##
## The effect's own textures, meshes and shader code (made by the AI for it) sit in the `assets` folder next to the
## graph as asset_<id>.png, .glb and .fxcode; they are registered when the graph loads.
##
## In code:  var fx = preload("res://fx_effects/fireball/fireball.tscn").instantiate(); add_child(fx); fx.play()

signal finished

const Lib := preload("res://fx/fx_library.gd")
const Graph := preload("res://fx/fx_graph.gd")
const Instance := preload("res://fx/fx_instance.gd")
const Stage := preload("res://fx/fx_stage.gd")

## The effect graph (.fx.json).
@export_file("*.fx.json") var graph_path := ""
## The effect's own textures, meshes and shader code. Empty: the `assets` folder next to the graph.
@export_dir var assets_dir := ""
## Start when the node enters the scene.
@export var autoplay := true
## Start again when the effect ends.
@export var loop := false
## The render layers (visual layer mask) the effect's nodes are drawn on.
@export_flags_3d_render var render_layers := 1

## One texture library for every effect in the game, so a texture is loaded once.
static var _lib = null

var graph := {}
var _current: Node3D = null
var _fallback_camera: Camera3D = null


func _ready() -> void:
	if _lib == null:
		_lib = Lib.new()
	if graph_path != "" and load_graph(graph_path) and autoplay:
		play()


## Reads a graph file and registers its assets. False when the file is missing or not an effect graph.
func load_graph(path: String) -> bool:
	var g: Dictionary = Graph.load_file(path)
	if g.is_empty() or str(g.get("format", "")) != Graph.FORMAT:
		push_error("PyroNudge: %s is not an effect graph (.fx.json)" % path)
		return false
	graph = g
	register_assets(assets_dir if assets_dir != "" else path.get_base_dir().path_join("assets"))
	return true


## Registers asset_<id>.png / .glb / .fxcode files of a folder under the names the graph uses (asset:<id>).
func register_assets(dir: String) -> void:
	if _lib == null:
		_lib = Lib.new()
	var d := DirAccess.open(dir)
	if d == null:
		return
	for f in d.get_files():
		if not f.begins_with("asset_"):
			continue
		var asset_name := "asset:" + f.get_basename().trim_prefix("asset_")
		var p := dir.path_join(f)
		match f.get_extension():
			"png":
				var img := Image.load_from_file(p)
				if img != null:
					_lib.add_texture(asset_name, img)
			"glb":
				_lib.add_mesh(asset_name, FileAccess.get_file_as_bytes(p))
			"fxcode":
				_lib.add_code(asset_name, FileAccess.get_file_as_string(p))


## Plays the effect from its start (a playing one stops first).
func play() -> void:
	stop()
	if graph.is_empty():
		return
	var recipe = Graph.to_recipe(Stage.resolve_graph(graph)["graph"])
	var pal_id: String = _lib.palette_for(graph)  # the look's own version of the palette (spec 95a), else the graph's
	if not _lib.palettes.has(pal_id):
		push_warning("PyroNudge: unknown palette '%s', using fire" % pal_id)
		pal_id = "fire"
	_lib._pick.clear()
	var inst = Instance.new()
	add_child(inst)
	inst.setup(_lib, recipe, _lib.palettes[pal_id], _camera(), int(graph.get("seed", 0)), float(graph.get("scale", 1.0)),
		int(graph.get("tier", 2)), render_layers)
	inst.finished.connect(_on_finished.bind(inst))
	_current = inst


## Stops the effect at once.
func stop() -> void:
	if _current != null and is_instance_valid(_current):
		_current.queue_free()
	_current = null


func is_playing() -> bool:
	return _current != null and is_instance_valid(_current)


func _camera() -> Camera3D:
	var cam := get_viewport().get_camera_3d()
	if cam != null:
		return cam
	# no camera yet (a test scene, a headless run): billboards face a camera that looks along -Z
	if _fallback_camera == null:
		_fallback_camera = Camera3D.new()
		add_child(_fallback_camera)
		_fallback_camera.position = Vector3(0, 2, 8)
	return _fallback_camera


func _on_finished(inst: Node3D) -> void:
	if inst != _current:
		return
	_current = null
	finished.emit()
	if loop:
		play()
