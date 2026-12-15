extends RefCounted
## Chunky debris meshes for the toon look (spec 92c, layers/fx_debris.gd with `toon`): a faceted rock, a splintered
## wooden plank, a puffy five-pointed star and a thick coin. Each is about 1 m across, centred, with flat normals so
## every facet takes one tone. Built once per shape and cached.

static var _cache := {}


static func mesh(shape: String) -> Mesh:
	if not _cache.has(shape):
		match shape:
			"rock":
				_cache[shape] = _rock()
			"wood":
				_cache[shape] = _plank()
			"star":
				_cache[shape] = _star()
			"coin":
				var c := CylinderMesh.new()
				c.top_radius = 0.5; c.bottom_radius = 0.5; c.height = 0.18; c.radial_segments = 18; c.rings = 1
				_cache[shape] = c
			"crystal":
				var p := PrismMesh.new()
				p.size = Vector3(0.45, 1.0, 0.45)
				_cache[shape] = p
	return _cache[shape]


static func _flat(tris: PackedVector3Array) -> ArrayMesh:
	var st := SurfaceTool.new()
	st.begin(Mesh.PRIMITIVE_TRIANGLES)
	for i in range(0, tris.size(), 3):
		var a := tris[i]; var b := tris[i + 1]; var c := tris[i + 2]
		var n := (c - a).cross(b - a).normalized()  # Godot's front faces wind clockwise
		if n.dot(a + b + c) < 0.0:
			n = -n
			var t := b; b = c; c = t
		for v in [a, b, c]:
			st.set_normal(n)
			st.add_vertex(v)
	return st.commit()


## An icosahedron split once, its corners pushed in and out: a chunky rock with about 80 facets.
static func _rock() -> ArrayMesh:
	var t := (1.0 + sqrt(5.0)) / 2.0
	var v := [Vector3(-1, t, 0), Vector3(1, t, 0), Vector3(-1, -t, 0), Vector3(1, -t, 0), Vector3(0, -1, t), Vector3(0, 1, t),
		Vector3(0, -1, -t), Vector3(0, 1, -t), Vector3(t, 0, -1), Vector3(t, 0, 1), Vector3(-t, 0, -1), Vector3(-t, 0, 1)]
	var f := [[0, 11, 5], [0, 5, 1], [0, 1, 7], [0, 7, 10], [0, 10, 11], [1, 5, 9], [5, 11, 4], [11, 10, 2], [10, 7, 6],
		[7, 1, 8], [3, 9, 4], [3, 4, 2], [3, 2, 6], [3, 6, 8], [3, 8, 9], [4, 9, 5], [2, 4, 11], [6, 2, 10], [8, 6, 7], [9, 8, 1]]
	var pts: Array = []
	for p in v:
		pts.append((p as Vector3).normalized())
	var mids := {}
	var faces: Array = []
	for tri in f:
		var m := []
		for e in [[tri[0], tri[1]], [tri[1], tri[2]], [tri[2], tri[0]]]:
			var key := "%d_%d" % [mini(e[0], e[1]), maxi(e[0], e[1])]
			if not mids.has(key):
				mids[key] = pts.size()
				pts.append(((pts[e[0]] as Vector3) + (pts[e[1]] as Vector3)).normalized())
			m.append(mids[key])
		faces.append_array([[tri[0], m[0], m[2]], [tri[1], m[1], m[0]], [tri[2], m[2], m[1]], [m[0], m[1], m[2]]])
	var rng := RandomNumberGenerator.new()
	rng.seed = 92
	for i in pts.size():
		var p: Vector3 = pts[i]
		pts[i] = Vector3(p.x, p.y * 0.78, p.z) * 0.5 * rng.randf_range(0.78, 1.08)
	var tris := PackedVector3Array()
	for fc in faces:
		tris.append_array([pts[fc[0]], pts[fc[1]], pts[fc[2]]])
	return _flat(tris)


## A plank with a splintered end: a box whose corners at one end are pulled in and out.
static func _plank() -> ArrayMesh:
	var hx := 0.5; var hy := 0.13; var hz := 0.1
	var c := [Vector3(-hx, -hy, -hz), Vector3(hx + 0.08, -hy, -hz), Vector3(hx - 0.1, hy, -hz), Vector3(-hx, hy, -hz),
		Vector3(-hx, -hy, hz), Vector3(hx - 0.04, -hy, hz), Vector3(hx + 0.12, hy, hz), Vector3(-hx, hy, hz)]
	var quads := [[0, 1, 2, 3], [5, 4, 7, 6], [4, 0, 3, 7], [1, 5, 6, 2], [3, 2, 6, 7], [4, 5, 1, 0]]
	var tris := PackedVector3Array()
	for q in quads:
		tris.append_array([c[q[0]], c[q[1]], c[q[2]], c[q[0]], c[q[2]], c[q[3]]])
	# a splinter sticking out of the broken end
	var s0 := Vector3(hx - 0.02, hy * 0.3, 0.0)
	tris.append_array([Vector3(hx - 0.06, hy, -0.04), Vector3(hx - 0.06, hy, 0.04), s0 + Vector3(0.22, 0.04, 0)])
	return _flat(tris)


## A puffy five-pointed star: points on the rim, a raised centre on both faces.
static func _star() -> ArrayMesh:
	var rim: Array = []
	for i in 10:
		var a := PI * 0.5 + TAU * float(i) / 10.0
		var r := 0.5 if i % 2 == 0 else 0.23
		rim.append(Vector3(cos(a) * r, sin(a) * r, 0.0))
	var f := Vector3(0, 0, 0.17)
	var b := Vector3(0, 0, -0.17)
	var tris := PackedVector3Array()
	for i in 10:
		var p0: Vector3 = rim[i]
		var p1: Vector3 = rim[(i + 1) % 10]
		tris.append_array([f, p0, p1, b, p1, p0])
	return _flat(tris)
