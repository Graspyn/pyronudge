// Lit smoke (work package 80b): flipbook puffs that take light from the scene, the key light and the effect's own
// lights, instead of carrying baked shading only. Each puff is a camera-facing quad; its normal is a sphere bulging
// towards the camera (`bulge`), bent by the slope of the flipbook's alpha (`detail`), so light wraps around the puff
// and its lumps catch it. `wrap` softens the terminator (light reaches past the side facing away), `back` lets light
// through thin edges. Colour over life: the albedo is the palette at `color_at` (dark smoke end), times the
// flipbook's own shading; the hot start glows with the palette from `heat_from` to `heat_to` and dies out with
// `heat_decay` (fire turning into smoke). `toon` > 0 (stylized pack): its own shading in `toon` flat steps from a fixed
// key light (the same on every stage), a hard edge and a dark outline of width `outline`. Per vertex: COLOR.r = life 0..1, COLOR.g = flipbook frame / 64
// as a fraction of the frame count, COLOR.a = alpha. `depth_fade` fades the puff where it meets the floor or a figure.
shader_type spatial;
render_mode blend_mix, depth_draw_never, cull_disabled, shadows_disabled, specular_disabled;

uniform sampler2D main_tex : source_color, filter_linear_mipmap, repeat_disable;
uniform sampler2D ramp_tex : source_color, filter_linear, repeat_disable;
uniform sampler2D depth_tex : hint_depth_texture, filter_nearest;
uniform vec2 grid = vec2(8.0, 8.0);
uniform float frames = 64.0;
uniform float color_at = 0.12;
uniform float shade = 0.6;
uniform float smoke_sat = 0.35;  // saturation of the smoke colour (the palette's dark end is often a strong hue)       // how much of the flipbook's baked shading stays in the albedo
uniform float heat_from = 1.0;
uniform float heat_to = 0.55;
uniform float heat_decay = 6.0;
uniform float heat = 1.0;        // emission strength of the hot start (times intensity)
uniform float bulge = 0.8;
uniform float detail = 1.5;
uniform float wrap = 0.5;
uniform float back = 0.3;
uniform float toon = 0.0;
uniform float outline = 0.0;
uniform float opacity = 1.0;
uniform float depth_fade = 0.0;
// Simulated flipbooks (library `lib_sim_*`) carry companion sheets. `motion` > 0: blend two frames along the motion
// sheet (RG = 0.5 + move to the next frame / (2 * mv_range), in cell UV) instead of cross-fading them, so the puff
// flows between frames; 1 = the full measured motion. `normal_map` > 0: light the puff with the baked normal sheet
// (RGB = view-space normal * 0.5 + 0.5) instead of the bulge-and-slope guess, mixed by this amount. Both 0 = as before.
uniform sampler2D mv_tex : hint_default_black, filter_linear, repeat_disable;
uniform sampler2D nrm_tex : hint_normal, filter_linear_mipmap, repeat_disable;
uniform float motion = 0.0;
uniform float mv_range = 0.08;
uniform float normal_map = 0.0;
// Six-way lit smoke (spec 92b; library `lib_lit_*` with `<name>_6a` and `<name>_6b`): the sheets hold the puff's
// brightness when one light shines along each axis of the picture (6a RGB: from the right, top and front, A: the fire's
// own glow; 6b RGB: from the left, bottom and back, A: coverage), baked from the simulation with self-shadowing. Each
// scene light (the key light and the effect's light layers) picks the three that face it, weighted by the square of its
// direction in the puff's frame, so a light behind the puff shows through its thin edges and a light from below lights
// its belly. `six_way` mixes this in (0 = the old wrap lighting). `sheet_glow` > 0: the sheet's fire glows by itself,
// coloured from the palette between `glow_lo` (faint fire) and `glow_hi` (the hottest core). With `exact_frame` 1 the
// frame comes from UV2.x (frames, unclamped) instead of the vertex colour, and `loop` 1 wraps it: a looping sheet
// (fire_loop, smoke_column, poison_gas, plasma) blends its last frame into its first.
uniform sampler2D six_a_tex : hint_default_black, filter_linear_mipmap, repeat_disable;
uniform sampler2D six_b_tex : hint_default_black, filter_linear_mipmap, repeat_disable;
uniform float six_way = 0.0;
uniform float sheet_glow = 0.0;
// spec 96a: 0..1, the sheet burns as fire rather than lit smoke: under its glow the albedo goes dark (scene and effect
// lights no longer wash the flame to cream) and the rest of the puff is dark smoke, the glow's faint body is lifted (pow)
uniform float fire = 0.0;
uniform float glow_lo = 0.5;
uniform float glow_hi = 1.0;
uniform float exact_frame = 0.0;
uniform float loop = 0.0;
uniform float six_gain = 1.0;

// cel shading (spec 92a; fx_material.gd group `cel`): cel_steps 0 = off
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
uniform float cel_outline_value = 0.4;
uniform float cel_lo = 0.0;
uniform float cel_hi = 1.0;
uniform float cel_bright = 1.0;

varying vec4 pcol;
varying float vframe;
varying vec3 sw_t;
varying vec3 sw_b;
varying vec3 sw_n;
varying vec3 sw_pos;
varying vec3 sw_neg;

void vertex() {
	pcol = COLOR;
	vframe = UV2.x;
}

float frame_now() {
	return exact_frame > 0.5 ? vframe : pcol.g * frames;
}

float frame_next(float f) {
	return loop > 0.5 ? mod(floor(f) + 1.0, frames) : min(f + 1.0, frames - 1.0);
}

float frame_wrap(float f) {
	return loop > 0.5 ? mod(f, frames) : f;
}

vec4 sample_frame(vec2 uv, float f) {
	float fi = clamp(floor(f), 0.0, frames - 1.0);
	vec2 cell = vec2(mod(fi, grid.x), floor(fi / grid.x));
	return texture(main_tex, (cell + clamp(uv, 0.002, 0.998)) / grid);
}

vec2 cell_uv(vec2 uv, float f) {
	float fi = clamp(floor(f), 0.0, frames - 1.0);
	vec2 cell = vec2(mod(fi, grid.x), floor(fi / grid.x));
	return (cell + clamp(uv, 0.002, 0.998)) / grid;
}

// where the pixel at uv in frame f moves by frame f + 1 (cell UV)
vec2 frame_motion(vec2 uv, float f) {
	return (texture(mv_tex, cell_uv(uv, f)).rg * 2.0 - 1.0) * mv_range;
}

vec4 flip(vec2 uv) {
	float f = frame_wrap(frame_now());
	float f1 = frame_next(f);
	if (exact_frame < 0.5) {
		f1 = min(f + 1.0, frames - 1.0);
	}
	if (motion > 0.0) {
		float t = fract(f);
		vec4 a = sample_frame(uv - frame_motion(uv, f) * t * motion, f);
		vec4 b = sample_frame(uv + frame_motion(uv, f1) * (1.0 - t) * motion, f1);
		return mix(a, b, t);
	}
	vec4 a = sample_frame(uv, f);
	vec4 b = sample_frame(uv, f1);
	return mix(a, b, fract(f));
}

// the two six-way sheets, blended along the motion like the colour sheet (the motion is read once for both)
void flip_six(vec2 uv, out vec4 sa, out vec4 sb) {
	float f = frame_wrap(frame_now());
	float f1 = frame_next(f);
	float t = fract(f);
	vec2 ua = uv;
	vec2 ub = uv;
	if (motion > 0.0) {
		ua = uv - frame_motion(uv, f) * t * motion;
		ub = uv + frame_motion(uv, f1) * (1.0 - t) * motion;
	}
	vec2 ca = cell_uv(ua, f);
	vec2 cb = cell_uv(ub, f1);
	sa = mix(texture(six_a_tex, ca), texture(six_a_tex, cb), t);
	sb = mix(texture(six_b_tex, ca), texture(six_b_tex, cb), t);
}

vec3 baked_normal(vec2 uv) {
	float f = frame_wrap(frame_now());
	vec3 a = texture(nrm_tex, cell_uv(uv, f)).rgb;
	vec3 b = texture(nrm_tex, cell_uv(uv, exact_frame > 0.5 ? frame_next(f) : min(f + 1.0, frames - 1.0))).rgb;
	return normalize(mix(a, b, fract(f)) * 2.0 - 1.0);
}

void fragment() {
	vec4 t = flip(UV);
	float a = t.a;
	if (pcol.b > 0.0) {
		// dissolve (spec 93c, COLOR.b = how far): the puff is eaten from its thin edges inwards, its lumps last
		float field = a * (0.6 + 0.4 * t.r);
		float d = pcol.b * 0.7;
		a *= smoothstep(d - 0.04, d + 0.22, field);
	}
	// slope of the puff's density: lumps face the light that comes from their side
	float e = 2.0 / (grid.x * 128.0);
	float ax = 0.0;
	float ay = 0.0;
	if (six_way < 0.999) {  // fully six-way lit puffs take their light from the sheets, not from this slope
		ax = flip(UV + vec2(e, 0.0)).a - flip(UV - vec2(e, 0.0)).a;
		ay = flip(UV + vec2(0.0, e)).a - flip(UV - vec2(0.0, e)).a;
	}
	vec2 p = UV * 2.0 - 1.0;
	vec3 n = vec3(p.x * bulge - ax * detail, -p.y * bulge + ay * detail, 1.0);
	if (normal_map > 0.0) {
		n = mix(normalize(n), baked_normal(UV), normal_map);
	}
	sw_t = TANGENT;
	sw_b = BINORMAL;
	sw_n = NORMAL;
	sw_pos = vec3(0.0);
	sw_neg = vec3(0.0);
	float sheet_em = 0.0;
	if (six_way > 0.0 || sheet_glow > 0.0) {
		vec4 sa;
		vec4 sb;
		flip_six(UV, sa, sb);
		// stored as (light / 1.25) ^ (1 / 1.6): decode
		sw_pos = pow(sa.rgb, vec3(1.6)) * 1.25 * six_gain;
		sw_neg = pow(sb.rgb, vec3(1.6)) * 1.25 * six_gain;
		sheet_em = sa.a;
	}
	NORMAL = normalize(TANGENT * n.x + BINORMAL * n.y + NORMAL * n.z);
	float k = clamp(pcol.r, 0.0, 1.0);
	vec3 smoke = texture(ramp_tex, vec2(clamp(color_at, 0.01, 0.99), 0.5)).rgb;
	smoke = mix(vec3(dot(smoke, vec3(0.3, 0.59, 0.11))), smoke, smoke_sat);
	// the flipbook's RGB is a ramp value that darkens over its life (forge convention): keep only its local detail
	ALBEDO = smoke * mix(mix(1.0, 0.6 + t.r * 1.2, shade), 1.0, six_way);
	float hot = pow(1.0 - k, heat_decay) * heat;
	vec3 hc = texture(ramp_tex, vec2(clamp(mix(heat_from, heat_to, k), 0.01, 0.99), 0.5)).rgb;
	EMISSION = hc * hot * (0.35 + t.r * t.r);
	if (sheet_glow > 0.0) {
		// the sheet's glow is already curved (most of a flame's body low, its core near 1): body at glow_lo, core at glow_hi
		float ge = sheet_em;
		if (fire > 0.0) {
			ge = mix(ge, pow(ge, 0.6), fire);
			ALBEDO *= (1.0 - 0.6 * fire) * (1.0 - fire * smoothstep(0.02, 0.25, sheet_em));
		}
		vec3 gc = texture(ramp_tex, vec2(clamp(mix(glow_lo, glow_hi, ge), 0.01, 0.99), 0.5)).rgb;
		EMISSION += gc * ge * sheet_glow;
		a = max(a, sheet_em);
	}
	ROUGHNESS = 1.0;
	if (cel_steps > 0.5) {
		// cel (anime): unlit, palette colour in hard steps from the key light, white-hot core cooling over the puff's life
		vec3 cn = normalize(NORMAL);
		float ndl = dot(cn, normalize((VIEW_MATRIX * vec4(cel_light, 0.0)).xyz)) * 0.5 + 0.5;
		float tone = clamp(mix(ndl, t.r, cel_from_value), 0.0, 0.9999);
		float x = tone * cel_steps;
		float w = clamp(max(cel_soft * cel_steps, fwidth(x)), 0.0001, 0.5);
		float lvl = min(floor(x) + smoothstep(1.0 - w, 1.0, fract(x)), cel_steps - 1.0);
		float cv = cel_steps > 1.5 ? lvl / (cel_steps - 1.0) : 1.0;
		float rv = mix(cel_lo, cel_hi, cv);
		float nv = clamp(cn.z, 0.0, 1.0);
		float fr = 1.0 - nv;
		float core_m = cel_core > 0.0 ? smoothstep(1.0 - cel_core, 1.0 - cel_core + 0.06, pow(nv, 4.0)) * pow(1.0 - k, 2.0) : 0.0;
		float rim_m = cel_rim > 0.0 ? smoothstep(1.0 - cel_rim, 1.0 - cel_rim * 0.4, fr) * smoothstep(0.3, 0.6, ndl) : 0.0;
		rv = mix(rv, cel_rim_value, rim_m);
		rv = mix(rv, 0.995, core_m);
		float edge = smoothstep(0.46 - cel_soft * 2.0, 0.5, a);
		float ring = cel_outline > 0.0 ? 1.0 - smoothstep(0.5, 0.5 + cel_outline, a) : 0.0;
		rv = mix(rv, cel_outline_value, ring);
		vec3 cc = texture(ramp_tex, vec2(clamp(rv, 0.01, 0.99), 0.5)).rgb;
		EMISSION = cc * cel_bright * (1.0 + core_m * cel_core_glow + rim_m * cel_rim_glow) * (1.0 - 0.35 * ring);
		ALBEDO = vec3(0.0);
		a = edge;
	} else if (toon > 0.0) {
		// stylized: its own two-tone (or more) shading from a fixed key light up and to the left of the camera, so the
		// puff reads the same on every stage; the scene's lights do not add to it
		float ndl = dot(normalize(NORMAL), normalize(vec3(-0.45, 0.8, 0.4)));
		float band = floor(clamp(ndl * 0.5 + 0.5, 0.0, 0.999) * toon) / max(toon - 1.0, 1.0);
		vec3 lo = smoke * vec3(0.5, 0.52, 0.62);
		vec3 hi = min(smoke * 1.25 + 0.08, vec3(1.0));
		EMISSION = mix(lo, hi, clamp(band, 0.0, 1.0)) + EMISSION;
		ALBEDO = vec3(0.0);
		float edge = smoothstep(0.42, 0.5, a);
		float ring = (1.0 - smoothstep(0.5, 0.5 + max(outline, 0.001) * 2.0, a)) * step(0.001, outline);
		EMISSION = mix(EMISSION, smoke * 0.18, ring);
		a = edge;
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
	if (six_way > 0.0 || sheet_glow > 0.0) {
		// lit sheets: a big puff can reach the edge of its frame, so the card fades out before its border
		vec2 q = min(UV, 1.0 - UV);
		a *= smoothstep(0.0, 0.14, min(q.x, q.y));
	}
	ALPHA = clamp(a * pcol.a * opacity, 0.0, 1.0);
}

void light() {
	float d = dot(NORMAL, LIGHT);
	float lit = clamp((d + wrap) / (1.0 + wrap), 0.0, 1.0);
	float through = back * clamp(-d, 0.0, 1.0) * (1.0 - ALPHA);
	float l = lit + through;
	if (six_way > 0.0) {
		// the light's direction in the puff's frame (right, up, towards the camera), squared weights summing to 1
		vec3 q = vec3(dot(LIGHT, sw_t), dot(LIGHT, sw_b), dot(LIGHT, sw_n));
		vec3 q2 = q * q;
		vec3 pos = step(vec3(0.0), q);
		float s6 = dot(q2, mix(sw_neg, sw_pos, pos));
		l = mix(l, s6 * 1.5, six_way);
	}
	DIFFUSE_LIGHT += l * ATTENUATION * LIGHT_COLOR / PI;
}
