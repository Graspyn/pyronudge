extends RefCounted
## Tubes round a curve (docs/any-shape-any-motion.md, section 2): a profile (circle, blade, star, square, ribbon or a
## custom polygon) swept along a polyline with parallel-transported frames. Shared by the tendril and sweep layers.
## One ArrayMesh per layer, rebuilt each frame: (segments + 1) rings of (sides + 1) vertices per strand.

const PROFILES := ["circle", "blade", "star", "square", "ribbon", "poly"]


## The profile: [px, py, nx, ny] (sides + 1 entries each, the last one closes the seam), in units of the radius.
## blade: an ellipse `aspect` as thick as wide; star: `points` points, inner radius `inner`; ribbon: a flat strip (2
## sides); poly: `custom` [[x, y], ...] counter-clockwise.
static func profile(kind: String, sides: int, points := 5, inner := 0.5, aspect := 0.25, custom: Array = []) -> Array:
	var px := []
	var py := []
	var nx := []
	var ny := []
	match kind:
		"ribbon":
			for e in [[-1.0, 0.0], [1.0, 0.0]]:
				px.append(e[0])
				py.append(e[1])
				nx.append(0.0)
				ny.append(1.0)
		"poly", "star", "square":
			var ring := []
			if kind == "star":
				var m := maxi(points, 2) * 2
				for i in m:
					var a := TAU * float(i) / float(m)
					var r := 1.0 if i % 2 == 0 else inner
					ring.append(Vector2(cos(a) * r, sin(a) * r))
			elif kind == "square":
				for c in [Vector2(1, 1), Vector2(-1, 1), Vector2(-1, -1), Vector2(1, -1)]:
					ring.append(c * 0.7071)
			else:
				for c in custom:
					if c is Array and c.size() >= 2:
						ring.append(Vector2(float(c[0]), float(c[1])))
				if ring.size() < 3:
					ring = [Vector2(1, 0), Vector2(-0.5, 0.866), Vector2(-0.5, -0.866)]
			var m2 := ring.size()
			for i in m2 + 1:
				var p: Vector2 = ring[i % m2]
				var a: Vector2 = ring[(i - 1 + m2) % m2]
				var b: Vector2 = ring[(i + 1) % m2]
				var e := (b - a)
				var nrm := Vector2(e.y, -e.x).normalized() if e.length() > 0.0001 else p.normalized()
				px.append(p.x)
				py.append(p.y)
				nx.append(nrm.x)
				ny.append(nrm.y)
		_:
			var asp := aspect if kind == "blade" else 1.0
			for kk in sides + 1:
				var phi := TAU * float(kk) / float(sides)
				px.append(cos(phi))
				py.append(sin(phi) * asp)
				if kind == "blade":
					var nn := Vector2(cos(phi) * asp, sin(phi)).normalized()
					nx.append(nn.x)
					ny.append(nn.y)
				else:
					nx.append(cos(phi))
					ny.append(sin(phi))
	return [px, py, nx, ny]


## The triangles of `n` strands, each (segments + 1) rings of `ring` vertices; `caps` adds a fan at both ends (a centre
## vertex after the rings of each strand).
static func indices(n: int, segments: int, ring: int, caps := false) -> PackedInt32Array:
	var idx := PackedInt32Array()
	var per := (segments + 1) * ring + (2 if caps else 0)
	for t in n:
		var b := t * per
		for j in segments:
			for k in ring - 1:
				var a0 := b + j * ring + k
				var a1 := a0 + 1
				var c0 := a0 + ring
				var c1 := c0 + 1
				idx.append_array([a0, a1, c0, a1, c1, c0])  # Godot: clockwise = front, normals out
		if caps:
			var c_start := b + (segments + 1) * ring
			var c_end := c_start + 1
			for k in ring - 1:
				idx.append_array([c_start, b + k, b + k + 1])
				var e := b + segments * ring
				idx.append_array([c_end, e + k + 1, e + k])
	return idx


## Writes one strand's rings into the arrays from `vi` on and returns the next free index. `pts` the spine, `nrm0` the
## first normal (the frame is carried along by removing the tangent part, as the tendril did), `radii` and `vcoord` per
## ring, `prof` from profile(), `twist` per ring in radians (or empty), `sm` the effect's scale, `back` the colour of the
## back of the tube (vertex colour red; 1 = even). With caps, two centre vertices follow the rings.
static func write(pts: PackedVector3Array, nrm0: Vector3, radii: PackedFloat32Array, vcoord: PackedFloat32Array, prof: Array,
		twist: PackedFloat32Array, sm: float, verts: PackedVector3Array, norms: PackedVector3Array, uvs: PackedVector2Array,
		cols: PackedColorArray, vi: int, back: float, caps := false, alpha: PackedFloat32Array = PackedFloat32Array()) -> int:
	var segments := pts.size() - 1
	# typed copies of the profile (the same 64-bit values): read once per vertex, untyped reads cost more than the maths
	var px := PackedFloat64Array(prof[0])
	var py := PackedFloat64Array(prof[1])
	var nx := PackedFloat64Array(prof[2])
	var ny := PackedFloat64Array(prof[3])
	var ring := px.size()
	var nrm := nrm0
	var twisted := twist.size() == pts.size()
	var faded := alpha.size() == pts.size()
	# per profile point, the same for every ring: the UV across and the back-to-belly colour (a pow each)
	var u_at := PackedFloat64Array()
	var r_at := PackedFloat64Array()
	u_at.resize(ring)
	r_at.resize(ring)
	for kk in ring:
		u_at[kk] = float(kk) / float(ring - 1)
		r_at[kk] = lerpf(back, 1.0, pow((1.0 - px[kk]) * 0.5, 1.5))
	for j in segments + 1:
		var sj: float = vcoord[j]
		var tan: Vector3 = (pts[mini(j + 1, segments)] - pts[maxi(j - 1, 0)])
		tan = tan.normalized() if tan.length() > 0.00001 else Vector3.UP
		nrm = (nrm - tan * nrm.dot(tan))
		nrm = nrm.normalized() if nrm.length() > 0.00001 else tan.cross(Vector3.RIGHT).normalized()
		var bin := tan.cross(nrm)
		var fn := nrm
		var fb := bin
		if twisted and twist[j] != 0.0:
			fn = nrm.rotated(tan, twist[j])
			fb = tan.cross(fn)
		var rad: float = radii[j]
		var a := alpha[j] if faded else 1.0
		var pj := pts[j]
		var nfn := -fn
		for kk in ring:
			var dir: Vector3 = nfn * px[kk] + fb * py[kk]
			verts[vi] = (pj + dir * rad) * sm
			norms[vi] = nfn * nx[kk] + fb * ny[kk] if ring != 2 else fb
			uvs[vi] = Vector2(u_at[kk], sj)
			cols[vi] = Color(r_at[kk], 1.0, 1.0, a)
			vi += 1
	if caps:
		var t0 := (pts[mini(1, segments)] - pts[0]).normalized()
		var t1 := (pts[segments] - pts[maxi(segments - 1, 0)]).normalized()
		for e in [[pts[0], -t0, vcoord[0]], [pts[segments], t1, vcoord[segments]]]:
			verts[vi] = (e[0] as Vector3) * sm
			norms[vi] = e[1]
			uvs[vi] = Vector2(0.5, e[2])
			cols[vi] = Color(1, 1, 1, 1)
			vi += 1
	return vi


static func commit(mi: MeshInstance3D, verts: PackedVector3Array, norms: PackedVector3Array, uvs: PackedVector2Array,
		cols: PackedColorArray, idx: PackedInt32Array) -> void:
	var am := mi.mesh as ArrayMesh
	am.clear_surfaces()
	if verts.is_empty() or idx.is_empty():
		return
	var arr := []
	arr.resize(Mesh.ARRAY_MAX)
	arr[Mesh.ARRAY_VERTEX] = verts
	arr[Mesh.ARRAY_NORMAL] = norms
	arr[Mesh.ARRAY_TEX_UV] = uvs
	arr[Mesh.ARRAY_COLOR] = cols
	arr[Mesh.ARRAY_INDEX] = idx
	am.add_surface_from_arrays(Mesh.PRIMITIVE_TRIANGLES, arr)
