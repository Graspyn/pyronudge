// GPU path of the sparks layer (spec 92d, `gpu`): the same pieces as the CPU path (fx_sparks.gd), simulated on the GPU.
// Every piece's start (position, velocity, delay, life, heat, size, spin, phase, shape cell) comes from the data texture
// the layer fills from its own random numbers, so the pieces are the ones the CPU path would make, and the motion is
// the CPU path's step for step: fixed 1/120 s steps of gravity, force fields, exponential drag and the floor bounce.
// The layer moves time on with request_particles_process in whole steps, so a held frame is the same picture every time.
// What the draw pass gets: the transform (position x the effect's scale; the basis holds the streak's width on X and
// its length on Y, which the node's Z-billboard-Y-to-velocity alignment turns to the camera; FACE pieces hold their
// spin about Z for the billboard alignment), COLOR = (ramp value, 1, 1, alpha) and CUSTOM.x = the shape cell, as the
// CPU path writes them into its MultiMesh.
shader_type particles;
render_mode disable_velocity, disable_force;

// `parts`: four rows per piece, `cols` pieces a band (piece i: column i % cols, rows 4 * (i / cols) + 0..3):
// 0 p.xyz delay, 1 v.xyz life, 2 heat size rot rs, 3 phase cell
uniform sampler2D parts : filter_nearest, repeat_disable;
uniform int cols = 1;
uniform float sc = 1.0;
uniform float gravity = 9.0;
uniform float drag = 1.5;
uniform float bounce = 0.0;
uniform float friction = 0.0;
uniform float floor_y = 0.0;
uniform float size = 0.07;
uniform float shrink = 0.6;
uniform float stretch = 5.0;
uniform float streak = 1.0;  // 1 STREAK, 0 FACE
uniform float spin_speed = 6.0;
uniform float spiral = 0.0;
uniform float spiral_radius = 0.0;
uniform float n_cells = 1.0;
uniform float cell_rate = 0.0;
uniform float attract = 0.0;
uniform vec3 attract_point = vec3(0.0, 1.0, 0.0);
uniform float attract_radius = 0.0;
uniform float vortex = 0.0;
uniform vec3 vortex_center = vec3(0.0);
uniform float vortex_pull = 0.0;
uniform float turbulence = 0.0;
uniform float turbulence_scale = 1.0;
uniform float turbulence_speed = 0.5;
// one fixed step, the CPU path's
const float STEP = 1.0 / 120.0;

vec4 row(uint index, int r) {
	int i = int(index);
	return texelFetch(parts, ivec2(i % cols, 4 * (i / cols) + r), 0);
}

vec3 curl(vec3 p, float t) {
	float f = 6.28318530718 / max(turbulence_scale, 0.01);
	float x = p.x * f; float y = p.y * f; float z = p.z * f;
	float w = t * turbulence_speed * 6.28318530718;
	float p1 = 1.7 + w; float p2 = 4.1 - w * 0.7; float p3 = 2.9 + w * 0.8;
	float p4 = 0.3 - w; float p5 = 5.3 + w * 0.6; float p6 = 3.7 - w * 0.9;
	float da3_dy = -sin(x + p5) * sin(1.1 * y + p6) * 1.1;
	float da2_dz = cos(z + p3) * cos(0.9 * x + p4);
	float da1_dz = -sin(y + p1) * sin(0.8 * z + p2) * 0.8;
	float da3_dx = cos(x + p5) * cos(1.1 * y + p6);
	float da2_dx = -sin(z + p3) * sin(0.9 * x + p4) * 0.9;
	float da1_dy = cos(y + p1) * cos(0.8 * z + p2);
	return vec3(da3_dy - da2_dz, da1_dz - da3_dx, da2_dx - da1_dy);
}

vec3 forces(vec3 p, float t) {
	vec3 a = vec3(0.0);
	if (attract != 0.0) {
		vec3 d = attract_point - p;
		float dist = length(d);
		if (dist > 0.001) {
			float k = attract_radius <= 0.0 ? 1.0 : clamp(1.0 - dist / attract_radius, 0.0, 1.0);
			a += d / dist * attract * k;
		}
	}
	if (vortex != 0.0 || vortex_pull != 0.0) {
		vec3 r = p - vortex_center;
		r.y = 0.0;
		float dist = length(r);
		if (dist > 0.001) {
			float near = min(1.0, dist / 0.15);
			a += (cross(vec3(0.0, 1.0, 0.0), r) / dist * vortex - r / dist * vortex_pull) * near;
		}
	}
	if (turbulence != 0.0) {
		a += curl(p, t) * turbulence;
	}
	return a;
}

void start() {
	vec4 r0 = row(INDEX, 0);
	vec4 r1 = row(INDEX, 1);
	USERDATA1 = vec4(r0.xyz, 0.0);  // position (layer space, before the scale), time stepped so far
	USERDATA2 = vec4(r1.xyz, 0.0);  // velocity
	TRANSFORM = mat4(vec4(0.0), vec4(0.0), vec4(0.0), vec4(r0.xyz * sc, 1.0));
	VELOCITY = vec3(0.0);
	COLOR = vec4(1.0, 1.0, 1.0, 0.0);
	CUSTOM = vec4(row(INDEX, 3).y, 0.0, 0.0, 0.0);
}

void process() {
	vec4 r0 = row(INDEX, 0);
	vec4 r1 = row(INDEX, 1);
	vec4 r2 = row(INDEX, 2);
	vec4 r3 = row(INDEX, 3);
	float delay = r0.w;
	float L = r1.w;
	vec3 p = USERDATA1.xyz;
	vec3 v = USERDATA2.xyz;
	float t = USERDATA1.w;
	// whole steps only: request_particles_process may hand a last sliver, which the CPU path never steps
	int n = int(floor((DELTA + 0.25 * STEP) / STEP));
	bool fields = attract != 0.0 || vortex != 0.0 || vortex_pull != 0.0 || turbulence != 0.0;
	for (int i = 0; i < 16; i++) {
		if (i >= n) {
			break;
		}
		t += STEP;
		if (t < delay) {
			continue;
		}
		v.y -= gravity * STEP;
		if (fields) {
			v += forces(p, t) * STEP;
		}
		v *= exp(-drag * STEP);
		vec3 np = p + v * STEP;
		float fy = floor_y + 0.03;
		if (bounce > 0.0 && np.y < fy && v.y < 0.0) {
			np.y = fy;
			v.y = -v.y * bounce;
			v.x *= 0.7;
			v.z *= 0.7;
			if (friction > 0.0) {
				v.x *= max(0.0, 1.0 - friction);
				v.z *= max(0.0, 1.0 - friction);
				if (abs(v.y) < 0.9) {
					v.y = 0.0;
				}
			}
		}
		p = np;
	}
	USERDATA1 = vec4(p, t);
	USERDATA2 = vec4(v, 0.0);
	float lt = t - delay;
	if (lt < 0.0 || lt > L) {
		TRANSFORM = mat4(vec4(0.0), vec4(0.0), vec4(0.0), vec4(p * sc, 1.0));
		COLOR = vec4(1.0, 1.0, 1.0, 0.0);
		VELOCITY = vec3(0.0, 1.0, 0.0);
	} else {
		float k = lt / L;
		vec3 pos = p;
		vec3 vel = v;
		if (spiral != 0.0) {
			float a = r3.x + spiral * lt;
			float rad = spiral_radius * (1.0 - 0.5 * k);
			pos += vec3(cos(a), 0.0, sin(a)) * rad;
			vel += vec3(-sin(a), 0.0, cos(a)) * spiral * rad;
		}
		float sz = size * r2.y * sc * (1.0 - shrink * k);
		mat3 b;
		if (streak > 0.5) {
			float len = sz * (1.0 + stretch * length(vel) * 0.1);
			b = mat3(vec3(sz, 0.0, 0.0), vec3(0.0, len, 0.0), vec3(0.0, 0.0, 1.0));
		} else {
			float rot = r2.z + spin_speed * r2.w * lt;
			float c = cos(rot);
			float s = sin(rot);
			b = mat3(vec3(c, s, 0.0) * sz, vec3(-s, c, 0.0) * sz, vec3(0.0, 0.0, 1.0));
		}
		TRANSFORM = mat4(vec4(b[0], 0.0), vec4(b[1], 0.0), vec4(b[2], 0.0), vec4(pos * sc, 1.0));
		VELOCITY = length(vel) > 0.05 ? vel : vec3(0.0, 1.0, 0.0);
		COLOR = vec4(r2.x * (1.0 - 0.3 * k), 1.0, 1.0, clamp((1.0 - k * k) * min(1.0, lt * 30.0), 0.0, 1.0));
		if (n_cells > 1.5) {
			CUSTOM.x = mod(r3.y + floor(lt * cell_rate), n_cells);
		}
	}
}
