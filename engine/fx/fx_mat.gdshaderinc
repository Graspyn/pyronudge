// Material stack of the mesh layer (and of shape and trail layers that carry a `material`; docs/mesh-materials.md).
// A base texture times a mask texture, each with its own scale, scroll, rotation and polar mapping; UV distortion by a
// noise texture; erosion by noise with a glowing burn edge; fresnel; a gradient map (the palette ramp or a gradient
// texture); vertex offset by noise; soft ends along U and V; the head and tail sweep of the shape layer's slash; toon cut.
// The layer scripts set every uniform each frame (fx/fx_material.gd), so every value can be keyed over the life.
// Vertex colour: r scales the ramp value, a scales alpha, g adds erosion when vertex_erosion is 1 (trail ribbons).
uniform sampler2D main_tex : hint_default_white, filter_linear_mipmap, repeat_enable;
uniform sampler2D mask_tex : hint_default_white, filter_linear_mipmap, repeat_enable;
uniform sampler2D distort_tex : hint_default_white, filter_linear_mipmap, repeat_enable;
uniform sampler2D erode_tex : hint_default_white, filter_linear_mipmap, repeat_enable;
uniform sampler2D offset_tex : hint_default_white, filter_linear_mipmap, repeat_enable;
uniform sampler2D ramp_tex : source_color, filter_linear, repeat_disable;
uniform sampler2D grad_tex : source_color, filter_linear, repeat_disable;
uniform sampler2D depth_tex : hint_depth_texture, filter_nearest;
uniform float fx_time = 0.0;
uniform float fx_life = 1.0;
uniform float alpha_mul = 1.0;
uniform float opacity = 1.0;
uniform float brightness = 1.0;
uniform float ramp_lo = 0.0;
uniform float ramp_hi = 1.0;
uniform float cool = 0.0;
uniform float grad_on = 0.0;       // 1: colour from grad_tex (a horizontal gradient strip) instead of the palette ramp
uniform float grad_shift = 0.0;    // moves the value along the ramp (keyed: hot to cooled)
uniform float grad_contrast = 1.0; // value = pow(value, 1 / contrast) before the ramp
// base
uniform vec2 base_scale = vec2(1.0);
uniform vec2 uv_scroll = vec2(0.0);
uniform vec2 base_offset = vec2(0.0);
uniform float base_rotate = 0.0;   // radians, about the UV centre
uniform float base_polar = 0.0;    // 1: UV becomes (angle, radius) around the UV centre
uniform float base_r_alpha = 1.0;  // 1: alpha = a x r (noise and grey textures carry their shape in red)
// mask
uniform float mask_on = 0.0;
uniform vec2 mask_scale = vec2(1.0);
uniform vec2 mask_scroll = vec2(0.0);
uniform vec2 mask_offset = vec2(0.0);
uniform float mask_rotate = 0.0;
uniform float mask_polar = 0.0;
uniform float mask_distort = 0.0;  // share of the UV distortion the mask takes (0 = a steady outline)
uniform float mask_power = 1.0;
// UV distortion
uniform float distort_amount = 0.0;
uniform vec2 distort_scale = vec2(1.0);
uniform vec2 distort_scroll = vec2(0.0);
uniform float distort_polar = 0.0;
// erosion with a burn edge
uniform float erosion = 0.0;       // 0 intact .. 1 gone
uniform float erosion_soft = 0.08;
uniform vec2 erode_scale = vec2(1.0);
uniform vec2 erode_scroll = vec2(0.0);
uniform float erode_polar = 0.0;
uniform float erode_by_u = 0.0;    // > 0: erosion sweeps along U (the far end goes first), < 0 from the other end
uniform float erode_by_v = 0.0;
uniform float burn_edge = 0.0;     // width of the glowing rim at the erosion front (noise units, 0.04 .. 0.15)
uniform float burn_glow = 1.5;     // brightness of the rim (x brightness)
uniform float burn_value = 0.97;   // ramp value of the rim (the hot end)
// fresnel
uniform float fresnel = 0.0;       // 0 .. 1: alpha follows the rim term
uniform float fresnel_pow = 2.0;
uniform float fresnel_invert = 0.0; // 1: the facing middle shows, the rim fades (soft beams)
uniform float fresnel_glow = 0.0;  // raises the ramp value at the rim
// vertex offset along the normal
uniform float vo_amount = 0.0;     // metres in mesh space (before the layer's scale)
uniform vec2 vo_scale = vec2(1.0);
uniform vec2 vo_scroll = vec2(0.0);
// soft ends: widths of the fade at U = 0, U = 1, V = 0, V = 1
uniform vec4 edge_fade = vec4(0.0);
// slash sweep (shape layer ARC)
uniform float sweep_head = 2.0;
uniform float sweep_tail = 0.0;
uniform float sweep_from = -1.0;
uniform float toon = 0.0;
uniform float outline = 0.3;
uniform float outline_dark = 0.45;
uniform float depth_fade = 0.0;
uniform float vertex_erosion = 0.0;
// cel shading (fx_material.gd group `cel`, docs/anime-look.md); cel_steps 0 = off
uniform float cel_steps = 0.0;
uniform vec3 cel_light = vec3(-0.45, 0.8, 0.4);
uniform float cel_from_value = 0.0;
uniform float cel_soft = 0.02;
uniform float cel_rim = 0.0;
uniform float cel_rim_value = 0.92;
uniform float cel_rim_glow = 0.4;
uniform float cel_core = 0.0;
uniform float cel_core_glow = 0.8;
uniform float cel_outline = 0.0;
uniform float cel_outline_value = 0.4; // 1: vertex colour green adds erosion (trail ribbons; meshes without colours read 1)
// a material's own colour (fx_material.gd group `tint`, spec 95a); tint_amount 0 = off
uniform vec3 tint_color = vec3(0.55, 0.36, 0.2);
uniform float tint_amount = 0.0;
uniform float tint_shade = 0.6;
uniform float tint_vertex = 0.0;
// edge-on fade (group `view`, spec 95a): flat cards fade where the camera sees them edge-on; 0 = off
uniform float view_fade = 0.0;
// a liquid surface (group `liquid`, spec 96a): a deep darker core, a bright fresnel rim, specular streaks running along
// V, the base bent by the surface's normal (fake refraction) and droplets breaking off at the ends; liquid_amount 0 = off
uniform float liquid_amount = 0.0;
uniform float liquid_streaks = 1.2;
uniform vec2 liquid_streak_scale = vec2(5.0, 2.0);
uniform float liquid_speed = 1.6;
uniform float liquid_rim = 0.6;
uniform float liquid_rim_value = 0.75;
uniform float liquid_core = 0.45;
uniform float liquid_refract = 0.05;
uniform float liquid_breakup = 0.0;
uniform float liquid_breakup_root = 0.0;
uniform float liquid_drops = 10.0;
// flame tongues (group `flame`, spec 96a): fire noise panning up V that cuts the surface into tongues licking up it,
// hot at their roots; flame_amount 0 = off
uniform float flame_amount = 0.0;
uniform float flame_tongues = 7.0;
uniform float flame_stretch = 2.2;
uniform float flame_speed = 1.4;
uniform float flame_height = 0.85;
uniform float flame_soft = 0.08;
uniform float flame_glow = 0.35;
uniform float flame_down = 0.0;
#ifdef FX_LIT
// Lit solid surfaces (fx_mat_lit.gdshader: the tendril layer): wet flesh lit by the stage, cut out instead of blended,
// hidden below the floor (a tendril still under the ground), with a back-light rim of `lit_rim` at ramp value `lit_rim_value`.
uniform float lit_roughness = 0.35;
uniform float lit_specular = 0.6;
uniform float lit_rim = 0.0;
uniform float lit_rim_value = 0.55;
uniform float lit_cutout = 0.5;
uniform float lit_facing = 0.0;    // light from the eye: faces towards the camera brighter, edges darker (a round read from every side)
uniform float lit_gloss = 0.0;     // a wet highlight along the side facing the camera
uniform float lit_fill = 0.0;      // share of the colour that glows by itself: the shadow side never drops to black on the dark set
uniform float floor_clip = 0.0;    // 1: nothing below floor_y (world) is drawn
uniform float floor_y = 0.0;
varying float fx_world_y;
#endif

// value noise that repeats every `period` cells along x (round a tube or a cylinder, U 0..1 times the period)
float fxm_hash(vec2 q) { return fract(sin(dot(q, vec2(127.1, 311.7))) * 43758.5453); }
float fxm_noise(vec2 p, float period) {
	vec2 i = floor(p);
	vec2 f = fract(p);
	vec2 w = f * f * (3.0 - 2.0 * f);
	float x0 = mod(i.x, period);
	float x1 = mod(i.x + 1.0, period);
	float a = fxm_hash(vec2(x0, i.y));
	float b = fxm_hash(vec2(x1, i.y));
	float c = fxm_hash(vec2(x0, i.y + 1.0));
	float e = fxm_hash(vec2(x1, i.y + 1.0));
	return mix(mix(a, b, w.x), mix(c, e, w.x), w.y);
}
float fxm_fbm(vec2 p, float period) {
	return 0.55 * fxm_noise(p, period) + 0.3 * fxm_noise(p * 2.0 + vec2(0.0, 17.3), period * 2.0)
		+ 0.15 * fxm_noise(p * 4.0 + vec2(0.0, 31.7), period * 4.0);
}

vec2 fx_map(vec2 uv, vec2 sc, vec2 scroll, vec2 off, float rot, float polar) {
	if (polar > 0.5) {
		vec2 p = uv - 0.5;
		uv = vec2(atan(p.y, p.x) / TAU + 0.5, length(p) * 2.0);
	}
	if (rot != 0.0) {
		float c = cos(rot), s = sin(rot);
		uv = mat2(vec2(c, s), vec2(-s, c)) * (uv - 0.5) + 0.5;
	}
	return uv * sc + off + scroll * fx_time;
}

#ifdef FX_CODE
// Custom code (spec 92d, docs/shader-code.md): a snippet defines vec4 fx_code(vec2 uv, float time, float life, vec4 color,
// vec4 p); it gets the stack's colour and alpha and returns new ones. These helpers are all it may read besides its inputs.
uniform float code_a = 0.0;
uniform float code_b = 0.0;
uniform float code_c = 0.0;
uniform float code_d = 0.0;
vec3 fx_ramp(float v) {
	vec2 ruv = vec2(clamp(v, 0.01, 0.99), 0.5);
	return grad_on > 0.5 ? texture(grad_tex, ruv).rgb : texture(ramp_tex, ruv).rgb;
}
float fx_noise(vec2 uv) { return texture(erode_tex, uv).r; }
vec2 fx_noise2(vec2 uv) { return texture(distort_tex, uv).rg; }
vec4 fx_tex(vec2 uv) { return texture(main_tex, uv); }
float fx_hash(vec2 q) { return fract(sin(dot(q, vec2(127.1, 311.7))) * 43758.5453); }
vec2 fx_polar(vec2 uv) { vec2 c = uv - 0.5; return vec2(atan(c.y, c.x) / TAU + 0.5, length(c) * 2.0); }
// @fx_code
#endif

#ifdef FX_DEFORM
#include "res://fx/fx_deform.gdshaderinc"
#endif

void vertex() {
#ifdef FX_DEFORM
	fx_deform(VERTEX, NORMAL, CUSTOM0, fx_time);
#endif
	if (vo_amount != 0.0) {
		float n = textureLod(offset_tex, UV * vo_scale + vo_scroll * fx_time, 0.0).r;
		VERTEX += NORMAL * (n - 0.5) * 2.0 * vo_amount;
	}
#ifdef FX_LIT
	fx_world_y = (MODEL_MATRIX * vec4(VERTEX, 1.0)).y;
#endif
}

void fragment() {
	vec2 d = vec2(0.0);
	if (distort_amount != 0.0) {
		d = (texture(distort_tex, fx_map(UV, distort_scale, distort_scroll, vec2(0.0), 0.0, distort_polar)).rg - 0.5)
			* 2.0 * distort_amount;
	}
	if (liquid_amount > 0.0) {
		// fake refraction: what is seen through the liquid bends with its surface
		d += normalize(NORMAL).xy * liquid_refract * liquid_amount;
	}
	vec4 t = texture(main_tex, fx_map(UV, base_scale, uv_scroll, base_offset, base_rotate, base_polar) + d);
	float a = t.a * mix(1.0, t.r, base_r_alpha);
	// vertex colours as the tint (make_mesh parts with a colour): then they are a colour, not a ramp value
	float v = t.r * (tint_vertex > 0.5 ? 1.0 : COLOR.r);
	if (mask_on > 0.5) {
		vec4 mt = texture(mask_tex, fx_map(UV, mask_scale, mask_scroll, mask_offset, mask_rotate, mask_polar) + d * mask_distort);
		float m = pow(clamp(mt.r * mt.a, 0.0, 1.0), mask_power);
		a *= m;
		v *= mix(0.6, 1.0, m);
	}
	float burn = 0.0;
	float er = clamp(erosion + COLOR.g * vertex_erosion, 0.0, 1.0);
	if (er > 0.0 || erode_by_u != 0.0 || erode_by_v != 0.0) {
		float n = texture(erode_tex, fx_map(UV, erode_scale, erode_scroll, vec2(0.0), 0.0, erode_polar) + d * 0.5).r;
		float g = 0.0;
		if (erode_by_u != 0.0) { g += (erode_by_u > 0.0 ? UV.x : 1.0 - UV.x) * abs(erode_by_u); }
		if (erode_by_v != 0.0) { g += (erode_by_v > 0.0 ? UV.y : 1.0 - UV.y) * abs(erode_by_v); }
		n = n * (1.0 - min(abs(erode_by_u) + abs(erode_by_v), 0.9)) + g;
		float span = erosion_soft + burn_edge;
		float e = er * (1.0 + 2.0 * span) - span;  // 0 = intact, 1 = fully gone, as the uber shader
		float keep = smoothstep(e, e + erosion_soft, n);
		if (burn_edge > 0.0 && er > 0.0) {
			burn = (1.0 - smoothstep(e + erosion_soft, e + erosion_soft + burn_edge, n)) * keep;
		}
		a *= keep;
	}
	if (sweep_tail > 0.0) {
		a *= smoothstep(sweep_from, sweep_from + sweep_tail, UV.x) * (1.0 - smoothstep(sweep_head, sweep_head + 0.04, UV.x));
	}
	if (edge_fade.x > 0.0) { a *= smoothstep(0.0, edge_fade.x, UV.x); }
	if (edge_fade.y > 0.0) { a *= smoothstep(0.0, edge_fade.y, 1.0 - UV.x); }
	if (edge_fade.z > 0.0) { a *= smoothstep(0.0, edge_fade.z, UV.y); }
	if (edge_fade.w > 0.0) { a *= smoothstep(0.0, edge_fade.w, 1.0 - UV.y); }
	if (fresnel > 0.0 || fresnel_glow > 0.0) {
		float fr = pow(1.0 - abs(dot(normalize(NORMAL), normalize(VIEW))), fresnel_pow);
		float f = fresnel_invert > 0.5 ? 1.0 - fr : fr;
		a *= mix(1.0, f, fresnel);
		v += fr * fresnel_glow;
	}
	if (view_fade > 0.0) {
		a *= smoothstep(0.0, view_fade, abs(dot(normalize(NORMAL), normalize(VIEW))));
	}
	float flame_hot = 0.0;
	if (flame_amount > 0.0) {
		// tongues: fbm stretched along V and panning up, warped sideways; the higher up, the more of it is cut away
		float per = max(round(flame_tongues), 1.0);
		float vv = flame_down > 0.5 ? 1.0 - UV.y : UV.y;
		vec2 q = vec2(UV.x * per, vv * flame_stretch - fx_time * flame_speed);
		q.x += (fxm_noise(q * vec2(1.0, 0.7) + vec2(0.0, 5.1), per) - 0.5) * 0.9;
		float n = fxm_fbm(q, per);
		float h = vv / max(flame_height, 0.01);
		float tongue = smoothstep(h - flame_soft, h + flame_soft, n * 1.1);
		a *= mix(1.0, tongue, flame_amount);
		flame_hot = clamp(n * 1.1 - h, 0.0, 1.0) * tongue * flame_amount;
		v += flame_hot * flame_glow;
	}
	float liquid_spec = 0.0;
	float liquid_fr = 0.0;
	float liquid_nv = 1.0;
	if (liquid_amount > 0.0) {
		liquid_nv = clamp(abs(dot(normalize(NORMAL), normalize(VIEW))), 0.0, 1.0);
		liquid_fr = pow(1.0 - liquid_nv, 3.0);
		// streaks of light sliding along the flow, on the side that faces the camera
		// thin bright lines: narrow round the profile (U), long along the flow (V), sliding with it
		float sper = max(round(liquid_streak_scale.x), 1.0);
		vec2 sq = vec2(UV.x * sper, UV.y * liquid_streak_scale.y - fx_time * liquid_speed);
		float sn = fxm_noise(sq, sper) * 0.7 + fxm_noise(sq * vec2(2.0, 1.0) + vec2(0.0, 7.7), sper * 2.0) * 0.3;
		liquid_spec = smoothstep(0.66, 0.86, sn) * smoothstep(0.35, 0.85, liquid_nv) * liquid_streaks * liquid_amount;
		// droplets breaking off: towards the tip (and the root) the body is cut into separate blobs
		float bk = 0.0;
		if (liquid_breakup > 0.0) { bk = max(bk, smoothstep(1.0 - liquid_breakup, 1.0, UV.y)); }
		if (liquid_breakup_root > 0.0) { bk = max(bk, smoothstep(liquid_breakup_root, 0.0, UV.y)); }
		if (bk > 0.0) {
			float dn = fxm_noise(vec2(UV.x * 3.0, UV.y * liquid_drops - fx_time * liquid_speed * 0.5), 3.0);
			a *= smoothstep(bk * 0.9 - 0.04, bk * 0.9 + 0.04, dn);
		}
	}
	if (depth_fade > 0.0) {
		float depth = texture(depth_tex, SCREEN_UV).r;
#if CURRENT_RENDERER == RENDERER_COMPATIBILITY
		vec3 ndc = vec3(SCREEN_UV, depth) * 2.0 - 1.0;
#else
		vec3 ndc = vec3(SCREEN_UV * 2.0 - 1.0, depth);
#endif
		vec4 view = INV_PROJECTION_MATRIX * vec4(ndc, 1.0);
		a *= clamp((-view.z / view.w + VERTEX.z) / depth_fade, 0.0, 1.0);
	}
	v = pow(clamp(v, 0.0, 1.0), 1.0 / max(grad_contrast, 0.01));
	float cel_core_m = 0.0;
	float cel_rim_m = 0.0;
	float cel_line = 0.0;
	if (cel_steps > 0.5) {
		// the mesh's own (outward) normal: the renderer turns NORMAL round on back faces, and the built-in shapes wind
		// the other way round from imported meshes, so undo the turn instead of trusting the winding
		vec3 cn = normalize(NORMAL);
		if (!FRONT_FACING) { cn = -cn; }
		// a cel-lit volume shows the side facing the camera only (blended far faces would stripe through it); flat
		// bands lit by their value (from_value 0.5 and up) keep both sides
		if (cel_from_value < 0.5 && dot(cn, VIEW) < 0.0) { discard; }
		if (cel_from_value >= 0.5 && dot(cn, VIEW) < 0.0) { cn = -cn; }
		vec3 cl = normalize((VIEW_MATRIX * vec4(cel_light, 0.0)).xyz);
		float nl = dot(cn, cl) * 0.5 + 0.5;
		float nv = clamp(dot(cn, normalize(VIEW)), 0.0, 1.0);
		float tone = clamp(mix(nl, v, cel_from_value), 0.0, 0.9999);
		float x = tone * cel_steps;
		float w = clamp(max(cel_soft * cel_steps, fwidth(x)), 0.0001, 0.5);
		float lvl = min(floor(x) + smoothstep(1.0 - w, 1.0, fract(x)), cel_steps - 1.0);
		float v0 = v;
		v = cel_steps > 1.5 ? lvl / (cel_steps - 1.0) : 1.0;
		if (cel_core > 0.0) {
			float ct = mix(pow(nv, 4.0), v0, cel_from_value);
			cel_core_m = smoothstep(1.0 - cel_core, 1.0 - cel_core + max(cel_soft, fwidth(ct)), ct);
		}
		float fr = 1.0 - nv;
		if (cel_rim > 0.0) {
			cel_rim_m = smoothstep(1.0 - cel_rim, 1.0 - cel_rim * 0.4, fr) * smoothstep(0.3, 0.6, nl);
		}
		if (cel_outline > 0.0) {
			cel_line = smoothstep(1.0 - cel_outline, 1.0 - cel_outline + max(0.02, fwidth(fr)), fr);
		}
	}
	float lk = clamp(fx_time / max(fx_life, 0.001), 0.0, 1.0);
	float rv = mix(ramp_lo, ramp_hi, v) + grad_shift - cool * lk * lk;
	rv = mix(rv, burn_value, burn);
	rv = mix(rv, cel_rim_value, cel_rim_m);
	rv = mix(rv, 0.995, cel_core_m);
	rv = mix(rv, cel_outline_value, cel_line);
	float rim = 0.0;
	if (toon > 0.5) {
		float cut = 0.06;
		rim = 1.0 - smoothstep(cut + 0.03, cut + outline, a);
		a = smoothstep(cut, cut + 0.03, a);
		rv = mix(rv, max(ramp_lo - 0.06, 0.0), rim * 0.7);
	}
	vec2 ruv = vec2(clamp(rv, 0.01, 0.99), 0.5);
	vec3 col = grad_on > 0.5 ? texture(grad_tex, ruv).rgb : texture(ramp_tex, ruv).rgb;
	if (liquid_amount > 0.0) {
		// deep where the camera looks straight in, a bright rim of the palette where it grazes the surface
		col *= 1.0 - liquid_core * pow(liquid_nv, 1.5) * liquid_amount;
		vec2 lruv = vec2(clamp(liquid_rim_value, 0.01, 0.99), 0.5);
		vec3 lrc = grad_on > 0.5 ? texture(grad_tex, lruv).rgb : texture(ramp_tex, lruv).rgb;
		col = mix(col, lrc, clamp(liquid_fr * liquid_rim * liquid_amount, 0.0, 1.0));
	}
	if (tint_amount > 0.0) {
		// the material's own colour, darkened and lifted by the value (grain, bands, cel tones), the burn edge keeps its glow
		vec3 own = (tint_vertex > 0.5 ? COLOR.rgb : tint_color) * mix(1.0, clamp(v, 0.0, 1.0) * 1.4 + 0.3, tint_shade);
		col = mix(col, own, tint_amount * (1.0 - burn));
	}
#ifdef FX_CODE
	{
		vec4 fx_out = fx_code(UV, fx_time, lk, vec4(col, a), vec4(code_a, code_b, code_c, code_d));
		col = max(fx_out.rgb, vec3(0.0));
		a = clamp(fx_out.a, 0.0, 1.0);
	}
#endif
	ALBEDO = col * brightness * (1.0 + burn * burn_glow) * (1.0 - outline_dark * rim)
		* (1.0 + cel_core_m * cel_core_glow + cel_rim_m * cel_rim_glow) * (1.0 - 0.35 * cel_line);
	ALPHA = clamp(a * alpha_mul * opacity * COLOR.a, 0.0, 1.0);
#ifndef FX_LIT
	if (liquid_amount > 0.0) {
		ALBEDO += vec3(liquid_spec) * mix(vec3(1.0), col, 0.15) * brightness;
	}
#endif
#ifdef FX_LIT
	if (floor_clip > 0.5 && fx_world_y < floor_y) {
		discard;
	}
	ALPHA_SCISSOR_THRESHOLD = lit_cutout;
	ROUGHNESS = lit_roughness;
	SPECULAR = lit_specular;
	EMISSION = ALBEDO * lit_fill;
	if (lit_facing > 0.0 || lit_gloss > 0.0) {
		float nv = clamp(dot(normalize(NORMAL), normalize(VIEW)), 0.0, 1.0);
		EMISSION += ALBEDO * pow(nv, 1.5) * lit_facing;
		EMISSION += vec3(pow(nv, 48.0) * lit_gloss) * mix(vec3(1.0), ALBEDO * 4.0, 0.25);
	}
	if (lit_rim > 0.0) {
		float fr = pow(1.0 - clamp(dot(normalize(NORMAL), normalize(VIEW)), 0.0, 1.0), 4.0);
		vec3 rc = grad_on > 0.5 ? texture(grad_tex, vec2(clamp(lit_rim_value, 0.01, 0.99), 0.5)).rgb
			: texture(ramp_tex, vec2(clamp(lit_rim_value, 0.01, 0.99), 0.5)).rgb;
		EMISSION += rc * fr * lit_rim * brightness;
	}
	if (liquid_amount > 0.0) {
		EMISSION += vec3(liquid_spec) * mix(vec3(1.0), ALBEDO * 3.0, 0.15);
	}
#endif
}
