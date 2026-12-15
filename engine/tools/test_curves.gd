extends SceneTree
## Tests of docs/any-shape-any-motion.md, part 1: the curve sources and mods (fx_curves.gd), the tube builder
## (fx_tube.gd), the tendril on the shared code, and the sweep and instances layers' graph round trip.
## usage: godot --headless --path engine -s tools/test_curves.gd      exit code 0 = all pass

const Curves := preload("res://fx/fx_curves.gd")
const Tube := preload("res://fx/fx_tube.gd")
const Tendril := preload("res://fx/layers/fx_tendril.gd")
const Sweep := preload("res://fx/layers/fx_sweep.gd")
const Graph := preload("res://fx/fx_graph.gd")

var _bad := 0


func _check(ok: bool, what: String) -> void:
	print(("ok   " if ok else "FAIL ") + what)
	if not ok:
		_bad += 1


func _ctx(t: float, life := 2.0) -> Curves.Ctx:
	var c := Curves.Ctx.new()
	c.t = t
	c.life = life
	c.node = Node3D.new()
	return c


func _len(p: PackedVector3Array) -> float:
	return Curves.polyline_length(p)


func _dist_to_axis(p: Vector3, a: Vector3, b: Vector3) -> float:
	var ax := (b - a).normalized()
	var v := p - a
	return (v - ax * v.dot(ax)).length()


func _init() -> void:
	var n := 40
	# --- sources
	var o := Curves.evaluate({"source": "line", "from": [0, 0, 0], "to": [0, 2, 0]}, _ctx(0.5), n)
	_check(o.pts.size() == n + 1 and absf(_len(o.pts) - 2.0) < 0.001, "line: %d points, %.3f m" % [o.pts.size(), _len(o.pts)])
	var even := true
	for i in n:
		even = even and absf(o.pts[i].distance_to(o.pts[i + 1]) - 2.0 / n) < 0.001
	_check(even, "points are evenly spaced along the length")

	o = Curves.evaluate({"source": "helix", "from": [0, 0, 0], "to": [0, 2, 0], "radius": 0.5, "turns": 3}, _ctx(0.5), n)
	var worst := 0.0
	for p in o.pts:
		worst = maxf(worst, absf(_dist_to_axis(p, Vector3.ZERO, Vector3.UP * 2.0) - 0.5))
	_check(worst < 0.01, "helix keeps its radius round the axis (worst %.4f m)" % worst)
	_check(absf(o.pts[0].y) < 0.01 and absf(o.pts[n].y - 2.0) < 0.01, "helix runs from start to end of its axis")

	o = Curves.evaluate({"source": "helix", "from": "target:ground", "to": "target:head", "radius": 0.3}, _ctx(0.5), n)
	_check(absf(o.pts[0].x - 3.0) < 0.31 and o.pts[n].y > 1.5, "helix on anchors (no stage: the target stands at x 3)")

	o = Curves.evaluate({"source": "orbit", "center": [1, 1, 0], "radius": 2.0}, _ctx(0.0), n)
	worst = 0.0
	for p in o.pts:
		worst = maxf(worst, absf(p.distance_to(Vector3(1, 1, 0)) - 2.0))
	_check(worst < 0.01 and o.pts[0].distance_to(o.pts[n]) < 0.05, "orbit is a closed circle of its radius (worst %.4f)" % worst)
	var o2 := Curves.evaluate({"source": "orbit", "center": [1, 1, 0], "radius": 2.0, "spin": 90}, _ctx(1.0), n)
	_check(o2.pts[0].distance_to(o.pts[0]) > 1.0, "orbit spins over time")

	o = Curves.evaluate({"source": "spiral", "radius_from": 0.2, "radius_to": 1.5, "height_to": 2.0}, _ctx(0.0), n)
	_check(Vector2(o.pts[0].x, o.pts[0].z).length() < 0.25 and Vector2(o.pts[n].x, o.pts[n].z).length() > 1.45 and o.pts[n].y > 1.9,
		"spiral widens and rises")

	o = Curves.evaluate({"source": "path", "from": [0, 1, 0], "to": [4, 1, 0], "arc": 1.0}, _ctx(0.0), n)
	_check(o.pts[0].distance_to(Vector3(0, 1, 0)) < 0.001 and o.pts[n].distance_to(Vector3(4, 1, 0)) < 0.001
		and absf(o.pts[n / 2].y - 2.0) < 0.05, "path arcs %.2f m up at the middle" % (o.pts[n / 2].y - 1.0))
	o = Curves.evaluate({"source": "path", "from": [0, 1, 0], "to": [4, 1, 0], "sag": 0.5}, _ctx(0.0), n)
	_check(absf(o.pts[n / 2].y - 0.5) < 0.05, "path sags")

	var ctrl := [[0, 0, 0], [1, 1, 0], [2, 0, 0], [3, 1, 0]]
	o = Curves.evaluate({"source": "points", "points": ctrl}, _ctx(0.0), 120)
	var through := true
	for c in ctrl:
		var best := 1e9
		for p in o.pts:
			best = minf(best, p.distance_to(Vector3(c[0], c[1], c[2])))
		through = through and best < 0.05
	_check(through, "points: the smooth curve passes through every control point")
	var fr := {"source": "points", "frames": [[0, [[0, 0, 0], [0, 1, 0]]], [1, [[0, 0, 0], [2, 1, 0]]]]}
	var a0 := Curves.evaluate(fr, _ctx(0.0, 2.0), n)
	var a1 := Curves.evaluate(fr, _ctx(1.0, 2.0), n)
	_check(a0.pts[n].distance_to(Vector3(0, 1, 0)) < 0.01 and a1.pts[n].distance_to(Vector3(1, 1, 0)) < 0.01,
		"keyed control points blend over the life")

	o = Curves.evaluate({"source": "wander", "from": [0, 1, 0], "dir": [1, 0, 0], "length": 3.0, "amount": 0.4}, _ctx(0.3), n)
	_check(o.pts[0].distance_to(Vector3(0, 1, 0)) < 0.001 and o.pts[n].x > 2.0, "wander leaves its start towards its direction")

	# the strand is the tendril's spine
	var td := Tendril.new()
	td.life = 2.0
	td.segments = n
	var s := Tendril.Strand.new()
	s.root = Vector3(1.6, 0, 0)
	s.inward = Vector3(-1, 0, 0)
	s.length = 2.6
	s.ph1 = 0.0
	s.ph2 = 0.0
	var tp := td.spine(s, 1.5, null, null, null, 0)
	var sp := Curves.strand_spine(td, s.root, s.inward, s.length, 0.0, 0.0, 1.5, 1.0, 0.0, n)
	var same := true
	for i in n + 1:
		same = same and tp[i] == sp[i]
	_check(same, "the tendril's spine is the shared strand spine, value for value")

	# chain: root pinned to its point, links keep their length, a time always gives the same shape (scrubbing)
	var ch := {"source": "chain", "from": [0, 2, 0], "length": 2.0, "links": 16, "dir": [1, 0, 0], "gravity": 9.0, "stiffness": 0.0}
	var cx := _ctx(0.0, 3.0)
	cx.t = 1.0
	var c1 := Curves.evaluate(ch, cx, n)
	cx.t = 2.0
	Curves.evaluate(ch, cx, n)
	cx.t = 1.0
	var c2 := Curves.evaluate(ch, cx, n)
	same = true
	for i in n + 1:
		same = same and c1.pts[i].distance_to(c2.pts[i]) < 0.0001
	_check(same, "chain: the same time gives the same shape after scrubbing back")
	_check(c1.pts[0].distance_to(Vector3(0, 2, 0)) < 0.001 and c1.pts[n].y < 1.0 and absf(_len(c1.pts) - 2.0) < 0.15,
		"chain hangs from its root (tip at %.2f m, %.2f m long)" % [c1.pts[n].y, _len(c1.pts)])
	var stiff := ch.duplicate()
	stiff["stiffness"] = 0.8
	cx = _ctx(1.0, 3.0)
	var c3 := Curves.evaluate(stiff, cx, n)
	_check(c3.pts[n].y > c1.pts[n].y + 0.2, "chain: a stiff chain holds its rest shape longer (tip %.2f m vs %.2f m)" % [c3.pts[n].y, c1.pts[n].y])
	var whip := ch.duplicate()
	whip["kicks"] = [[0.5, [0, 30, 0]]]
	cx = _ctx(0.6, 3.0)
	var w1 := Curves.evaluate(whip, cx, n)
	cx = _ctx(0.6, 3.0)
	var w0 := Curves.evaluate(ch, cx, n)
	_check(w1.pts[n].y > w0.pts[n].y + 0.2, "chain: a kick throws the free end")

	o = Curves.evaluate({"source": "join", "parts": [{"source": "line", "from": [0, 0, 0], "to": [1, 0, 0]},
		{"source": "line", "from": [5, 5, 5], "to": [5, 6, 5]}]}, _ctx(0.0), n)
	_check(o.pts[0].distance_to(Vector3.ZERO) < 0.001 and o.pts[n].distance_to(Vector3(1, 1, 0)) < 0.01,
		"join: the second part starts where the first ends")

	# --- copies
	var ring := {"source": "strand", "count": 6, "place": "ring", "place_center": [0, 0, 0], "place_radius": 1.5, "place_jitter": 0.0}
	var roots := []
	for ci in 6:
		roots.append(Curves.evaluate(ring, _ctx(1.0), n, ci).pts[0])
	var on_ring := true
	for r in roots:
		on_ring = on_ring and absf(Vector2(r.x, r.z).length() - 1.5) < 0.2
	_check(on_ring and (roots[0] as Vector3).distance_to(roots[3]) > 2.5, "ring copies stand round the centre")
	var h0 := Curves.evaluate({"source": "helix", "from": [0, 0, 0], "to": [0, 2, 0], "count": 2}, _ctx(0.0), n, 0)
	var h1 := Curves.evaluate({"source": "helix", "from": [0, 0, 0], "to": [0, 2, 0], "count": 2}, _ctx(0.0), n, 1)
	_check(h0.pts[0].distance_to(h1.pts[0]) > 0.9, "helix copies spread their phase")

	# --- mods
	var line := {"source": "line", "from": [0, 0, 0], "to": [0, 2, 0]}
	var g := line.duplicate()
	g["mods"] = [{"type": "grow", "in": 0.5}]
	var g0 := Curves.evaluate(g, _ctx(0.25, 2.0), n)
	var g1 := Curves.evaluate(g, _ctx(1.5, 2.0), n)
	_check(_len(g0.pts) < 1.6 and absf(_len(g1.pts) - 2.0) < 0.01 and g0.pts.size() == n + 1,
		"grow: %.2f m showing a quarter in, all of it later" % _len(g0.pts))
	g["mods"] = [{"type": "grow", "in": 0.5, "from": "tip"}]
	g0 = Curves.evaluate(g, _ctx(0.25, 2.0), n)
	_check(g0.pts[n].distance_to(Vector3(0, 2, 0)) < 0.01 and g0.pts[0].y > 0.4, "grow from the tip")
	g["mods"] = [{"type": "grow", "in": 0.5, "style": "push"}]
	g0 = Curves.evaluate(g, _ctx(0.25, 2.0), n)
	_check(g0.pts[0].distance_to(Vector3.ZERO) < 0.05 and g0.pts[n].y < 1.9, "grow push: slides out of the root")
	g["mods"] = [{"type": "retract", "out": 0.25}]
	g0 = Curves.evaluate(g, _ctx(1.9, 2.0), n)
	_check(_len(g0.pts) < 1.0, "retract: drawn back at the end")
	g["mods"] = [{"type": "travel", "body": 0.25, "in": 1.0, "ease": 1.0}]
	g0 = Curves.evaluate(g, _ctx(1.0, 2.0), n)
	_check(absf(_len(g0.pts) - 0.5) < 0.02 and absf(g0.pts[n].y - 1.0) < 0.02 and g0.body, "travel: a body of a quarter, its head half way")

	var wg := line.duplicate()
	wg["mods"] = [{"type": "wiggle", "amount": 0.3, "root": 0.0}]
	var wo := Curves.evaluate(wg, _ctx(0.3), n)
	var moved := 0.0
	for i in n + 1:
		moved = maxf(moved, Vector2(wo.pts[i].x, wo.pts[i].z).length())
	_check(Vector2(wo.pts[0].x, wo.pts[0].z).length() < 0.001 and moved > 0.1, "wiggle: the root stays, the body waves (%.2f m)" % moved)

	var sk := {"source": "line", "from": [0, 0, 0], "to": [0, 2, 0], "mods": [{"type": "seek", "to": [2, 1, 0], "start": 0.0, "in": 0.1}]}
	var so := Curves.evaluate(sk, _ctx(1.0, 2.0), n)
	_check(so.pts[n].distance_to(Vector3(2, 1, 0)) < 0.05 and so.pts[0].distance_to(Vector3.ZERO) < 0.001, "seek: the tip arrives, the root stays")

	var wr := {"source": "line", "from": [2, 0, 0], "to": [2, 3, 0], "mods": [{"type": "wrap", "from": [0, 0.5, 0], "to": [0, 1.5, 0],
		"start": 0.0, "in": 0.05, "radius": 0.3, "share": 0.5, "squeeze": 0.0}]}
	var wro := Curves.evaluate(wr, _ctx(1.0, 2.0), 80)
	worst = 0.0
	for i in range(60, 81):
		worst = maxf(worst, absf(_dist_to_axis(wro.pts[i], Vector3(0, 0.5, 0), Vector3(0, 1.5, 0)) - 0.3))
	_check(worst < 0.06, "wrap: the tip coils round the axis (worst %.3f m)" % worst)

	var pn := {"source": "line", "from": [0, 0, 0], "to": [0, 2, 0], "mods": [{"type": "pin", "start": [1, 0, 0], "end": [1, 3, 0]}]}
	var po := Curves.evaluate(pn, _ctx(0.0), n)
	_check(po.pts[0].distance_to(Vector3(1, 0, 0)) < 0.001 and po.pts[n].distance_to(Vector3(1, 3, 0)) < 0.01, "pin: both ends on their points")

	var mv := {"source": "line", "from": [0, 0, 0], "to": [1, 0, 0], "mods": [{"type": "move", "offset": [0, 1, 0], "rotate": [0, 90, 0]}]}
	var mo := Curves.evaluate(mv, _ctx(0.0), n)
	_check(mo.pts[n].distance_to(Vector3(0, 1, -1)) < 0.01, "move: turns and shifts the curve")

	var jt := {"source": "line", "from": [0, 0, 0], "to": [0, 2, 0], "mods": [{"type": "jitter", "amount": 0.2, "rate": 10}]}
	var j1 := Curves.evaluate(jt, _ctx(0.31), n)
	var j2 := Curves.evaluate(jt, _ctx(0.33), n)
	var j3 := Curves.evaluate(jt, _ctx(0.45), n)
	_check(j1.pts[n / 2] == j2.pts[n / 2] and j1.pts[n / 2] != j3.pts[n / 2], "jitter: new jags at its rate, steady in between")

	var ls := {"source": "line", "from": [0, 1, 0], "to": [3, 1, 0], "mods": [{"type": "lash", "times": [0.5], "amount": 0.5}]}
	var l0 := Curves.evaluate(ls, _ctx(0.4), n)
	var l1 := Curves.evaluate(ls, _ctx(0.7), n)
	var dev := 0.0
	for p in l1.pts:
		dev = maxf(dev, absf(p.z) + absf(p.y - 1.0))
	_check(absf(l0.pts[n / 2].y - 1.0) + absf(l0.pts[n / 2].z) < 0.001 and dev > 0.1, "lash: still before the crack, a wave after (%.2f m)" % dev)

	var ky := {"source": "orbit", "center": [0, 0, 0], "radius": 1.0, "keys": {"radius": [[0, 0.5], [1, 2.0]]}}
	var k0 := Curves.evaluate(ky, _ctx(0.0, 2.0), n)
	var k1 := Curves.evaluate(ky, _ctx(2.0, 2.0), n)
	_check(absf(k0.pts[0].length() - 0.5) < 0.01 and absf(k1.pts[0].length() - 2.0) < 0.01, "keys animate a source's numbers")

	# --- tubes
	var prof := Tube.profile("circle", 8)
	_check((prof[0] as Array).size() == 9, "circle profile closes its seam")
	_check((Tube.profile("star", 0, 5, 0.4)[0] as Array).size() == 11, "star profile: 10 corners + seam")
	_check((Tube.profile("ribbon", 0)[0] as Array).size() == 2, "ribbon profile: a flat strip")
	var idx := Tube.indices(2, 10, 9, true)
	_check(idx.size() == 2 * (10 * 8 * 6 + 8 * 6), "tube triangles with caps")
	var verts := PackedVector3Array()
	var norms := PackedVector3Array()
	var uvs := PackedVector2Array()
	var cols := PackedColorArray()
	var per := 11 * 9
	verts.resize(per)
	norms.resize(per)
	uvs.resize(per)
	cols.resize(per)
	var rad := PackedFloat32Array()
	var vco := PackedFloat32Array()
	rad.resize(11)
	vco.resize(11)
	rad.fill(0.2)
	var lp := Curves.evaluate(line, _ctx(0.0), 10).pts
	var vi := Tube.write(lp, Vector3.RIGHT, rad, vco, prof, PackedFloat32Array(), 1.0, verts, norms, uvs, cols, 0, 1.0)
	worst = 0.0
	for v in verts:
		worst = maxf(worst, absf(Vector2(v.x, v.z).length() - 0.2))
	_check(vi == per and worst < 0.001, "a tube of radius 0.2 round the line (worst %.4f)" % worst)

	# --- graph round trip of the new layers
	var gr := {"format": "fxgraph", "version": "0.2", "id": "t", "length": 2.0, "layers": [
		{"type": "sweep", "curves": [{"source": "helix", "from": "target:ground", "to": "target:head", "mods": [{"type": "grow", "in": 0.3}]}],
			"profile": "star", "width_keys": [[0, 1], [1, 0.2]], "twist": 90},
		{"type": "instances", "count": 9, "orient": "outward", "assemble": 0.3, "curves": [{"source": "orbit", "radius": 1.5}]},
		{"type": "trail", "curve": {"source": "path", "from": [0, 1, 0], "to": [3, 1, 0], "arc": 1}},
		{"type": "beam", "curve": {"source": "path", "from": [0, 1, 0], "to": [3, 1, 0], "sag": 0.5}},
		{"type": "spark_field", "emit": "path", "emit_curve": {"source": "line"}}]}
	gr = JSON.parse_string(JSON.stringify(gr))
	var rec = Graph.to_recipe(gr)
	var back := Graph.to_graph(rec, {"name": "t"})
	var t1 := JSON.stringify(back["layers"])
	var t2 := JSON.stringify(Graph.to_graph(Graph.to_recipe(JSON.parse_string(JSON.stringify(back))), {"name": "t"})["layers"])
	_check(rec.layers.size() == 5 and t1 == t2 and t1.contains("\"helix\"") and t1.contains("emit_curve"), "sweep, instances and curve fields round-trip")

	# the sweep without a stage: one tube per curve copy, visible while it grows
	var sw := Sweep.new()
	sw.life = 2.0
	sw.curves = [{"source": "strand", "count": 3, "place": "ring", "mods": [{"type": "grow", "in": 0.5}]}]
	var node := Node3D.new()
	node.set_meta("seed", 7)
	var outs := sw.evaluate(null, node, 0.4)
	_check(outs.size() == 3 and (outs[0] as Curves.Out).visible and _len((outs[0] as Curves.Out).pts) < 2.6,
		"sweep evaluates every copy (growing: %.2f m)" % _len((outs[0] as Curves.Out).pts))
	print("CURVE TESTS %d failed" % _bad)
	quit(1 if _bad > 0 else 0)
