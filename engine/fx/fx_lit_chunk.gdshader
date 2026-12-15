// Lit debris chunks (spec 92b): the debris layer's `chunk` kinds (rock, ice, bone, metal). Opaque, lit by the key light
// and the effect's light layers, with detail laid on in the chunk's own space (triplanar noise), so a chunk keeps its
// pattern while it tumbles. Each chunk varies its tone a little (from its instance number). `heat` > 0: glowing veins
// that the layer cools over its life (molten rock thrown out of a crater). `rim`: a fresnel glow at grazing angles
// (ice catching light at its edges). `pick_variant`: the mesh holds four variants (UV2.x) and each instance shows the one
// in its custom data (red), the others collapse to a point: every chunk of a layer in one draw.
shader_type spatial;
render_mode blend_mix, cull_back, depth_draw_opaque;

uniform sampler2D noise_tex : filter_linear_mipmap, repeat_enable;
uniform vec3 base_color : source_color = vec3(0.3);
uniform vec3 hot_color : source_color = vec3(1.0, 0.5, 0.1);
uniform vec3 rim_color : source_color = vec3(0.6, 0.8, 1.0);
uniform float rough = 0.85;
uniform float metal = 0.0;
uniform float spec = 0.4;
uniform float grain = 0.5;
uniform float bump = 0.5;
uniform float heat = 0.0;
uniform float rim = 0.0;
uniform bool pick_variant = false;

varying vec3 op;
varying vec3 on;
varying float rnd;

void vertex() {
	if (pick_variant && abs(UV2.x - INSTANCE_CUSTOM.r) > 0.5) {
		VERTEX = vec3(0.0);
	}
	op = VERTEX;
	on = NORMAL;
	rnd = fract(sin(float(INSTANCE_ID) * 12.9898 + 0.5) * 43758.5453);
}

float tri(vec3 p, vec3 n) {
	vec3 w = abs(n) + 0.001;
	w /= (w.x + w.y + w.z);
	return texture(noise_tex, p.yz).r * w.x + texture(noise_tex, p.xz).r * w.y + texture(noise_tex, p.xy).r * w.z;
}

void fragment() {
	float n1 = tri(op * 0.9 + rnd * 7.0, on);
	float n2 = tri(op * 3.1 + rnd * 3.0, on);
	vec3 col = base_color * (0.8 + 0.4 * rnd) * mix(1.0, 0.5 + n1, grain);
	ALBEDO = col * (0.85 + 0.3 * n2);
	vec3 tilt = (vec3(n2, n1, n2 * 0.5 + n1 * 0.5) - 0.5) * bump;
	NORMAL = normalize(NORMAL + tilt - dot(tilt, NORMAL) * NORMAL);
	ROUGHNESS = clamp(rough * (0.8 + 0.4 * n2), 0.02, 1.0);
	METALLIC = metal;
	SPECULAR = spec;
	vec3 em = vec3(0.0);
	if (heat > 0.0) {
		float vein = 1.0 - abs(n1 * 2.0 - 1.0);
		float g = smoothstep(0.9, 0.98, vein) * 1.6 + 0.08;
		em += hot_color * heat * g * (0.6 + 0.8 * rnd);
	}
	if (rim > 0.0) {
		float fr = pow(1.0 - clamp(dot(NORMAL, VIEW), 0.0, 1.0), 3.0);
		em += rim_color * rim * fr;
	}
	EMISSION = em;
}
