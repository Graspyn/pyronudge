shader_type spatial;
// Blobs layer (fx/layers/fx_blobs.gd, docs/any-shape-any-motion.md): metaballs drawn by marching rays through a box
// round them. Up to 16 spheres (world space, radius in w) melt together with a smooth minimum of `merge` metres,
// bumped by noise; the surface writes its own depth, so characters and other geometry hide it and are hidden by it.
// Lit by the stage (unlit = 1 draws the colour as it is). Colour from the palette ramp: the top of the surface at
// ramp_hi, the underside at ramp_lo, a rim at rim_value.
render_mode blend_mix, depth_draw_always, cull_front, fog_disabled;

uniform vec4 blobs[16];
uniform int blob_count = 0;
uniform vec3 box_min = vec3(-1.0);
uniform vec3 box_max = vec3(1.0);
uniform float merge = 0.3;
uniform float bumps = 0.0;
uniform float bump_scale = 4.0;
uniform float flow = 0.5;
uniform float fx_time = 0.0;
uniform sampler2D ramp_tex : source_color, filter_linear, repeat_disable;
uniform float ramp_lo = 0.2;
uniform float ramp_hi = 0.8;
uniform float brightness = 1.0;
uniform float alpha_mul = 1.0;
uniform float unlit = 0.0;
uniform float roughness_v = 0.3;
uniform float specular_v = 0.6;
uniform float rim = 0.3;
uniform float rim_value = 0.9;
uniform float fill = 0.25;
uniform float clarity = 0.0;  // 0 opaque .. 1 see-through in the middle (water, jelly)

float b_hash(vec3 p) {
	p = fract(p * 0.3183099 + 0.1);
	p *= 17.0;
	return fract(p.x * p.y * p.z * (p.x + p.y + p.z));
}

float b_noise(vec3 x) {
	vec3 i = floor(x);
	vec3 f = fract(x);
	f = f * f * (3.0 - 2.0 * f);
	return mix(mix(mix(b_hash(i), b_hash(i + vec3(1.0, 0.0, 0.0)), f.x),
			mix(b_hash(i + vec3(0.0, 1.0, 0.0)), b_hash(i + vec3(1.0, 1.0, 0.0)), f.x), f.y),
		mix(mix(b_hash(i + vec3(0.0, 0.0, 1.0)), b_hash(i + vec3(1.0, 0.0, 1.0)), f.x),
			mix(b_hash(i + vec3(0.0, 1.0, 1.0)), b_hash(i + vec3(1.0, 1.0, 1.0)), f.x), f.y), f.z);
}

float smin(float a, float b, float k) {
	if (k <= 0.0) {
		return min(a, b);
	}
	float h = max(k - abs(a - b), 0.0) / k;
	return min(a, b) - h * h * k * 0.25;
}

float sdf(vec3 p) {
	float d = 1e5;
	for (int i = 0; i < 16; i++) {
		if (i >= blob_count) {
			break;
		}
		vec4 b = blobs[i];
		if (b.w <= 0.0) {
			continue;
		}
		d = smin(d, length(p - b.xyz) - b.w, merge);
	}
	if (bumps > 0.0) {
		d += (b_noise(p * bump_scale + vec3(0.0, -fx_time * flow, fx_time * flow * 0.6)) - 0.5) * 2.0 * bumps;
	}
	return d;
}

vec3 sdf_normal(vec3 p) {
	const vec2 e = vec2(0.004, -0.004);
	return normalize(e.xyy * sdf(p + e.xyy) + e.yyx * sdf(p + e.yyx) + e.yxy * sdf(p + e.yxy) + e.xxx * sdf(p + e.xxx));
}

vec2 box_hit(vec3 ro, vec3 rd) {
	vec3 inv = 1.0 / (rd + vec3(1e-6));
	vec3 t0 = (box_min - ro) * inv;
	vec3 t1 = (box_max - ro) * inv;
	vec3 lo = min(t0, t1);
	vec3 hi = max(t0, t1);
	return vec2(max(max(lo.x, lo.y), lo.z), min(min(hi.x, hi.y), hi.z));
}

void fragment() {
	bool ortho = PROJECTION_MATRIX[3][3] > 0.5;
	vec3 ro_v = ortho ? vec3(VERTEX.xy, 0.0) : vec3(0.0);
	vec3 rd_v = ortho ? vec3(0.0, 0.0, -1.0) : normalize(VERTEX);
	vec3 ro = (INV_VIEW_MATRIX * vec4(ro_v, 1.0)).xyz;
	vec3 rd = normalize((INV_VIEW_MATRIX * vec4(rd_v, 0.0)).xyz);
	vec2 tb = box_hit(ro, rd);
	float t = max(tb.x, 0.0);
	float tmax = tb.y;
	bool hit = false;
	vec3 p = ro;
	for (int i = 0; i < 72; i++) {
		p = ro + rd * t;
		float d = sdf(p);
		if (d < 0.002 * max(t, 1.0)) {
			hit = true;
			break;
		}
		t += max(d * 0.8, 0.004);
		if (t > tmax) {
			break;
		}
	}
	if (!hit) {
		discard;
	}
	vec3 n = sdf_normal(p);
	vec4 clip = PROJECTION_MATRIX * VIEW_MATRIX * vec4(p, 1.0);
	float z = clip.z / clip.w;
#if CURRENT_RENDERER == RENDERER_COMPATIBILITY
	DEPTH = z * 0.5 + 0.5;
#else
	DEPTH = z;
#endif
	vec3 nv = normalize((VIEW_MATRIX * vec4(n, 0.0)).xyz);
	NORMAL = nv;
	float v = clamp(0.5 + 0.5 * n.y, 0.0, 1.0);
	vec3 col = texture(ramp_tex, vec2(clamp(mix(ramp_lo, ramp_hi, v), 0.01, 0.99), 0.5)).rgb * brightness;
	float fr = pow(1.0 - clamp(dot(nv, -normalize((VIEW_MATRIX * vec4(rd, 0.0)).xyz)), 0.0, 1.0), 3.0);
	vec3 rc = texture(ramp_tex, vec2(clamp(rim_value, 0.01, 0.99), 0.5)).rgb * brightness;
	ALBEDO = col * (1.0 - unlit);
	ROUGHNESS = roughness_v;
	SPECULAR = specular_v;
	EMISSION = col * (fill + unlit) + rc * fr * rim;
	ALPHA = clamp(alpha_mul * mix(1.0, mix(0.35, 1.0, fr), clarity), 0.0, 1.0);
}
