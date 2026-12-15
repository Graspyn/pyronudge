extends RefCounted
## Procedural meshes on demand (spec 92d, docs/make-mesh.md): a small JSON recipe of parts (primitives, lathe, sweep,
## extrude), combined with booleans, bent by deformers (displace, twist, taper, bend), optionally fractured into
## Voronoi pieces, written as .glb. Bounded: every count has a limit, so a recipe can never run away.
## tools/make_mesh.gd runs it headless; the mesh and debris layers read the .glb (`glb: "asset:<id>"`).

const MAX_PARTS := 12
const MAX_POINTS := 64
const MAX_SEGMENTS := 96
const MAX_PIECES := 24
const MAX_DEFORMS := 8
const MAX_TRIS := 40000
const SHAPES := ["sphere", "box", "cylinder", "cone", "torus", "capsule", "rock", "lathe", "sweep", "extrude"]
const DEFORMS := ["displace", "twist", "taper", "bend", "scale"]


## Why the recipe cannot be built ("" = fine). Checked before anything is built.
static func problem(spec: Dictionary) -> String:
	var parts = spec.get("parts", [])
	if not parts is Array or (parts as Array).is_empty():
		return "parts: give 1 to %d parts" % MAX_PARTS
	if (parts as Array).size() > MAX_PARTS:
		return "parts: at most %d" % MAX_PARTS
	for i in (parts as Array).size():
		var p = parts[i]
		if not p is Dictionary:
			return "parts[%d] is not an object" % i
		var shape := str(p.get("shape", ""))
		if not shape in SHAPES:
			return "parts[%d].shape: one of %s" % [i, ", ".join(SHAPES)]
		if not str(p.get("op", "union")) in ["union", "subtract", "intersect"]:
			return "parts[%d].op: union, subtract or intersect" % i
		for k in ["profile", "spine", "outline", "section"]:
			if p.has(k):
				var pts = p[k]
				if not pts is Array or (pts as Array).size() > MAX_POINTS:
					return "parts[%d].%s: a list of at most %d points" % [i, k, MAX_POINTS]
		if shape == "lathe" and (p.get("profile", []) as Array).size() < 2:
			return "parts[%d]: a lathe needs a profile of 2 or more [radius, y] points" % i
		if shape == "sweep" and (p.get("spine", []) as Array).size() < 2:
			return "parts[%d]: a sweep needs a spine of 2 or more [x, y, z] points" % i
		if shape == "extrude" and (p.get("outline", []) as Array).size() < 3:
			return "parts[%d]: an extrude needs an outline of 3 or more [x, y] points" % i
		for k in ["segments", "rings", "sides"]:
			if int(p.get(k, 8)) > MAX_SEGMENTS:
				return "parts[%d].%s: at most %d" % [i, k, MAX_SEGMENTS]
		if int(p.get("smooth", 0)) > 4:
			return "parts[%d].smooth: at most 4" % i
		if p.has("color") and not (p["color"] is String and Color.html_is_valid(str(p["color"])) and str(p["color"]).begins_with("#")):
			return "parts[%d].color: a colour as \"#rrggbb\"" % i
	var deform = spec.get("deform", [])
	if not deform is Array or (deform as Array).size() > MAX_DEFORMS:
		return "deform: a list of at most %d steps" % MAX_DEFORMS
	for d in deform:
		if not d is Dictionary or not str(d.get("op", "")) in DEFORMS:
			return "deform: each step has op %s" % ", ".join(DEFORMS)
	var fr = spec.get("fracture", null)
	if fr != null:
		if not fr is Dictionary or int(fr.get("pieces", 0)) < 2 or int(fr.get("pieces", 0)) > MAX_PIECES:
			return "fracture.pieces: 2 to %d" % MAX_PIECES
	if not str(spec.get("shading", "smooth")) in ["smooth", "flat"]:
		return "shading: smooth or flat"
	return ""


## The meshes of a recipe: one mesh, or one per piece when it is fractured. Each piece keeps its place in the whole.
static func build(spec: Dictionary, host: Node) -> Array:
	var whole: Mesh = await _combine(spec.get("parts", []), host)
	if whole == null:
		return []
	for d in spec.get("deform", []):
		whole = _deform(whole, d)
	var flat := str(spec.get("shading", "smooth")) == "flat"
	var out: Array = []
	if spec.get("fracture", null) is Dictionary:
		out = await _fracture(whole, spec["fracture"], host)
	else:
		out = [whole]
	# size and origin of the whole: the largest side becomes `size`, the centre (or the bottom) the origin
	var box := AABB()
	for i in out.size():
		box = (out[i] as Mesh).get_aabb() if i == 0 else box.merge((out[i] as Mesh).get_aabb())
	var ext := maxf(maxf(box.size.x, box.size.y), maxf(box.size.z, 0.0001))
	var s := float(spec.get("size", 1.0)) / ext
	var c := box.get_center()
	if str(spec.get("origin", "center")) == "bottom":
		c.y = box.position.y
	var xf := Transform3D(Basis.from_scale(Vector3.ONE * s), -c * s)
	var done: Array = []
	for m in out:
		done.append(_finish(m, xf, flat))
	return done


static func triangles(meshes: Array) -> int:
	var n := 0
	for m: Mesh in meshes:
		for s in m.get_surface_count():
			var a := m.surface_get_arrays(s)
			var idx = a[Mesh.ARRAY_INDEX]
			n += (idx as PackedInt32Array).size() / 3 if idx != null else (a[Mesh.ARRAY_VERTEX] as PackedVector3Array).size() / 3
	return n


## The meshes as a .glb: one node per piece (named piece_<i>), or one node.
static func glb(meshes: Array) -> PackedByteArray:
	var rootn := Node3D.new()
	rootn.name = "made"
	for i in meshes.size():
		var mi := MeshInstance3D.new()
		mi.name = "piece_%d" % i if meshes.size() > 1 else "mesh"
		mi.mesh = meshes[i]
		rootn.add_child(mi)
		mi.owner = rootn
	var doc := GLTFDocument.new()
	var st := GLTFState.new()
	var bytes := PackedByteArray()
	if doc.append_from_scene(rootn, st) == OK:
		bytes = doc.generate_buffer(st)
	rootn.free()
	return bytes


# ---- parts ----

static func _xf(p: Dictionary) -> Transform3D:
	var r := _v3(p.get("rotate", [0, 0, 0]), Vector3.ZERO)
	var b := Basis.from_euler(Vector3(deg_to_rad(r.x), deg_to_rad(r.y), deg_to_rad(r.z)))
	var sc = p.get("scale", 1.0)
	var s := _v3(sc, Vector3.ONE) if sc is Array else Vector3.ONE * float(sc)
	return Transform3D(b * Basis.from_scale(s), _v3(p.get("at", [0, 0, 0]), Vector3.ZERO))


static func _v3(a, d: Vector3) -> Vector3:
	if a is Array and (a as Array).size() >= 3:
		return Vector3(float(a[0]), float(a[1]), float(a[2]))
	return d


static func _part(p: Dictionary) -> Mesh:
	var seg := clampi(int(p.get("segments", 24)), 3, MAX_SEGMENTS)
	match str(p["shape"]):
		"sphere":
			var m := SphereMesh.new()
			m.radius = float(p.get("radius", 0.5)); m.height = m.radius * 2.0
			m.radial_segments = seg; m.rings = clampi(int(p.get("rings", seg / 2)), 2, MAX_SEGMENTS)
			return m
		"rock":
			# a lumpy low sphere; give it a displace step (or shading flat) for faceted stones
			var m := SphereMesh.new()
			m.radius = float(p.get("radius", 0.5)); m.height = m.radius * 2.0
			m.radial_segments = clampi(int(p.get("segments", 10)), 3, MAX_SEGMENTS); m.rings = clampi(int(p.get("rings", 6)), 2, MAX_SEGMENTS)
			return m
		"box":
			var m := BoxMesh.new()
			m.size = _v3(p.get("size", [1, 1, 1]), Vector3.ONE)
			var d := clampi(int(p.get("subdivide", 0)), 0, 32)
			m.subdivide_width = d; m.subdivide_height = d; m.subdivide_depth = d
			return m
		"cylinder", "cone":
			var m := CylinderMesh.new()
			m.bottom_radius = float(p.get("radius", 0.5))
			m.top_radius = 0.0 if str(p["shape"]) == "cone" else float(p.get("radius_top", m.bottom_radius))
			m.height = float(p.get("height", 1.0)); m.radial_segments = seg; m.rings = clampi(int(p.get("rings", 1)), 0, MAX_SEGMENTS)
			return m
		"torus":
			var m := TorusMesh.new()
			var r := float(p.get("radius", 0.5)); var t := float(p.get("thickness", 0.15))
			m.inner_radius = maxf(r - t, 0.001); m.outer_radius = r + t
			m.rings = seg; m.ring_segments = clampi(int(p.get("sides", 12)), 3, MAX_SEGMENTS)
			return m
		"capsule":
			var m := CapsuleMesh.new()
			m.radius = float(p.get("radius", 0.25)); m.height = maxf(float(p.get("height", 1.0)), m.radius * 2.0)
			m.radial_segments = seg; m.rings = clampi(int(p.get("rings", 8)), 1, MAX_SEGMENTS)
			return m
		"lathe":
			return _lathe(p, seg)
		"sweep":
			return _sweep(p)
		"extrude":
			return _extrude(p)
	return null


## A profile of [radius, y] points turned around the Y axis. Ends with a radius above 0 are capped (`closed`).
static func _lathe(p: Dictionary, seg: int) -> Mesh:
	var prof: Array = []
	for q in p["profile"]:
		prof.append(Vector2(maxf(float(q[0]), 0.0), float(q[1])))
	var lens := [0.0]
	for i in range(1, prof.size()):
		lens.append(lens[i - 1] + (prof[i] - prof[i - 1]).length())
	var total := maxf(lens[-1], 0.0001)
	var st := SurfaceTool.new()
	st.begin(Mesh.PRIMITIVE_TRIANGLES)
	var ring := func(i: int, j: int) -> Vector3:
		var a := TAU * float(j) / float(seg)
		return Vector3(cos(a) * prof[i].x, prof[i].y, sin(a) * prof[i].x)
	for i in prof.size() - 1:
		for j in seg:
			var v0 := float(lens[i]) / total; var v1 := float(lens[i + 1]) / total
			var u0 := float(j) / seg; var u1 := float(j + 1) / seg
			_quad(st, ring.call(i, j), ring.call(i + 1, j), ring.call(i + 1, j + 1), ring.call(i, j + 1),
				Vector2(u0, v0), Vector2(u0, v1), Vector2(u1, v1), Vector2(u1, v0))
	if bool(p.get("closed", true)):
		for e in [[0, true], [prof.size() - 1, false]]:
			var i: int = e[0]
			if prof[i].x <= 0.0001:
				continue
			var c := Vector3(0, prof[i].y, 0)
			for j in seg:
				var a: Vector3 = ring.call(i, j); var b: Vector3 = ring.call(i, j + 1)
				if e[1]:
					_tri(st, c, a, b, Vector2(0.5, 0.5), Vector2(0.5 + a.x, 0.5 + a.z), Vector2(0.5 + b.x, 0.5 + b.z))
				else:
					_tri(st, c, b, a, Vector2(0.5, 0.5), Vector2(0.5 + b.x, 0.5 + b.z), Vector2(0.5 + a.x, 0.5 + a.z))
	return st.commit()


## A section (a circle of `sides`, or `section` points) swept along a path, smoothed `smooth` times (Catmull-Rom),
## its radius going from `radius` to `radius_to` (`radius_curve` bends that), turned `twist` degrees along the way.
static func _sweep(p: Dictionary) -> Mesh:
	var path: Array = []
	for q in p["spine"]:
		path.append(Vector3(float(q[0]), float(q[1]), float(q[2])))
	for _k in clampi(int(p.get("smooth", 2)), 0, 4):
		path = _catmull(path)
	var sides := clampi(int(p.get("sides", 10)), 3, MAX_SEGMENTS)
	var sec: Array = []
	if p.has("section"):
		for q in p["section"]:
			sec.append(Vector2(float(q[0]), float(q[1])))
	else:
		for j in sides:
			var a := TAU * float(j) / sides
			sec.append(Vector2(cos(a), sin(a)))
	var r0 := float(p.get("radius", 0.1)); var r1 := float(p.get("radius_to", r0))
	var curve := float(p.get("radius_curve", 1.0)); var twist := deg_to_rad(float(p.get("twist", 0.0)))
	var lens := [0.0]
	for i in range(1, path.size()):
		lens.append(lens[i - 1] + (path[i] - path[i - 1]).length())
	var total := maxf(lens[-1], 0.0001)
	# parallel-transport frames, so the section never flips
	var tan0: Vector3 = (path[1] - path[0]).normalized()
	var nrm := tan0.cross(Vector3.UP if absf(tan0.y) < 0.95 else Vector3.RIGHT).normalized()
	var rings: Array = []
	var prev_t := tan0
	for i in path.size():
		var t: Vector3 = ((path[mini(i + 1, path.size() - 1)] - path[maxi(i - 1, 0)]) as Vector3).normalized()
		if prev_t.cross(t).length() > 0.0001:
			nrm = nrm.rotated(prev_t.cross(t).normalized(), prev_t.angle_to(t))
		prev_t = t
		var f := float(lens[i]) / total
		var r := lerpf(r0, r1, pow(f, curve))
		var bin := t.cross(nrm).normalized()
		var tw := twist * f
		var ring: Array = []
		for s: Vector2 in sec:
			var q := s.rotated(tw) * r
			ring.append(path[i] + nrm * q.x + bin * q.y)
		rings.append(ring)
	var st := SurfaceTool.new()
	st.begin(Mesh.PRIMITIVE_TRIANGLES)
	var n := sec.size()
	for i in rings.size() - 1:
		var v0 := float(lens[i]) / total; var v1 := float(lens[i + 1]) / total
		for j in n:
			var u0 := float(j) / n; var u1 := float(j + 1) / n
			_quad(st, rings[i][j], rings[i][(j + 1) % n], rings[i + 1][(j + 1) % n], rings[i + 1][j],
				Vector2(u0, v0), Vector2(u1, v0), Vector2(u1, v1), Vector2(u0, v1))
	for e in [[0, r0], [rings.size() - 1, r1]]:
		if float(e[1]) <= 0.0001:
			continue
		var ring: Array = rings[e[0]]
		var c: Vector3 = path[e[0]]
		for j in n:
			if e[0] == 0:
				_tri(st, c, ring[(j + 1) % n], ring[j], Vector2(0.5, 0.5), Vector2(0.5, 0.5), Vector2(0.5, 0.5))
			else:
				_tri(st, c, ring[j], ring[(j + 1) % n], Vector2(0.5, 0.5), Vector2(0.5, 0.5), Vector2(0.5, 0.5))
	return st.commit()


static func _catmull(pts: Array) -> Array:
	var out: Array = [pts[0]]
	for i in pts.size() - 1:
		var p0: Vector3 = pts[maxi(i - 1, 0)]; var p1: Vector3 = pts[i]
		var p2: Vector3 = pts[i + 1]; var p3: Vector3 = pts[mini(i + 2, pts.size() - 1)]
		out.append(p1.cubic_interpolate(p2, p0, p3, 0.5))
		out.append(p2)
	return out


## A flat outline of [x, y] points pushed `depth` along Z (centred), with both faces capped.
static func _extrude(p: Dictionary) -> Mesh:
	var pts := PackedVector2Array()
	for q in p["outline"]:
		pts.append(Vector2(float(q[0]), float(q[1])))
	if Geometry2D.is_polygon_clockwise(pts):
		pts.reverse()
	var depth := float(p.get("depth", 0.2)) * 0.5
	var scale_back := float(p.get("scale_back", 1.0))
	var box := Rect2(pts[0], Vector2.ZERO)
	for q in pts:
		box = box.expand(q)
	var uv := func(q: Vector2) -> Vector2:
		return (q - box.position) / Vector2(maxf(box.size.x, 0.0001), maxf(box.size.y, 0.0001))
	var tris := Geometry2D.triangulate_polygon(pts)
	if tris.is_empty():
		return null
	var st := SurfaceTool.new()
	st.begin(Mesh.PRIMITIVE_TRIANGLES)
	var c := box.get_center()
	var back := func(q: Vector2) -> Vector2:
		return c + (q - c) * scale_back
	for k in range(0, tris.size(), 3):
		var a := pts[tris[k]]; var b := pts[tris[k + 1]]; var d := pts[tris[k + 2]]
		if (b - a).cross(d - a) < 0.0:
			var sw := b; b = d; d = sw
		_tri(st, Vector3(a.x, a.y, depth), Vector3(b.x, b.y, depth), Vector3(d.x, d.y, depth), uv.call(a), uv.call(b), uv.call(d))
		var a2: Vector2 = back.call(a); var b2: Vector2 = back.call(b); var d2: Vector2 = back.call(d)
		_tri(st, Vector3(a2.x, a2.y, -depth), Vector3(d2.x, d2.y, -depth), Vector3(b2.x, b2.y, -depth), uv.call(a), uv.call(d), uv.call(b))
	var per := 0.0
	var lens := [0.0]
	for i in pts.size():
		per += (pts[(i + 1) % pts.size()] - pts[i]).length()
		lens.append(per)
	for i in pts.size():
		var a := pts[i]; var b := pts[(i + 1) % pts.size()]
		var a2: Vector2 = back.call(a); var b2: Vector2 = back.call(b)
		var u0 := float(lens[i]) / per; var u1 := float(lens[i + 1]) / per
		_quad(st, Vector3(a.x, a.y, depth), Vector3(a2.x, a2.y, -depth), Vector3(b2.x, b2.y, -depth), Vector3(b.x, b.y, depth),
			Vector2(u0, 0), Vector2(u0, 1), Vector2(u1, 1), Vector2(u1, 0))
	return st.commit()


static func _tri(st: SurfaceTool, a: Vector3, b: Vector3, c: Vector3, ua: Vector2, ub: Vector2, uc: Vector2) -> void:
	# Godot's front faces wind clockwise: emit a, c, b for a counter-clockwise (outward) triangle
	st.set_uv(ua); st.add_vertex(a)
	st.set_uv(uc); st.add_vertex(c)
	st.set_uv(ub); st.add_vertex(b)


static func _quad(st: SurfaceTool, a: Vector3, b: Vector3, c: Vector3, d: Vector3, ua: Vector2, ub: Vector2, uc: Vector2, ud: Vector2) -> void:
	_tri(st, a, b, c, ua, ub, uc)
	_tri(st, a, c, d, ua, uc, ud)


## The parts, each placed, put together in order: union, subtract or intersect (CSG). One union part is used as it is.
static func _combine(parts: Array, host: Node) -> Mesh:
	var meshes: Array = []
	var needs_csg := false
	# spec 95a: parts with a `color` keep it as vertex colours (every part then has one, white when it names none)
	var coloured := false
	for p: Dictionary in parts:
		coloured = coloured or p.has("color")
	for p: Dictionary in parts:
		var m := _part(p)
		if m == null:
			continue
		var st := SurfaceTool.new()
		st.append_from(m, 0, _xf(p))
		var pm := _orient(st.commit())
		if coloured:
			pm = _paint(pm, Color.html(str(p.get("color", "#ffffff"))))
		meshes.append([pm, str(p.get("op", "union"))])
		if str(p.get("op", "union")) != "union":
			needs_csg = true
	if meshes.is_empty():
		return null
	if meshes.size() == 1 and not needs_csg:
		return meshes[0][0]
	if not needs_csg and not bool(parts[0].get("weld", false)):
		# a plain union: the parts are kept whole and overlap (cheaper and keeps every part's UV)
		var st := SurfaceTool.new()
		for e in meshes:
			st.append_from(e[0], 0, Transform3D.IDENTITY)
		return st.commit()
	return await _csg(meshes, host)


## The mesh with every vertex in one colour.
static func _paint(m: Mesh, c: Color) -> Mesh:
	var arr := m.surface_get_arrays(0)
	var cols := PackedColorArray()
	cols.resize((arr[Mesh.ARRAY_VERTEX] as PackedVector3Array).size())
	cols.fill(c)
	arr[Mesh.ARRAY_COLOR] = cols
	var out := ArrayMesh.new()
	out.add_surface_from_arrays(Mesh.PRIMITIVE_TRIANGLES, arr)
	return out


static func _csg(meshes: Array, host: Node) -> Mesh:
	return (await _csg_many([meshes], host))[0]


## Several CSG jobs (each a list of [mesh, op]) at once: CSG shapes update on the next frame, so they are all put in the
## tree, one frame passes, then each is baked. A job that leaves nothing gives null.
static func _csg_many(jobs: Array, host: Node) -> Array:
	var combs: Array = []
	for meshes: Array in jobs:
		var comb := CSGCombiner3D.new()
		host.add_child(comb)
		for e in meshes:
			var c := CSGMesh3D.new()
			c.mesh = e[0]
			c.operation = {"union": CSGShape3D.OPERATION_UNION, "subtract": CSGShape3D.OPERATION_SUBTRACTION,
				"intersect": CSGShape3D.OPERATION_INTERSECTION}[e[1]]
			comb.add_child(c)
		combs.append(comb)
	await host.get_tree().process_frame
	var out: Array = []
	for comb: CSGCombiner3D in combs:
		var m: Mesh = comb.bake_static_mesh()
		host.remove_child(comb)
		comb.free()
		out.append(m if m != null and m.get_surface_count() > 0 else null)
	return out


# ---- deformers ----

static func _deform(m: Mesh, d: Dictionary) -> Mesh:
	var arr := m.surface_get_arrays(0)
	var verts: PackedVector3Array = arr[Mesh.ARRAY_VERTEX]
	var box := m.get_aabb()
	var y0 := box.position.y
	var h := maxf(box.size.y, 0.0001)
	match str(d["op"]):
		"displace":
			var noise := FastNoiseLite.new()
			noise.seed = int(d.get("seed", 1))
			noise.frequency = float(d.get("scale", 2.0))
			noise.fractal_octaves = clampi(int(d.get("octaves", 3)), 1, 6)
			noise.noise_type = FastNoiseLite.TYPE_SIMPLEX_SMOOTH if not bool(d.get("cells", false)) else FastNoiseLite.TYPE_CELLULAR
			var amount := float(d.get("amount", 0.1))
			var ridged := bool(d.get("ridged", false))
			var dirs := _smooth_normals(verts, arr)
			for i in verts.size():
				var n := noise.get_noise_3dv(verts[i])
				if ridged:
					n = 1.0 - absf(n) * 2.0
				verts[i] += dirs[i] * n * amount
		"twist":
			var deg := deg_to_rad(float(d.get("deg", 90.0)))
			for i in verts.size():
				var f := (verts[i].y - y0) / h
				var v2 := Vector2(verts[i].x, verts[i].z).rotated(deg * f)
				verts[i] = Vector3(v2.x, verts[i].y, v2.y)
		"taper":
			var amt := float(d.get("amount", 0.5))
			var c := box.get_center()
			for i in verts.size():
				var f := (verts[i].y - y0) / h
				var k := lerpf(1.0, 1.0 - amt, f)
				verts[i] = Vector3(c.x + (verts[i].x - c.x) * k, verts[i].y, c.z + (verts[i].z - c.z) * k)
		"bend":
			# bends the mesh's height around the Z axis into an arc of `deg` degrees (a horn, a claw, a wave)
			var ang := deg_to_rad(float(d.get("deg", 60.0)))
			if absf(ang) > 0.0001:
				var r := h / ang
				for i in verts.size():
					var f := (verts[i].y - y0) / h
					var a := ang * f
					var x := verts[i].x
					verts[i] = Vector3(r - (r - x) * cos(a), y0 + (r - x) * sin(a), verts[i].z)
		"scale":
			var s := _v3(d.get("by", [1, 1, 1]), Vector3.ONE)
			for i in verts.size():
				verts[i] *= s
	arr[Mesh.ARRAY_VERTEX] = verts
	arr[Mesh.ARRAY_NORMAL] = null
	arr[Mesh.ARRAY_TANGENT] = null
	var out := ArrayMesh.new()
	out.add_surface_from_arrays(Mesh.PRIMITIVE_TRIANGLES, arr)
	return out


## One direction per vertex, the same for every copy of a position (seams stay closed when displaced).
static func _smooth_normals(verts: PackedVector3Array, arr: Array) -> PackedVector3Array:
	var idx = arr[Mesh.ARRAY_INDEX]
	var tri := PackedInt32Array(idx) if idx != null else PackedInt32Array(range(verts.size()))
	var acc := {}
	for k in range(0, tri.size() - 2, 3):
		var a := verts[tri[k]]; var b := verts[tri[k + 1]]; var c := verts[tri[k + 2]]
		var n := (c - a).cross(b - a)
		for v in [a, b, c]:
			var key: Vector3 = (v * 1000.0).round()
			acc[key] = acc.get(key, Vector3.ZERO) + n
	var out := PackedVector3Array()
	out.resize(verts.size())
	for i in verts.size():
		var n: Vector3 = acc.get((verts[i] * 1000.0).round(), Vector3.UP)
		out[i] = n.normalized() if n.length() > 0.0 else Vector3.UP
	return out


# ---- fracture ----

## Voronoi pieces: random points in the mesh's box, each cell (a convex polyhedron cut by the bisector planes of the
## other points) intersected with the mesh. `spread` > 0 pushes the pieces apart from the centre.
static func _fracture(m: Mesh, f: Dictionary, host: Node) -> Array:
	var rng := RandomNumberGenerator.new()
	rng.seed = int(f.get("seed", 1))
	var n := clampi(int(f.get("pieces", 8)), 2, MAX_PIECES)
	var box := m.get_aabb().grow(0.01)
	var seeds: Array = []
	# seeds inside the mesh: a random vertex pulled a random way towards the centre (cells that miss it give nothing)
	var mv: PackedVector3Array = m.surface_get_arrays(0)[Mesh.ARRAY_VERTEX]
	for i in n:
		seeds.append(mv[rng.randi() % mv.size()].lerp(box.get_center(), rng.randf_range(0.2, 0.85)))
	var big := box.grow(maxf(box.size.length(), 0.1))
	var spread := float(f.get("spread", 0.0))
	var centre := box.get_center()
	var jobs: Array = []
	for i in n:
		var faces := _box_faces(big)
		for j in n:
			if j == i:
				continue
			var nrm: Vector3 = (seeds[j] - seeds[i]).normalized()
			var mid: Vector3 = (seeds[i] + seeds[j]) * 0.5
			faces = _clip(faces, Plane(nrm, mid))
			if faces.is_empty():
				break
		if faces.size() >= 4:
			jobs.append([[m, "union"], [_orient(_poly_mesh(faces)), "intersect"]])
	var out: Array = []
	for piece in await _csg_many(jobs, host):
		if piece == null or (piece as Mesh).get_aabb().size.length() < 0.0001:
			continue
		if spread != 0.0:
			var st := SurfaceTool.new()
			st.append_from(piece, 0, Transform3D(Basis(), ((piece as Mesh).get_aabb().get_center() - centre) * spread))
			piece = st.commit()
		out.append(piece)
	return out if not out.is_empty() else [m]


static func _box_faces(b: AABB) -> Array:
	var p := b.position; var e := b.end
	var c := [Vector3(p.x, p.y, p.z), Vector3(e.x, p.y, p.z), Vector3(e.x, e.y, p.z), Vector3(p.x, e.y, p.z),
		Vector3(p.x, p.y, e.z), Vector3(e.x, p.y, e.z), Vector3(e.x, e.y, e.z), Vector3(p.x, e.y, e.z)]
	# counter-clockwise seen from outside
	return [[c[0], c[3], c[2], c[1]], [c[4], c[5], c[6], c[7]], [c[0], c[1], c[5], c[4]],
		[c[3], c[7], c[6], c[2]], [c[0], c[4], c[7], c[3]], [c[1], c[2], c[6], c[5]]]


## A convex polyhedron (faces as point loops) cut by a plane: the part behind the plane, closed with a cap.
static func _clip(faces: Array, pl: Plane) -> Array:
	var out: Array = []
	var cut: Array = []
	for f: Array in faces:
		var poly: Array = []
		for k in f.size():
			var a: Vector3 = f[k]; var b: Vector3 = f[(k + 1) % f.size()]
			var da := pl.distance_to(a); var db := pl.distance_to(b)
			if da <= 0.0:
				poly.append(a)
			if (da < 0.0) != (db < 0.0) and absf(da - db) > 1e-9:
				# the same point for an edge whichever face it is seen from (the cell must be watertight for CSG)
				var q := a + (b - a) * (da / (da - db)) if _before(a, b) else b + (a - b) * (db / (db - da))
				poly.append(q)
				cut.append(q)
		if poly.size() >= 3:
			out.append(poly)
	if cut.size() >= 3:
		var c := Vector3.ZERO
		for q: Vector3 in cut:
			c += q
		c /= cut.size()
		var u: Vector3 = (cut[0] - c).normalized()
		if u.length() < 0.5:
			u = pl.normal.cross(Vector3.UP if absf(pl.normal.y) < 0.9 else Vector3.RIGHT).normalized()
		var v := pl.normal.cross(u)
		cut.sort_custom(func(a, b): return atan2((a - c).dot(v), (a - c).dot(u)) < atan2((b - c).dot(v), (b - c).dot(u)))
		out.append(cut)
	return out


static func _before(a: Vector3, b: Vector3) -> bool:
	return a.x < b.x or (a.x == b.x and (a.y < b.y or (a.y == b.y and a.z < b.z)))


static func _poly_mesh(faces: Array) -> Mesh:
	var st := SurfaceTool.new()
	st.begin(Mesh.PRIMITIVE_TRIANGLES)
	for f: Array in faces:
		for k in range(1, f.size() - 1):
			var a: Vector3 = f[0]; var b: Vector3 = f[k]; var c: Vector3 = f[k + 1]
			_tri(st, a, b, c, Vector2(a.x, a.z), Vector2(b.x, b.z), Vector2(c.x, c.z))
	return st.commit()


# ---- finish ----

## Placed and sized, normals made (flat: one per face, smooth: shared where the vertices are), indexed.
static func _finish(m: Mesh, xf: Transform3D, flat: bool) -> Mesh:
	var st := SurfaceTool.new()
	st.append_from(m, 0, xf)
	var arrays := st.commit_to_arrays()
	var verts: PackedVector3Array = arrays[Mesh.ARRAY_VERTEX]
	var uvs = arrays[Mesh.ARRAY_TEX_UV]
	var vcols = arrays[Mesh.ARRAY_COLOR]
	var idx = arrays[Mesh.ARRAY_INDEX]
	var order := PackedInt32Array(idx) if idx != null else PackedInt32Array(range(verts.size()))
	if _volume(verts, order) * _ref_sign() < 0.0:  # a deform that mirrors (a negative scale) turns it inside out
		for k in range(0, order.size() - 2, 3):
			var sw := order[k + 1]; order[k + 1] = order[k + 2]; order[k + 2] = sw
	# face normals, outward the way the engine's meshes face
	var keep := PackedInt32Array()
	var fns := PackedVector3Array()
	var sgn := _ref_sign()
	for k in range(0, order.size() - 2, 3):
		var a := verts[order[k]]; var b := verts[order[k + 1]]; var c := verts[order[k + 2]]
		var n := (b - a).cross(c - a) * sgn
		if n.length_squared() < 1e-14:
			continue
		keep.append(k)
		fns.append(n)
	# smooth: a corner takes the faces around its position that bend less than 50 degrees from its own (hard edges stay)
	var around := {}
	if not flat:
		for f in keep.size():
			for j in 3:
				var key: Vector3 = (verts[order[keep[f] + j]] * 2000.0).round()
				if not around.has(key):
					around[key] = []  # an Array: a packed array in a dictionary would be appended to as a copy
				(around[key] as Array).append(f)
	var out := SurfaceTool.new()
	out.begin(Mesh.PRIMITIVE_TRIANGLES)
	for f in keep.size():
		var own := fns[f].normalized()
		for j in 3:
			var i := order[keep[f] + j]
			var n := own
			if not flat:
				var sum := Vector3.ZERO
				for g in around[(verts[i] * 2000.0).round()]:
					if fns[g].normalized().dot(own) > 0.64:
						sum += fns[g]
				n = sum.normalized() if sum.length_squared() > 0.0 else own
			out.set_normal(n)
			if uvs != null:
				out.set_uv((uvs as PackedVector2Array)[i])
			if vcols != null and (vcols as PackedColorArray).size() == verts.size():
				out.set_color((vcols as PackedColorArray)[i])
			out.add_vertex(verts[i])
	out.index()
	if uvs != null:
		out.generate_tangents()
	return out.commit()


## Signed volume of triangles (as drawn) about their centre; its sign tells inside from outside.
static func _volume(verts: PackedVector3Array, order: PackedInt32Array) -> float:
	var c := Vector3.ZERO
	for v in verts:
		c += v
	c /= maxf(float(verts.size()), 1.0)
	var vol := 0.0
	for k in range(0, order.size() - 2, 3):
		vol += (verts[order[k]] - c).dot((verts[order[k + 1]] - c).cross(verts[order[k + 2]] - c))
	return vol


static var _ref := 0.0


## The sign the engine's own meshes have (a sphere), so every part faces outwards the same way.
static func _ref_sign() -> float:
	if _ref == 0.0:
		var a := SphereMesh.new().get_mesh_arrays()
		_ref = signf(_volume(a[Mesh.ARRAY_VERTEX], a[Mesh.ARRAY_INDEX]))
	return _ref


## The mesh turned outside-out when its triangles face inwards (whatever order a part was built in).
static func _orient(m: Mesh) -> Mesh:
	if m == null:
		return null
	var a := m.surface_get_arrays(0)
	var verts: PackedVector3Array = a[Mesh.ARRAY_VERTEX]
	var idx = a[Mesh.ARRAY_INDEX]
	var order := PackedInt32Array(idx) if idx != null else PackedInt32Array(range(verts.size()))
	if _volume(verts, order) * _ref_sign() >= 0.0:
		return m
	for k in range(0, order.size() - 2, 3):
		var sw := order[k + 1]; order[k + 1] = order[k + 2]; order[k + 2] = sw
	a[Mesh.ARRAY_INDEX] = order
	a[Mesh.ARRAY_NORMAL] = null
	a[Mesh.ARRAY_TANGENT] = null
	var out := ArrayMesh.new()
	out.add_surface_from_arrays(Mesh.PRIMITIVE_TRIANGLES, a)
	return out
