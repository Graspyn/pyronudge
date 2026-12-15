extends "res://fx/layers/fx_layer.gd"
## Hit flash: the struck character flashes white (then the hit colour) for a few frames, the classic
## readable "it hit" signal. Targets are MeshInstance3D nodes in the group `fx_target`.
## hold = true turns it into a status tint (frozen, poisoned, golden) that fades in, holds and fades out.

const Keep := preload("res://fx/fx_keep.gd")
@export var strength := 0.85
@export var hold := false
@export var tint_at := 0.85
@export var near := Vector3.ZERO   ## with near_radius > 0, only targets within that ground distance
@export var near_radius := 0.0


func build(inst) -> Node3D:
	var n := Node3D.new()
	var m := StandardMaterial3D.new()
	Keep.keep(m)  # its generated shader stays compiled for the next loop (fx_keep.gd)
	m.shading_mode = BaseMaterial3D.SHADING_MODE_UNSHADED
	m.transparency = BaseMaterial3D.TRANSPARENCY_ALPHA
	var img: Image = inst.ramp_image()
	n.set_meta("hot", img.get_pixel(int(tint_at * (img.get_width() - 1)), 0))
	n.set_meta("mat", m)
	return n


func _targets(inst) -> Array:
	var out := []
	for target in inst.get_tree().get_nodes_in_group("fx_target"):
		var p: Vector3 = (target as Node3D).global_position
		if near_radius <= 0.0 or Vector2(p.x - near.x, p.z - near.z).length() < near_radius:
			out.append(target)
	return out


func update(inst, node: Node3D, t: float) -> void:
	var k := t / life
	var m: StandardMaterial3D = node.get_meta("mat")
	var hot: Color = node.get_meta("hot")
	var c: Color
	if hold:
		c = Color.WHITE.lerp(hot, clampf(k * 12.0, 0.0, 1.0))
		c.a = strength * fade(k, 0.06, 0.15)
	else:
		c = Color.WHITE.lerp(hot, clampf(k * 2.0, 0.0, 1.0))
		c.a = strength * (1.0 - k)
	m.albedo_color = c
	for target in _targets(inst):
		(target as GeometryInstance3D).material_overlay = m


func finish(inst, _node: Node3D) -> void:
	for target in _targets(inst):
		(target as GeometryInstance3D).material_overlay = null
