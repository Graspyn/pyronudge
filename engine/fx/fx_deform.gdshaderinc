// Deformers (docs/any-shape-any-motion.md, step 2): a stack of up to 6 shape changes run on the vertices of a mesh,
// sweep or instances layer, set every frame by fx/fx_deform.gd. Only the `_def` variants of the material shaders
// include this (FX_DEFORM), so meshes without deformers compile and draw exactly as before.
// Per deformer i: def_a = (type, amount, range start, range end along the axis, in mesh units),
// def_b = (freq, speed, axis 0 x / 1 y / 2 z, extra), def_c = (direction or origin xyz, extra).
// Types: 1 bend, 2 twist, 3 taper, 4 wave, 5 noise, 6 squash, 7 inflate, 8 melt, 9 shatter, 10 follow a curve.
// They work on the mesh times def_scale (the layer's size), so ranges and amounts are in the shown shape's units.
uniform int def_n = 0;
// the layer's own scale of the mesh (its size): deformers work in proportions of the shown shape, not of the unit mesh
uniform vec3 def_scale = vec3(1.0);
uniform vec4 def_a[6];
uniform vec4 def_b[6];
uniform vec4 def_c[6];
// the curve of a "curve" deformer in mesh space: points, tangents, normals (crv_count of them, at most 33)
uniform int crv_count = 0;
uniform vec4 crv_p[33];
uniform vec4 crv_t[33];
uniform vec4 crv_n[33];

// the deformer's axis becomes .y (a swap, its own inverse)
vec3 fx_ax(vec3 v, float ax) {
	return ax < 0.5 ? v.yxz : (ax > 1.5 ? v.xzy : v);
}

float fx_hash3(vec3 p) {
	p = fract(p * 0.3183099 + 0.1);
	p *= 17.0;
	return fract(p.x * p.y * p.z * (p.x + p.y + p.z));
}

float fx_vnoise(vec3 x) {
	vec3 i = floor(x);
	vec3 f = fract(x);
	f = f * f * (3.0 - 2.0 * f);
	return mix(mix(mix(fx_hash3(i), fx_hash3(i + vec3(1.0, 0.0, 0.0)), f.x),
			mix(fx_hash3(i + vec3(0.0, 1.0, 0.0)), fx_hash3(i + vec3(1.0, 1.0, 0.0)), f.x), f.y),
		mix(mix(fx_hash3(i + vec3(0.0, 0.0, 1.0)), fx_hash3(i + vec3(1.0, 0.0, 1.0)), f.x),
			mix(fx_hash3(i + vec3(0.0, 1.0, 1.0)), fx_hash3(i + vec3(1.0, 1.0, 1.0)), f.x), f.y), f.z);
}

vec3 fx_rot(vec3 v, vec3 axis, float ang) {
	float c = cos(ang);
	float s = sin(ang);
	return v * c + cross(axis, v) * s + axis * dot(axis, v) * (1.0 - c);
}

void fx_deform(inout vec3 v, inout vec3 n, vec4 cell, float t) {
	vec3 sc = max(abs(def_scale), vec3(0.0001));
	v *= sc;
	n = normalize(n / sc);
	cell.xyz *= sc;
	for (int i = 0; i < 6; i++) {
		if (i >= def_n) {
			break;
		}
		vec4 a = def_a[i];
		vec4 b = def_b[i];
		vec4 c = def_c[i];
		int type = int(a.x + 0.5);
		if (type == 9) {
			// shatter: each cell of the fractured mesh flies from `origin` (c.xyz), falls, tumbles and rests on the range start
			float dt = a.y;
			if (dt > 0.0 && cell.w > 0.0) {
				vec3 ctr = cell.xyz;
				float rnd = cell.w;
				vec3 dir = ctr - c.xyz;
				dir = length(dir) > 0.0001 ? normalize(dir) : vec3(0.0, 1.0, 0.0);
				vec3 vel = dir * b.x * (0.6 + 0.8 * rnd) + vec3(0.0, b.x * 0.45, 0.0);
				vec3 to = ctr + vel * dt + vec3(0.0, -0.5 * c.w * dt * dt, 0.0);
				float rest = a.z + 0.02;
				float spin = radians(b.w) * dt * (0.5 + rnd);
				if (to.y < rest) {
					to.y = rest;
					spin *= 0.6;
				}
				vec3 axis = normalize(vec3(rnd - 0.5, 0.7, fract(rnd * 7.31) - 0.5));
				float shrink = 1.0 - clamp((dt - b.y) / 0.6, 0.0, 1.0) * step(0.0, b.y);
				v = to + fx_rot(v - ctr, axis, spin) * shrink;
				n = fx_rot(n, axis, spin);
			}
			continue;
		}
		vec3 p = fx_ax(v, b.z);
		vec3 q = fx_ax(n, b.z);
		float L = max(a.w - a.z, 0.0001);
		float h = clamp((p.y - a.z) / L, 0.0, 1.0);
		if (type == 1) {
			// bend: a.y degrees over the range, towards c.xyz; beyond the range it goes on straight
			float th = radians(a.y);
			if (abs(th) > 0.0001) {
				vec3 dd = fx_ax(c.xyz, b.z);
				vec2 d = length(dd.xz) > 0.0001 ? normalize(dd.xz) : vec2(1.0, 0.0);
				vec2 s = vec2(-d.y, d.x);
				float u = dot(p.xz, d);
				float w = dot(p.xz, s);
				float yr = clamp(p.y - a.z, 0.0, L);
				float e = p.y - a.z - yr;
				float R = L / th;
				float ph = th * yr / L;
				float cu = cos(ph);
				float su = sin(ph);
				float over = max(e, 0.0);
				float u2 = R - (R - u) * cu + over * su;
				float y2 = a.z + (R - u) * su + over * cu + min(e, 0.0);
				p = vec3(d.x * u2 + s.x * w, y2, d.y * u2 + s.y * w);
				float qu = dot(q.xz, d);
				float qw = dot(q.xz, s);
				float qu2 = qu * cu + q.y * su;
				float qy2 = -qu * su + q.y * cu;
				q = vec3(d.x * qu2 + s.x * qw, qy2, d.y * qu2 + s.y * qw);
			}
		} else if (type == 2) {
			// twist: a.y degrees over the range, plus b.y degrees per second
			float ang = radians(a.y) * h + radians(b.y) * t;
			float cs = cos(ang);
			float sn = sin(ang);
			p.xz = vec2(p.x * cs - p.z * sn, p.x * sn + p.z * cs);
			q.xz = vec2(q.x * cs - q.z * sn, q.x * sn + q.z * cs);
		} else if (type == 3) {
			// taper: the cross-section scales from 1 at the range start to a.y at its end
			p.xz *= mix(1.0, a.y, h);
		} else if (type == 4) {
			// wave: a.y units along c.xyz, b.x waves over the range running at b.y per second; b.w of it at the start
			vec3 dd = fx_ax(c.xyz, b.z);
			dd = length(dd) > 0.0001 ? normalize(dd) : vec3(1.0, 0.0, 0.0);
			p += dd * a.y * sin(TAU * (b.x * h - b.y * t)) * mix(b.w, 1.0, h);
		} else if (type == 5) {
			// noise: along the normal, a.y units, b.x bumps per unit, changing at b.y per second
			float nz = fx_vnoise(v * b.x + vec3(0.0, t * b.y, t * b.y * 0.7)) - 0.5;
			p += q * a.y * 2.0 * nz * mix(b.w, 1.0, h);
		} else if (type == 6) {
			// squash and stretch: a.y along the axis from the range start, the cross-section keeps the volume
			float st = max(a.y, 0.01);
			p.y = a.z + (p.y - a.z) * st;
			p.xz *= inversesqrt(st);
		} else if (type == 7) {
			// inflate: a.y units along the normal; with b.x > 0 as bulges running along the axis at b.y per second
			float f = b.x > 0.0 ? max(sin(TAU * (b.x * h - b.y * t)), 0.0) : 1.0;
			p += q * a.y * f;
		} else if (type == 8) {
			// melt: 0 .. 1, the shape slumps towards the range start and spreads (b.w) at the bottom, in uneven drips
			float m = clamp(a.y, 0.0, 1.0);
			float nz = fx_vnoise(vec3(p.x * b.x, 0.0, p.z * b.x) + vec3(3.1, 0.0, 1.7));
			float drop = m * (p.y - a.z) * (0.7 + 0.6 * nz);
			p.y = max(p.y - drop, a.z);
			p.xz *= 1.0 + m * b.w * (1.0 - clamp((p.y - a.z) / L, 0.0, 1.0));
			q = normalize(mix(q, vec3(0.0, 1.0, 0.0), m * 0.5));
		} else if (type == 10 && crv_count > 1) {
			// follow a curve: the axis runs along the curve, the cross-section stays round it
			float f = h * float(crv_count - 1);
			int i0 = min(int(floor(f)), crv_count - 2);
			float x = f - float(i0);
			vec3 P = mix(crv_p[i0].xyz, crv_p[i0 + 1].xyz, x);
			vec3 T = normalize(mix(crv_t[i0].xyz, crv_t[i0 + 1].xyz, x));
			vec3 N = normalize(mix(crv_n[i0].xyz, crv_n[i0 + 1].xyz, x));
			vec3 B = cross(T, N);
			v = P + N * p.x + B * p.z;
			n = N * q.x + T * q.y + B * q.z;
			continue;
		}
		v = fx_ax(p, b.z);
		n = fx_ax(q, b.z);
	}
	v /= sc;
	n = normalize(n * sc);
}
