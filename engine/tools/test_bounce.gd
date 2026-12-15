extends SceneTree
## Tests of the stylized look (spec 92c, docs/stylized-look.md): named easings, the bouncy envelope every layer has,
## toon puffs, toon chunks and the rebuilt stylized exemplars.
## usage: godot --headless --path engine -s tools/test_bounce.gd      exit code 0 = all pass

const Bounce := preload("res://fx/fx_bounce.gd")
const Graph := preload("res://fx/fx_graph.gd")
const Lib := preload("res://fx/fx_library.gd")
const Instance := preload("res://fx/fx_instance.gd")
const MatStack := preload("res://fx/fx_material.gd")
const Sprite := preload("res://fx/layers/fx_sprite.gd")
const Puff := preload("res://fx/layers/fx_puff.gd")
const Debris := preload("res://fx/layers/fx_debris.gd")
const Chunks := preload("res://fx/fx_chunks.gd")

var _bad := 0


func _check(ok: bool, what: String) -> void:
	print(("ok   " if ok else "FAIL ") + what)
	if not ok:
		_bad += 1


func _play(lib, cam: Camera3D, layers: Array, length := 1.0, impact := 0.0):
	var rec := Graph.Recipe.new()
	rec.layers.assign(layers)
	rec.length = length
	rec.impact = impact
	var inst = Instance.new()
	root.add_child(inst)
	inst.setup(lib, rec, lib.palettes["gold"], cam, 1)
	inst.set_process(false)
	return inst


## A piece's transform as last drawn (a headless MultiMesh keeps no data, the layers keep a copy).
func _xf(mmi: MultiMeshInstance3D, i: int) -> Transform3D:
	return mmi.get_meta("parts")[i].get("xf", Transform3D())


func _at(inst, t: float) -> void:
	inst.time = t
	inst._process(0.0)


func _init() -> void:
	# every easing starts at 0 and ends at 1
	for name in Bounce.EASES:
		var a := Bounce.ease_named(0.0, name, 0.3)
		var b := Bounce.ease_named(1.0, name, 0.3)
		_check(absf(a) < 0.001 and absf(b - 1.0) < 0.001, "%s runs from 0 to 1 (%.3f, %.3f)" % [name, a, b])
	var peak := 0.0
	for i in 101:
		peak = maxf(peak, Bounce.ease_named(i / 100.0, "back", 0.3))
	_check(peak > 1.1, "back overshoots (peak %.2f)" % peak)
	_check(Bounce.ease_named(0.3, "bounce", 0.0) > 0.6 and Bounce.ease_named(0.6, "bounce", 0.0) < 1.0, "bounce lands and bounces")
	var basis := Bounce.squash_basis(Vector3.UP, 1.44)
	_check(is_equal_approx(basis.y.length(), 1.44) and is_equal_approx(basis.x.length(), 1.0 / 1.2), "squash keeps the volume")
	_check(absf(basis.determinant() - 1.0) < 0.001, "squash basis has volume 1")
	# named eases on material keys
	_check(MatStack.sample([[0, 0], [1, 1, "back", 0.4]], 0.6, -1.0) > 1.0, "keys take a named ease (back overshoots)")
	_check(is_equal_approx(MatStack.sample([[0, 0], [1, 1, 2.0]], 0.5, 0.0), 0.75), "numeric key ease unchanged")

	var lib = Lib.new()
	var cam := Camera3D.new()
	root.add_child(cam)
	cam.position = Vector3(0, 3, 8)

	# a layer without the envelope gets no pivot: it plays exactly as before
	var plain := Sprite.new()
	plain.life = 1.0
	var inst = _play(lib, cam, [plain])
	_check(inst._pivots.is_empty() and inst._nodes[0][1].get_parent() == inst, "no envelope, no pivot")
	inst.queue_free()

	# pop in with an overshoot, squash at spawn, pop out to nothing
	var s := Sprite.new()
	s.life = 1.0
	s.pop_in = 0.2
	s.pop_amount = 0.4
	s.pop_out = 0.2
	s.squash = 0.3
	s.pop_pivot = Vector3(0, 1, 0)
	inst = _play(lib, cam, [s])
	var pivot: Node3D = inst._pivots.get(s)
	_check(pivot != null and inst._nodes[0][1].get_parent() == pivot, "envelope layer sits in a pivot")
	_at(inst, 0.0)
	_check(pivot.transform.basis.get_scale().length() < 0.01, "pop in starts at pop_from 0")
	var big := 0.0
	for i in 21:
		_at(inst, 0.01 * i)
		big = maxf(big, pivot.transform.basis.x.length())
	_check(big > 1.05, "pop in overshoots (%.2f)" % big)
	_at(inst, 0.5)
	_check(pivot.transform.basis.y.length() > 0.9 and pivot.transform.basis.y.length() < 1.1, "settled by mid life")
	_check((pivot.transform * Vector3(0, 1, 0)).distance_to(Vector3(0, 1, 0)) < 0.001, "the pivot point stays put")
	_at(inst, 0.999)
	_check(pivot.transform.basis.x.length() < 0.1, "pop out ends at nothing")
	inst.queue_free()

	# squash at the effect's impact: first squashed, later stretched
	var q := Sprite.new()
	q.life = 1.0
	q.squash_impact = 0.4
	inst = _play(lib, cam, [q], 1.0, 0.4)
	pivot = inst._pivots[q]
	_at(inst, 0.3)
	_check(is_equal_approx(pivot.transform.basis.y.length(), 1.0), "no squash before the impact")
	_at(inst, 0.45)
	var squashed := pivot.transform.basis.y.length()
	_at(inst, 0.58)
	var stretched := pivot.transform.basis.y.length()
	_check(squashed < 0.85 and stretched > 1.0, "squash then stretch after the impact (%.2f, %.2f)" % [squashed, stretched])
	inst.queue_free()

	# toon puffs: pop with an overshoot, shrink away, two draw passes, death events
	var p := Puff.new()
	p.life = 1.0
	p.count = 5
	p.size = 1.0
	p.light = Color(1, 1, 1, 1)
	inst = _play(lib, cam, [p])
	var mmi := inst._nodes[0][1] as MultiMeshInstance3D
	_check(mmi.multimesh.instance_count == 5 and mmi.multimesh.use_custom_data, "one MultiMesh with custom data")
	var body := mmi.material_override as ShaderMaterial
	_check(body.shader.resource_path.ends_with("fx_puff.gdshader") and body.next_pass != null, "toon body plus an outline pass")
	_check((body.get_shader_parameter("c_light") as Vector3).is_equal_approx(Vector3.ONE), "light tone from `light`")
	var first := 0.0
	for i in 25:
		_at(inst, 0.01 * i)
		first = maxf(first, _xf(mmi, 0).basis.get_scale().x)
	_check(first > 1.05, "the core puff pops past its size (%.2f)" % first)
	_at(inst, 0.995)
	_check(_xf(mmi, 0).basis.get_scale().x < 0.1, "puffs shrink to nothing")
	_check(p.events(inst, mmi, "death").size() == 5, "a death event per puff")
	inst.queue_free()
	var ring := Puff.new()
	ring.life = 1.0
	ring.count = 8
	ring.ring = 1.0
	inst = _play(lib, cam, [ring])
	_at(inst, 0.3)
	mmi = inst._nodes[0][1] as MultiMeshInstance3D
	var far := 99.0
	for i in 8:
		var o: Vector3 = _xf(mmi, i).origin
		far = minf(far, Vector2(o.x, o.z).length())
	_check(far > 0.8, "ring puffs sit on their ring and move out (nearest %.2f m)" % far)
	inst.queue_free()

	# toon chunks: chunky meshes, toon material, per-chunk colour, squash on landing
	for shape in ["rock", "wood", "star", "coin", "crystal"]:
		var m := Chunks.mesh(shape)
		var aabb := m.get_aabb()
		_check(m.get_surface_count() == 1 and aabb.size.length() > 0.5 and aabb.size.length() < 2.0, "%s chunk mesh about 1 m" % shape)
	var d := Debris.new()
	d.toon = true
	d.shape = Debris.Shape.STAR
	d.count = 4
	d.life = 1.5
	d.tint = Color(1, 0.8, 0.2, 1)
	d.land_squash = 0.6
	d.spawn_pop = 0.1
	inst = _play(lib, cam, [d], 1.5)
	mmi = inst._nodes[0][1] as MultiMeshInstance3D
	_check((mmi.material_override as ShaderMaterial).shader.resource_path.ends_with("fx_chunk.gdshader"), "toon chunks draw with the chunk shader")
	_check((mmi.get_meta("parts")[0]["col"] as Color).r > 0.8, "chunk colour from `tint`")
	_at(inst, 0.0)
	_check(_xf(mmi, 0).basis.get_scale().x < 0.01, "chunks pop in from nothing")
	var flat := 9.0
	for i in 120:
		_at(inst, 0.01 * i)
		var parts: Array = mmi.get_meta("parts")
		if parts[0].has("hit_t"):
			var bs := _xf(mmi, 0).basis
			flat = minf(flat, bs.y.length() / maxf(bs.x.length(), 0.0001))
	_check(flat < 0.95, "a landing chunk squashes (y / x %.2f)" % flat)
	inst.queue_free()
	var lit := Debris.new()
	lit.life = 1.0
	inst = _play(lib, cam, [lit])
	mmi = inst._nodes[0][1] as MultiMeshInstance3D
	_check(mmi.material_override is StandardMaterial3D and not mmi.multimesh.use_custom_data, "debris without toon stays lit")
	inst.queue_free()

	# the rebuilt stylized exemplars load, use the new look and stay inside the mobile budget
	var dir := ProjectSettings.globalize_path("res://").path_join("../effects/exemplars/stylized").simplify_path()
	var n := 0
	var with_puffs := 0
	for f in DirAccess.get_files_at(dir):
		if not f.ends_with(".fx.json"):
			continue
		n += 1
		var g := Graph.load_file(dir.path_join(f))
		var r = Graph.to_recipe(g)
		var kinds := []
		var bouncy := 0
		for l in r.layers:
			kinds.append(Graph.kind_of(l))
			if Bounce.has_envelope(l) or (l is Debris and l.toon):
				bouncy += 1
		# toon smoke: the puff layer's balls, or a smoke layer playing a toon flipbook (lib_sim_smoke_puff_toon)
		var toon_smoke := "puff" in kinds
		for l in r.layers:
			if Graph.kind_of(l) == "smoke" and "toon" in str(l.get("texture")):
				toon_smoke = true
		if toon_smoke:
			with_puffs += 1
		_check(r.layers.size() <= 18 and (bouncy > 0 or toon_smoke), "%s: %d layers, toon smoke or bounce" % [f, r.layers.size()])
	_check(n == 24 and with_puffs >= 18, "24 stylized exemplars, %d with toon smoke" % with_puffs)
	quit(1 if _bad > 0 else 0)
