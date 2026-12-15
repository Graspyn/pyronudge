extends Node3D
## Default character of the stage: a neutral mannequin built from engine primitives on a hand-made skeleton (a tree of
## joint nodes), about 1.7 units tall, flat (toon) shaded, with a sword in the right hand that can be hidden. Used
## twice: the fighter in blue-grey and the target in red-grey. Licence: made in this repository, no outside source
## (see engine/characters/LICENSES.md).
##
## Frame: the mannequin looks along +X, up is +Y, its right hand side is +Z (effect space, docs/fxgraph-0.2.md 4.1).
## Joint angles are Euler degrees (x, y, z): about Z raises a limb forward (arms and legs hanging down), about X moves
## it sideways, about Y twists. Moves are keyed poses interpolated with smoothstep; pose_at(move, t) is a pure
## function of the time, so a held frame is always the same pose.

const H := 1.7

## Moves: length (s), loop, whether the sword shows, events (s), keys [t, {joint: [x, y, z]}]. Every key is laid over
## GUARD, so a key only names what differs from the guard stance. `root_pos` moves the root in the character's own
## frame (+X forward), `root` rotates it.
const GUARD := {
	"upper_arm_r": [0, 0, 20], "forearm_r": [0, 0, 40], "hand_r": [0, 0, -30],
	"upper_arm_l": [8, 0, 10], "forearm_l": [0, 0, 30],
	"thigh_l": [0, 0, 6], "shin_l": [0, 0, -10], "thigh_r": [0, 0, -4], "shin_r": [0, 0, -6],
}

const MOVES := {
	"idle": {"length": 1.6, "loop": true, "weapon": true, "events": {},
		"keys": [[0.0, {}], [0.8, {"chest": [0, 0, 2.5], "root_pos": [0, -0.01, 0], "upper_arm_l": [8, 0, 13]}], [1.6, {}]]},
	"strike_light": {"length": 0.7, "loop": false, "weapon": true,
		"events": {"windup": 0.08, "contact": 0.32, "recover": 0.55},
		"keys": [[0.0, {}], [0.08, {"upper_arm_r": [0, 0, 60], "forearm_r": [0, 0, 50], "hand_r": [0, 0, 0]}],
			[0.22, {"upper_arm_r": [0, 0, 170], "forearm_r": [0, 0, 20], "hand_r": [0, 0, 10], "chest": [0, -25, 6],
				"spine": [0, 0, 6], "thigh_l": [0, 0, 14], "shin_l": [0, 0, -14]}],
			[0.32, {"upper_arm_r": [0, 0, 75], "forearm_r": [0, 0, 5], "hand_r": [0, 0, -95], "chest": [0, 20, -14],
				"spine": [0, 0, -6], "root_pos": [0.1, -0.03, 0], "thigh_l": [0, 0, 24], "shin_l": [0, 0, -18], "thigh_r": [0, 0, -16]}],
			[0.45, {"upper_arm_r": [0, 0, 22], "forearm_r": [0, 0, 0], "hand_r": [0, 0, -80], "chest": [0, 26, -10],
				"root_pos": [0.1, -0.03, 0], "thigh_l": [0, 0, 22], "shin_l": [0, 0, -18], "thigh_r": [0, 0, -14]}],
			[0.7, {}]]},
	"strike_heavy": {"length": 1.1, "loop": false, "weapon": true,
		"events": {"windup": 0.1, "contact": 0.49, "recover": 0.85},
		"keys": [[0.0, {}],
			[0.4, {"upper_arm_r": [0, 0, 175], "forearm_r": [0, 0, 15], "hand_r": [0, 0, 10],
				"upper_arm_l": [0, 0, 172], "forearm_l": [0, 0, 18], "spine": [0, 0, 10], "chest": [0, 0, 4],
				"thigh_l": [0, 0, 10], "shin_l": [0, 0, -16], "thigh_r": [0, 0, -6], "shin_r": [0, 0, -12]}],
			[0.55, {"upper_arm_r": [0, 0, 60], "forearm_r": [0, 0, 0], "hand_r": [0, 0, -110],
				"upper_arm_l": [-12, 0, 62], "forearm_l": [0, 0, 6], "spine": [0, 0, -18], "chest": [0, 0, -14],
				"root_pos": [0.25, -0.12, 0], "thigh_l": [0, 0, 46], "shin_l": [0, 0, -62], "thigh_r": [0, 0, -18], "shin_r": [0, 0, -30]}],
			[0.85, {"upper_arm_r": [0, 0, 55], "forearm_r": [0, 0, 0], "hand_r": [0, 0, -100],
				"upper_arm_l": [-12, 0, 58], "forearm_l": [0, 0, 6], "spine": [0, 0, -14], "chest": [0, 0, -10],
				"root_pos": [0.25, -0.1, 0], "thigh_l": [0, 0, 40], "shin_l": [0, 0, -55], "thigh_r": [0, 0, -16], "shin_r": [0, 0, -24]}],
			[1.1, {}]]},
	"strike_spin": {"length": 1.0, "loop": false, "weapon": true,
		"events": {"windup": 0.1, "contact": 0.3, "recover": 0.75},
		"keys": [[0.0, {}],
			[0.15, {"root": [0, 120, 0], "upper_arm_r": [-85, 0, 10], "forearm_r": [0, 0, 0], "hand_r": [0, 0, 0],
				"upper_arm_l": [70, 0, 10], "thigh_l": [0, 0, 12], "shin_l": [0, 0, -20], "shin_r": [0, 0, -20]}],
			[0.6, {"root": [0, -240, 0], "upper_arm_r": [-85, 0, 10], "forearm_r": [0, 0, 0], "hand_r": [0, 0, 0],
				"upper_arm_l": [70, 0, 10], "thigh_l": [0, 0, 12], "shin_l": [0, 0, -20], "shin_r": [0, 0, -20]}],
			[0.75, {"root": [0, -330, 0], "upper_arm_r": [-40, 0, 20]}],
			[1.0, {"root": [0, -360, 0]}]]},
	"cast": {"length": 1.0, "loop": false, "weapon": false,
		"events": {"windup": 0.1, "release": 0.5, "recover": 0.8},
		"keys": [[0.0, {}],
			[0.35, {"upper_arm_r": [0, 0, 40], "forearm_r": [0, 0, 95], "hand_r": [0, 0, 0],
				"upper_arm_l": [0, 0, 40], "forearm_l": [0, 0, 95], "chest": [0, 0, 8], "spine": [0, 0, 4]}],
			[0.5, {"upper_arm_r": [6, 0, 95], "forearm_r": [0, 0, 0], "hand_r": [0, 0, 70],
				"upper_arm_l": [-6, 0, 95], "forearm_l": [0, 0, 0], "hand_l": [0, 0, 70], "chest": [0, 0, -12],
				"root_pos": [0.1, -0.02, 0], "thigh_l": [0, 0, 20], "shin_l": [0, 0, -16], "thigh_r": [0, 0, -14]}],
			[0.8, {"upper_arm_r": [6, 0, 88], "forearm_r": [0, 0, 0], "hand_r": [0, 0, 60],
				"upper_arm_l": [-6, 0, 88], "forearm_l": [0, 0, 0], "hand_l": [0, 0, 60], "chest": [0, 0, -10],
				"root_pos": [0.1, -0.02, 0], "thigh_l": [0, 0, 20], "shin_l": [0, 0, -16], "thigh_r": [0, 0, -14]}],
			[1.0, {}]]},
	"shoot": {"length": 0.9, "loop": false, "weapon": false,
		"events": {"windup": 0.1, "release": 0.45, "recover": 0.7},
		"keys": [[0.0, {}],
			[0.35, {"upper_arm_r": [0, 0, 200], "forearm_r": [0, 0, 70], "hand_r": [0, 0, 20],
				"upper_arm_l": [0, 0, 85], "forearm_l": [0, 0, 0], "chest": [0, -30, 8], "thigh_r": [0, 0, -12]}],
			[0.45, {"upper_arm_r": [0, 0, 110], "forearm_r": [0, 0, 0], "hand_r": [0, 0, 0],
				"upper_arm_l": [0, 0, 40], "forearm_l": [0, 0, 30], "chest": [0, 22, -12],
				"root_pos": [0.08, -0.02, 0], "thigh_l": [0, 0, 20], "shin_l": [0, 0, -14], "thigh_r": [0, 0, -16]}],
			[0.7, {"upper_arm_r": [0, 0, 55], "forearm_r": [0, 0, 0], "hand_r": [0, 0, -20],
				"chest": [0, 18, -10], "root_pos": [0.08, -0.02, 0], "thigh_l": [0, 0, 18], "shin_l": [0, 0, -14]}],
			[0.9, {}]]},
	"hit_light": {"length": 0.6, "loop": false, "weapon": true,
		"events": {"contact": 0.0, "recover": 0.4},
		"keys": [[0.0, {}],
			[0.08, {"chest": [0, 0, 18], "spine": [0, 0, 6], "head": [0, 0, 15], "root_pos": [-0.08, 0, 0],
				"upper_arm_r": [0, 0, -10], "forearm_r": [0, 0, 30], "upper_arm_l": [12, 0, -12], "forearm_l": [0, 0, 30]}],
			[0.4, {"chest": [0, 0, 3], "root_pos": [-0.08, 0, 0]}],
			[0.6, {"root_pos": [-0.08, 0, 0]}]]},
	"hit_heavy": {"length": 0.9, "loop": false, "weapon": true,
		"events": {"contact": 0.0, "recover": 0.7},
		"keys": [[0.0, {}],
			[0.1, {"chest": [0, 0, 30], "spine": [0, 0, 12], "head": [0, 0, 22], "root_pos": [-0.3, -0.06, 0],
				"upper_arm_r": [-20, 0, 35], "forearm_r": [0, 0, 70], "upper_arm_l": [20, 0, 35], "forearm_l": [0, 0, 70],
				"thigh_l": [0, 0, 20], "shin_l": [0, 0, -30], "thigh_r": [0, 0, -22], "shin_r": [0, 0, -20]}],
			[0.7, {"chest": [0, 0, 6], "spine": [0, 0, 2], "root_pos": [-0.3, -0.02, 0]}],
			[0.9, {"root_pos": [-0.3, 0, 0]}]]},
	"knockdown": {"length": 1.4, "loop": false, "weapon": true,
		"events": {"contact": 0.0, "recover": 1.2},
		"keys": [[0.0, {}],
			[0.1, {"chest": [0, 0, 30], "spine": [0, 0, 12], "head": [0, 0, 22], "root_pos": [-0.25, -0.05, 0],
				"upper_arm_r": [-20, 0, 35], "forearm_r": [0, 0, 70], "upper_arm_l": [20, 0, 35], "forearm_l": [0, 0, 70],
				"thigh_l": [0, 0, 20], "shin_l": [0, 0, -30]}],
			[0.5, {"root": [0, 0, 86], "root_pos": [-0.35, 0.12, 0], "chest": [0, 0, 6], "head": [0, 0, -10],
				"upper_arm_r": [-30, 0, 150], "forearm_r": [0, 0, 20], "upper_arm_l": [30, 0, 150], "forearm_l": [0, 0, 20],
				"thigh_l": [0, 0, 30], "shin_l": [0, 0, -40], "thigh_r": [0, 0, 10]}],
			[0.62, {"root": [0, 0, 80], "root_pos": [-0.38, 0.16, 0], "head": [0, 0, -16],
				"upper_arm_r": [-30, 0, 140], "forearm_r": [0, 0, 20], "upper_arm_l": [30, 0, 140], "forearm_l": [0, 0, 20],
				"thigh_l": [0, 0, 26], "shin_l": [0, 0, -36], "thigh_r": [0, 0, 8]}],
			[0.8, {"root": [0, 0, 88], "root_pos": [-0.4, 0.12, 0], "head": [0, 0, -6],
				"upper_arm_r": [-40, 0, 150], "forearm_r": [0, 0, 10], "upper_arm_l": [40, 0, 150], "forearm_l": [0, 0, 10],
				"thigh_l": [0, 0, 24], "shin_l": [0, 0, -30], "thigh_r": [0, 0, 6]}],
			[1.4, {"root": [0, 0, 88], "root_pos": [-0.4, 0.12, 0], "head": [0, 0, -6],
				"upper_arm_r": [-40, 0, 150], "forearm_r": [0, 0, 10], "upper_arm_l": [40, 0, 150], "forearm_l": [0, 0, 10],
				"thigh_l": [0, 0, 24], "shin_l": [0, 0, -30], "thigh_r": [0, 0, 6]}]]},
	"block": {"length": 0.8, "loop": false, "weapon": true,
		"events": {"windup": 0.0, "contact": 0.2, "recover": 0.6},
		"keys": [[0.0, {}],
			[0.2, {"upper_arm_r": [0, 0, 80], "forearm_r": [0, 0, 80], "hand_r": [0, 0, -70],
				"upper_arm_l": [0, 0, 60], "forearm_l": [0, 0, 95], "chest": [0, 0, 6], "root_pos": [-0.05, -0.04, 0],
				"thigh_l": [0, 0, 14], "shin_l": [0, 0, -22], "shin_r": [0, 0, -16]}],
			[0.6, {"upper_arm_r": [0, 0, 78], "forearm_r": [0, 0, 80], "hand_r": [0, 0, -68],
				"upper_arm_l": [0, 0, 58], "forearm_l": [0, 0, 95], "chest": [0, 0, 5], "root_pos": [-0.05, -0.04, 0],
				"thigh_l": [0, 0, 14], "shin_l": [0, 0, -22], "shin_r": [0, 0, -16]}],
			[0.8, {}]]},
}

## The two default characters: body and joint colours. `real` is the realistic pack's figure (smooth, dark, lit).
const LOOKS := {
	"default:fighter": {"body": Color(0.42, 0.5, 0.62), "joint": Color(0.24, 0.29, 0.37), "weapon": true,
		"real": Color(0.16, 0.18, 0.23), "real_joint": Color(0.06, 0.065, 0.08)},
	"default:target": {"body": Color(0.62, 0.42, 0.42), "joint": Color(0.37, 0.24, 0.24), "weapon": false,
		"real": Color(0.26, 0.13, 0.11), "real_joint": Color(0.09, 0.05, 0.045)},
}

## joint -> [parent, rest position relative to the parent]
const JOINTS := [
	["hips", "root", Vector3(0, 0.95, 0)],
	["spine", "hips", Vector3(0, 0.1, 0)],
	["chest", "spine", Vector3(0, 0.2, 0)],
	["neck", "chest", Vector3(0, 0.2, 0)],
	["head", "neck", Vector3(0, 0.08, 0)],
	["upper_arm_l", "chest", Vector3(0, 0.15, -0.21)],
	["forearm_l", "upper_arm_l", Vector3(0, -0.28, 0)],
	["hand_l", "forearm_l", Vector3(0, -0.26, 0)],
	["upper_arm_r", "chest", Vector3(0, 0.15, 0.21)],
	["forearm_r", "upper_arm_r", Vector3(0, -0.28, 0)],
	["hand_r", "forearm_r", Vector3(0, -0.26, 0)],
	["weapon", "hand_r", Vector3(0, -0.07, 0)],
	["thigh_l", "hips", Vector3(0, -0.05, -0.1)],
	["shin_l", "thigh_l", Vector3(0, -0.42, 0)],
	["foot_l", "shin_l", Vector3(0, -0.42, 0)],
	["thigh_r", "hips", Vector3(0, -0.05, 0.1)],
	["shin_r", "thigh_r", Vector3(0, -0.42, 0)],
	["foot_r", "shin_r", Vector3(0, -0.42, 0)],
]

## anchor -> [joint, offset, basis]. Orientation rule of docs/fxgraph-0.2.md 4.1: +X forward for that part.
const FINGERS := Basis(Vector3(0, -1, 0), Vector3(1, 0, 0), Vector3(0, 0, 1))  # +X along the fingers (joint -Y)
const ANCHORS := {
	"root": ["root", Vector3.ZERO], "hips": ["hips", Vector3.ZERO], "chest": ["chest", Vector3.ZERO],
	"head": ["head", Vector3(0, 0.09, 0)], "hand_l": ["hand_l", Vector3(0, -0.06, 0), true],
	"hand_r": ["hand_r", Vector3(0, -0.06, 0), true], "weapon_grip": ["weapon", Vector3.ZERO],
	"weapon_tip": ["weapon", Vector3(0.95, 0, 0)], "foot_l": ["foot_l", Vector3(0.08, -0.05, 0)],
	"foot_r": ["foot_r", Vector3(0.08, -0.05, 0)],
}

var character_id := "default:fighter"
var joints := {}
var anchors := {}
var _weapon: Node3D
var _weapon_wanted := true
var _toon_cache := {}
var realistic := false


## Builds the figure. `real` (the realistic pack): smooth tapered limbs and an ellipsoid torso in a dark, slightly
## metallic material with a rim term, so the effect's lights and the rim light model it; else the flat toon mannequin.
func build(id: String, real := false) -> void:
	character_id = id if LOOKS.has(id) else "default:fighter"
	realistic = real
	var look: Dictionary = LOOKS[character_id]
	var body: Color = look["body"]
	var jc: Color = look["joint"]
	joints["root"] = self
	for j in JOINTS:
		var n := Node3D.new()
		n.name = j[0]
		n.position = j[2]
		(joints[j[1]] as Node3D).add_child(n)
		joints[j[0]] = n
	if real:
		_build_real(look)
	else:
		_build_toon(body, jc)
	# sword: grip, crossguard and blade along the weapon joint's +X
	_weapon = Node3D.new()
	_weapon.name = "sword"
	(joints["weapon"] as Node3D).add_child(_weapon)
	_mesh(_weapon, _box(Vector3(0.16, 0.035, 0.035)), Vector3(0.0, 0, 0), Color(0.36, 0.24, 0.14))
	_mesh(_weapon, _box(Vector3(0.03, 0.04, 0.2)), Vector3(0.09, 0, 0), Color(0.55, 0.5, 0.42))
	_mesh(_weapon, _box(Vector3(0.84, 0.025, 0.07)), Vector3(0.52, 0, 0), Color(0.8, 0.82, 0.86), 0.9)
	_weapon_wanted = bool(look["weapon"])
	# anchors as marker nodes
	for a in ANCHORS:
		var d: Array = ANCHORS[a]
		var m := Node3D.new()
		m.name = "anchor_" + a
		m.position = d[1]
		if d.size() > 2:
			m.basis = FINGERS
		(joints[d[0]] as Node3D).add_child(m)
		anchors[a] = m


func _build_toon(body: Color, jc: Color) -> void:
	# body parts: pelvis, torso, neck, head with a visor that shows where the mannequin looks
	_part("hips", _box(Vector3(0.24, 0.16, 0.34)), Vector3(0, 0.0, 0), body)
	_part("spine", _capsule(0.15, 0.46), Vector3(0, 0.2, 0), body)
	_part("chest", _box(Vector3(0.26, 0.2, 0.44)), Vector3(0, 0.08, 0), body)
	_part("neck", _capsule(0.045, 0.14), Vector3(0, 0.03, 0), jc)
	_part("head", _sphere(0.11), Vector3(0, 0.1, 0), body)
	_part("head", _box(Vector3(0.04, 0.05, 0.16)), Vector3(0.1, 0.11, 0), jc)
	for s in ["l", "r"]:
		_part("upper_arm_" + s, _sphere(0.065), Vector3.ZERO, jc)
		_part("upper_arm_" + s, _capsule(0.055, 0.3), Vector3(0, -0.14, 0), body)
		_part("forearm_" + s, _sphere(0.055), Vector3.ZERO, jc)
		_part("forearm_" + s, _capsule(0.05, 0.27), Vector3(0, -0.13, 0), body)
		_part("hand_" + s, _sphere(0.05), Vector3(0, -0.06, 0), jc)
		_part("thigh_" + s, _sphere(0.08), Vector3.ZERO, jc)
		_part("thigh_" + s, _capsule(0.075, 0.44), Vector3(0, -0.21, 0), body)
		_part("shin_" + s, _sphere(0.068), Vector3.ZERO, jc)
		_part("shin_" + s, _capsule(0.065, 0.42), Vector3(0, -0.21, 0), body)
		_part("foot_" + s, _box(Vector3(0.24, 0.07, 0.11)), Vector3(0.05, -0.025, 0), jc)


## The realistic figure: the same skeleton and sizes, smooth shapes (ellipsoids, tapered limbs with rounded joints in
## the body's material, so no ball joints show), a darker accent on the head band, hands and feet.
func _build_real(look: Dictionary) -> void:
	var body: Color = look["real"]
	var jc: Color = look["real_joint"]
	_part("hips", _sphere(1.0, true), Vector3(0, 0.0, 0), body, Vector3(0.13, 0.1, 0.18))
	_part("spine", _capsule(0.12, 0.36, true), Vector3(0, 0.17, 0), body, Vector3(0.95, 1, 1.25))
	_part("chest", _sphere(1.0, true), Vector3(0, 0.08, 0), body, Vector3(0.14, 0.17, 0.215))
	_part("chest", _sphere(1.0, true), Vector3(0, 0.13, 0), body, Vector3(0.11, 0.08, 0.25))  # shoulders
	_part("neck", _capsule(0.05, 0.16, true), Vector3(0, 0.03, 0), body)
	_part("head", _sphere(1.0, true), Vector3(0, 0.1, 0), body, Vector3(0.1, 0.12, 0.088))
	_part("head", _sphere(1.0, true), Vector3(0.05, 0.12, 0), jc, Vector3(0.06, 0.028, 0.08))  # visor band
	for s in ["l", "r"]:
		_part("upper_arm_" + s, _sphere(0.062, true), Vector3.ZERO, body)
		_part("upper_arm_" + s, _taper(0.06, 0.047, 0.28), Vector3(0, -0.14, 0), body)
		_part("forearm_" + s, _sphere(0.048, true), Vector3.ZERO, body)
		_part("forearm_" + s, _taper(0.048, 0.036, 0.26), Vector3(0, -0.13, 0), body)
		_part("hand_" + s, _sphere(1.0, true), Vector3(0, -0.06, 0), jc, Vector3(0.042, 0.065, 0.034))
		_part("thigh_" + s, _sphere(0.084, true), Vector3.ZERO, body)
		_part("thigh_" + s, _taper(0.084, 0.058, 0.42), Vector3(0, -0.21, 0), body)
		_part("shin_" + s, _sphere(0.058, true), Vector3.ZERO, body)
		_part("shin_" + s, _taper(0.058, 0.04, 0.42), Vector3(0, -0.21, 0), body)
		_part("foot_" + s, _sphere(1.0, true), Vector3(0.05, -0.03, 0), jc, Vector3(0.13, 0.045, 0.055))


## Shows or hides the sword (the target carries none; casting and shooting moves put it away).
func set_weapon(on: bool) -> void:
	_weapon_wanted = on
	if _weapon:
		_weapon.visible = on


## Poses the mannequin at `t` seconds into `move` (clamped, or wrapped for a looping move).
func pose_at(move: String, t: float) -> void:
	var m: Dictionary = MOVES.get(move, MOVES["idle"])
	var length: float = m["length"]
	if bool(m["loop"]):
		t = fposmod(t, length)
	else:
		t = clampf(t, 0.0, length)
	var keys: Array = m["keys"]
	var i := 0
	while i < keys.size() - 2 and t > float(keys[i + 1][0]):
		i += 1
	var k0: Array = keys[i]
	var k1: Array = keys[mini(i + 1, keys.size() - 1)]
	var span := float(k1[0]) - float(k0[0])
	var f := 0.0 if span <= 0.0 else clampf((t - float(k0[0])) / span, 0.0, 1.0)
	f = f * f * (3.0 - 2.0 * f)
	var a := _over_guard(k0[1])
	var b := _over_guard(k1[1])
	for j in joints:
		if j == "root":
			continue
		var r := _lerp3(a.get(j, [0, 0, 0]), b.get(j, [0, 0, 0]), f)
		(joints[j] as Node3D).rotation = r * (PI / 180.0)
		(joints[j] as Node3D).position = _rest(j)
	position = _lerp3(a.get("root_pos", [0, 0, 0]), b.get("root_pos", [0, 0, 0]), f)
	rotation = _lerp3(a.get("root", [0, 0, 0]), b.get("root", [0, 0, 0]), f) * (PI / 180.0)
	if _weapon:
		_weapon.visible = _weapon_wanted and bool(m["weapon"])


## The anchor's transform in the space of the mannequin's parent (the slot node), after the last pose_at().
func anchor_local(name: String) -> Transform3D:
	if name == "ground":
		var hp: Vector3 = transform * _in_root(joints["hips"]).origin
		return Transform3D(Basis(Vector3.UP, rotation.y), Vector3(hp.x, 0.0, hp.z))
	var n: Node3D = anchors.get(name, self)
	return transform * _in_root(n)


func _in_root(n: Node3D) -> Transform3D:
	var t := Transform3D.IDENTITY
	var p: Node = n
	while p != null and p != self:
		t = (p as Node3D).transform * t
		p = p.get_parent()
	return t


static func _over_guard(k: Dictionary) -> Dictionary:
	var d := GUARD.duplicate()
	for j in k:
		d[j] = k[j]
	return d


static func _lerp3(a: Array, b: Array, f: float) -> Vector3:
	return Vector3(lerpf(a[0], b[0], f), lerpf(a[1], b[1], f), lerpf(a[2], b[2], f))


static func _rest(j: String) -> Vector3:
	for d in JOINTS:
		if d[0] == j:
			return d[2]
	return Vector3.ZERO


func _part(joint: String, mesh: Mesh, at: Vector3, c: Color, sc := Vector3.ONE) -> void:
	var mi := _mesh(joints[joint], mesh, at, c)
	mi.scale = sc


func _mesh(parent: Node3D, mesh: Mesh, at: Vector3, c: Color, metal := 0.0) -> MeshInstance3D:
	var mi := MeshInstance3D.new()
	mi.mesh = mesh
	mi.position = at
	mi.material_override = _lit(c, metal) if realistic else _toon(c)
	mi.add_to_group("fx_character")
	parent.add_child(mi)
	return mi


## The realistic figure's material: lit (not toon), a little metallic and glossy so effect lights leave highlights, and
## a rim term so a light from behind outlines the figure against the dark set.
func _lit(c: Color, metal := 0.0) -> StandardMaterial3D:
	var key := "lit" + c.to_html() + str(metal)
	if not _toon_cache.has(key):
		var m := StandardMaterial3D.new()
		m.albedo_color = c
		m.metallic = maxf(metal, 0.35)
		m.roughness = 0.25 if metal > 0.5 else 0.45
		m.rim_enabled = true
		m.rim = 0.7
		m.rim_tint = 0.3
		_toon_cache[key] = m
	return _toon_cache[key]


func _toon(c: Color) -> StandardMaterial3D:
	var key := c.to_html()
	if not _toon_cache.has(key):
		var m := StandardMaterial3D.new()
		m.albedo_color = c
		m.roughness = 1.0
		m.diffuse_mode = BaseMaterial3D.DIFFUSE_TOON
		m.specular_mode = BaseMaterial3D.SPECULAR_DISABLED
		_toon_cache[key] = m
	return _toon_cache[key]


static func _box(s: Vector3) -> BoxMesh:
	var b := BoxMesh.new()
	b.size = s
	return b


static func _capsule(r: float, h: float, smooth := false) -> CapsuleMesh:
	var c := CapsuleMesh.new()
	c.radius = r
	c.height = h
	c.radial_segments = 24 if smooth else 12
	c.rings = 8 if smooth else 4
	return c


static func _sphere(r: float, smooth := false) -> SphereMesh:
	var s := SphereMesh.new()
	s.radius = r
	s.height = r * 2.0
	s.radial_segments = 24 if smooth else 12
	s.rings = 12 if smooth else 6
	return s


## A limb from its upper end (radius `top`) down to `bottom`, centred like the capsules.
static func _taper(top: float, bottom: float, h: float) -> CylinderMesh:
	var c := CylinderMesh.new()
	c.top_radius = top
	c.bottom_radius = bottom
	c.height = h
	c.radial_segments = 24
	c.rings = 1
	c.cap_top = false
	c.cap_bottom = false
	return c
