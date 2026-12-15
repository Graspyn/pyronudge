extends Node3D
## A user character on the stage (docs/fxgraph-0.2.md, section 7): a .glb file loaded at run time, posed by seeking
## its animations, with anchors read from the bones the app mapped (asset meta `character.mapping`). Same calls as
## fx_mannequin.gd: pose_at(animation, t) and anchor_local(name).
##
## glTF characters look along +Z; the model sits in a pivot turned so that it looks along +X (effect space). External
## references in the file are removed before loading, so nothing outside the file is ever read.

const H := 1.7
## anchors that come from a bone, and the offsets of 7.3 for the rest
const BONE_ANCHORS := ["hips", "chest", "head", "hand_l", "hand_r", "foot_l", "foot_r", "weapon_grip", "weapon_tip"]

var info: Dictionary = {}
var _pivot: Node3D
var _skeleton: Skeleton3D
var _player: AnimationPlayer
var _bones := {}  # anchor -> bone index
var _bounds := AABB()
var _rest_hips := Vector3.ZERO


## Parses a .glb file. Returns {ok, scene, info: {animations: {name: {length, loop}}, bones, height, warnings}} or
## {ok: false, error}. `scene` is a template: instance() makes the stage copies.
static func parse(bytes: PackedByteArray) -> Dictionary:
	var warnings: Array = []
	var clean := _strip_external(bytes, warnings)
	if clean.is_empty():
		return {"ok": false, "error": "not a glTF binary (.glb) file"}
	var doc := GLTFDocument.new()
	var state := GLTFState.new()
	var err := doc.append_from_buffer(clean, "", state)
	if err != OK:
		return {"ok": false, "error": "the .glb file could not be read (error %d)" % err}
	var scene: Node = doc.generate_scene(state)
	if scene == null or not scene is Node3D:
		return {"ok": false, "error": "the .glb file has no scene"}
	var anims := {}
	var ap := _find(scene, "AnimationPlayer") as AnimationPlayer
	if ap:
		for name in ap.get_animation_list():
			var a := ap.get_animation(name)
			anims[str(name)] = {"length": snappedf(a.length, 0.001), "loop": a.loop_mode != Animation.LOOP_NONE}
	var bones: Array = []
	var sk := _find(scene, "Skeleton3D") as Skeleton3D
	if sk:
		for i in sk.get_bone_count():
			bones.append(sk.get_bone_name(i))
	var box := _bounds_of(scene as Node3D)
	return {"ok": true, "scene": scene, "info": {"animations": anims, "bones": bones,
		"height": snappedf(box.size.y, 0.001), "warnings": warnings, "static": sk == null}}


## Removes every `uri` that is not a data: URI from buffers and images (section 7.1) and returns the rewritten file.
static func _strip_external(bytes: PackedByteArray, warnings: Array) -> PackedByteArray:
	if bytes.size() < 20 or bytes.decode_u32(0) != 0x46546c67 or bytes.decode_u32(16) != 0x4e4f534a:
		return PackedByteArray()
	var jlen := bytes.decode_u32(12)
	if 20 + jlen > bytes.size():
		return PackedByteArray()
	var json = JSON.parse_string(bytes.slice(20, 20 + jlen).get_string_from_utf8())
	if not json is Dictionary:
		return PackedByteArray()
	var changed := false
	for key in ["buffers", "images"]:
		for item in json.get(key, []):
			if item is Dictionary and item.has("uri") and not str(item["uri"]).begins_with("data:"):
				warnings.append("%s %s points outside the file; not loaded" % [key.trim_suffix("s"), str(item["uri"]).left(60)])
				item.erase("uri")
				changed = true
	if not changed:
		return bytes
	var text := JSON.stringify(json).to_utf8_buffer()
	while text.size() % 4 != 0:
		text.append(32)
	var rest := bytes.slice(20 + jlen)
	var out := PackedByteArray()
	out.resize(20)
	out.encode_u32(0, 0x46546c67)
	out.encode_u32(4, 2)
	out.encode_u32(8, 20 + text.size() + rest.size())
	out.encode_u32(12, text.size())
	out.encode_u32(16, 0x4e4f534a)
	out.append_array(text)
	out.append_array(rest)
	return out


static func _find(n: Node, cls: String) -> Node:
	if n.is_class(cls):
		return n
	for c in n.get_children():
		var f := _find(c, cls)
		if f:
			return f
	return null


static func _bounds_of(root: Node3D) -> AABB:
	var box := AABB()
	var first := true
	for mi in root.find_children("*", "MeshInstance3D", true, false):
		var m := mi as MeshInstance3D
		if m.mesh == null:
			continue
		var t := Transform3D.IDENTITY
		var p: Node = m
		while p != null and p != root:
			t = (p as Node3D).transform * t
			p = p.get_parent()
		var b := t * m.mesh.get_aabb()
		box = b if first else box.merge(b)
		first = false
	return box


## A stage copy of a parsed character. `mapping` is anchor -> bone name (from the app).
func setup(template: Node3D, mapping: Dictionary, p_info: Dictionary) -> void:
	info = p_info
	_pivot = Node3D.new()
	_pivot.name = "pivot"
	_pivot.rotation.y = PI * 0.5  # glTF +Z forward -> effect +X
	add_child(_pivot)
	var copy := template.duplicate() as Node3D
	_pivot.add_child(copy)
	_skeleton = _find(copy, "Skeleton3D") as Skeleton3D
	_player = _find(copy, "AnimationPlayer") as AnimationPlayer
	if _player:
		_player.callback_mode_process = AnimationMixer.ANIMATION_CALLBACK_MODE_PROCESS_MANUAL
	_bounds = _bounds_of(copy)
	if _skeleton:
		for a in mapping:
			var i := _bone(str(mapping[a]))
			if i >= 0 and a in BONE_ANCHORS:
				_bones[a] = i
	for mi in copy.find_children("*", "MeshInstance3D", true, false):
		mi.add_to_group("fx_character")


func _bone(name: String) -> int:
	var i := _skeleton.find_bone(name)
	if i < 0:  # the glTF loader replaces characters bone names cannot hold
		i = _skeleton.find_bone(name.replace(":", "_").replace("/", "_").replace(".", "_"))
	return i


func set_weapon(_on: bool) -> void:
	pass


## Poses the character at `t` seconds into `animation`: wrapped for a looping animation, else held at its end.
func pose_at(animation: String, t: float) -> void:
	if _player == null or not _player.has_animation(animation):
		return
	var length := _player.get_animation(animation).length
	var at := maxf(t, 0.0)
	if length > 0.0:
		var loop = info.get("animations", {}).get(animation, {}).get("loop", false)
		at = fposmod(at, length) if loop else minf(at, length)
	if _player.current_animation != animation:
		_player.play(animation)
	_player.seek(at, true)


## The anchor's transform in the space of the parent (the slot node), after the last pose_at().
func anchor_local(name: String) -> Transform3D:
	if name == "root":
		return transform
	if name == "ground":
		var hp := anchor_local("hips").origin
		return Transform3D(Basis(Vector3.UP, rotation.y), Vector3(hp.x, 0.0, hp.z))
	var scale_h := _bounds.size.y / H if _bounds.size.y > 0.01 else 1.0
	if _skeleton == null or not _bones.has(name):
		if _skeleton != null and name in ["weapon_grip", "weapon_tip"] and _bones.has("hand_r"):
			var hand := anchor_local("hand_r")
			if name == "weapon_grip":
				return hand
			var fore := _skeleton.get_bone_parent(_bones["hand_r"])
			var dir := Vector3.FORWARD
			if fore >= 0:
				dir = (hand.origin - _bone_xf(fore).origin).normalized()
			return Transform3D(hand.basis, hand.origin + dir * 0.5 * scale_h)
		return transform * _from_bounds(name)
	var t := _bone_xf(_bones[name])
	if name == "head":
		t.origin += Vector3.UP * 0.09 * scale_h
	return t


## A bone's pose in the parent space of this node.
func _bone_xf(i: int) -> Transform3D:
	var rel := Transform3D.IDENTITY
	var p: Node = _skeleton
	while p != null and p != self:
		rel = (p as Node3D).transform * rel
		p = p.get_parent()
	return transform * rel * _skeleton.get_bone_global_pose(i)


## Anchors of a character without skeleton, from its bounds (section 7.3), in this node's own space.
func _from_bounds(name: String) -> Transform3D:
	var b := _pivot.transform * _bounds  # in effect axes: +X forward, +Z right
	var h := b.size.y
	var w := b.size.z
	var c := b.get_center()
	var y0 := b.position.y
	var p := Vector3(c.x, y0, c.z)
	match name:
		"hips":
			p.y = y0 + 0.5 * h
		"chest":
			p.y = y0 + 0.72 * h
		"head":
			p.y = y0 + 0.92 * h
		"hand_l":
			p = Vector3(c.x, y0 + 0.55 * h, c.z - w * 0.5)
		"hand_r", "weapon_grip":
			p = Vector3(c.x, y0 + 0.55 * h, c.z + w * 0.5)
		"weapon_tip":
			p = Vector3(b.end.x, b.end.y, c.z)
		"foot_l":
			p = Vector3(c.x, y0, c.z - w * 0.25)
		"foot_r":
			p = Vector3(c.x, y0, c.z + w * 0.25)
	return Transform3D(Basis(), p)
