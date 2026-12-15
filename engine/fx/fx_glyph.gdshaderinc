// Glyph circle (layers/fx_glyph.gd, spec 92a). The quad's UV centre is the circle's centre. The texture turns by `rot`,
// an optional inner ring by `inner_rot` at `inner_scale`; the circle shows from angle 0 up to `draw` (0..1 of a turn)
// with a hot front, and erodes by noise (`erode` 0..1) with a hot edge. `backing`: a dark disc of the deep colour.
uniform sampler2D main_tex : hint_default_black, filter_linear_mipmap, repeat_disable;
uniform sampler2D inner_tex : hint_default_black, filter_linear_mipmap, repeat_disable;
uniform sampler2D noise_tex : hint_default_white, filter_linear_mipmap, repeat_enable;
uniform sampler2D ramp_tex : source_color, filter_linear, repeat_disable;
uniform float inner_on = 0.0;
uniform float inner_scale = 0.6;
uniform float rot = 0.0;
uniform float inner_rot = 0.0;
uniform float draw = 1.0;
uniform float erode = 0.0;
uniform float erode_noise = 0.6;
uniform float ramp_lo = 0.45;
uniform float ramp_hi = 1.0;
uniform float brightness = 1.0;
uniform float opacity = 1.0;
uniform float glow = 0.8;
uniform float backing = 0.0;

vec2 turn(vec2 c, float a) {
	float co = cos(a), si = sin(a);
	return vec2(c.x * co - c.y * si, c.x * si + c.y * co);
}

void fragment() {
	vec2 c = UV - 0.5;
	float r = length(c) * 2.0;
	vec4 t = texture(main_tex, turn(c, rot) + 0.5);
	float val = t.r;
	float a = t.a * step(r, 1.0);
	if (inner_on > 0.5) {
		vec2 iu = turn(c, inner_rot) / max(inner_scale, 0.01) + 0.5;
		if (iu.x > 0.0 && iu.x < 1.0 && iu.y > 0.0 && iu.y < 1.0) {
			vec4 t2 = texture(inner_tex, iu);
			if (t2.a > a) { val = max(val, t2.r); }
			a = max(a, t2.a);
		}
	}
	float ang = fract(atan(c.y, c.x) / TAU + 0.75);
	float aw = max(fwidth(ang) * 1.5, 0.004);
	float shown = 1.0 - smoothstep(draw - aw, draw + aw, ang);
	float front = draw < 1.0 ? smoothstep(draw - 0.08, draw, ang) * shown : 0.0;
	float n = texture(noise_tex, UV * 2.2).r;
	float e = erode * (1.0 + 0.3) - 0.15;
	float keep = erode > 0.0 ? smoothstep(e, e + 0.06, mix(1.0 - r * 0.5, n, erode_noise)) : 1.0;
	float burn = erode > 0.0 ? (1.0 - smoothstep(e + 0.06, e + 0.12, mix(1.0 - r * 0.5, n, erode_noise))) * keep : 0.0;
	a *= shown * keep;
	float rv = mix(ramp_lo, ramp_hi, val);
	rv = mix(rv, 0.99, max(front, burn));
	vec3 col = texture(ramp_tex, vec2(clamp(rv, 0.01, 0.99), 0.5)).rgb * brightness
		* (1.0 + glow * (pow(val, 4.0) + front + burn));
	float ba = backing * (1.0 - smoothstep(0.86, 1.0, r)) * keep * smoothstep(0.0, 0.25, draw);
	vec3 dark = texture(ramp_tex, vec2(0.38, 0.5)).rgb * 0.35;
	float outa = a + ba * (1.0 - a);
	ALBEDO = outa > 0.0 ? (col * a + dark * ba * (1.0 - a)) / outa : col;
	ALPHA = clamp(outa * opacity, 0.0, 1.0);
}
