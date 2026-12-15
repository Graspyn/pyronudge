shader_type spatial;
// Cel-shaded faceted crystal: 3 hard light bands from the effect ramp, hot fresnel rim, dark outline-ish base.
render_mode unshaded, cull_back, shadows_disabled, fog_disabled;
uniform sampler2D ramp_tex : filter_linear, repeat_disable;
uniform float ramp_lo = 0.45;
uniform float ramp_hi = 0.95;
uniform float rim = 0.6;
uniform float glow = 0.0;     // 0..1 extra brightness (charge before shatter)
uniform vec3 light_dir = vec3(-0.5, 0.8, 0.4);
varying vec3 wn;
varying float h;
void vertex() {
	wn = normalize((MODEL_MATRIX * vec4(NORMAL, 0.0)).xyz);
	h = VERTEX.y;
}
void fragment() {
	float nl = dot(normalize(wn), normalize(light_dir));
	float band = nl > 0.55 ? 0.85 : (nl > 0.05 ? 0.45 : 0.0);
	float fr = pow(1.0 - clamp(dot(NORMAL, VIEW), 0.0, 1.0), 2.0);
	float v = mix(ramp_lo, ramp_hi, band) ;
	v = mix(v, ramp_hi, step(0.6, fr) * rim);
	v -= (1.0 - smoothstep(0.0, 0.4, h)) * 0.1;  // darker roots
	v = clamp(v + glow * 0.12, 0.01, 0.99);
	ALBEDO = texture(ramp_tex, vec2(v, 0.5)).rgb * (1.0 + glow * 0.15);
}
