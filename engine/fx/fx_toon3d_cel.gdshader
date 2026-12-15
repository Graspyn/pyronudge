shader_type spatial;
// Stylised 3D FX body with cel shading (spec 92a; blob3d with `cel`): fx_toon3d.gdshader plus hard tone steps from the
// light and the patchy heat, a white-hot core where the heat is highest, a rim light and an outline line. A copy, so
// blobs without cel keep fx_toon3d.gdshader exactly as it was.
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
// cel shading (spec 92a; fx_material.gd group `cel`): cel_steps 0 = the three fixed bands as before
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
	float glow = 1.0;
	float cel_core_m = 0.0;
	float cel_rim_m = 0.0;
	float cel_line = 0.0;
	float hnz = 0.0;
	if (cel_steps > 0.5) {
		hnz = n3l(lp * 0.8 + vec3(1.7, 4.2, 2.3), noise_lod - 1.0);   // broad heat patches, not speckles
		// cel: hard tone steps from the light and the patchy heat together (hot patches stay bright on the shaded
		// side, cooled ones darken on the lit side), the white-hot core where the heat is highest (a patch that
		// shrinks as the body cools, not a dot in each blob's middle)
		float cnl = dot(n, normalize((VIEW_MATRIX * vec4(cel_light, 0.0)).xyz)) * 0.5 + 0.5;
		float hn = clamp((heat + (hnz - 0.5) * 0.8 - 0.5) * 2.0, 0.0, 1.0);
		float x = clamp(mix(cnl, hn, 0.55), 0.0, 0.9999) * cel_steps;
		float w = clamp(max(cel_soft * cel_steps, fwidth(x)), 0.0001, 0.5);
		float lvl = min(floor(x) + smoothstep(1.0 - w, 1.0, fract(x)), cel_steps - 1.0);
		band = cel_steps > 1.5 ? lvl / (cel_steps - 1.0) : 1.0;
		if (cel_core > 0.0) { float ct = hn * mix(0.85, 1.0, cnl); cel_core_m = smoothstep(1.0 - cel_core, 1.0 - cel_core + max(cel_soft, fwidth(ct)), ct); }
		if (cel_rim > 0.0) { cel_rim_m = smoothstep(1.0 - cel_rim, 1.0 - cel_rim * 0.4, fr) * smoothstep(0.3, 0.6, cnl); }
		if (cel_outline > 0.0) { cel_line = smoothstep(1.0 - cel_outline, 1.0 - cel_outline + max(0.02, fwidth(fr)), fr); }
	}
	float dnz = n3l(lp * 1.7 + vec3(3.1, 1.3, 0.7), noise_lod - 1.0);
	float h = clamp(heat + (dnz - 0.5) * 0.9 + (band - 0.5) * 0.25, 0.0, 1.0);
	if (cel_steps > 0.5) h = clamp(heat + (hnz - 0.5) * 0.9 + (band - 0.5) * 0.25, 0.0, 1.0);
	bool fire = h > 0.5;
	float v = fire ? mix(fire_lo, fire_hi, band) : mix(smoke_lo, smoke_hi, band);
	if (cel_steps > 0.5) {
		v = mix(v, cel_rim_value, cel_rim_m);
		v = mix(v, 0.995, cel_core_m * (fire ? 1.0 : 0.0));
		v = mix(v, cel_outline_value, cel_line);
		glow = (1.0 + cel_core_m * cel_core_glow * (fire ? 1.0 : 0.0) + cel_rim_m * cel_rim_glow) * (1.0 - 0.35 * cel_line);
	} else if (fire && fr > 0.62) v = mix(v, fire_hi, rim);          // hot rim on fire
	if (!fire && fr > 0.7 && cel_steps < 0.5) v = mix(v, smoke_hi + 0.02, rim * 0.6);   // light rim on smoke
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
	ALBEDO = col * glow;
}
