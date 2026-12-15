// Shared by the 3D toon FX shader and its outline pass: noise displacement of the mesh.
uniform sampler2D noise_tex : filter_linear_mipmap, repeat_enable;
uniform float displace = 0.22;
uniform float noise_scale = 0.6;
uniform vec3 noise_offset = vec3(0.0);
uniform float fx_time = 0.0;
uniform float flow = 0.25;      // noise scrolls upwards: boiling surface

uniform float noise_lod = 2.0;   // higher = smoother, rounder lumps

float n3l(vec3 p, float lod) {
	float a = textureLod(noise_tex, p.xy, lod).r + textureLod(noise_tex, p.yz + 0.37, lod).r + textureLod(noise_tex, p.zx + 0.71, lod).r;
	return clamp((a / 3.0 - 0.5) * 1.5 + 0.5, 0.0, 1.0);   // re-stretch contrast lost by averaging
}
float n3(vec3 p) { return n3l(p, noise_lod); }

vec3 displaced(vec3 v, vec3 n, out vec3 q) {
	q = v * noise_scale + noise_offset + vec3(0.0, -fx_time * flow, 0.0);
	float d = n3(q);
	return v + n * (d - 0.5) * 2.0 * displace;
}
