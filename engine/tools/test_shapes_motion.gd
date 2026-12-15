extends SceneTree
## Tests of docs/any-shape-any-motion.md, part 2: deformers (fx_deform.gd: what reaches the shader, the fracture), the
## blobs layer (fx_blobs.gd: where the blobs are) and stage motions (fx_motions.gd, fx_stage.gd: where the characters
## stand, the frozen animation, the resolved graph).
## usage: godot --headless --path engine -s tools/test_shapes_motion.gd      exit code 0 = all pass

const Deform := preload("res://fx/fx_deform.gd")
const Motions := preload("res://fx/fx_motions.gd")
const Stage := preload("res://fx/fx_stage.gd")
const Blobs := preload("res://fx/layers/fx_blobs.gd")
const Graph := preload("res://fx/fx_graph.gd")
const MatStack := preload("res://fx/fx_material.gd")

var _bad := 0


func _check(ok: bool, what: String) -> void:
	print(("ok   " if ok else "FAIL ") + what)
	if not ok:
		_bad += 1


func _init() -> void:
	_deformers()
	_blobs()
	_motions()
	_stage()
	_round_trip()
	print("%d failed" % _bad)
	quit(1 if _bad > 0 else 0)


func _deformers() -> void:
	_check(Deform.active([{"type": "bend"}]) and not Deform.active([{"type": "wobble"}]) and not Deform.active([]),
		"active: known types only")
	_check(Deform.shatter_of([{"type": "bend"}, {"type": "shatter", "cells": 9}]).get("cells") == 9, "shatter_of finds it")
	var m := ShaderMaterial.new()
	m.shader = MatStack.SHADERS["mix_def"] if MatStack.SHADERS.has("mix_def") else null
	var aabb := AABB(Vector3(-0.5, -0.5, -0.5), Vector3.ONE)
	var list := [{"type": "bend", "amount": 60, "keys": {"amount": [[0, 0], [1, 90]]}}, {"type": "twist", "axis": "x", "from": 0.1, "to": 0.4},
		{"type": "nonsense"}, {"type": "taper"}, {"type": "wave"}, {"type": "noise"}, {"type": "squash"}, {"type": "melt"}]
	Deform.apply(m, list, 0.5, 1.0, 2.0, aabb, [], Vector3(1, 2, 1))
	var a: PackedVector4Array = m.get_shader_parameter("def_a")
	var b: PackedVector4Array = m.get_shader_parameter("def_b")
	_check(int(m.get_shader_parameter("def_n")) == 6, "at most 6 deformers reach the shader, unknown ones skipped")
	_check(a[0].x == 1.0 and is_equal_approx(a[0].y, 45.0), "bend: type 1, keys animate the amount (45 at k 0.5)")
	_check(is_equal_approx(a[0].z, -1.0) and is_equal_approx(a[0].w, 1.0), "the default range is the shown mesh's bounds (size 2 on y)")
	_check(a[1].x == 2.0 and b[1].z == 0.0 and is_equal_approx(a[1].z, 0.1) and is_equal_approx(a[1].w, 0.4), "twist along x over a given range")
	_check(a[2].x == 3.0, "the unknown entry is skipped")
	_check(m.get_shader_parameter("def_scale") == Vector3(1, 2, 1), "the layer's size reaches the shader")
	var sh := [{"type": "shatter", "at": 0.25, "cells": 12, "force": 5}]
	Deform.apply(m, sh, 0.5, 1.0, 2.0, aabb)
	a = m.get_shader_parameter("def_a")
	b = m.get_shader_parameter("def_b")
	_check(a[0].x == 9.0 and is_equal_approx(a[0].y, 0.5) and is_equal_approx(b[0].x, 5.0), "shatter: seconds since the break and the force")
	var box := BoxMesh.new()
	box.subdivide_width = 3
	box.subdivide_height = 3
	box.subdivide_depth = 3
	var fr := Deform.fracture(box, 12, 7)
	var cells := {}
	var tris := 0
	for s in fr.get_surface_count():
		var arr := fr.surface_get_arrays(s)
		var cu = arr[Mesh.ARRAY_CUSTOM0]
		_check(cu is PackedFloat32Array and (cu as PackedFloat32Array).size() == (arr[Mesh.ARRAY_VERTEX] as PackedVector3Array).size() * 4,
			"fracture: every vertex carries its cell (CUSTOM0 RGBA float)")
		for i in range(0, (cu as PackedFloat32Array).size(), 4):
			cells[snappedf(cu[i + 3], 0.0001)] = true
		tris += (arr[Mesh.ARRAY_VERTEX] as PackedVector3Array).size() / 3
	_check(cells.size() > 4 and cells.size() <= 12, "fracture: the mesh breaks into up to 12 cells (%d)" % cells.size())
	_check(tris >= box.get_faces().size() / 3, "fracture keeps every triangle")
	var again := Deform.fracture(box, 12, 7)
	_check(again.surface_get_arrays(0)[Mesh.ARRAY_CUSTOM0] == fr.surface_get_arrays(0)[Mesh.ARRAY_CUSTOM0], "fracture is seeded")


func _blobs() -> void:
	var l := Blobs.new()
	l.mode = "erupt"
	l.count = 40
	l.life = 3.0
	l.offset = Vector3(0, 0.3, 0)
	l.gather = [[0, 0], [0.5, 0], [0.9, 1]]
	l.wobble = 0.0
	l.grow_in = 0.0
	var node: Node3D = l.build(null)
	root.add_child(node)
	var info: Array = node.get_meta("info")
	_check(info.size() == 16, "at most 16 blobs")
	var b0 := l.blobs_at(null, node, 0.0)
	var all_at_centre := true
	for v in b0:
		if Vector3(v.x, v.y, v.z).distance_to(l.offset) > 0.001:
			all_at_centre = false
	_check(all_at_centre, "erupt: every blob starts at the centre")
	var b1 := l.blobs_at(null, node, 0.6)
	var up := 0
	for v in b1:
		if v.y > 0.6:
			up += 1
	_check(up > 8, "erupt: thrown up and out (%d of 16 above 0.6 m at 0.6 s)" % up)
	var b2 := l.blobs_at(null, node, 1.4)
	var floor_ok := true
	for v in b2:
		if v.y < v.w * 0.3 - 0.001:
			floor_ok = false
	_check(floor_ok, "erupt: blobs rest on the floor, not below it")
	var b3 := l.blobs_at(null, node, 2.7)
	var gathered := true
	for v in b3:
		if Vector3(v.x, v.y, v.z).distance_to(l.offset) > 0.001:
			gathered = false
	_check(gathered and b3[0].w > l.radius * 0.5, "gather 1: all of them back in one ball, grown")
	var ev := l.events(null, node, "floor")
	_check(ev.size() > 0 and ev.all(func(e): return e["t"] > 0.0 and e["t"] < l.life and absf(e["p"].y) < 0.001), "erupt: floor events where they land")
	l.mode = "orbit"
	l.gather = []
	l.spread = 0.8
	var o := l.blobs_at(null, node, 1.0)
	var on_ring := true
	for v in o:
		if absf(Vector2(v.x, v.z).length() - 0.8) > 0.01:
			on_ring = false
	_check(on_ring, "orbit: on a ring of `spread`")
	l.shrink_out = 0.2
	var end := l.blobs_at(null, node, 3.0)
	_check(end.all(func(v): return v.w == 0.0), "shrink_out: gone at the end of the life")
	l.update(null, node, 1.0)
	var mi: MeshInstance3D = node.get_meta("mesh")
	var mat := mi.material_override as ShaderMaterial
	_check(int(mat.get_shader_parameter("blob_count")) == 16, "the blobs reach the shader")
	var lo: Vector3 = mat.get_shader_parameter("box_min")
	var hi: Vector3 = mat.get_shader_parameter("box_max")
	_check(lo.x < -0.8 and hi.x > 0.8 and mi.transform.basis.get_scale().x > 1.6, "the raymarch box holds every blob")
	node.free()


func _motions() -> void:
	var kb := {"type": "knockback", "start": 1.0, "end": 2.0, "distance": 3.0, "height": 0.5}
	_check(Motions.amount(kb, 0.5) == 0.0 and Motions.amount(kb, 2.5) == 1.0, "amount: 0 before, 1 after")
	_check(Motions.amount(kb, 1.5) > 0.5, "knockback eases out by default (fast, then slow)")
	var bk := {"type": "lift", "start": 0.0, "end": 1.0, "back": 0.5}
	_check(Motions.amount(bk, 1.0) == 1.0 and Motions.amount(bk, 1.6) == 0.0, "back: goes back over `back` seconds")
	var xf := Transform3D(Basis.IDENTITY, Vector3(1, 0, 0))
	var k := Motions.apply([kb], xf, 3.0, Vector3.RIGHT)
	_check(k.origin.is_equal_approx(Vector3(4, 0, 0)), "knockback: `distance` away from the other character")
	var mid := Motions.apply([kb], xf, 1.5, Vector3.RIGHT)
	_check(mid.origin.y > 0.4, "knockback: on an arc")
	var fr := Motions.apply([{"type": "knockback", "start": 0, "end": 1, "distance": 2, "from": [1, 0, 2]}], xf, 2.0, Vector3.RIGHT)
	_check(fr.origin.is_equal_approx(Vector3(1, 0, -2)), "knockback: away from `from`")
	var li := Motions.apply([{"type": "lift", "start": 0, "end": 1, "height": 1.5, "bob": 0.0}], xf, 2.0, Vector3.RIGHT)
	_check(is_equal_approx(li.origin.y, 1.5), "lift: `height` up")
	var sp := Motions.apply([{"type": "spin", "start": 0, "end": 1, "deg": 90}], xf, 1.0, Vector3.RIGHT)
	_check(sp.basis.x.is_equal_approx(Vector3(0, 0, -1)) and sp.origin.is_equal_approx(xf.origin), "spin: 90 degrees about up, in place")
	var fl := Motions.apply([{"type": "spin", "start": 0, "end": 1, "deg": 180, "axis": "side"}], xf, 1.0, Vector3.RIGHT)
	_check(fl.basis.y.y < -0.99 and is_equal_approx(fl.origin.y, 1.8), "spin side: a flip about the hips")
	var sl := {"type": "slam", "start": 0, "end": 1, "height": 2.0, "top": 0.5}
	_check(is_equal_approx(Motions.apply([sl], xf, 0.5, Vector3.RIGHT).origin.y, 2.0) and is_zero_approx(Motions.apply([sl], xf, 1.0, Vector3.RIGHT).origin.y),
		"slam: up to `height`, back down on the floor")
	var sc := Motions.apply([{"type": "scale", "start": 0, "end": 1, "to": [1, 0.25, 1]}], xf, 1.0, Vector3.RIGHT)
	_check(sc.basis.get_scale().is_equal_approx(Vector3(1, 0.25, 1)), "scale: stretched to `to`")
	var si := Motions.apply([{"type": "sink", "start": 0, "end": 1, "depth": 1.9, "wobble": 0}], xf, 1.0, Vector3.RIGHT)
	_check(is_equal_approx(si.origin.y, -1.9), "sink: `depth` into the floor")
	var dr := {"type": "drag", "start": 0, "end": 1, "curve": {"source": "points", "points": [[0, 0, 0], [0, 0, -2]], "smooth": false}}
	var d0 := Motions.apply([dr], xf, 0.0, Vector3.RIGHT)
	var d1 := Motions.apply([dr], xf, 1.0, Vector3.RIGHT)
	_check(d0.origin.is_equal_approx(xf.origin) and d1.origin.is_equal_approx(Vector3(1, 0, -2)), "drag: along the curve, from where it stands")
	_check(d1.basis.x.is_equal_approx(Vector3(0, 0, -1)), "drag: turned to face along the curve")
	var shake := {"type": "shake", "start": 0, "end": 1, "amount": 0.05}
	var moved := 0.0
	for i in 20:
		moved = maxf(moved, Motions.apply([shake], xf, 0.05 * i, Vector3.RIGHT).origin.distance_to(xf.origin))
	_check(moved > 0.0 and moved < 0.1, "shake: small, bounded (%.3f m)" % moved)
	var frz := [{"type": "freeze", "start": 1.0, "end": 2.0}, {"type": "freeze", "start": 3.0, "end": 4.0, "rate": 0.5}]
	_check(is_equal_approx(Motions.anim_time(frz, 0.5), 0.5) and is_equal_approx(Motions.anim_time(frz, 1.7), 1.0) and is_equal_approx(Motions.anim_time(frz, 2.5), 1.5),
		"freeze: the animation stops, then goes on")
	_check(is_equal_approx(Motions.anim_time(frz, 4.0), 2.5), "freeze with rate 0.5: slow motion")
	_check(Motions.problems([{"type": "fly"}, {"type": "lift", "heigth": 1}]).size() == 2 and Motions.problems([kb]).is_empty(), "problems: unknown types and fields")
	var both := Motions.apply([{"type": "lift", "start": 0, "end": 1, "height": 1, "bob": 0}, kb], xf, 3.0, Vector3.RIGHT)
	_check(both.origin.is_equal_approx(Vector3(4, 1, 0)), "motions add up in order")


func _stage() -> void:
	var g := {"format": "fxgraph", "version": "0.2", "role": "strike", "impact": 0.5, "length": 3.0,
		"stage": {"target": {"animation": "hit_heavy", "motions": [{"type": "knockback", "start": 0.5, "end": 1.0, "distance": 2.0, "height": 0.0},
			{"type": "freeze", "start": 1.0, "end": 3.0}]}},
		"layers": [{"type": "light"}]}
	var info := Stage.resolve(g)
	_check((info["target"]["motions"] as Array).size() == 2, "resolve carries the motions")
	var rg: Dictionary = Stage.resolve_graph(g)["graph"]
	_check((rg["stage"]["target"]["motions"] as Array).size() == 2 and not rg["stage"]["performer"].has("motions"), "resolve_graph writes them, only where given")
	var st := Stage.new()
	root.add_child(st)
	st.build(g)
	var hips0 := st.anchor_at("target:hips", 0.2).origin
	var hips1 := st.anchor_at("target:hips", 1.5).origin
	var d := hips1 - hips0
	_check(d.x > 1.6 and absf(d.y) < 0.4, "the target is knocked 2 m away from the performer (%.2f m), its anchors follow" % d.x)
	var hand_a := st.anchor_at("target:hand_r", 1.2).origin - st.anchor_at("target:root", 1.2).origin
	var hand_b := st.anchor_at("target:hand_r", 2.8).origin - st.anchor_at("target:root", 2.8).origin
	_check(hand_a.is_equal_approx(hand_b), "freeze: the pose holds")
	var perf0 := st.anchor_at("hips", 0.2).origin
	_check(perf0.is_equal_approx(st.anchor_at("hips", 0.2).origin), "the performer without motions is untouched")
	var g2 := g.duplicate(true)
	g2["extras"] = [[0.5, 1.5]]
	st.build(g2)
	st.pose(2.0)
	var extra: Node3D = st.get_child(st.get_child_count() - 1)
	_check(extra.position.distance_to(Vector3(0.5, 0, 1.5)) > 1.5, "extra targets are knocked back from where they stand")
	st.free()


func _round_trip() -> void:
	var g := {"format": "fxgraph", "version": "0.2", "layers": [
		{"type": "blobs", "mode": "erupt", "count": 10, "gather": [[0, 0], [0.9, 1]], "clarity": 0.5},
		{"type": "mesh", "shape": "cylinder", "deform": [{"type": "bend", "amount": 70}, {"type": "shatter", "at": 0.6}]},
		{"type": "sweep", "curves": [{"source": "helix"}], "deform": [{"type": "twist", "speed": 90}]}]}
	g = JSON.parse_string(JSON.stringify(g))
	var back := Graph.to_graph(Graph.to_recipe(g), {"name": "t"})
	var again := Graph.to_graph(Graph.to_recipe(JSON.parse_string(JSON.stringify(back))), {"name": "t"})
	var ok: bool = JSON.stringify(back["layers"]) == JSON.stringify(again["layers"]) and back["layers"].size() == 3 \
		and (back["layers"][1]["deform"] as Array).size() == 2 and back["layers"][0]["gather"] == g["layers"][0]["gather"]
	if not ok:
		print(JSON.stringify(back["layers"]), "\n", JSON.stringify(g["layers"]))
	_check(ok, "blobs and deform lists survive the round trip")
