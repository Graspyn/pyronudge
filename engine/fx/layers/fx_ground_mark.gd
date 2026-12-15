extends "res://fx/layers/fx_layer.gd"
## Ground mark: a decal-like mark on the floor (format 0.2, realistic pack; usable by every pack). Two flat passes on
## the ground: the mark itself (alpha blended, `texture`, palette ramp `ramp_lo`..`ramp_hi`) and its glow (additive,
## `glow_texture`, `glow` x `intensity`) that cools: over `cool_time` s the glow fades to `glow_end` and its ramp
## (`glow_ramp_lo`..`glow_ramp_hi`) drops by `cool_drop`, white-hot -> deep colour. Kinds set the textures and colours
## when these are left empty: scorch (dark burn with a hot centre), frost (pale ice), crack (dark cracks with glowing
## seams), rune (a glowing ring of signs, `spin` turns per second). Painted textures from the texture pipeline (RGB =
## ramp value, A = alpha) work as they are, also `asset:<id>` ones.
## Placed at `offset` (x, z; with an anchor: in the anchor's frame) on the ground: the anchor is projected straight
## down, so a mark under a sword tip lands on the floor below it. Fades in over `fade_in` s, growing from `grow` x its
## size, holds, and fades out over the last `fade_out` s of its life.
## Lit marks (spec 92b; fx_decal.gdshader, packed `lib_decal_*` textures): molten (a shattered crater whose cracks glow
## and cool, the glow retreating into the deepest seams), burn (a scorch with glowing embers), frost_pool (a glossy ice
## sheet with glinting cracks), poison_pool (a glowing, bubbling pool) and blood_pool (a glossy splatter). They take the
## scene's lights with normals from their height (`relief`, `parallax`), are glossy or rough (`wet` 0..1 over the kind's
## own), glow on their seams (`glow`, cooling to `glow_end` over `cool_time` s while the seams narrow to `seam_end` of
## their width) and erode away through noise over the last `erode` share of their life instead of fading.
## Charred marks (spec 97b): `charred` 0..1 turns a lit mark's surface to near-black soot as it cools (whatever the
## palette), so a cooled scorch reads dark on a dark ground instead of a pale disc; `embers` 0..1 scatters ember specks
## over it that glow in the palette's hot colours and cool to black over `cool_time`. The `char` kind is a charred
## scorch with both on (the burn texture, charred 1, embers 0.45). -1 = the kind's own (0 on every other kind).

const KINDS := {
	"scorch": {"texture": "scorch_soft", "glow_texture": "glow", "ramp": [0.0, 0.12], "glow_size": 0.55, "glow": 1.0},
	"frost": {"texture": "frost_decal", "glow_texture": "frost_decal", "ramp": [0.55, 0.95], "glow_size": 1.0, "glow": 0.35},
	"crack": {"texture": "crack", "glow_texture": "crack_glow", "ramp": [0.0, 0.15], "glow_size": 1.0, "glow": 1.0},
	"rune": {"texture": "", "glow_texture": "magic_circle", "ramp": [0.0, 0.2], "glow_size": 1.0, "glow": 1.0},
	# lit marks (spec 92b): one plane with fx_decal.gdshader
	"molten": {"lit": true, "texture": "lib_decal_molten", "ramp": [0.0, 0.16], "glow": 3.0, "seam": 1.0,
		"rough": 0.85, "spec": 0.25, "relief": 1.0, "glow_ramp": [0.4, 0.95], "flow": 0.0},
	"burn": {"lit": true, "texture": "lib_decal_burn", "ramp": [0.0, 0.05], "glow": 2.5, "seam": 0.9,
		"rough": 0.95, "spec": 0.1, "relief": 0.6, "glow_ramp": [0.5, 1.0], "flow": 0.0},
	"frost_pool": {"lit": true, "texture": "lib_decal_frost_pool", "ramp": [0.55, 0.98], "glow": 0.9, "seam": 0.6,
		"rough": 0.12, "spec": 0.8, "relief": 0.7, "glow_ramp": [0.8, 1.0], "flow": 0.0},
	"poison_pool": {"lit": true, "texture": "lib_decal_poison_pool", "ramp": [0.25, 0.5], "glow": 0.7, "seam": 0.7,
		"rough": 0.15, "spec": 0.7, "relief": 0.8, "glow_ramp": [0.6, 0.95], "flow": 1.0},
	"blood_pool": {"lit": true, "texture": "lib_decal_blood_pool", "ramp": [0.3, 0.5], "glow": 0.0, "seam": 0.0,
		"rough": 0.1, "spec": 0.9, "relief": 0.8, "glow_ramp": [0.5, 0.6], "flow": 0.2},
	"char": {"lit": true, "texture": "lib_decal_burn", "ramp": [0.0, 0.05], "glow": 2.0, "seam": 0.6,
		"rough": 0.97, "spec": 0.05, "relief": 0.7, "glow_ramp": [0.5, 1.0], "flow": 0.0, "charred": 1.0, "embers": 0.45},
}

const DecalShader := preload("res://fx/fx_decal.gdshader")

@export_enum("scorch", "frost", "crack", "rune", "molten", "burn", "frost_pool", "poison_pool", "blood_pool", "char") var mark: String = "scorch"
@export var texture := ""
@export var glow_texture := ""
@export var offset := Vector3.ZERO
@export var size := 2.0
@export var grow := 0.8
@export var rotation_deg := 0.0
@export var random_rotation := true
@export var spin := 0.0
@export var fade_in := 0.08
@export var fade_out := 0.6
@export var mark_opacity := 0.85
@export var glow := -1.0  ## -1 = the kind's glow
@export var glow_end := 0.0
@export var cool_time := 0.8
@export var cool_drop := 0.35
@export var glow_ramp_lo := 0.45
@export var glow_ramp_hi := 1.0
@export var lift := 0.012
## Lit marks only (molten, burn, frost_pool, poison_pool, blood_pool; see above).
@export_range(0.0, 1.0) var erode := 0.5
@export_range(0.0, 1.0) var seam_end := 0.35
@export var relief := 1.0
@export var parallax := 0.02
@export_range(-1.0, 1.0) var wet := 0.0
## Lit marks only: soot that the surface cools to, and ember specks (-1 = the kind's own, 0 except on `char`).
@export_range(-1.0, 1.0) var charred := -1.0
@export_range(-1.0, 1.0) var embers := -1.0



func on_ground() -> bool:
	return true


func _init() -> void:
	life = 2.5
	intensity = 2.0
	priority = -1


func _kind() -> Dictionary:
	return KINDS.get(mark, KINDS["scorch"])


func build(inst) -> Node3D:
	var k := _kind()
	var root := Node3D.new()
	var rot: float = deg_to_rad(rotation_deg) + (inst.rng.randf() * TAU if random_rotation else 0.0)
	root.set_meta("rot", rot)
	if k.get("lit", false):
		var m := ShaderMaterial.new()
		m.shader = DecalShader
		var tx: Texture2D = inst.lib.tex(texture if texture != "" else str(k["texture"]))
		m.set_shader_parameter("main_tex", tx)
		m.set_shader_parameter("ramp_tex", inst.ramp)
		m.set_shader_parameter("noise_tex", inst.lib.tex("noise_fbm"))
		var r: Array = k["ramp"] if ramp_lo == 0.0 and ramp_hi == 1.0 else [ramp_lo, ramp_hi]
		m.set_shader_parameter("ramp_lo", r[0])
		m.set_shader_parameter("ramp_hi", r[1])
		m.set_shader_parameter("relief", relief * float(k["relief"]))
		m.set_shader_parameter("parallax", parallax)
		var w := clampf(wet, -1.0, 1.0)
		var rough: float = float(k["rough"])
		m.set_shader_parameter("rough", lerpf(rough, 0.05, w) if w > 0.0 else lerpf(rough, 1.0, -w))
		m.set_shader_parameter("spec", clampf(float(k["spec"]) + w * 0.5, 0.0, 1.0))
		m.set_shader_parameter("flow", float(k["flow"]))
		m.set_shader_parameter("texel", 1.0 / maxf(float(tx.get_width()), 1.0))
		var ch: float = charred if charred >= 0.0 else float(k.get("charred", 0.0))
		var em: float = embers if embers >= 0.0 else float(k.get("embers", 0.0))
		if ch > 0.0 or em > 0.0:  # left unset otherwise: the marks without them draw exactly as before
			m.set_shader_parameter("char_amount", clampf(ch, 0.0, 1.0))
			m.set_shader_parameter("embers", clampf(em, 0.0, 1.0))
			var g0: float = glow if glow >= 0.0 else float(k["glow"])
			m.set_shader_parameter("ember_glow", maxf(g0, 1.0) * intensity * brightness * 0.5)
		m.render_priority = priority
		root.set_meta("decal", _plane(root, "Decal", m, 1.0))
		return root
	var base_tex := texture if texture != "" else str(k["texture"])
	var glow_tex := glow_texture if glow_texture != "" else str(k["glow_texture"])
	if base_tex != "":
		var m := _material(inst, inst.lib.tex(base_tex), false)
		var r: Array = k["ramp"] if ramp_lo == 0.0 and ramp_hi == 1.0 else [ramp_lo, ramp_hi]  # the kind's unless set
		m.set_shader_parameter("ramp_lo", r[0])
		m.set_shader_parameter("ramp_hi", r[1])
		m.set_shader_parameter("brightness", brightness)
		root.set_meta("base", _plane(root, "Mark", m, 1.0))
	if glow_tex != "":
		var g := _material(inst, inst.lib.tex(glow_tex), true)
		root.set_meta("glow", _plane(root, "Glow", g, float(k["glow_size"])))
	return root


func _material(inst, tex: Texture2D, add: bool) -> ShaderMaterial:
	var m := ShaderMaterial.new()
	m.shader = inst.lib.shader_add if add else inst.lib.shader_mix
	m.set_shader_parameter("main_tex", tex)
	m.set_shader_parameter("ramp_tex", inst.ramp)
	m.set_shader_parameter("noise_tex", inst.lib.tex("noise_fbm"))
	m.set_shader_parameter("ramp_lo", ramp_lo)
	m.set_shader_parameter("ramp_hi", ramp_hi)
	m.set_shader_parameter("brightness", brightness * intensity)
	m.set_shader_parameter("opacity", opacity)
	m.set_shader_parameter("fx_life", life)
	m.set_shader_parameter("edge_fade", 1.0)
	m.render_priority = (1 if add else 0) + priority
	return m


func _plane(root: Node3D, node_name: String, m: Material, rel: float) -> MeshInstance3D:
	var mi := MeshInstance3D.new()
	mi.name = node_name
	var pm := PlaneMesh.new()
	pm.size = Vector2.ONE
	mi.mesh = pm
	mi.material_override = m
	mi.cast_shadow = GeometryInstance3D.SHADOW_CASTING_SETTING_OFF
	mi.set_meta("rel", rel)
	root.add_child(mi)
	return mi


func update(inst, node: Node3D, t: float) -> void:
	var sc: float = inst.scale_mul
	var a := fade(t, fade_in, 0.0) * clampf((life - t) / maxf(fade_out, 0.001), 0.0, 1.0)
	var s := size * sc * lerpf(grow, 1.0, ease_k(clampf(t / maxf(fade_in, 0.001), 0.0, 1.0), 2.0))
	# on the ground below the layer's point: the node sits at the anchor (or the effect origin), the mark at y = lift
	var p := offset * sc
	var world: Vector3 = node.global_transform * Vector3(p.x, 0.0, p.z)
	world.y = lift * sc
	var to_local := node.global_transform.affine_inverse()
	var flat := Basis(Vector3.UP, float(node.get_meta("rot")) + TAU * spin * t)  # flat on the floor, in world space
	var c := ease_k(clampf(t / maxf(cool_time, 0.001), 0.0, 1.0), 2.0)
	var g0: float = glow if glow >= 0.0 else float(_kind()["glow"])
	var g := lerpf(g0, glow_end, c)
	if node.has_meta("decal"):
		var k := _kind()
		var dm: MeshInstance3D = node.get_meta("decal")
		dm.transform = Transform3D(to_local.basis * flat.scaled(Vector3(s, 1.0, s)), to_local * world)
		var mm := dm.material_override as ShaderMaterial
		var fi := fade(t, fade_in, 0.0)
		var ek := 0.0
		var fo := 1.0
		if erode > 0.0:  # the last `erode` share of its life it is eaten away instead of fading
			ek = clampf((t / life - (1.0 - erode)) / maxf(erode, 0.001), 0.0, 1.0)
		else:
			fo = clampf((life - t) / maxf(fade_out, 0.001), 0.0, 1.0)
		mm.set_shader_parameter("alpha_mul", fi * fo * mark_opacity)
		mm.set_shader_parameter("erosion", ek * 1.05)
		mm.set_shader_parameter("fx_time", t)
		var gr: Array = k["glow_ramp"]
		mm.set_shader_parameter("glow", g * intensity * brightness * 0.5)
		mm.set_shader_parameter("seam", float(k["seam"]) * lerpf(1.0, seam_end, c))
		mm.set_shader_parameter("glow_lo", float(gr[0]) - cool_drop * c)
		mm.set_shader_parameter("glow_hi", float(gr[1]) - cool_drop * c)
		mm.set_shader_parameter("cooled", c)
		return
	for key in ["base", "glow"]:
		if not node.has_meta(key):
			continue
		var mi: MeshInstance3D = node.get_meta(key)
		var rel: float = mi.get_meta("rel")
		mi.transform = Transform3D(to_local.basis * flat.scaled(Vector3(s * rel, 1.0, s * rel)), to_local * world)
		var m := mi.material_override as ShaderMaterial
		m.set_shader_parameter("fx_time", t)
		if key == "base":
			m.set_shader_parameter("alpha_mul", a * mark_opacity)
		else:  # the glow cools: less of it, and a deeper colour
			m.set_shader_parameter("alpha_mul", a * clampf(g, 0.0, 1.0))
			m.set_shader_parameter("brightness", brightness * intensity * maxf(g, 1.0))
			m.set_shader_parameter("ramp_lo", glow_ramp_lo - cool_drop * c)
			m.set_shader_parameter("ramp_hi", glow_ramp_hi - cool_drop * c)
