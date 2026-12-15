extends SceneTree
## Writes a small skinned test character as .glb: a skeleton with the bone names of the humanoid profile
## (Hips, Spine, Chest, Head, LeftHand, ...) or with lower-case game-engine names, one box mesh per bone skinned to
## it, a sword bone, and two animations (idle, swing with events in its extras). Used by the upload tests.
## With `follow`: idle and `attack_follow`, the same swing that does not stop on the body but follows through to behind
## the hips (passes the target at the same 0.594 s, stops only at 0.8 s).
## With `slow`: idle and `attack_overhead`, a slower forward overhead swing without events in the file: the arm passes
## nearest the default target's chest at 0.594 s (worked out from the bones in tools/test_motion.gd) and stops on the
## body at 0.62 s.
## usage: godot --headless --path engine -s tools/make_test_character.gd -- <out.glb> [profile|engine] [slow|follow]

const NAMES := {
	"profile": {"hips": "Hips", "spine": "Spine", "chest": "Chest", "neck": "Neck", "head": "Head",
		"upper_arm_l": "LeftUpperArm", "forearm_l": "LeftLowerArm", "hand_l": "LeftHand",
		"upper_arm_r": "RightUpperArm", "forearm_r": "RightLowerArm", "hand_r": "RightHand", "weapon": "Sword",
		"thigh_l": "LeftUpperLeg", "shin_l": "LeftLowerLeg", "foot_l": "LeftFoot",
		"thigh_r": "RightUpperLeg", "shin_r": "RightLowerLeg", "foot_r": "RightFoot"},
	"engine": {"hips": "pelvis", "spine": "spine_01", "chest": "spine_02", "neck": "neck_01", "head": "head",
		"upper_arm_l": "upperarm_l", "forearm_l": "lowerarm_l", "hand_l": "hand_l",
		"upper_arm_r": "upperarm_r", "forearm_r": "lowerarm_r", "hand_r": "hand_r", "weapon": "weapon_r",
		"thigh_l": "thigh_l", "shin_l": "calf_l", "foot_l": "foot_l",
		"thigh_r": "thigh_r", "shin_r": "calf_r", "foot_r": "foot_r"},
}
const Mannequin := preload("res://fx/fx_mannequin.gd")


func _init() -> void:
	var args := OS.get_cmdline_user_args()
	var names: Dictionary = NAMES[args[1] if args.size() > 1 else "profile"]
	var root := Node3D.new()
	root.name = "TestCharacter"
	var sk := Skeleton3D.new()
	sk.name = "Skeleton"
	root.add_child(sk)
	var idx := {}
	for j in Mannequin.JOINTS:
		var i := sk.add_bone(names[j[0]])
		idx[j[0]] = i
		if idx.has(j[1]):
			sk.set_bone_parent(i, idx[j[1]])
		# glTF characters look along +Z: turn the mannequin's +X forward into +Z
		var p: Vector3 = j[2]
		sk.set_bone_rest(i, Transform3D(Basis(), Vector3(-p.z, p.y, p.x) if j[1] != "root" else Vector3(0, p.y, 0)))
		sk.set_bone_pose(i, sk.get_bone_rest(i))
	# one box per bone, skinned to that bone only
	var st := SurfaceTool.new()
	st.begin(Mesh.PRIMITIVE_TRIANGLES)
	st.set_skin_weight_count(SurfaceTool.SKIN_4_WEIGHTS)
	for b in sk.get_bone_count():
		var at := sk.get_bone_global_rest(b).origin
		var box := BoxMesh.new()
		box.size = Vector3(0.08, 0.08, 0.08)
		var a := box.get_mesh_arrays()
		var verts: PackedVector3Array = a[Mesh.ARRAY_VERTEX]
		var ind: PackedInt32Array = a[Mesh.ARRAY_INDEX]
		for k in ind:
			st.set_bones(PackedInt32Array([b, 0, 0, 0]))
			st.set_weights(PackedFloat32Array([1, 0, 0, 0]))
			st.add_vertex(verts[k] + at)
	var mi := MeshInstance3D.new()
	mi.name = "Body"
	mi.mesh = st.commit()
	sk.add_child(mi)
	mi.skeleton = NodePath("..")
	mi.skin = sk.create_skin_from_rest_transforms()
	# animations: idle (breathing chest) and swing (right arm), events in the swing's extras are added below
	var ap := AnimationPlayer.new()
	ap.name = "AnimationPlayer"
	root.add_child(ap)
	var lib := AnimationLibrary.new()
	var variant: String = args[2] if args.size() > 2 else ""
	var slow := variant in ["slow", "follow"]
	for spec in [["idle", "chest", 1.6, 0.05], ["swing", "upper_arm_r", 0.8, 1.6]]:
		if slow and spec[0] == "swing":
			continue
		var an := Animation.new()
		an.length = spec[2]
		var t := an.add_track(Animation.TYPE_ROTATION_3D)
		an.track_set_path(t, NodePath("Skeleton:" + names[spec[1]]))
		an.rotation_track_insert_key(t, 0.0, Quaternion())
		an.rotation_track_insert_key(t, spec[2] * 0.5, Quaternion(Vector3.RIGHT, spec[3]))
		an.rotation_track_insert_key(t, spec[2], Quaternion())
		lib.add_animation(spec[0], an)
	if slow:
		# the right arm rises over the head, comes down forward and stops at 0.62 s (slow) or follows through (follow)
		var an := Animation.new()
		an.length = 1.2
		var t := an.add_track(Animation.TYPE_ROTATION_3D)
		an.track_set_path(t, NodePath("Skeleton:" + names["upper_arm_r"]))
		var keys := [[0.0, 0.0], [0.45, -160.0], [0.62, -60.0], [0.75, -55.0], [1.2, 0.0]]
		if variant == "follow":
			keys = [[0.0, 0.0], [0.45, -160.0], [0.62, -60.0], [0.8, 20.0], [1.2, 0.0]]
		for k in keys:
			an.rotation_track_insert_key(t, k[0], Quaternion(Vector3.RIGHT, deg_to_rad(k[1])))
		lib.add_animation("attack_follow" if variant == "follow" else "attack_overhead", an)

	ap.add_animation_library("", lib)
	for n in [sk, mi, ap]:
		n.owner = root
	var doc := GLTFDocument.new()
	var state := GLTFState.new()
	doc.append_from_scene(root, state)
	var err := doc.write_to_filesystem(state, args[0])
	if err == OK and not slow:
		err = _add_events(args[0])
	print("WROTE ", args[0], " ", err)
	quit(0 if err == OK else 1)


## Animation events as extras of the swing animation (section 7.4): the JSON chunk of the written file is rewritten.
func _add_events(path: String) -> int:
	var b := FileAccess.get_file_as_bytes(path)
	var jlen := b.decode_u32(12)
	var json: Dictionary = JSON.parse_string(b.slice(20, 20 + jlen).get_string_from_utf8())
	for a in json.get("animations", []):
		if a.get("name", "") == "swing":
			a["extras"] = {"events": {"windup": 0.1, "contact": 0.4, "recover": 0.65}}
	var text := JSON.stringify(json).to_utf8_buffer()
	while text.size() % 4 != 0:
		text.append(32)
	var rest := b.slice(20 + jlen)
	var out := PackedByteArray()
	out.resize(20)
	out.encode_u32(0, 0x46546c67)
	out.encode_u32(4, 2)
	out.encode_u32(8, 20 + text.size() + rest.size())
	out.encode_u32(12, text.size())
	out.encode_u32(16, 0x4e4f534a)
	out.append_array(text)
	out.append_array(rest)
	var f := FileAccess.open(path, FileAccess.WRITE)
	f.store_buffer(out)
	f.close()
	return OK
