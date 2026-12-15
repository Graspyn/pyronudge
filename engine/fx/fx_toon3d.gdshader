shader_type spatial;
// Stylised 3D FX body: noise-displaced mesh, cel light bands from the effect ramp, hot rim,
// heat that patchily cools from fire to smoke, and a dissolve that burns away with a coloured edge.
render_mode unshaded, cull_back, depth_draw_opaque, shadows_disabled, fog_disabled;
#include "res://fx/fx_toon3d.gdshaderinc"
uniform sampler2D ramp_tex : filter_linear, repeat_disable;
uniform float heat = 1.0;          // 1 = fire, 0 = smoke
uniform float dissolve = 0.0;      // 0 = whole, 1 = gone
uniform float edge = 0.07;
uniform float facet = 0.0;   // 0 = soft puffy shading, 1 = faceted rock-like
uniform float rim = 0.7;
uniform float fire_lo = 0.43;
uniform float fire_hi = 0.95;
uniform float smoke_lo = 0.14;
uniform float smoke_hi = 0.33;
uniform vec3 smoke_dark = vec3(0.45, 0.41, 0.48);
uniform vec3 smoke_mid = vec3(0.68, 0.65, 0.69);
uniform vec3 smoke_light = vec3(0.92, 0.9, 0.88);
uniform float smoke_tint = 0.3;   // how much the element colours the smoke
uniform vec3 light_dir = vec3(-0.75, 0.55, -0.1);
varying vec3 lp;
varying vec3 wpos;

void vertex() {
	vec3 q;
	VERTEX = displaced(VERTEX, NORMAL, q);
	lp = q;
	wpos = (MODEL_MATRIX * vec4(VERTEX, 1.0)).xyz;
}

void fragment() {
	vec3 dn = -normalize(cross(dFdx(VERTEX), dFdy(VERTEX)));
	if (dot(dn, NORMAL) < 0.0) dn = -dn;   // lumpy faceted normal (view space)
	vec3 n = normalize(mix(NORMAL, dn, facet));
	vec3 L = normalize((VIEW_MATRIX * vec4(light_dir, 0.0)).xyz);
	float nl = dot(n, L) * 0.5 + 0.5;
	float band = nl > 0.72 ? 1.0 : (nl > 0.5 ? 0.6 : 0.15);
	float fr = 1.0 - clamp(dot(n, VIEW), 0.0, 1.0);
	float dnz = n3l(lp * 1.7 + vec3(3.1, 1.3, 0.7), noise_lod - 1.0);
	float h = clamp(heat + (dnz - 0.5) * 0.9 + (band - 0.5) * 0.25, 0.0, 1.0);
	bool fire = h > 0.5;
	float v = fire ? mix(fire_lo, fire_hi, band) : mix(smoke_lo, smoke_hi, band);
	if (fire && fr > 0.62) v = mix(v, fire_hi, rim);                 // hot rim on fire
	if (!fire && fr > 0.7) v = mix(v, smoke_hi + 0.02, rim * 0.6);   // light rim on smoke
	float d = dnz + (1.0 - band) * 0.12;                              // shadow side burns first
	if (d < dissolve) discard;
	if (dissolve > 0.001 && d < dissolve + edge) v = fire ? fire_hi : smoke_lo * 0.5;
	vec3 col = texture(ramp_tex, vec2(clamp(v, 0.01, 0.99), 0.5)).rgb;
	if (!fire) {   // light toon smoke (cartoon style), lightly tinted by the element
		vec3 sc = band > 0.8 ? smoke_light : (band > 0.3 ? smoke_mid : smoke_dark);
		if (!fire && fr > 0.7) sc = mix(sc, smoke_light, rim * 0.6);
		vec3 tint = texture(ramp_tex, vec2(0.3, 0.5)).rgb;
		col = mix(sc, sc * tint * 1.6, smoke_tint) * mix(0.75, 1.0, smoke_lo / 0.33);
		if (dissolve > 0.001 && d < dissolve + edge) col = smoke_dark;
	}
	ALBEDO = col;
}
