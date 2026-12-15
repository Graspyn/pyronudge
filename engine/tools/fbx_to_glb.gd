# An uploaded .fbx character as a .glb (spec 30): Godot reads FBX with its built-in ufbx importer (FBXDocument) and
# writes the scene as glTF binary, so the rest of the app only ever sees .glb files.
#
#   godot --headless --path engine -s tools/fbx_to_glb.gd -- <in.fbx> <out.glb> <result.json> [<name>]
#
# <name> (the file name without .fbx) names the only animation when the exporter gave it a generic name, as Mixamo
# does (mixamo.com), so the move is called like the file.
#
# result.json: {"ok": true} or {"error": "<reason>"}.
extends SceneTree


func _init() -> void:
	var args := OS.get_cmdline_user_args()
	if args.size() < 3:
		push_error("usage: fbx_to_glb.gd -- <in.fbx> <out.glb> <result.json>")
		quit(2)
		return
	var err_text := _convert(args[0], args[1], args[3] if args.size() > 3 else "")
	var f := FileAccess.open(args[2], FileAccess.WRITE)
	f.store_string(JSON.stringify({"ok": true} if err_text == "" else {"error": err_text}))
	f.close()
	quit(0 if err_text == "" else 1)


func _convert(src: String, dst: String, name: String) -> String:
	var fbx := FBXDocument.new()
	var fbx_state := FBXState.new()
	var err := fbx.append_from_file(src, fbx_state)
	if err != OK:
		return "the FBX file could not be read (%s)" % error_string(err)
	var scene := fbx.generate_scene(fbx_state)
	if scene == null:
		return "the FBX file holds no scene"
	_real_meshes(scene)
	if name != "":
		_name_animation(scene, name)
	_own(scene, scene)
	var gltf := GLTFDocument.new()
	var gltf_state := GLTFState.new()
	err = gltf.append_from_scene(scene, gltf_state)
	if err == OK:
		err = gltf.write_to_filesystem(gltf_state, dst)
	scene.free()
	if err != OK:
		return "the model could not be written as .glb (%s)" % error_string(err)
	return ""


# The importer leaves ImporterMeshInstance3D nodes, which the glTF writer skips: each becomes a MeshInstance3D with the
# same mesh, skin and skeleton.
func _real_meshes(node: Node) -> void:
	for child in node.get_children():
		_real_meshes(child)
	if node is ImporterMeshInstance3D:
		var src := node as ImporterMeshInstance3D
		var mesh := MeshInstance3D.new()
		mesh.name = src.name
		mesh.transform = src.transform
		mesh.mesh = src.mesh.get_mesh() if src.mesh else null
		mesh.skin = src.skin
		var parent := src.get_parent()
		parent.add_child(mesh)
		mesh.skeleton = mesh.get_path_to(parent) if parent is Skeleton3D else src.skeleton_path
		parent.remove_child(src)
		src.free()


# The glTF writer follows owned nodes only.
func _own(node: Node, root: Node) -> void:
	for child in node.get_children():
		child.owner = root
		_own(child, root)


const GENERIC_ANIMATIONS := ["mixamo_com", "mixamo.com", "Take 001", "Take001", "Default Take"]


func _name_animation(node: Node, name: String) -> void:
	for player in node.find_children("*", "AnimationPlayer", true, false):
		# the moves that move something (FBX files often carry an empty "Take 001" next to the real one)
		var moving: Array = []
		for lib_name in player.get_animation_library_list():
			var lib: AnimationLibrary = player.get_animation_library(lib_name)
			for anim_name in lib.get_animation_list():
				var anim := lib.get_animation(anim_name)
				if anim.get_track_count() > 0 and anim.length > 0.0:
					moving.append([lib, anim_name])
		if moving.size() == 1 and String(moving[0][1]) in GENERIC_ANIMATIONS:
			var new_name := name.validate_node_name()
			var lib: AnimationLibrary = moving[0][0]
			if not lib.has_animation(new_name):
				lib.rename_animation(moving[0][1], new_name)
