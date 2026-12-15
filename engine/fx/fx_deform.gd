extends RefCounted
## Deformers (docs/any-shape-any-motion.md, step 2): a stack of shape changes on the vertices of a mesh, sweep or
## instances layer (its `deform` list), run in the vertex shader (fx_deform.gdshaderinc), so they stay cheap and work in
## the web player. Each entry is a Dictionary:
##   {"type": "bend", "amount": 60, "axis": "y", "dir": [1, 0, 0], "keys": {"amount": [[0, 0], [1, 90]]}}
## `from` and `to` set the range along `axis` in the mesh's own units (default: the mesh's bounds); `keys` animate any
## number over the layer's life (as the material stack's keys). At most 6 per layer, applied in order.

const MatStack := preload("res://fx/fx_material.gd")
const Curves := preload("res://fx/fx_curves.gd")

const MAX := 6
const TYPES := {"bend": 1, "twist": 2, "taper": 3, "wave": 4, "noise": 5, "squash": 6, "inflate": 7, "melt": 8, "shatter": 9,
	"curve": 10}
## fields shared by every type
const COMMON := {"axis": ["y", "x, y or z: the direction the range runs along"],
	"from": [-1.0, "range start along the axis (mesh units); -1 = the mesh's lowest point"],
	"to": [-1.0, "range end; -1 = the mesh's highest point"]}
## type -> field -> [default, what it does]. Read by dump_schema.gd for the schema and the capability catalogue.
const FIELDS := {
	"bend": {"amount": [45.0, "degrees bent over the range"], "dir": [[1, 0, 0], "direction it bends towards"]},
	"twist": {"amount": [180.0, "degrees turned from the range start to its end"], "speed": [0.0, "degrees per second it keeps turning"]},
	"taper": {"amount": [0.3, "size of the cross-section at the range end (1 = none)"]},
	"wave": {"amount": [0.2, "units sideways"], "freq": [1.5, "waves over the range"], "speed": [1.0, "waves per second"],
		"dir": [[1, 0, 0], "direction of the wave"], "root": [0.0, "share of the wave at the range start"]},
	"noise": {"amount": [0.1, "units along the normal"], "freq": [3.0, "bumps per unit"], "speed": [0.5, "how fast it changes"],
		"root": [1.0, "share at the range start"]},
	"squash": {"amount": [1.0, "stretch along the axis (0.5 squashed, 2 stretched); the width keeps the volume"]},
	"inflate": {"amount": [0.1, "units out along the normal"], "freq": [0.0, "bulges along the axis (0 = all at once)"],
		"speed": [1.5, "bulges per second"]},
	"melt": {"amount": [0.5, "0 solid .. 1 a puddle"], "freq": [3.0, "drips per unit"], "spread": [0.5, "how far the bottom spreads"]},
	"shatter": {"at": [0.5, "share of the life it breaks"], "cells": [24, "pieces"], "force": [3.0, "units per second outwards"],
		"gravity": [9.0, "units per second squared"], "spin": [360.0, "degrees per second each piece tumbles"],
		"origin": [[0, 0, 0], "where the break comes from (mesh units); [0, 0, 0] = the mesh's middle"],
		"vanish": [0.8, "seconds after the break the pieces start to shrink away (-1 = never)"]},
	"curve": {"curve": [{"source": "helix", "from": [0, 0, 0], "to": [0, 2, 0]}, "a curve (fx_curves.gd) the mesh's axis is laid along"],
		"points": [32, "samples along the curve"]},
}
const AXES := {"x": 0.0, "y": 1.0, "z": 2.0}


static func active(list: Array) -> bool:
	for d in list:
		if d is Dictionary and TYPES.has(str(d.get("type", ""))):
			return true
	return false


## The shatter entry of a list, or {}.
static func shatter_of(list: Array) -> Dictionary:
	for d in list:
		if d is Dictionary and str(d.get("type", "")) == "shatter":
			return d
	return {}


static func _num(d: Dictionary, name: String, def: float, k: float) -> float:
	var v = d.get(name, def)
	var keys = d.get("keys", {})
	if keys is Dictionary and keys.has(name):
		v = MatStack.sample(keys[name], k, v)
	return float(v) if typeof(v) in [TYPE_FLOAT, TYPE_INT] else def


static func _vec(d: Dictionary, name: String, def: Vector3) -> Vector3:
	var v = d.get(name, null)
	if v is Array and v.size() >= 3:
		return Vector3(float(v[0]), float(v[1]), float(v[2]))
	return def


static func _def(type: String, field: String) -> float:
	var f: Dictionary = FIELDS.get(type, {})
	return float(f[field][0]) if f.has(field) and typeof(f[field][0]) in [TYPE_FLOAT, TYPE_INT] else 0.0


## Sets the deformer uniforms for life share `k` and local time `t`. `mesh_aabb` is the mesh's bounds (its own units),
## `scale` the layer's scale of the mesh (deformers work on the scaled shape, so a bend of a tall thin cylinder bends
## like the shape that is shown); `curve_pts` the curve deformer's [points, tangents, normals] in that scaled space.
static func apply(m: ShaderMaterial, list: Array, k: float, t: float, life: float, mesh_aabb: AABB, curve_pts: Array = [],
		scale := Vector3.ONE) -> void:
	var aabb := AABB(mesh_aabb.position * scale, mesh_aabb.size * scale).abs()
	m.set_shader_parameter("def_scale", scale)
	var a := PackedVector4Array()
	var b := PackedVector4Array()
	var c := PackedVector4Array()
	a.resize(MAX)
	b.resize(MAX)
	c.resize(MAX)
	var n := 0
	for d in list:
		if n >= MAX or not (d is Dictionary) or not TYPES.has(str(d.get("type", ""))):
			continue
		var type := str(d["type"])
		var ax := float(AXES.get(str(d.get("axis", "y")), 1.0))
		var lo := aabb.position[int(ax)]
		var hi := aabb.end[int(ax)]
		var h0 := _num(d, "from", -1.0, k)
		var h1 := _num(d, "to", -1.0, k)
		if h0 == -1.0:
			h0 = lo
		if h1 == -1.0:
			h1 = hi
		var amount := _num(d, "amount", _def(type, "amount"), k)
		var dir := _vec(d, "dir", Vector3(1, 0, 0))
		var extra := 0.0
		var extra2 := 0.0
		var freq := _num(d, "freq", _def(type, "freq"), k)
		var speed := _num(d, "speed", _def(type, "speed"), k)
		match type:
			"wave", "noise":
				extra = _num(d, "root", _def(type, "root"), k)
			"melt":
				extra = _num(d, "spread", _def(type, "spread"), k)
			"shatter":
				amount = t - _num(d, "at", 0.5, k) * life
				freq = _num(d, "force", 3.0, k)
				speed = _num(d, "vanish", 0.8, k)
				extra = _num(d, "spin", 360.0, k)
				extra2 = _num(d, "gravity", 9.0, k)
				dir = _vec(d, "origin", Vector3.ZERO)
				if dir == Vector3.ZERO:
					dir = aabb.get_center()
				h0 = aabb.position.y
		a[n] = Vector4(TYPES[type], amount, h0, h1)
		b[n] = Vector4(freq, speed, ax, extra)
		c[n] = Vector4(dir.x, dir.y, dir.z, extra2)
		n += 1
	m.set_shader_parameter("def_n", n)
	m.set_shader_parameter("def_a", a)
	m.set_shader_parameter("def_b", b)
	m.set_shader_parameter("def_c", c)
	if curve_pts.size() == 3:
		var cp: PackedVector3Array = curve_pts[0]
		var ct: PackedVector3Array = curve_pts[1]
		var cn: PackedVector3Array = curve_pts[2]
		var p4 := PackedVector4Array()
		var t4 := PackedVector4Array()
		var n4 := PackedVector4Array()
		p4.resize(33)
		t4.resize(33)
		n4.resize(33)
		var cnt := mini(cp.size(), 33)
		for i in cnt:
			p4[i] = Vector4(cp[i].x, cp[i].y, cp[i].z, 0.0)
			t4[i] = Vector4(ct[i].x, ct[i].y, ct[i].z, 0.0)
			n4[i] = Vector4(cn[i].x, cn[i].y, cn[i].z, 0.0)
		m.set_shader_parameter("crv_count", cnt)
		m.set_shader_parameter("crv_p", p4)
		m.set_shader_parameter("crv_t", t4)
		m.set_shader_parameter("crv_n", n4)


## The scale of the mesh in `mi`'s transform (its size), without the effect's scale `sm`.
static func scale_of(mi: Node3D, sm: float) -> Vector3:
	return mi.transform.basis.get_scale() / maxf(sm, 0.0001)


## The curve deformer's curve at local time `t`, in the scaled mesh space of `mi`: [points, tangents, normals].
static func curve_in_mesh(list: Array, inst, node: Node3D, mi: Node3D, layer, t: float) -> Array:
	var spec := {}
	var cnt := 32
	for d in list:
		if d is Dictionary and str(d.get("type", "")) == "curve":
			spec = d.get("curve", {}) if d.get("curve", {}) is Dictionary else {}
			cnt = clampi(int(d.get("points", 32)), 2, 32)
	if spec.is_empty():
		return []
	var ctx := Curves.Ctx.new()
	ctx.inst = inst
	ctx.node = node
	ctx.life = layer.life
	ctx.start = layer.start
	ctx.t = t
	ctx.seed = inst.rng.seed if inst != null else 0
	var co := Curves.evaluate(spec, ctx, cnt, 0)
	var sm: float = inst.scale_mul if inst != null else 1.0
	# the mesh's transform without its scale: rotation and position (the shader applies the scale itself)
	var xf := mi.transform
	var inv := Transform3D(xf.basis.orthonormalized(), xf.origin / maxf(sm, 0.0001)).affine_inverse()
	var pts := PackedVector3Array()
	for p in co.pts:
		pts.append(inv * p)
	var fr := Curves.frames(pts, inv.basis * co.hint if co.hint != Vector3.ZERO else Vector3.ZERO)
	return [pts, fr[0], fr[1]]


## The mesh broken into `cells` pieces (shatter): the triangles of each piece share a cell, every vertex carries its
## cell's centre and a seeded number in CUSTOM0 (the shader moves the pieces). Triangles are split from each other.
static func fracture(mesh: Mesh, cells: int, seed: int) -> ArrayMesh:
	var out := ArrayMesh.new()
	if mesh == null:
		return out
	var aabb := mesh.get_aabb()
	var rng := RandomNumberGenerator.new()
	rng.seed = seed
	var seeds := []
	for i in maxi(cells, 1):
		seeds.append(aabb.position + Vector3(rng.randf(), rng.randf(), rng.randf()) * aabb.size)
	var rnd := []
	for i in seeds.size():
		rnd.append(0.05 + 0.95 * rng.randf())
	for si in mesh.get_surface_count():
		var arr := mesh.surface_get_arrays(si)
		var verts: PackedVector3Array = arr[Mesh.ARRAY_VERTEX]
		var norms = arr[Mesh.ARRAY_NORMAL]
		var uvs = arr[Mesh.ARRAY_TEX_UV]
		var cols = arr[Mesh.ARRAY_COLOR]
		var idx = arr[Mesh.ARRAY_INDEX]
		var order := PackedInt32Array()
		if idx is PackedInt32Array and not idx.is_empty():
			order = idx
		else:
			for i in verts.size():
				order.append(i)
		var tri_cell := PackedInt32Array()
		var sums := []
		var counts := []
		for i in seeds.size():
			sums.append(Vector3.ZERO)
			counts.append(0)
		for ti in order.size() / 3:
			var ctr := (verts[order[ti * 3]] + verts[order[ti * 3 + 1]] + verts[order[ti * 3 + 2]]) / 3.0
			var best := 0
			var bd := INF
			for i in seeds.size():
				var dd := ctr.distance_squared_to(seeds[i])
				if dd < bd:
					bd = dd
					best = i
			tri_cell.append(best)
			sums[best] += ctr
			counts[best] += 1
		var v2 := PackedVector3Array()
		var n2 := PackedVector3Array()
		var u2 := PackedVector2Array()
		var c2 := PackedColorArray()
		var cu := PackedFloat32Array()
		for ti in order.size() / 3:
			var cell := tri_cell[ti]
			var cc: Vector3 = sums[cell] / float(maxi(counts[cell], 1))
			for j in 3:
				var vi := order[ti * 3 + j]
				v2.append(verts[vi])
				n2.append(norms[vi] if norms is PackedVector3Array and norms.size() > vi else Vector3.UP)
				u2.append(uvs[vi] if uvs is PackedVector2Array and uvs.size() > vi else Vector2.ZERO)
				c2.append(cols[vi] if cols is PackedColorArray and cols.size() > vi else Color(1, 1, 1, 1))
				cu.append_array([cc.x, cc.y, cc.z, rnd[cell]])
		var a2 := []
		a2.resize(Mesh.ARRAY_MAX)
		a2[Mesh.ARRAY_VERTEX] = v2
		a2[Mesh.ARRAY_NORMAL] = n2
		a2[Mesh.ARRAY_TEX_UV] = u2
		a2[Mesh.ARRAY_COLOR] = c2
		a2[Mesh.ARRAY_CUSTOM0] = cu
		out.add_surface_from_arrays(Mesh.PRIMITIVE_TRIANGLES, a2, [], {},
			Mesh.ARRAY_CUSTOM_RGBA_FLOAT << Mesh.ARRAY_FORMAT_CUSTOM0_SHIFT)
	return out
