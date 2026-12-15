extends RefCounted
## The material stack (docs/mesh-materials.md): a layer's `material` dictionary -> a ShaderMaterial on fx_mat.gdshaderinc,
## and every frame the keyed values. Used by the mesh layer always, and by the shape and trail layers when their
## `material` is not empty (an empty one keeps their own shader, so effects without it draw exactly as before).
##
## {"base": {...}, "mask": {...}, "distort": {...}, "erode": {...}, "fresnel": {...}, "gradient": {...},
##  "vertex": {...}, "edges": {...}, "cel": {...}, "keys": {"erode.amount": [[0, 0], [0.6, 0.1], [1, 1]], ...}}
## Groups and fields left out take the defaults in GROUPS. `keys` animates any number or vector field over the layer's
## life: a list of [k, value] (k = 0 at the layer's start, 1 at the end of its life), optionally [k, value, ease]
## (ease > 1 eases out, < 1 eases in, as fx_layer.ease_k) or [k, value, "back"|"elastic"|"bounce"|"pop"|..., amount]
## (fx_bounce.gd); between keys the value is interpolated, outside them held.

const Bounce := preload("res://fx/fx_bounce.gd")
const SHADERS := {
	"add": preload("res://fx/fx_mat_add.gdshader"), "mix": preload("res://fx/fx_mat_mix.gdshader"),
	"add_top": preload("res://fx/fx_mat_add_top.gdshader"), "mix_top": preload("res://fx/fx_mat_mix_top.gdshader"),
	"lit": preload("res://fx/fx_mat_lit.gdshader"),
	# with deformers (fx_deform.gd, docs/any-shape-any-motion.md): only layers with a `deform` list use these
	"add_def": preload("res://fx/fx_mat_add_def.gdshader"), "mix_def": preload("res://fx/fx_mat_mix_def.gdshader"),
	"add_top_def": preload("res://fx/fx_mat_add_top_def.gdshader"), "mix_top_def": preload("res://fx/fx_mat_mix_top_def.gdshader"),
	"lit_def": preload("res://fx/fx_mat_lit_def.gdshader"),
}

## group -> field -> [default, uniform]. A uniform of "" is handled in code (textures, switches).
const GROUPS := {
	"base": {"tex": ["", ""], "scale": [Vector2.ONE, "base_scale"], "scroll": [Vector2.ZERO, "uv_scroll"],
		"offset": [Vector2.ZERO, "base_offset"], "rotate": [0.0, "base_rotate"], "polar": [false, "base_polar"],
		"r_alpha": [1.0, "base_r_alpha"]},
	"mask": {"tex": ["", ""], "scale": [Vector2.ONE, "mask_scale"], "scroll": [Vector2.ZERO, "mask_scroll"],
		"offset": [Vector2.ZERO, "mask_offset"], "rotate": [0.0, "mask_rotate"], "polar": [false, "mask_polar"],
		"distort": [0.0, "mask_distort"], "power": [1.0, "mask_power"]},
	"distort": {"tex": ["noise_fbm", ""], "amount": [0.0, "distort_amount"], "scale": [Vector2.ONE, "distort_scale"],
		"scroll": [Vector2.ZERO, "distort_scroll"], "polar": [false, "distort_polar"]},
	"erode": {"tex": ["noise_fbm", ""], "amount": [0.0, "erosion"], "soft": [0.08, "erosion_soft"],
		"scale": [Vector2.ONE, "erode_scale"], "scroll": [Vector2.ZERO, "erode_scroll"], "polar": [false, "erode_polar"],
		"by_u": [0.0, "erode_by_u"], "by_v": [0.0, "erode_by_v"], "edge": [0.0, "burn_edge"], "glow": [1.5, "burn_glow"],
		"edge_value": [0.97, "burn_value"]},
	"fresnel": {"amount": [0.0, "fresnel"], "power": [2.0, "fresnel_pow"], "invert": [false, "fresnel_invert"],
		"glow": [0.0, "fresnel_glow"]},
	"gradient": {"tex": ["", ""], "shift": [0.0, "grad_shift"], "contrast": [1.0, "grad_contrast"]},
	"vertex": {"tex": ["noise_fbm", ""], "amount": [0.0, "vo_amount"], "scale": [Vector2.ONE, "vo_scale"],
		"scroll": [Vector2.ZERO, "vo_scroll"]},
	"edges": {"u0": [0.0, ""], "u1": [0.0, ""], "v0": [0.0, ""], "v1": [0.0, ""]},
	"soft": {"depth": [0.0, "depth_fade"]},
	# cel shading (spec 92a, docs/anime-look.md): the light in `steps` hard tone steps from the key light (`light`, a world
	# direction towards it; `from_value` mixes in the texture's own value, 1 for flat bands), the darkest step at the
	# layer's ramp_lo and the lightest at its ramp_hi (0.42 .. 0.82 keeps them in the element colour), `soft` = width of
	# the step edge; a soft `rim` light (fresnel width) at ramp `rim_value`, `rim_glow` brighter; a white-hot `core` (where
	# the surface faces the camera, or the value is highest) `core_glow` brighter (it blooms in the anime pack); a dark
	# `outline` at the silhouette (fresnel width) at ramp `outline_value`. A volume lit by the light (from_value below 0.5)
	# draws its front faces only. steps 0 = off.
	"cel": {"steps": [0.0, "cel_steps"], "light": [Vector3(-0.45, 0.8, 0.4), "cel_light"], "from_value": [0.0, "cel_from_value"],
		"soft": [0.02, "cel_soft"], "rim": [0.0, "cel_rim"], "rim_value": [0.92, "cel_rim_value"],
		"rim_glow": [0.4, "cel_rim_glow"], "core": [0.0, "cel_core"], "core_glow": [0.8, "cel_core_glow"],
		"outline": [0.0, "cel_outline"], "outline_value": [0.4, "cel_outline_value"]},
	"code": {"shader": ["", ""], "a": [0.0, "code_a"], "b": [0.0, "code_b"], "c": [0.0, "code_c"], "d": [0.0, "code_d"]},
	# a material's own colour (spec 95a): props and procedural meshes in wood, iron or stone instead of the effect's
	# palette. `color` ([r, g, b] 0..1 or "#rrggbb") is mixed in by `amount`, shaded by the texture's value (`shade`: how
	# far the value darkens and lifts it, so grain and bands stay); `vertex` 1 takes the mesh's own vertex colours
	# (make_mesh parts with a `color`) as the colour instead, at amount 1 unless one is given. amount 0 = off: the palette
	# alone, as before.
	"tint": {"color": [Vector3(0.55, 0.36, 0.2), "tint_color"], "amount": [0.0, "tint_amount"], "shade": [0.6, "tint_shade"],
		"vertex": [0.0, "tint_vertex"]},
	# edge-on fade (spec 95a): a flat card, ribbon or quad fades out where the camera sees it edge-on, so a crack or a
	# ribbon laid on the ground does not stand up as a wall from the side. `fade`: below this |cos| of the angle between
	# the surface and the view the card fades to nothing (0.2 to 0.4; 0 = off).
	"view": {"fade": [0.0, "view_fade"]},
	# a liquid surface (spec 96a): blood, water, acid or lava that reads wet at the main camera, on a lit sweep (a stream)
	# or a mesh. `amount` 0 = off. `core` darkens where the camera looks straight in (depth), `rim` mixes in the palette
	# at `rim_value` where the view grazes the surface (fresnel), `streaks` is the brightness of specular streaks that
	# slide along V at `speed` (V per second; `streak_scale` streaks round U and along V), `refract` bends the base
	# texture by the surface's normal, and `breakup` / `breakup_root` cut that share of V at the tip / root end into
	# droplets (`drops` rows of them along V).
	"liquid": {"amount": [0.0, "liquid_amount"], "streaks": [1.2, "liquid_streaks"], "streak_scale": [Vector2(5.0, 2.0), "liquid_streak_scale"],
		"speed": [1.6, "liquid_speed"], "rim": [0.6, "liquid_rim"], "rim_value": [0.75, "liquid_rim_value"],
		"core": [0.45, "liquid_core"], "refract": [0.05, "liquid_refract"], "breakup": [0.0, "liquid_breakup"],
		"breakup_root": [0.0, "liquid_breakup_root"], "drops": [10.0, "liquid_drops"]},
	# flame tongues (spec 96a): fire noise panning up the surface (V from 0 at the base to 1 at the top; `down` 1 the
	# other way) cuts it into `tongues` tongues round U that lick up and thin out by `height` (share of V), hot at their
	# roots by `glow` (ramp value). `stretch` noise rows along V (lower: longer tongues), `speed` V per second, `soft`
	# the edge. A fire column's cylinders and a burning sweep take it; `amount` 0 = off.
	"flame": {"amount": [0.0, "flame_amount"], "tongues": [7.0, "flame_tongues"], "stretch": [2.2, "flame_stretch"],
		"speed": [1.4, "flame_speed"], "height": [0.85, "flame_height"], "soft": [0.08, "flame_soft"],
		"glow": [0.35, "flame_glow"], "down": [0.0, "flame_down"]},
}
const TEX_UNIFORM := {"base": "main_tex", "mask": "mask_tex", "distort": "distort_tex", "erode": "erode_tex",
	"gradient": "grad_tex", "vertex": "offset_tex"}


## Every group with every field: the defaults, then `over` (a host layer's own values, e.g. the shape's texture), then
## the layer's `material`. Values are converted to the default's type; unknown names are reported once and dropped.
static func resolve(d: Dictionary, over: Dictionary = {}) -> Dictionary:
	var out := {}
	for g in GROUPS:
		var grp := {}
		for f in GROUPS[g]:
			grp[f] = GROUPS[g][f][0]
		out[g] = grp
	for src in [over, d]:
		for g in src:
			if g == "keys":
				continue
			if not GROUPS.has(g) or not (src[g] is Dictionary):
				push_warning("material: unknown group %s" % g)
				continue
			for f in src[g]:
				if not GROUPS[g].has(f):
					push_warning("material: unknown field %s.%s" % [g, f])
					continue
				out[g][f] = _as(src[g][f], GROUPS[g][f][0])
	# spec 95c: `tint` {vertex 1} alone means the mesh's own colours, fully (the AI wrote it so and got the palette)
	var tint = d.get("tint", {})
	if tint is Dictionary and float(tint.get("vertex", 0.0)) > 0.5 and not tint.has("amount"):
		out["tint"]["amount"] = 1.0
	out["keys"] = d.get("keys", {}) if d.get("keys", {}) is Dictionary else {}
	return out


static func _as(v, like):
	match typeof(like):
		TYPE_VECTOR2:
			if v is Array and v.size() >= 2:
				return Vector2(float(v[0]), float(v[1]))
			if v is Vector2:
				return v
			return Vector2(float(v), float(v))
		TYPE_VECTOR3:
			if v is String and (v as String).begins_with("#"):  # a colour as "#rrggbb"
				var c := Color.html(v)
				return Vector3(c.r, c.g, c.b)
			if v is Array and v.size() >= 3:
				return Vector3(float(v[0]), float(v[1]), float(v[2]))
			if v is Vector3:
				return v
			return Vector3(float(v), float(v), float(v))
		TYPE_FLOAT:
			return float(v)
		TYPE_BOOL:
			return bool(v)
		TYPE_STRING:
			return str(v)
	return v


## The `cel` group alone (defaults, then `d`), for layers with their own shaders that take the same uniforms (blob3d,
## smoke): {uniform name: value}. Empty when `d` is empty or its steps are 0, so those layers draw as before.
static func cel_uniforms(d: Dictionary) -> Dictionary:
	if d.is_empty():
		return {}
	var out := {}
	for f in GROUPS["cel"]:
		var spec: Array = GROUPS["cel"][f]
		out[spec[1]] = _as(d.get(f, spec[0]), spec[0])
	for f in d:
		if not GROUPS["cel"].has(f):
			push_warning("cel: unknown field %s" % f)
	if float(out["cel_steps"]) < 0.5:
		return {}
	return out


## The ShaderMaterial for a resolved stack. `layer` gives blend, palette range, brightness, opacity, toon and sort band.
## `variant` picks the shader (add, mix, _top, lit), `deform` its version that runs the layer's deformers (fx_deform.gd).
static func make(inst, layer, r: Dictionary, variant := "", deform := false) -> ShaderMaterial:
	var m := ShaderMaterial.new()
	if variant == "":
		variant = ("add" if layer.additive else "mix") + ("_top" if layer.on_top else "")
	if deform:
		variant += "_def"
	m.shader = SHADERS[variant]
	var code: String = r["code"]["shader"]
	if code != "":
		# a custom code snippet (spec 92d): the same stack with the snippet's fx_code() at its end
		var sh: Shader = inst.lib.code_shader(code, variant, SHADERS[variant])
		if sh != null:
			m.shader = sh
			m.set_meta("code_cost", inst.lib.code_cost(code))
	for g in TEX_UNIFORM:
		var name: String = r[g]["tex"]
		if name != "":
			m.set_shader_parameter(TEX_UNIFORM[g], inst.lib.tex(name))
	m.set_shader_parameter("mask_on", 1.0 if r["mask"]["tex"] != "" else 0.0)
	m.set_shader_parameter("grad_on", 1.0 if r["gradient"]["tex"] != "" else 0.0)
	m.set_shader_parameter("ramp_tex", inst.ramp)
	m.set_shader_parameter("ramp_lo", layer.ramp_lo)
	m.set_shader_parameter("ramp_hi", layer.ramp_hi)
	m.set_shader_parameter("brightness", layer.brightness * layer.intensity)
	m.set_shader_parameter("opacity", layer.opacity)
	m.set_shader_parameter("fx_life", layer.life)
	m.set_shader_parameter("cool", layer.cool)
	m.set_shader_parameter("toon", 1.0 if layer.toon else 0.0)
	m.set_shader_parameter("outline", layer.outline)
	m.render_priority = (1 if layer.additive else 0) + layer.priority + (2 if layer.on_top else 0)
	m.set_meta("stack", r)
	apply(m, 0.0)
	return m


## Sets every value of the stack at life share `k` (keys applied). Called each frame by the layer.
static func apply(m: ShaderMaterial, k: float) -> void:
	var r: Dictionary = m.get_meta("stack")
	var keys: Dictionary = r["keys"]
	for g in GROUPS:
		if g == "code" and r["code"]["shader"] == "":
			continue  # no snippet: its uniforms do not exist
		for f in GROUPS[g]:
			var u: String = GROUPS[g][f][1]
			if u == "" and g != "edges":
				continue
			var v = r[g][f]
			var path: String = g + "." + f
			if keys.has(path):
				v = _as(sample(keys[path], k, v), GROUPS[g][f][0])
			if typeof(v) == TYPE_BOOL:
				v = 1.0 if v else 0.0
			if g == "edges":
				continue
			m.set_shader_parameter(u, v)
	var e: Dictionary = r["edges"]
	var ev := Vector4(e["u0"], e["u1"], e["v0"], e["v1"])
	for i in 4:
		var path: String = "edges." + ["u0", "u1", "v0", "v1"][i]
		if keys.has(path):
			ev[i] = float(sample(keys[path], k, ev[i]))
	m.set_shader_parameter("edge_fade", ev)


## A keyed value at life share `k`: keys = [[k, value(, ease)], ...] sorted by k. Numbers and [x, y] pairs.
static func sample(keys, k: float, fallback):
	if not (keys is Array) or keys.is_empty():
		return fallback
	var first = keys[0]
	if not (first is Array) or first.size() < 2:
		return fallback
	if k <= float(first[0]):
		return first[1]
	for i in range(1, keys.size()):
		var b = keys[i]
		if not (b is Array) or b.size() < 2:
			continue
		if k <= float(b[0]):
			var a = keys[i - 1]
			var span := maxf(float(b[0]) - float(a[0]), 0.000001)
			var x := clampf((k - float(a[0])) / span, 0.0, 1.0)
			if b.size() >= 3 and b[2] is String:  # a named easing (fx_bounce.gd): "back", "elastic", "bounce", ...
				x = Bounce.ease_named(x, b[2], float(b[3]) if b.size() >= 4 else 0.3)
			elif b.size() >= 3:
				var p := float(b[2])
				x = 1.0 - pow(1.0 - x, p) if p >= 1.0 else pow(x, 1.0 / maxf(p, 0.01))
			return _mix(a[1], b[1], x)
	return keys[keys.size() - 1][1]


static func _mix(a, b, x: float):
	if a is Array and b is Array:
		var out := []
		for i in mini(a.size(), b.size()):
			out.append(lerpf(float(a[i]), float(b[i]), x))
		return out
	return lerpf(float(a), float(b), x)
