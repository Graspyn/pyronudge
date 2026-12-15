extends RefCounted
## Chunk meshes of the debris layer's `chunk` kinds (spec 92b): four faceted variants per kind, about 1 unit in radius,
## flat shaded so every facet catches the light on its own. Made once per kind from a fixed seed and cached, so they
## cost nothing per effect and use no random numbers of the effect.
##
## rock   a lumpy ball cut by a few planes: a broken stone with sharp facets
## ice    a long shard: a skewed five- or six-sided double point
## bone   a shaft with knobbly ends, one end snapped off at an angle
## metal  a thin jagged plate, bent: a shard of armour or a blade fragment
## UV: x and z of the unit-sized shape (a planar map); the material adds its own detail in object space.
## combined(): the four variants in one mesh, UV2.x = the variant; a MultiMesh of it draws every chunk in one call, each
## instance showing the variant in its custom data (fx_lit_chunk.gdshader collapses the others).

const KINDS := ["rock", "ice", "bone", "metal"]
const VARIANTS := 4
static var _cache := {}
static var _combined := {}


static func meshes(kind: String) -> Array:
	if not _cache.has(kind):
		var out := []
		for v in VARIANTS:
			var rng := RandomNumberGenerator.new()
			rng.seed = hash(kind) + v * 7919
			var tris: PackedVector3Array
			match kind:
				"ice":
					tris = _shard(rng)
				"bone":
					tris = _bone(rng)
				"metal":
					tris = _plate(rng)
				_:
					tris = _rock(rng)
			out.append(_flat_mesh(tris))
		_cache[kind] = out
	return _cache[kind]


static func combined(kind: String) -> ArrayMesh:
	if not _combined.has(kind):
		var st := SurfaceTool.new()
		st.begin(Mesh.PRIMITIVE_TRIANGLES)
		var ms: Array = meshes(kind)
		for v in ms.size():
			var arr: Array = (ms[v] as ArrayMesh).surface_get_arrays(0)
			var pv: PackedVector3Array = arr[Mesh.ARRAY_VERTEX]
			var pn: PackedVector3Array = arr[Mesh.ARRAY_NORMAL]
			var pu: PackedVector2Array = arr[Mesh.ARRAY_TEX_UV]
			for i in pv.size():
				st.set_normal(pn[i])
				st.set_uv(pu[i])
				st.set_uv2(Vector2(v, 0))
				st.add_vertex(pv[i])
		_combined[kind] = st.commit()
	return _combined[kind]


## An icosphere (one subdivision) as triangles.
static func _ico() -> Array:
	var t := (1.0 + sqrt(5.0)) / 2.0
	var v := [Vector3(-1, t, 0), Vector3(1, t, 0), Vector3(-1, -t, 0), Vector3(1, -t, 0), Vector3(0, -1, t),
		Vector3(0, 1, t), Vector3(0, -1, -t), Vector3(0, 1, -t), Vector3(t, 0, -1), Vector3(t, 0, 1), Vector3(-t, 0, -1),
		Vector3(-t, 0, 1)]
	for i in v.size():
		v[i] = (v[i] as Vector3).normalized()
	var f := [[0, 11, 5], [0, 5, 1], [0, 1, 7], [0, 7, 10], [0, 10, 11], [1, 5, 9], [5, 11, 4], [11, 10, 2], [10, 7, 6],
		[7, 1, 8], [3, 9, 4], [3, 4, 2], [3, 2, 6], [3, 6, 8], [3, 8, 9], [4, 9, 5], [2, 4, 11], [6, 2, 10], [8, 6, 7],
		[9, 8, 1]]
	var mid := {}
	var faces := []
	for tri in f:
		var m := []
		for e in [[tri[0], tri[1]], [tri[1], tri[2]], [tri[2], tri[0]]]:
			var key := "%d_%d" % [mini(e[0], e[1]), maxi(e[0], e[1])]
			if not mid.has(key):
				v.append(((v[e[0]] as Vector3) + (v[e[1]] as Vector3)).normalized())
				mid[key] = v.size() - 1
			m.append(mid[key])
		faces += [[tri[0], m[0], m[2]], [tri[1], m[1], m[0]], [tri[2], m[2], m[1]], [m[0], m[1], m[2]]]
	return [v, faces]


static func _tris(v: Array, faces: Array) -> PackedVector3Array:
	var out := PackedVector3Array()
	for f in faces:
		out.append(v[f[0]])
		out.append(v[f[1]])
		out.append(v[f[2]])
	return out


static func _rock(rng: RandomNumberGenerator) -> PackedVector3Array:
	var ico := _ico()
	var v: Array = ico[0]
	var sc := Vector3(rng.randf_range(0.85, 1.15), rng.randf_range(0.55, 0.8), rng.randf_range(0.7, 1.0))
	for i in v.size():
		v[i] = (v[i] as Vector3) * sc * rng.randf_range(0.85, 1.12)
	# planar cuts: everything beyond a plane is pushed onto it (fresh fracture faces)
	for c in rng.randi_range(3, 5):
		var n := Vector3(rng.randf_range(-1, 1), rng.randf_range(-1, 1), rng.randf_range(-1, 1)).normalized()
		var d := rng.randf_range(0.35, 0.7)
		for i in v.size():
			var p: Vector3 = v[i]
			var k := p.dot(n) - d
			if k > 0.0:
				v[i] = p - n * k
	return _tris(v, ico[1])


static func _shard(rng: RandomNumberGenerator) -> PackedVector3Array:
	var sides := rng.randi_range(5, 6)
	var len := rng.randf_range(1.3, 1.8)
	var top := Vector3(rng.randf_range(-0.15, 0.15), len * 0.6, rng.randf_range(-0.15, 0.15))
	var bot := Vector3(rng.randf_range(-0.1, 0.1), -len * 0.4, rng.randf_range(-0.1, 0.1))
	var ring := []
	for i in sides:
		var a := TAU * (float(i) + rng.randf_range(-0.2, 0.2)) / sides
		var r := rng.randf_range(0.18, 0.32)
		ring.append(Vector3(cos(a) * r, rng.randf_range(-0.08, 0.12), sin(a) * r))
	var out := PackedVector3Array()
	for i in sides:
		var a: Vector3 = ring[i]
		var b: Vector3 = ring[(i + 1) % sides]
		out.append_array([top, b, a, bot, a, b])
	return out


static func _bone(rng: RandomNumberGenerator) -> PackedVector3Array:
	var ico := _ico()
	var v: Array = ico[0]
	var cut := Vector3(rng.randf_range(0.6, 0.85), 0, 0)
	var cut_n := Vector3(1, rng.randf_range(-0.6, 0.6), rng.randf_range(-0.6, 0.6)).normalized()
	for i in v.size():
		var p: Vector3 = v[i]
		var x := p.x
		var knob := 1.0 + 0.55 * smoothstep(0.55, 0.95, absf(x))
		var q := Vector3(x * 1.0, p.y * 0.22 * knob, p.z * 0.24 * knob)
		var k := (q - cut).dot(cut_n)
		if k > 0.0:  # snapped off at an angle
			q -= cut_n * k
		v[i] = q
	return _tris(v, ico[1])


static func _plate(rng: RandomNumberGenerator) -> PackedVector3Array:
	var n := 7
	var pts := []
	for i in n:
		var a := TAU * (float(i) + rng.randf_range(-0.25, 0.25)) / n
		var r := rng.randf_range(0.35, 0.6) * (1.6 if i % 3 == 0 else 1.0)
		pts.append(Vector2(cos(a) * r, sin(a) * r * 0.7))
	var th := 0.035
	var bend := rng.randf_range(0.15, 0.35)
	var lift := func(p: Vector2, s: float) -> Vector3: return Vector3(p.x, s * th + bend * p.x * p.x, p.y)
	var out := PackedVector3Array()
	var c := Vector2.ZERO
	for i in n:
		var a: Vector2 = pts[i]
		var b: Vector2 = pts[(i + 1) % n]
		out.append_array([lift.call(c, 1.0), lift.call(b, 1.0), lift.call(a, 1.0)])
		out.append_array([lift.call(c, -1.0), lift.call(a, -1.0), lift.call(b, -1.0)])
		out.append_array([lift.call(a, 1.0), lift.call(b, 1.0), lift.call(b, -1.0)])
		out.append_array([lift.call(a, 1.0), lift.call(b, -1.0), lift.call(a, -1.0)])
	return out


## Flat-shaded mesh from a triangle list: each face gets its own normal (facing out from the centre).
static func _flat_mesh(tris: PackedVector3Array) -> ArrayMesh:
	var centre := Vector3.ZERO
	for p in tris:
		centre += p
	centre /= maxf(tris.size(), 1)
	var st := SurfaceTool.new()
	st.begin(Mesh.PRIMITIVE_TRIANGLES)
	for i in range(0, tris.size(), 3):
		var a := tris[i] - centre
		var b := tris[i + 1] - centre
		var c := tris[i + 2] - centre
		var n := (b - a).cross(c - a).normalized()
		if n.dot((a + b + c) / 3.0) < 0.0:  # every face's normal points outward
			var t := b
			b = c
			c = t
			n = -n
		for p in [a, c, b]:  # clockwise seen from outside: Godot's front face
			st.set_normal(n)
			st.set_uv(Vector2(p.x, p.z) * 0.5 + Vector2(0.5, 0.5))
			st.add_vertex(p)
	return st.commit()
