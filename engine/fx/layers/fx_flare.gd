extends "res://fx/layers/fx_bright.gd"
## Flare: a bright flash that faces the camera, with an optional light streak (a long thin horizontal glow across the
## screen through it). Pops in over `pop` seconds and decays with ease-out. Big flashes fade where they meet the ground
## or a character (`depth_fade` metres), so they never show a hard line. Bright range: `intensity` (default 4) feeds
## the glow of the realistic pack; in the stylized pack it is a plain additive flash.

@export var offset := Vector3(0, 1.0, 0)
@export var size := 1.6
@export var streak := 0.0  ## length of the light streak in metres (0 = none)
@export var streak_thickness := 0.08
@export var streak_intensity := 0.6  ## streak brightness relative to the flash
@export var pop := 0.03
@export var decay := 2.5  ## > 1: fast fall-off after the peak
@export var color_at := 0.9  ## where on the palette ramp the colour sits
@export var depth_fade := 0.6


func _init() -> void:
	super()
	life = 0.4
	intensity = 4.0


func build(inst) -> Node3D:
	var root := Node3D.new()
	var fm := ribbon_material(inst, "", 5.0, true)
	fm.set_shader_parameter("depth_fade", depth_fade)
	root.set_meta("flash", mesh_child(root, "Flash", fm))
	if streak > 0.0:
		var sm := ribbon_material(inst, "", 4.0, true)
		sm.set_shader_parameter("brightness", brightness * intensity * streak_intensity)
		root.set_meta("streak", mesh_child(root, "Streak", sm))
	return root


func update(inst, node: Node3D, t: float) -> void:
	var sc: float = inst.scale_mul
	var k := t / life
	var a := clampf(t / maxf(pop, 0.001), 0.0, 1.0) * (1.0 - ease_k(k, decay))
	var cb: Basis = node.global_transform.basis.inverse() * inst.camera.global_transform.basis
	var right := cb.x.normalized()
	var up := cb.y.normalized()
	var c := offset * sc
	var col := Color(color_at, 0, 0, 1)
	var flash: MeshInstance3D = node.get_meta("flash")
	var st := SurfaceTool.new()
	st.begin(Mesh.PRIMITIVE_TRIANGLES)
	var s := size * sc * (0.85 + 0.15 * a)
	quad(st, c, right * s * 0.5, up * s * 0.5, col)
	flash.mesh = st.commit()
	(flash.material_override as ShaderMaterial).set_shader_parameter("alpha_mul", a)
	if node.has_meta("streak"):
		var sm: MeshInstance3D = node.get_meta("streak")
		var ss := SurfaceTool.new()
		ss.begin(Mesh.PRIMITIVE_TRIANGLES)
		# radial gaussian over the long thin quad: a line that is brightest in the middle and soft at both ends
		quad(ss, c, right * streak * sc * 0.5 * (0.6 + 0.4 * a), up * streak_thickness * sc * 0.5, col)
		sm.mesh = ss.commit()
		(sm.material_override as ShaderMaterial).set_shader_parameter("alpha_mul", a)
