shader_type spatial;
// Toon puffs (layers/fx_puff.gd): round smoke balls with 2 or 3 hard tone steps from a soft key light, a bright rim on
// the shadow side, an optional glossy highlight, a hot start and a white pop flash. Opaque: cheap on a phone.
render_mode unshaded, cull_back, depth_draw_opaque, shadows_disabled, fog_disabled;
#include "res://fx/fx_puff.gdshaderinc"
uniform vec3 c_light = vec3(1.0);
uniform vec3 c_mid = vec3(0.8);
uniform vec3 c_shadow = vec3(0.55);
uniform vec3 c_hot = vec3(1.0, 0.8, 0.3);
uniform float tones = 3.0;
uniform float band_hi = 0.6;
uniform float band_lo = 0.36;
uniform float band_noise = 0.08;   // lumpy borders between the tones
uniform float soft = 0.015;        // anti-aliased tone borders, not soft shading
uniform float rim = 0.5;
uniform float gloss = 0.0;
uniform float edge_dark = 0.55;    // colour of the dissolve border: shadow tone x this
uniform vec3 key_dir = vec3(-0.55, 0.75, 0.35);

void vertex() {
	vec3 q;
	VERTEX = puff_vertex(VERTEX, NORMAL, INSTANCE_CUSTOM, q);
	lp = q;
	puff = INSTANCE_CUSTOM;
}

void fragment() {
	float edge;
	if (puff_gone(lp, puff.g, edge)) discard;
	vec3 n = normalize(NORMAL);
	vec3 L = normalize((VIEW_MATRIX * vec4(key_dir, 0.0)).xyz);
	float nl = dot(n, L) * 0.5 + 0.5 + (puff_noise(lp * 0.7, 3.0) - 0.5) * band_noise;
	float hi = smoothstep(band_hi - soft, band_hi + soft, nl);
	float lo = smoothstep(band_lo - soft, band_lo + soft, nl);
	vec3 col = tones < 2.5 ? mix(c_shadow, c_light, hi) : mix(mix(c_shadow, c_mid, lo), c_light, hi);
	float fr = 1.0 - clamp(dot(n, VIEW), 0.0, 1.0);
	col = mix(col, mix(c_mid, c_light, 0.6), rim * smoothstep(0.58, 0.64, fr) * (1.0 - hi));
	if (gloss > 0.0) {
		float sp = pow(max(dot(reflect(-L, n), VIEW), 0.0), 18.0);
		col = mix(col, vec3(1.0), gloss * smoothstep(0.55, 0.6, sp));
	}
	if (puff.b > 0.0) col = mix(col, mix(c_hot, vec3(1.0, 0.98, 0.9), hi * 0.7), puff.b);
	col = mix(col, vec3(1.0), puff.a);
	col = mix(col, c_shadow * edge_dark, edge);
	ALBEDO = col;
}
