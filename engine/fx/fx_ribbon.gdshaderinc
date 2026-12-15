// Ribbon shader of the bright-range layers (trail, lightning2, flare; format 0.2, realistic pack). Colour from the
// palette ramp like every layer, times `brightness` (brightness x intensity: above 1 it reaches the glow of the
// realistic pack). Strips carry UV.x along their length and UV.y across. Per vertex: COLOR.r = ramp value,
// COLOR.g = erosion (0 intact .. 1 gone, eats the strip through the noise), COLOR.a = alpha.
uniform sampler2D main_tex : hint_default_white, filter_linear_mipmap, repeat_enable;
uniform sampler2D ramp_tex : source_color, filter_linear, repeat_disable;
uniform sampler2D noise_tex : hint_default_white, filter_linear_mipmap, repeat_enable;
uniform sampler2D depth_tex : hint_depth_texture, filter_nearest;
uniform float ramp_lo = 0.0;
uniform float ramp_hi = 1.0;
uniform float brightness = 1.0;
uniform float opacity = 1.0;
uniform float alpha_mul = 1.0;
uniform float fx_time = 0.0;
uniform float scroll = 0.0;       // texture repeats per second along the strip
uniform float tex_repeat = 1.0;   // texture repeats over the strip's length
uniform float soft = 0.0;         // > 0: gaussian falloff across the width (higher = thinner core)
uniform float radial = 0.0;       // 1: gaussian around the quad centre instead (flash sprites)
uniform vec2 noise_scale = vec2(3.0, 1.0);
uniform float erosion_soft = 0.2;
uniform float depth_fade = 0.0;   // > 0: soft fade in metres where the strip meets scene geometry (no hard line)
uniform float sheet = 0.0;        // > 0: a sheet of light across the strip: bright at UV.y 0 (the blade tip), falling off
uniform float sheet_floor = 0.15; //      with this power towards UV.y 1, never below sheet_floor; hotter at the tip

void fragment() {
	vec2 uv = vec2(UV.x * tex_repeat - fx_time * scroll, UV.y);
	vec4 t = texture(main_tex, uv);
	float a = t.a;
	if (radial > 0.5) {
		vec2 p = UV * 2.0 - 1.0;
		a *= exp(-dot(p, p) * soft);
	} else if (soft > 0.0) {
		float x = UV.y * 2.0 - 1.0;
		a *= exp(-x * x * soft);
	}
	if (COLOR.g > 0.001) {
		float n = texture(noise_tex, vec2(UV.x * noise_scale.x - fx_time * scroll * 0.5, UV.y * noise_scale.y)).r;
		float e = COLOR.g * (1.0 + 2.0 * erosion_soft) - erosion_soft;
		a *= smoothstep(e, e + erosion_soft, n);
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
	float heat = 1.0;
	if (sheet > 0.0) {
		float across = pow(clamp(1.0 - UV.y, 0.0, 1.0), sheet);
		a *= mix(sheet_floor, 1.0, across);
		heat = mix(0.75, 1.0, across);
	}
	float v = mix(ramp_lo, ramp_hi, clamp(t.r * COLOR.r * heat, 0.0, 1.0));
	ALBEDO = texture(ramp_tex, vec2(clamp(v, 0.01, 0.99), 0.5)).rgb * brightness;
	ALPHA = clamp(a * alpha_mul * opacity * COLOR.a, 0.0, 1.0);
}
