extends RefCounted
## Creature heads for travelling bodies (the sweep layer's `head`, docs/any-shape-any-motion.md): a serpent or dragon
## head that rides the tip of a curve, so a body moving along a path reads as a creature and not as a ribbon.
##
## Every mesh is built once in head units: the body's radius at the neck is 1, +Z points forward (the nose is at z 3),
## +Y up and +X to the head's left. The layer places and scales it every frame. Three parts, so the jaw can open without
## rebuilding a mesh and the eyes can glow in their own material:
##   skull  the upper head: a broad skull with brow ridges tapering to a snout (dragon: plus two swept-back horns)
##   jaw    the lower jaw, hinged at its back end (rotate it about X to open the mouth)
##   glow   the eyes and two fangs, drawn bright

const KINDS := ["serpent", "dragon"]
## head length in head units (the body's radius at the neck is 1)
const LENGTH := 3.0
## where the jaw hinges (z, y) in head units
const HINGE := Vector2(0.3, -0.05)

static var _cache := {}


## {"skull": ArrayMesh, "jaw": ArrayMesh, "glow": ArrayMesh} for `kind` ("serpent" or "dragon"), cached.
static func parts(kind: String) -> Dictionary:
	if not kind in KINDS:
		kind = "serpent"
	if _cache.has(kind):
		return _cache[kind]
	var skull := SurfaceTool.new()
	skull.begin(Mesh.PRIMITIVE_TRIANGLES)
	_loft(skull, 28, 18, -0.12, 1.0, func(s: float, th: float) -> Vector3:
		var a := _sample(s, [[-0.12, 0.3], [0.0, 0.95], [0.25, 1.25], [0.55, 0.98], [0.85, 0.64], [1.0, 0.14]])
		var up := _sample(s, [[-0.12, 0.3], [0.0, 0.82], [0.3, 0.9], [0.55, 0.62], [0.85, 0.42], [1.0, 0.1]])
		var pal := _sample(s, [[-0.12, 0.25], [0.0, 0.5], [0.3, 0.32], [0.85, 0.18], [1.0, 0.06]])
		var c := _sample(s, [[-0.12, 0.0], [0.3, 0.05], [1.0, -0.05]])
		var sn := sin(th)
		var cs := cos(th)
		var y := c + (up if sn > 0.0 else pal) * sn
		if sn > 0.0:
			# brow ridges over the eyes, and a low ridge down the snout
			y += 0.24 * _gauss(s, 0.33, 0.08) * _gauss(absf(cs), 0.6, 0.2) * sn
			y += 0.08 * _gauss(s, 0.7, 0.2) * _gauss(cs, 0.0, 0.25)
		return Vector3(a * cs, y, s * LENGTH))
	if kind == "dragon":
		for side in [-1.0, 1.0]:
			_horn(skull, Vector3(0.55 * side, 0.7, 0.55), Vector3(0.5 * side, 0.6, -1.0).normalized(), 2.1, 0.24, side)
			_horn(skull, Vector3(1.0 * side, 0.1, 0.45), Vector3(0.9 * side, -0.1, -1.0).normalized(), 1.1, 0.13, side)
	skull.generate_normals()
	var jaw := SurfaceTool.new()
	jaw.begin(Mesh.PRIMITIVE_TRIANGLES)
	_loft(jaw, 22, 14, 0.0, 0.92, func(s: float, th: float) -> Vector3:
		var a := 0.86 * _sample(s, [[0.0, 0.95], [0.25, 1.15], [0.55, 0.9], [0.85, 0.6], [0.92, 0.3]])
		var down := _sample(s, [[0.0, 0.62], [0.4, 0.46], [0.85, 0.26], [0.92, 0.1]])
		var sn := sin(th)
		var y := (0.1 if sn > 0.0 else down) * sn
		return Vector3(a * cos(th), y, s * LENGTH - HINGE.x))
	jaw.generate_normals()
	var glow := SurfaceTool.new()
	glow.begin(Mesh.PRIMITIVE_TRIANGLES)
	for side in [-1.0, 1.0]:
		var ez := 0.4
		var ea := _sample(ez, [[0.25, 1.25], [0.55, 0.98]])
		_blob(glow, Vector3(0.8 * ea * side, 0.5, ez * LENGTH), Vector3(0.17, 0.12, 0.26))
		_horn(glow, Vector3(0.42 * side, -0.05, 0.8 * LENGTH), Vector3(0.05 * side, -1.0, 0.15).normalized(), 0.5, 0.09, side)
	glow.generate_normals()
	var out := {"skull": skull.commit(), "jaw": jaw.commit(), "glow": glow.commit()}
	_cache[kind] = out
	return out


## A closed loft along z: `rings` sections from s0 to s1, `around` vertices round each, `fn(s, theta)` the point.
static func _loft(st: SurfaceTool, rings: int, around: int, s0: float, s1: float, fn: Callable) -> void:
	var pts := []
	for i in rings + 1:
		var s := lerpf(s0, s1, float(i) / float(rings))
		var row := []
		for j in around + 1:
			row.append(fn.call(s, TAU * float(j) / float(around)))
		pts.append(row)
	for i in rings:
		for j in around:
			var p00: Vector3 = pts[i][j]
			var p01: Vector3 = pts[i][j + 1]
			var p10: Vector3 = pts[i + 1][j]
			var p11: Vector3 = pts[i + 1][j + 1]
			var u0 := float(j) / float(around)
			var u1 := float(j + 1) / float(around)
			var v0 := float(i) / float(rings)
			var v1 := float(i + 1) / float(rings)
			_tri(st, p00, p10, p11, Vector2(u0, v0), Vector2(u0, v1), Vector2(u1, v1))
			_tri(st, p00, p11, p01, Vector2(u0, v0), Vector2(u1, v1), Vector2(u1, v0))
	# close both ends with a fan round the section's middle
	for e in [[0, true], [rings, false]]:
		var row: Array = pts[e[0]]
		var mid := Vector3.ZERO
		for j in around:
			mid += row[j]
		mid /= float(around)
		for j in around:
			if e[1]:
				_tri(st, mid, row[j + 1], row[j], Vector2(0.5, 0), Vector2(0.5, 0), Vector2(0.5, 0))
			else:
				_tri(st, mid, row[j], row[j + 1], Vector2(0.5, 1), Vector2(0.5, 1), Vector2(0.5, 1))


## A horn or fang: a cone from `base` along `dir`, bending a little down and out, `len` long, `r` thick at the base.
static func _horn(st: SurfaceTool, base: Vector3, dir: Vector3, len: float, r: float, side: float) -> void:
	var bend := Vector3(0.15 * side, -0.25, 0.0)
	_loft(st, 8, 8, 0.0, 1.0, func(s: float, th: float) -> Vector3:
		var c := base + dir * len * s + bend * len * s * s
		var t := (dir + bend * 2.0 * s).normalized()
		var n := t.cross(Vector3.UP if absf(t.y) < 0.9 else Vector3.RIGHT).normalized()
		var b := t.cross(n)
		var rr := r * (1.0 - s) + 0.005
		return c + (n * cos(th) + b * sin(th)) * rr)


## An ellipsoid of half-sizes `half` at `c`.
static func _blob(st: SurfaceTool, c: Vector3, half: Vector3) -> void:
	_loft(st, 8, 10, 0.0, 1.0, func(s: float, th: float) -> Vector3:
		var ph := PI * (s - 0.5)
		return c + Vector3(cos(ph) * cos(th) * half.x, cos(ph) * sin(th) * half.y, sin(ph) * half.z))


static func _tri(st: SurfaceTool, a: Vector3, b: Vector3, c: Vector3, ua: Vector2, ub: Vector2, uc: Vector2) -> void:
	for v in [[a, ua], [b, ub], [c, uc]]:
		st.set_color(Color(1, 1, 1, 1))
		st.set_uv(v[1])
		st.add_vertex(v[0])


## Piecewise linear through [[s, value], ...] (sorted by s), held at the ends.
static func _sample(s: float, keys: Array) -> float:
	if s <= float(keys[0][0]):
		return float(keys[0][1])
	for i in range(1, keys.size()):
		if s <= float(keys[i][0]):
			var a: Array = keys[i - 1]
			var b: Array = keys[i]
			var f := (s - float(a[0])) / maxf(float(b[0]) - float(a[0]), 0.0001)
			return lerpf(float(a[1]), float(b[1]), smoothstep(0.0, 1.0, f))
	return float(keys[keys.size() - 1][1])


static func _gauss(x: float, mu: float, sigma: float) -> float:
	var d := (x - mu) / sigma
	return exp(-d * d)
