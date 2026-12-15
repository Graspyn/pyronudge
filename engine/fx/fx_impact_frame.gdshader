// Impact frame (work package 80b): a full-screen pass for one to a few frames on contact. The quad covers the whole
// view whatever the camera (built in clip space). `style` 0 = flash (washes the frame towards `tint` by `strength`,
// drawn last, over the effect too), 1 = invert (the scene inverted, drawn before the effect's layers so they stay
// bright on top), 2 = ink (the scene cut into two tones by luminance at `threshold`: dark figures on a light ground,
// or the other way with `flip`: the anime impact frame), 3 = chroma (the colour channels pulled apart around
// `center`, the impact point on screen). Styles 1 to 3 read the screen copy (the opaque scene), so the effect's own
// layers draw over them.
shader_type spatial;
render_mode unshaded, depth_test_disabled, depth_draw_never, cull_disabled, shadows_disabled, fog_disabled;

uniform sampler2D screen_tex : hint_screen_texture, filter_linear_mipmap, repeat_disable;
uniform int style = 0;
uniform float strength = 1.0;
uniform vec3 tint = vec3(1.0);
uniform vec3 ink_dark = vec3(0.02);
uniform vec3 ink_light = vec3(1.0);
uniform float threshold = 0.25;
uniform float flip = 0.0;
uniform vec2 center = vec2(0.5);
uniform float alpha_mul = 1.0;
uniform float max_px = 0.0;  // chroma: the split capped at this many pixels (0 = no cap)

void vertex() {
	POSITION = vec4(VERTEX.xy * 2.0, 0.0, 1.0);
}

void fragment() {
	float a = alpha_mul * strength;
	if (style == 0) {
		ALBEDO = tint;
		ALPHA = clamp(a, 0.0, 1.0);
	} else {
		vec3 here = textureLod(screen_tex, SCREEN_UV, 0.0).rgb;
		vec3 col;
		if (style == 1) {
			col = vec3(1.0) - here;
		} else if (style == 2) {
			float l = dot(here, vec3(0.2126, 0.7152, 0.0722));
			float s = step(threshold, l);
			s = flip > 0.5 ? 1.0 - s : s;
			col = mix(ink_dark, ink_light, s);
		} else {
			vec2 d = (SCREEN_UV - center) * 0.03 * strength;
			if (max_px > 0.0) {
				float px = length(d * VIEWPORT_SIZE);
				d *= min(1.0, max_px / max(px, 0.0001));
			}
			col.r = textureLod(screen_tex, SCREEN_UV + d, 0.0).r;
			col.g = here.g;
			col.b = textureLod(screen_tex, SCREEN_UV - d, 0.0).b;
			// only where the split changes the picture (the screen copy is stored with less precision than the frame)
			vec3 dc = abs(col - here);
			a = alpha_mul * smoothstep(0.004, 0.03, max(dc.r, dc.b));
		}
		ALBEDO = col;
		ALPHA = clamp(style == 3 ? a : alpha_mul, 0.0, 1.0);
	}
}
