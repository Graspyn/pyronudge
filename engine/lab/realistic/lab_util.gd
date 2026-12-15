extends RefCounted
## Helpers shared by bench.gd and look.gd: strips (ribbons and bolts) rebuilt into an ImmediateMesh, branching
## bolts, a simple mannequin, a dark stage and picture metrics.

const STRIP_SHADER := preload("res://glow_strip.gdshader")


static func strip_material(tint: Color, energy: float, sharp := 4.0, radial := false) -> ShaderMaterial:
	var m := ShaderMaterial.new()
	m.shader = STRIP_SHADER
	m.set_shader_parameter("tint", tint)
	m.set_shader_parameter("energy", energy)
	m.set_shader_parameter("sharp", sharp)
	m.set_shader_parameter("radial", 1.0 if radial else 0.0)
	return m


## Appends one strip along `pts` to an ImmediateMesh surface that is already begun (PRIMITIVE_TRIANGLES).
## side: if `face` is a Vector3.ZERO the strip faces the camera position `eye`, else it lies across `face`
## (the strip's width runs along cross(direction, face)). widths / alphas are per point.
static func add_strip(im: ImmediateMesh, pts: PackedVector3Array, widths: PackedFloat32Array,
		alphas: PackedFloat32Array, eye: Vector3, face := Vector3.ZERO) -> void:
	var n := pts.size()
	if n < 2:
		return
	var lefts := PackedVector3Array()
	var rights := PackedVector3Array()
	lefts.resize(n)
	rights.resize(n)
	for i in n:
		var d: Vector3 = pts[mini(i + 1, n - 1)] - pts[maxi(i - 1, 0)]
		var axis := face if face != Vector3.ZERO else (eye - pts[i])
		var s := d.cross(axis)
		if s.length_squared() < 1e-10:
			s = Vector3.UP
		s = s.normalized() * widths[i] * 0.5
		lefts[i] = pts[i] - s
		rights[i] = pts[i] + s
	for i in n - 1:
		var a0 := alphas[i]
		var a1 := alphas[i + 1]
		var u0 := float(i) / (n - 1)
		var u1 := float(i + 1) / (n - 1)
		_v(im, lefts[i], Vector2(u0, 0), a0)
		_v(im, rights[i], Vector2(u0, 1), a0)
		_v(im, rights[i + 1], Vector2(u1, 1), a1)
		_v(im, lefts[i], Vector2(u0, 0), a0)
		_v(im, rights[i + 1], Vector2(u1, 1), a1)
		_v(im, lefts[i + 1], Vector2(u1, 0), a1)


static func _v(im: ImmediateMesh, p: Vector3, uv: Vector2, a: float) -> void:
	im.surface_set_color(Color(1, 1, 1, a))
	im.surface_set_uv(uv)
	im.surface_add_vertex(p)


## A jagged bolt from a to b by midpoint displacement. jag = displacement as a share of the segment length.
## `flat` keeps the displacement in the plane normal to `flat` (bolts that crawl on the floor).
static func bolt(a: Vector3, b: Vector3, rng: RandomNumberGenerator, levels := 5, jag := 0.22,
		flat := Vector3.ZERO) -> PackedVector3Array:
	var pts := PackedVector3Array([a, b])
	for _l in levels:
		var nxt := PackedVector3Array()
		for i in pts.size() - 1:
			var p0 := pts[i]
			var p1 := pts[i + 1]
			var d := p1 - p0
			var len := d.length()
			var off := Vector3(rng.randf_range(-1, 1), rng.randf_range(-1, 1), rng.randf_range(-1, 1))
			if flat != Vector3.ZERO:
				off = off - flat * off.dot(flat)
			off = off - d.normalized() * off.dot(d.normalized())
			nxt.append(p0)
			nxt.append((p0 + p1) * 0.5 + off * len * jag)
		nxt.append(pts[pts.size() - 1])
		pts = nxt
	return pts


## A bolt plus `branches` side bolts that start on it. Returns an Array of PackedVector3Array.
static func branching_bolt(a: Vector3, b: Vector3, rng: RandomNumberGenerator, branches := 3, jag := 0.22,
		flat := Vector3.ZERO) -> Array:
	var main := bolt(a, b, rng, 5, jag, flat)
	var out := [main]
	var len := a.distance_to(b)
	for _i in branches:
		var k := rng.randi_range(4, main.size() - 6)
		var p := main[k]
		var dir := (main[k + 2] - main[k]).normalized()
		var side := Vector3(rng.randf_range(-1, 1), rng.randf_range(-1, 1), rng.randf_range(-1, 1))
		if flat != Vector3.ZERO:
			side = side - flat * side.dot(flat)
		var e := p + (dir + side * 0.9).normalized() * len * rng.randf_range(0.15, 0.35)
		out.append(bolt(p, e, rng, 4, jag, flat))
	return out


## Draws bolts (core + wide soft halo) into two ImmediateMeshes that are cleared here.
static func draw_bolts(core: ImmediateMesh, halo: ImmediateMesh, bolts: Array, eye: Vector3, width: float,
		alpha := 1.0, face := Vector3.ZERO) -> void:
	core.clear_surfaces()
	halo.clear_surfaces()
	if bolts.is_empty() or alpha <= 0.0:
		return
	for pair in [[core, 1.0], [halo, 6.0]]:
		var im: ImmediateMesh = pair[0]
		im.surface_begin(Mesh.PRIMITIVE_TRIANGLES)
		for bi in bolts.size():
			var pts: PackedVector3Array = bolts[bi]
			var w := PackedFloat32Array()
			var al := PackedFloat32Array()
			var main_w: float = width * (1.0 if bi == 0 else 0.6) * pair[1]
			for i in pts.size():
				var u := float(i) / (pts.size() - 1)
				w.append(main_w * (1.0 - 0.5 * u if bi > 0 else 1.0))
				al.append(alpha * (1.0 - u * u if bi > 0 else 1.0))
			add_strip(im, pts, w, al, eye, face)
		im.surface_end()


static func mesh_node(parent: Node, mesh: Mesh, mat: Material, pos := Vector3.ZERO) -> MeshInstance3D:
	var mi := MeshInstance3D.new()
	mi.mesh = mesh
	mi.material_override = mat
	mi.position = pos
	parent.add_child(mi)
	return mi


static func immediate(parent: Node, mat: Material) -> ImmediateMesh:
	var im := ImmediateMesh.new()
	var mi := mesh_node(parent, im, mat)
	mi.cast_shadow = GeometryInstance3D.SHADOW_CASTING_SETTING_OFF
	mi.custom_aabb = AABB(Vector3(-50, -50, -50), Vector3(100, 100, 100))
	return im


## Dark floor, dim fill light, camera. Returns the camera.
static func stage(parent: Node3D, eye: Vector3, target: Vector3, fov: float, floor_rough := 0.8) -> Camera3D:
	var floor_mat := StandardMaterial3D.new()
	floor_mat.albedo_color = Color(0.13, 0.135, 0.15)
	floor_mat.roughness = floor_rough
	var plane := PlaneMesh.new()
	plane.size = Vector2(120, 120)
	mesh_node(parent, plane, floor_mat)
	var cam := Camera3D.new()
	cam.fov = fov
	parent.add_child(cam)
	cam.look_at_from_position(eye, target)
	cam.current = true
	return cam


static func limb(parent: Node, a: Vector3, b: Vector3, r: float, mat: Material) -> void:
	var c := CapsuleMesh.new()
	c.radius = r
	c.height = a.distance_to(b) + 2 * r
	var mi := mesh_node(parent, c, mat, (a + b) * 0.5)
	var y := (b - a).normalized()
	var x := y.cross(Vector3.FORWARD if absf(y.z) < 0.9 else Vector3.RIGHT).normalized()
	mi.basis = Basis(x, y, x.cross(y))


## A grey mannequin in a lunge, sword in the right hand. Returns the sword tip position.
static func mannequin(parent: Node3D) -> Vector3:
	var m := StandardMaterial3D.new()
	m.albedo_color = Color(0.32, 0.33, 0.36)
	m.roughness = 0.45
	m.metallic = 0.25
	var hip := Vector3(0, 0.95, 0)
	var chest := Vector3(0.05, 1.42, 0.04)
	limb(parent, hip, chest, 0.17, m)
	var head := SphereMesh.new()
	head.radius = 0.12
	head.height = 0.27
	mesh_node(parent, head, m, Vector3(0.07, 1.72, 0.06))
	limb(parent, Vector3(-0.12, 0.92, 0), Vector3(-0.42, 0.52, 0.28), 0.08, m)
	limb(parent, Vector3(-0.42, 0.52, 0.28), Vector3(-0.62, 0.08, 0.36), 0.065, m)
	limb(parent, Vector3(0.12, 0.92, 0), Vector3(0.48, 0.5, -0.12), 0.08, m)
	limb(parent, Vector3(0.48, 0.5, -0.12), Vector3(0.82, 0.08, -0.32), 0.065, m)
	limb(parent, Vector3(0.22, 1.42, 0.02), Vector3(0.52, 1.33, 0.14), 0.06, m)
	limb(parent, Vector3(0.52, 1.33, 0.14), Vector3(0.82, 1.24, 0.24), 0.05, m)
	limb(parent, Vector3(-0.2, 1.42, 0.04), Vector3(-0.42, 1.2, 0.18), 0.06, m)
	limb(parent, Vector3(-0.42, 1.2, 0.18), Vector3(-0.55, 1.0, 0.3), 0.05, m)
	var blade := StandardMaterial3D.new()
	blade.albedo_color = Color(0.5, 0.55, 0.62)
	blade.metallic = 0.8
	blade.roughness = 0.25
	var tip := Vector3(1.85, 0.98, 0.55)
	limb(parent, Vector3(0.85, 1.23, 0.25), tip, 0.015, blade)
	return tip


static func lum(c: Color) -> float:
	return 0.2126 * c.r + 0.7152 * c.g + 0.0722 * c.b


static func clip(img: Image, r: Rect2i) -> Rect2i:
	return r.intersection(Rect2i(0, 0, img.get_width(), img.get_height()))


## Pixels (sampled every `step` px) whose luminance is above `thr`, inside r. Counted in full-resolution pixels.
static func bright_px(img: Image, r: Rect2i, thr := 0.5, step := 2) -> int:
	r = clip(img, r)
	var n := 0
	for y in range(r.position.y, r.end.y, step):
		for x in range(r.position.x, r.end.x, step):
			if lum(img.get_pixel(x, y)) > thr:
				n += 1
	return n * step * step


static func mean_lum(img: Image, r: Rect2i, step := 2) -> float:
	r = clip(img, r)
	var s := 0.0
	var n := 0
	for y in range(r.position.y, r.end.y, step):
		for x in range(r.position.x, r.end.x, step):
			s += lum(img.get_pixel(x, y))
			n += 1
	return s / maxi(n, 1)


## Pixels that differ by more than thr on any channel between a and b, inside r.
static func diff_px(a: Image, b: Image, r: Rect2i, thr := 0.1, step := 2) -> int:
	r = clip(a, r)
	var n := 0
	for y in range(r.position.y, r.end.y, step):
		for x in range(r.position.x, r.end.x, step):
			var p := a.get_pixel(x, y)
			var q := b.get_pixel(x, y)
			if maxf(maxf(absf(p.r - q.r), absf(p.g - q.g)), absf(p.b - q.b)) > thr:
				n += 1
	return n * step * step


## Screen rect around world points.
static func screen_rect(cam: Camera3D, pts: Array) -> Rect2i:
	var r := Rect2()
	for i in pts.size():
		var s := cam.unproject_position(pts[i])
		r = Rect2(s, Vector2.ZERO) if i == 0 else r.expand(s)
	return Rect2i(r.position.floor(), r.size.ceil())
