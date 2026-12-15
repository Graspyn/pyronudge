extends RefCounted
## Built-in shapes of the mesh layer (docs/mesh-materials.md), unit sized, with UVs laid out for scrolling materials:
## U runs around (or along the arc / span), V along the height (or across the band / the chord). Normals point out.
##
## crescent     slash band in the XZ plane, outer radius 1, centred on +X; V 0 outer edge .. 1 inner edge; `inner` =
##              band width (share of the radius), thick in the middle and pointed at the ends; `arc_deg` long
## half_sphere  dome of radius 1 over the floor; V 0 at the rim .. 1 at the top
## sphere       ball of radius 1; V 0 at the bottom .. 1 at the top
## cylinder     radius 1 at y 0 to radius `top` at y 1 (default 1); open ends
## cone         radius 1 at y 0 to `top` at y 1 (default 0, a point)
## torus        ring of radius 1 around Y, tube radius `inner` (default 0.18); V around the tube
## tornado      funnel from radius 0.22 at the floor to `top` (default 1) at y 1, leaning and twisted `twist` turns
## spike        ground spike: a faceted, slightly bent 5-sided point, radius 1 at y 0, tip at y 1
## wings        a pair of curved wings spanning X -1 .. 1 from the origin, rising and swept back; U root .. tip, V
##              leading edge .. trailing edge
## beam         tube along +Z from 0 to 1, radius 1 to `top` (default 1); V along the length
## disc         flat disc in the XZ plane, radius 1 with a hole of `inner` (default 0); planar UV (X, Z -> 0..1), so
##              polar mapping in the material gives angle and radius
## quad         flat square in the XY plane, -1 .. 1, facing +Z; planar UV

const SHAPES := ["crescent", "half_sphere", "sphere", "cylinder", "cone", "torus", "tornado", "spike", "wings", "beam", "disc",
	"quad"]
## the shape's own value of `arc_deg`, `inner`, `top` and `twist` when the layer leaves them at -1
const OWN := {
	"crescent": {"arc_deg": 150.0, "inner": 0.35}, "torus": {"inner": 0.18}, "disc": {"inner": 0.0},
	"cylinder": {"top": 1.0}, "cone": {"top": 0.0}, "tornado": {"top": 1.0, "twist": 0.6}, "beam": {"top": 1.0},
}
static var _cache := {}


static func own(shape: String, field: String, value: float) -> float:
	if value >= 0.0:
		return value
	return float(OWN.get(shape, {}).get(field, 360.0 if field == "arc_deg" else 0.0))


## The mesh of a built-in shape (cached by its parameters).
static func build(shape: String, segments: int, rings: int, arc_deg: float, inner: float, top: float, twist: float) -> ArrayMesh:
	arc_deg = own(shape, "arc_deg", arc_deg)
	inner = own(shape, "inner", inner)
	top = own(shape, "top", top)
	twist = own(shape, "twist", twist)
	var key := "%s|%d|%d|%.4f|%.4f|%.4f|%.4f" % [shape, segments, rings, arc_deg, inner, top, twist]
	if _cache.has(key):
		return _cache[key]
	var nu := maxi(segments, 3)
	var nv := maxi(rings, 1)
	var span := deg_to_rad(clampf(arc_deg, 1.0, 360.0))
	var m: ArrayMesh
	match shape:
		"crescent":
			m = surface(nu, maxi(nv / 4, 2), func(u: float, v: float) -> Array:
				var a := -span * 0.5 + span * u
				var w := inner * pow(maxf(sin(u * PI), 0.0), 0.7)
				var r := 1.0 - w * v
				return [Vector3(cos(a) * r, 0.0, sin(a) * r), Vector3.UP])
		"half_sphere", "sphere":
			var lo := 0.0 if shape == "half_sphere" else -PI * 0.5
			m = surface(nu, nv, func(u: float, v: float) -> Array:
				var a := u * span
				var el := lerpf(lo, PI * 0.5, v)
				var p := Vector3(cos(a) * cos(el), sin(el), sin(a) * cos(el))
				return [p, p])
		"cylinder", "cone":
			m = surface(nu, nv, func(u: float, v: float) -> Array:
				var a := u * span
				var r := lerpf(1.0, top, v)
				var n := Vector3(cos(a), 1.0 - top, sin(a)).normalized()
				return [Vector3(cos(a) * r, v, sin(a) * r), n])
		"beam":
			m = surface(nu, nv, func(u: float, v: float) -> Array:
				var a := u * span
				var r := lerpf(1.0, top, v)
				return [Vector3(cos(a) * r, sin(a) * r, v), Vector3(cos(a), sin(a), 1.0 - top).normalized()])
		"torus":
			m = surface(nu, maxi(nv, 8), func(u: float, v: float) -> Array:
				var a := u * span
				var b := v * TAU
				var c := Vector3(cos(a), 0.0, sin(a))
				var n := c * cos(b) + Vector3.UP * sin(b)
				return [c + n * inner, n])
		"tornado":
			m = surface(nu, maxi(nv, 16), func(u: float, v: float) -> Array:
				var a := u * span + v * twist * TAU
				var r := lerpf(0.22, top, pow(v, 1.4))
				var lean := Vector3(sin(v * PI) * 0.1, 0.0, 0.0)
				var n := Vector3(cos(a), 0.6 * (0.22 - top), sin(a)).normalized()
				return [Vector3(cos(a) * r, v, sin(a) * r) + lean, n, Vector2(u, v)])
		"spike":
			m = _spike()
		"wings":
			m = _wings(nu, nv)
		"disc":
			m = surface(nu, maxi(nv / 4, 1), func(u: float, v: float) -> Array:
				var a := u * span
				var r := lerpf(1.0, inner, v)
				var p := Vector3(cos(a) * r, 0.0, sin(a) * r)
				return [p, Vector3.UP, Vector2(p.x * 0.5 + 0.5, p.z * 0.5 + 0.5)])
		"quad":
			m = surface(1, 1, func(u: float, v: float) -> Array:
				return [Vector3(u * 2.0 - 1.0, v * 2.0 - 1.0, 0.0), Vector3.BACK, Vector2(u, 1.0 - v)])
		_:
			push_error("mesh: unknown shape " + shape)
			m = build("quad", 1, 1, -1.0, -1.0, -1.0, -1.0)
	_cache[key] = m
	return m


## An indexed grid of (nu + 1) x (nv + 1) vertices: fn(u, v) returns [position, normal] or [position, normal, uv]
## (default uv = (u, v)).
static func surface(nu: int, nv: int, fn: Callable) -> ArrayMesh:
	var st := SurfaceTool.new()
	st.begin(Mesh.PRIMITIVE_TRIANGLES)
	for j in nv + 1:
		for i in nu + 1:
			var u := float(i) / nu
			var v := float(j) / nv
			var r: Array = fn.call(u, v)
			st.set_normal(r[1])
			st.set_uv(r[2] if r.size() > 2 else Vector2(u, v))
			st.add_vertex(r[0])
	for j in nv:
		for i in nu:
			var a := j * (nu + 1) + i
			var b := a + nu + 1
			for idx in [a, b, a + 1, a + 1, b, b + 1]:
				st.add_index(idx)
	return st.commit()


## Faceted ground spike: 5 sides, flat normals, bent a little, V up the height, U around.
static func _spike() -> ArrayMesh:
	var st := SurfaceTool.new()
	st.begin(Mesh.PRIMITIVE_TRIANGLES)
	var n := 5
	var tip := Vector3(0.12, 1.0, 0.05)
	var mid_h := 0.45
	for i in n:
		var a0 := float(i) / n * TAU
		var a1 := float(i + 1) / n * TAU
		var r0 := 1.0 + 0.12 * sin(i * 2.7)
		var r1 := 1.0 + 0.12 * sin((i + 1) * 2.7)
		var b0 := Vector3(cos(a0) * r0, 0.0, sin(a0) * r0)
		var b1 := Vector3(cos(a1) * r1, 0.0, sin(a1) * r1)
		var m0 := b0 * 0.5 + Vector3(0.05, mid_h, 0.02)
		var m1 := b1 * 0.5 + Vector3(0.05, mid_h, 0.02)
		var u0 := float(i) / n
		var u1 := float(i + 1) / n
		for tri in [[b0, b1, m1, Vector2(u0, 0), Vector2(u1, 0), Vector2(u1, mid_h)],
				[b0, m1, m0, Vector2(u0, 0), Vector2(u1, mid_h), Vector2(u0, mid_h)],
				[m0, m1, tip, Vector2(u0, mid_h), Vector2(u1, mid_h), Vector2((u0 + u1) * 0.5, 1.0)]]:
			var nrm: Vector3 = (tri[1] - tri[0]).cross(tri[2] - tri[0]).normalized() * -1.0
			for k in 3:
				st.set_normal(nrm)
				st.set_uv(tri[3 + k])
				st.add_vertex(tri[k])
	return st.commit()


## A pair of curved wings: each spans 0 .. 1 out from the root, the leading edge rises and sweeps back, the chord
## shrinks to the tip with a scalloped trailing edge (feather tips).
static func _wings(nu: int, nv: int) -> ArrayMesh:
	var st := SurfaceTool.new()
	st.begin(Mesh.PRIMITIVE_TRIANGLES)
	var cols := maxi(nu / 2, 8)
	var rows := maxi(nv / 3, 3)
	for side in [-1.0, 1.0]:
		var base := 0
		var pts := []
		for j in rows + 1:
			for i in cols + 1:
				var u := float(i) / cols
				var v := float(j) / rows
				var lead := Vector3(u, 0.42 * sin(u * PI * 0.75), -0.25 * u * u)
				var chord := 0.62 * pow(1.0 - u, 0.6) + 0.12 + 0.06 * absf(sin(u * PI * 5.0))
				var p := lead + Vector3(-0.08 * v, -chord * v, -0.22 * chord * v)
				p.x *= side
				pts.append(p)
				st.set_uv(Vector2(u, v))
				st.set_normal(Vector3(0, 0.25, 1).normalized())
				st.add_vertex(p)
		for j in rows:
			for i in cols:
				var a := base + j * (cols + 1) + i
				var b := a + cols + 1
				for idx in ([a, b, a + 1, a + 1, b, b + 1] if side > 0.0 else [a, a + 1, b, a + 1, b + 1, b]):
					st.add_index(idx + (0 if side < 0.0 else (rows + 1) * (cols + 1)))
	st.generate_normals()
	return st.commit()


## The mesh repeated `copies` times on a ring of `radius` (m, before the layer's size), each scaled by `piece`, turned to
## face out, with seeded jitter of angle, distance, size and lean (`jitter` 0..1). One unscaled copy at the centre
## returns the mesh itself.
static func copies(mesh: Mesh, count: int, radius: float, jitter: float, seed: int, piece := Vector3.ONE) -> Mesh:
	if count <= 1 and radius == 0.0 and piece == Vector3.ONE:
		return mesh
	var rng := RandomNumberGenerator.new()
	rng.seed = seed
	var st := SurfaceTool.new()
	for i in maxi(count, 1):
		var a := float(i) / maxi(count, 1) * TAU + rng.randf_range(-0.5, 0.5) * jitter * TAU / maxi(count, 1)
		var d := radius * (1.0 + rng.randf_range(-0.35, 0.35) * jitter)
		var s := 1.0 + rng.randf_range(-0.45, 0.3) * jitter
		var lean := rng.randf_range(-0.35, 0.35) * jitter
		var b := Basis(Vector3.UP, -a) * Basis(Vector3.FORWARD, -lean - 0.25 * jitter) * Basis.from_scale(piece * s)
		for surf in mesh.get_surface_count():
			st.append_from(mesh, surf, Transform3D(b, Vector3(cos(a) * d, 0.0, sin(a) * d)))
	return st.commit()
