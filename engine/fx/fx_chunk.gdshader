shader_type spatial;
// Toon chunks (layers/fx_debris.gd with `toon`): flat facets in 3 hard tones from a soft warm key light, the shadow
// tone pushed towards a cool violet, a bright rim and an optional shiny highlight (coins, gems). Per chunk colour in the
// MultiMesh custom data (rgb; a = white flash). Opaque.
render_mode unshaded, cull_back, depth_draw_opaque, shadows_disabled, fog_disabled;
uniform vec3 key_dir = vec3(-0.45, 1.0, 0.35);
uniform float shine = 0.0;
uniform float rim = 0.45;
uniform vec3 shadow_tint = vec3(0.55, 0.5, 0.75);
varying vec4 chunk;

void vertex() {
	chunk = INSTANCE_CUSTOM;
}

void fragment() {
	vec3 n = normalize(NORMAL);
	vec3 L = normalize((VIEW_MATRIX * vec4(key_dir, 0.0)).xyz);
	float nl = dot(n, L) * 0.5 + 0.5;
	vec3 c = chunk.rgb;
	vec3 lit = min(c * 1.18 + vec3(0.07, 0.06, 0.03), vec3(1.0));
	vec3 dark = c * shadow_tint * 0.95;
	vec3 col = nl > 0.7 ? lit : (nl > 0.45 ? c * 0.9 : dark);
	float fr = 1.0 - clamp(dot(n, VIEW), 0.0, 1.0);
	if (nl <= 0.45) col = mix(col, c, rim * step(0.6, fr));
	if (shine > 0.0) {
		float sp = pow(max(dot(reflect(-L, n), VIEW), 0.0), 12.0);
		col = mix(col, vec3(1.0, 0.98, 0.9), shine * step(0.5, sp));
	}
	col = mix(col, vec3(1.0), chunk.a);
	ALBEDO = col;
}
