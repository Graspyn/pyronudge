// Toon puffs (layers/fx_puff.gd): shared by the body and its outline. Per puff (MultiMesh custom data):
// r = noise seed, g = dissolve (0 whole, 1 gone), b = heat (1 = hot colour), a = white flash.
uniform sampler2D noise_tex : filter_linear_mipmap, repeat_enable;
uniform float lumps = 0.08;        // noise bumps on the surface (object space, the puff is 1 across)
uniform float lump_scale = 1.4;
uniform float fx_time = 0.0;
uniform float flow = 0.3;          // the bumps roll upwards: a boiling surface
varying vec4 puff;
varying vec3 lp;

float puff_noise(vec3 p, float lod) {
	float a = textureLod(noise_tex, p.xy, lod).r + textureLod(noise_tex, p.yz + 0.37, lod).r + textureLod(noise_tex, p.zx + 0.71, lod).r;
	return clamp((a / 3.0 - 0.5) * 1.5 + 0.5, 0.0, 1.0);
}

vec3 puff_vertex(vec3 v, vec3 n, vec4 custom, out vec3 q) {
	q = v * lump_scale + vec3(custom.r, custom.r * 1.7, custom.r * 0.6) + vec3(0.0, -fx_time * flow, 0.0);
	return v + n * (puff_noise(q, 2.0) - 0.5) * 2.0 * lumps;
}

// true where the dissolve has eaten the surface; `edge` is how close to the eaten border (1 = on it)
bool puff_gone(vec3 q, float dissolve, out float edge) {
	float d = puff_noise(q * 1.9 + vec3(2.3, 0.4, 1.1), 1.0);
	edge = dissolve > 0.001 ? 1.0 - smoothstep(0.0, 0.07, d - dissolve) : 0.0;
	return d < dissolve;
}
