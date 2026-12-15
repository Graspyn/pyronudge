extends RefCounted
## The look of a style pack on the preview and capture scenes (work package 32). `style_pack: realistic` adds a glow
## pass: colours above 1 (layer `intensity`, the bright-range layers trail, lightning2 and flare) bloom, and a filmic
## tone curve keeps the bright core from clipping flat. Every other pack keeps the scene exactly as it was built, so
## the stylized effects render unchanged. The Compatibility renderer (the web preview) gets a stronger glow, because the
## same settings give it a much smaller halo than Forward+ (docs/realistic-renderer-test.md, section 3).
## In Forward+ (the full-quality capture, work package 33) the realistic pack also gets haze that the effect lights
## light up (volumetric fog) and reflections on the floor (screen-space reflections; the player makes the dark floor
## glossy). Neither exists in Compatibility, so the web preview is unchanged by them.

const Finish := preload("res://fx/fx_finish.gd")
const REALISTIC := "realistic"
## Style packs built on the realistic look (glow pass, dark set, lit figure): their own grade, palette and stylize
## pass go on top (effects/style-packs/packs.json). The other packs keep the scene as built, like stylized-mobile.
const REALISTIC_BASED := ["realistic", "scifi_hologram", "dark_fantasy"]
## The dark set (realistic pack on the `dark` backdrop, its default): a near-black glossy floor that picks up the effect
## lights as soft highlights, a near-black backdrop, the sun and the ambient light turned down so the effect's own
## lights carry the scene, and a vignette. A cool back light (`rim`) and a cool ambient keep the figures readable
## before the effect lights them. Other packs and backdrops keep the stage as built.
const DARK_SET := {"background": Color(0.012, 0.014, 0.02), "floor": Color(0.022, 0.024, 0.03),
	"floor_roughness": 0.45, "floor_specular": 0.4, "sun": 0.3, "ambient": 0.2, "vignette": 0.6, "vignette_inner": 0.35,
	"rim": 1.2, "rim_color": Color(0.55, 0.7, 1.0), "ambient_color": Color(0.55, 0.65, 0.9)}


## The look-aware stage grounds (spec 93a), opt-in per effect with the stage's `backdrop` (any pack may use them; the
## packs' own default backdrops stay as they were, so nothing changes for a graph that does not ask):
## - `grit`, the semi-real look's set: worn dark flagstones with gritty earth in the gaps (normal-mapped, lit by the effect's
##   lights, receiving shadows and the effect's ground marks), a pool of ground round the stage that falls off into a
##   near-black backdrop, a dim cold moonlight and a cold ambient light so the figures read before the effect lights
##   them, the dark set's cool back light on the figures and a softer vignette.
## - `calm`, the anime look's set: a soft, mid-toned, low-saturation ground (two painted sage tones and a paler worn disc
##   under the characters) hazing into a soft grey-blue sky, a soft warm key light: calm enough that elemental colours pop.
const GRIT_SET := {"background": Color(0.012, 0.013, 0.017), "sun": 0.38, "sun_color": Color(0.8, 0.86, 1.0),
	"ambient": 0.24, "ambient_color": Color(0.55, 0.63, 0.85), "rim": 1.2, "vignette": 0.5, "vignette_inner": 0.4,
	"tint": Color(0.5, 0.49, 0.47), "normal_depth": 1.4}
const CALM_SET := {"background": Color(0.44, 0.5, 0.55), "sun": 0.6, "sun_color": Color(1.0, 0.97, 0.92),
	"ambient": 0.38, "ambient_color": Color(0.85, 0.9, 1.0), "tone_a": Color(0.28, 0.315, 0.28),
	"tone_b": Color(0.31, 0.345, 0.305), "disc_color": Color(0.4, 0.395, 0.37), "fade_color": Color(0.44, 0.5, 0.55)}
## The backdrops with a ground of their own (fx_stage_ground.gdshader), by name.
const GROUND_SETS := {"grit": GRIT_SET, "calm": CALM_SET}


## Packs on the stylized scene that add a soft bloom on their cores (spec 92a, the anime look): only colours above 1 glow
## (the cel cores, slash cores, glints and glyph lines that ask for it with `intensity` or their glow), so the bright
## middle of an effect blooms and the screen does not wash out. The tone curve and the stage stay as built.
const CORE_BLOOM := ["anime"]


static func is_realistic(g: Dictionary) -> bool:
	return str(g.get("style_pack", "")) in REALISTIC_BASED


## Finishing (spec 93c, fx_finish.gd, the grade pass): each look's tone curve, bloom and a subtle grade, so white cores
## stay white and colours stay saturated. Only for a graph with `finish` (and its grade pass on); every other graph gets
## the scene exactly as before. Keys: tonemap (linear, filmic, aces, agx), exposure, white, glow (intensity in the
## Compatibility renderer, the web preview), glow_full (Forward+), threshold, blend (screen, additive, softlight),
## saturation, contrast.
## The glow levels of each finishing look (the rest of its grade is in fx_finish.gd LOOKS, so a graph can change it).
const FINISH_LEVELS := {
	"anime": [0.0, 0.8, 1.0, 0.7, 0.35, 0.0, 0.0],
	"semi_real": [0.0, 1.0, 1.0, 0.8, 0.6, 0.4, 0.2],
	"stylized": [0.0, 0.7, 1.0, 0.5, 0.0, 0.0, 0.0],
}
const TONEMAPS := {"linear": Environment.TONE_MAPPER_LINEAR, "filmic": Environment.TONE_MAPPER_FILMIC,
	"aces": Environment.TONE_MAPPER_ACES, "agx": Environment.TONE_MAPPER_AGX}
const BLENDS := {"screen": Environment.GLOW_BLEND_MODE_SCREEN, "additive": Environment.GLOW_BLEND_MODE_ADDITIVE,
	"softlight": Environment.GLOW_BLEND_MODE_SOFTLIGHT}


## Sets the environment for graph `g`. The scene's own settings are kept the first time and put back for other packs.
static func apply(e: Environment, g: Dictionary) -> void:
	_apply_pack(e, g)
	var b: Dictionary = e.get_meta("base_look")
	e.adjustment_enabled = b["adj"]
	e.adjustment_saturation = b["sat"]
	e.adjustment_contrast = b["con"]
	if Finish.grade_on(g):
		var fs := Finish.settings(g)
		finish_grade(e, fs["grade"], str(fs["look"]))


## The grade pass (settings `f` of fx_finish.gd, look `look`) on top of what the pack set.
static func finish_grade(e: Environment, f: Dictionary, look: String) -> void:
	var compat := RenderingServer.get_current_rendering_method() == "gl_compatibility" or OS.has_feature("web")
	e.tonemap_mode = TONEMAPS.get(str(f["tonemap"]), Environment.TONE_MAPPER_LINEAR)
	e.tonemap_exposure = float(f["exposure"])
	e.tonemap_white = float(f["white"])
	e.glow_enabled = true
	e.glow_intensity = float(f["glow"]) if compat else float(f["glow_full"])
	e.glow_strength = 1.0
	e.glow_bloom = 0.0
	e.glow_hdr_threshold = float(f["threshold"])
	e.glow_blend_mode = BLENDS.get(str(f["blend"]), Environment.GLOW_BLEND_MODE_SCREEN)
	for i in 7:
		e.set_glow_level(i, float(FINISH_LEVELS.get(look, FINISH_LEVELS["stylized"])[i]))
	e.adjustment_enabled = true
	e.adjustment_saturation = float(f["saturation"])
	e.adjustment_contrast = float(f["contrast"])


static func _apply_pack(e: Environment, g: Dictionary) -> void:
	if not e.has_meta("base_look"):
		var levels := []
		for i in 7:
			levels.append(e.get_glow_level(i))
		e.set_meta("base_look", {"glow": e.glow_enabled, "intensity": e.glow_intensity, "strength": e.glow_strength,
			"bloom": e.glow_bloom, "threshold": e.glow_hdr_threshold, "blend": e.glow_blend_mode, "levels": levels,
			"tonemap": e.tonemap_mode, "exposure": e.tonemap_exposure, "white": e.tonemap_white,
			"vfog": e.volumetric_fog_enabled, "ssr": e.ssr_enabled, "adj": e.adjustment_enabled,
			"sat": e.adjustment_saturation, "con": e.adjustment_contrast})
	var b: Dictionary = e.get_meta("base_look")
	if str(g.get("style_pack", "")) in CORE_BLOOM:
		_restore(e, b)
		var compat_b := RenderingServer.get_current_rendering_method() == "gl_compatibility" or OS.has_feature("web")
		e.glow_enabled = true
		e.glow_intensity = 0.9 if compat_b else 0.6
		e.glow_strength = 1.0
		e.glow_bloom = 0.0
		e.glow_hdr_threshold = 1.05
		e.glow_blend_mode = Environment.GLOW_BLEND_MODE_SCREEN
		var lvb := [0.0, 0.8, 1.0, 0.7, 0.35, 0.0, 0.0]
		for i in 7:
			e.set_glow_level(i, lvb[i])
		return
	if not is_realistic(g):
		_restore(e, b)
		return
	var compat := RenderingServer.get_current_rendering_method() == "gl_compatibility" or OS.has_feature("web")
	e.glow_enabled = true
	e.glow_intensity = 1.3 if compat else 0.8
	e.glow_strength = 1.0
	e.glow_bloom = 0.0
	e.glow_hdr_threshold = 1.0
	e.glow_blend_mode = Environment.GLOW_BLEND_MODE_ADDITIVE
	var lv := [0.0, 1.0, 1.0, 0.8, 0.6, 0.4, 0.2]
	for i in 7:
		e.set_glow_level(i, lv[i])
	e.tonemap_mode = Environment.TONE_MAPPER_FILMIC
	e.tonemap_exposure = 1.0
	e.tonemap_white = 6.0
	var full := forward_plus()
	e.volumetric_fog_enabled = full
	e.ssr_enabled = full
	if full:
		e.volumetric_fog_density = 0.01
		e.volumetric_fog_albedo = Color(0.75, 0.8, 0.9)
		e.volumetric_fog_anisotropy = 0.4
		e.volumetric_fog_length = 80.0
		e.volumetric_fog_ambient_inject = 0.0
		e.ssr_max_steps = 96
		e.ssr_fade_in = 0.1
		e.ssr_fade_out = 2.0
		e.ssr_depth_tolerance = 0.5


static func _restore(e: Environment, b: Dictionary) -> void:
	e.glow_enabled = b["glow"]
	e.glow_intensity = b["intensity"]
	e.glow_strength = b["strength"]
	e.glow_bloom = b["bloom"]
	e.glow_hdr_threshold = b["threshold"]
	e.glow_blend_mode = b["blend"]
	for i in 7:
		e.set_glow_level(i, b["levels"][i])
	e.tonemap_mode = b["tonemap"]
	e.tonemap_exposure = b["exposure"]
	e.tonemap_white = b["white"]
	e.volumetric_fog_enabled = b["vfog"]
	e.ssr_enabled = b["ssr"]


## True in the Forward+ renderer (the full-quality capture); the web player always runs Compatibility.
static func forward_plus() -> bool:
	return RenderingServer.get_current_rendering_method() == "forward_plus" and not OS.has_feature("web")


## Roughness of the stage floor: glossy for the realistic pack in Forward+, so it reflects the effect; as built else.
static func floor_roughness(g: Dictionary, built: float) -> float:
	return 0.25 if is_realistic(g) and forward_plus() else built


## True when the stage shows the dark set: the realistic pack on the `dark` backdrop.
static func dark_set(g: Dictionary, backdrop: String) -> bool:
	return is_realistic(g) and backdrop == "dark"
