extends RefCounted
## Short ribbon trails behind particles (plan D2): sparks and debris draw where each piece was over the last `ribbon`
## seconds as one camera-facing strip per piece. All strips of a layer are one mesh (one draw call), rebuilt each frame
## in world space from the pieces' recorded paths, so a held frame is the same picture every time.
## The strip is widest and brightest at the piece and narrows and fades to nothing at its end.

## Points along each strip, the piece included.
const POINTS := 8


## A mesh node for a layer's ribbons, drawn with the layer's own material on `texture`. A child of the layer's node
## (it shows and hides with it) that ignores the node's transform: strips are built in world space.
static func make(inst, layer, texture: String) -> MeshInstance3D:
	var mi := MeshInstance3D.new()
	mi.name = "Ribbons"
	mi.top_level = true
	mi.mesh = ArrayMesh.new()
	mi.material_override = layer.make_material(inst, inst.lib.tex(texture))
	mi.cast_shadow = GeometryInstance3D.SHADOW_CASTING_SETTING_OFF
	return mi


## Draws `strips`: each {"pts": PackedVector3Array in world space, the piece first, "w": half width at the piece,
## "heat": ramp value (vertex colour red), "a": alpha at the piece}. Strips with fewer than 2 points are skipped.
static func draw(mi: MeshInstance3D, cam_pos: Vector3, strips: Array) -> void:
	var am := mi.mesh as ArrayMesh
	am.clear_surfaces()
	var verts := PackedVector3Array()
	var uvs := PackedVector2Array()
	var cols := PackedColorArray()
	var idx := PackedInt32Array()
	for s: Dictionary in strips:
		var pts: PackedVector3Array = s["pts"]
		var n := pts.size()
		if n < 2:
			continue
		var w: float = s["w"]
		var heat: float = s["heat"]
		var a: float = s["a"]
		var base := verts.size()
		for i in n:
			var u := float(i) / float(n - 1)
			var tan_v := (pts[maxi(i - 1, 0)] - pts[mini(i + 1, n - 1)])
			if tan_v.length_squared() < 1e-10:
				tan_v = Vector3.UP
			var side := tan_v.cross(cam_pos - pts[i]).normalized() * w * (1.0 - u * 0.85)
			verts.append(pts[i] + side)
			verts.append(pts[i] - side)
			uvs.append(Vector2(u, 0.0))
			uvs.append(Vector2(u, 1.0))
			var c := Color(heat * (1.0 - 0.35 * u), 1, 1, a * (1.0 - u) * (1.0 - u))
			cols.append(c)
			cols.append(c)
		for i in n - 1:
			var v := base + i * 2
			idx.append_array([v, v + 1, v + 2, v + 1, v + 3, v + 2])
	if idx.is_empty():
		return
	var arr := []
	arr.resize(Mesh.ARRAY_MAX)
	arr[Mesh.ARRAY_VERTEX] = verts
	arr[Mesh.ARRAY_TEX_UV] = uvs
	arr[Mesh.ARRAY_COLOR] = cols
	arr[Mesh.ARRAY_INDEX] = idx
	am.add_surface_from_arrays(Mesh.PRIMITIVE_TRIANGLES, arr)


## Records a piece's position after a simulation step, keeping the last `keep` positions (newest last).
static func record(s: Dictionary, p: Vector3, keep: int) -> void:
	if not s.has("trail"):
		s["trail"] = PackedVector3Array()
	var h: PackedVector3Array = s["trail"]
	h.append(p)
	if h.size() > keep:
		h = h.slice(h.size() - keep)
	s["trail"] = h


## The piece's past positions for its strip: POINTS - 1 points spread over the last `steps` recorded steps, newest
## first (fewer when the piece is younger). The piece's current position is not included.
static func past(s: Dictionary, steps: int) -> PackedVector3Array:
	var out := PackedVector3Array()
	if not s.has("trail"):
		return out
	var h: PackedVector3Array = s["trail"]
	var n := h.size()
	for j in range(1, POINTS):
		var back := int(round(float(j) * float(steps) / float(POINTS - 1)))
		if back >= n:
			if n > 0 and (out.is_empty() or out[out.size() - 1] != h[0]):
				out.append(h[0])
			break
		out.append(h[n - 1 - back])
	return out
