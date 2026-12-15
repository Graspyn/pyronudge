// Crescent slash (layers/fx_slash.gd, spec 92a): a cel-shaded arc of light. U 0 tail .. 1 head along the arc, V 0 outer
// (cutting) edge .. 1 inner edge. The head cuts in at `head` (the cutting edge leads), the tail erodes in at `tail` with
// noise; towards the tail the band thins to the cutting edge and fades a little (`tail_alpha`, a crisp tapering streak
// rather than a veil). Across the band: a white-hot core of width `core` on the cutting edge, `steps` - 1 flat tone steps of the element colour below it (palette ramp_lo .. ramp_hi), a thin line of
// deep colour framing the cutting edge (`rim`, so the white reads on a bright ground), the inner edge broken into
// streaks (`streaks`) and an optional dark line along it (`outline`). Vertex colour r = 1 on the cross band.
uniform sampler2D ramp_tex : source_color, filter_linear, repeat_disable;
uniform sampler2D streak_tex : hint_default_white, filter_linear_mipmap, repeat_enable;
uniform sampler2D noise_tex : hint_default_white, filter_linear_mipmap, repeat_enable;
uniform float head = 1.0;
uniform float tail = 0.0;
uniform float k = 0.0;
uniform float ramp_lo = 0.5;
uniform float ramp_hi = 1.0;
uniform float brightness = 1.0;
uniform float opacity = 1.0;
uniform float steps = 3.0;
uniform float core = 0.32;
uniform float rim = 0.08;
uniform float streaks = 0.5;
uniform float tail_alpha = 1.2;
uniform float glow = 1.2;
uniform float outline = 0.0;
uniform float erode_noise = 0.45;
uniform float cross_alpha = 0.0;
uniform float seed = 0.0;
varying float band;

void vertex() {
	band = COLOR.r;
}

void fragment() {
	float u = UV.x;
	float v = UV.y;
	float n = texture(noise_tex, vec2(u * 2.5 + seed, v * 0.6 + seed * 1.7)).r;
	float hw = max(fwidth(u) * 1.5, 0.006);
	float hc = head - v * 0.08;
	float a = 1.0 - smoothstep(hc - 0.015, hc + hw, u);
	float te = tail + (n - 0.5) * erode_noise * 0.4;
	a *= smoothstep(te, te + 0.03 + 0.07 * erode_noise, u);
	float g = clamp((u - tail) / max(head - tail, 0.001), 0.0, 1.0);
	// towards the tail the band thins to the cutting edge (a crisp tapering streak, not a veil) and fades a little
	float wf = mix(0.1, 1.0, pow(g, max(tail_alpha, 0.0) * 0.7));
	a *= mix(0.45, 1.0, pow(g, max(tail_alpha, 0.0) * 0.5));
	float s = texture(streak_tex, vec2(u * 1.6 - k * 0.5 + seed, v * 0.35 + seed * 0.3)).r;
	float cut = mix(1.0, clamp(s * 1.35, 0.15, 1.0), streaks) * wf;
	float vv = v / cut;
	float ea = max(fwidth(vv) * 1.5, 0.004);
	a *= 1.0 - smoothstep(0.82 - ea, 0.82 + ea, vv);
	a *= smoothstep(0.0, max(fwidth(v) * 1.5, 0.004), v);
	a *= mix(1.0, cross_alpha, band);
	float tone = clamp(1.0 - vv / 0.82, 0.0, 1.0) * mix(0.8, 1.0, g);
	float cw = max(fwidth(tone), 0.004);
	float is_core = smoothstep(1.0 - core - cw, 1.0 - core, tone) * step(0.001, core);
	float st = max(steps - 1.0, 1.0);
	float x = clamp(tone / max(1.0 - core, 0.001), 0.0, 0.9999) * st;
	float w = clamp(max(0.06, fwidth(x)), 0.0001, 0.5);
	float lvl = min(floor(x) + smoothstep(1.0 - w, 1.0, fract(x)), st - 1.0);
	float cv = mix(steps > 1.5 ? lvl / st : 0.6, 1.0, is_core);
	float rv = mix(ramp_lo, ramp_hi, cv);
	if (rim > 0.0) {
		float rm = 1.0 - smoothstep(rim * 0.55, rim * 0.55 + max(fwidth(v) * 1.5, 0.004), v);
		rv = mix(rv, max(ramp_lo - 0.08, 0.36), rm);
		is_core *= 1.0 - rm;
	}
	float line = 0.0;
	if (outline > 0.0) {
		line = smoothstep(0.82 - outline - ea, 0.82 - outline + ea, vv);
		rv = mix(rv, max(ramp_lo - 0.1, 0.36), line);
	}
	vec3 col = texture(ramp_tex, vec2(clamp(rv, 0.01, 0.99), 0.5)).rgb;
	ALBEDO = col * brightness * (1.0 + glow * is_core) * (1.0 - 0.45 * line);
	ALPHA = clamp(a * opacity, 0.0, 1.0);
}
