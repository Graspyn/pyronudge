extends SceneTree
## The perf meter (spec 92d): what one effect costs, frame by frame, in the preview player's game view at 1280 x 720.
## usage: xvfb-run godot --rendering-driver opengl3 --path engine -s tools/measure_perf.gd -- <file.fx.json> [out.json]
## (FX_PERF_SIZE=1280x720, FX_PERF_FPS=30; FX_TEX_DIR / FX_MESH_DIR / FX_CODE_DIR as for renders; FX_PERF_WEB=1 plays
## with the web player's settings (its light limit and anchor grid, fx_instance.gd), so the CPU ms show its script work.)
##
## The effect plays at 30 fps from its start to its end on the stage of its graph, seen from the game camera. Each frame:
## - particles alive: pieces of sparks, debris, crystals and other MultiMesh layers that are on screen (counted from
##   their instances), and GPU particles (spark fields, embers, sparks with `gpu`), counted from their emission and
##   lives; `cpuParticles` are those the script poses every frame, `gpuParticles` those the GPU moves;
## - draw calls: the renderer's own count for the frame minus the bare stage's (the same graph without layers), and the
##   number of drawn effect nodes (`drawNodes`, which is what the count is where the renderer reports none);
## - overdraw: the screen area every drawn piece covers, added up, in screens (2 = every pixel drawn twice by the
##   effect), from the pieces' projected sizes;
## - shader cost: that area weighted by what each pixel's shader does (1 = the plain sprite shader; lit smoke, screen
##   distortion, custom code cost more), in screens: the fill the GPU pays;
## - CPU: the script time of the effect's update in this frame (ms), with each layer's share; and the build time once.
## The answer is one JSON object (stdout line starting with PERF, and `out.json` when given): peaks, means, per layer.
## Numbers of the GPU side are estimates from geometry, the same on every machine; the CPU ms depend on the machine.

const Player := preload("res://player.tscn")
const Instance := preload("res://fx/fx_instance.gd")
const Graph := preload("res://fx/fx_graph.gd")

## Per-pixel cost of the engine's shaders relative to the plain sprite shader (fx_mix / fx_add, uber): what a pixel of
## each does, counted in texture reads and lighting.
const SHADER_COST := {
	"fx_mix": 1.0, "fx_add": 1.0, "fx_mix_top": 1.0, "fx_add_top": 1.0, "fx_points": 0.6, "fx_ribbon_add": 1.0,
	"fx_ribbon_mix": 1.0, "fx_mat_mix": 1.5, "fx_mat_add": 1.5, "fx_mat_mix_top": 1.5, "fx_mat_add_top": 1.5,
	"fx_mat_lit": 2.5, "fx_smoke": 2.5, "fx_distort": 3.0, "fx_stylize": 2.0, "fx_impact_frame": 1.5,
	"fx_impact_vignette": 1.0, "fx_impact_add": 1.0, "fx_toon3d": 1.5, "fx_outline3d": 1.0, "fx_crystal": 1.5,
	"fx_water": 2.5, "fx_decal": 2.5, "fx_lit_chunk": 2.0,
	# spec 92a: the slash band (noise, streaks, tone steps), the procedural glint star, the glyph circle (two rings,
	# noise erosion), the cel blob pair
	"fx_slash": 1.3, "fx_slash_add": 1.3, "fx_slash_top": 1.3, "fx_glint": 0.8, "fx_glint_add": 0.8, "fx_glint_top": 0.8,
	"fx_glint_add_top": 0.8, "fx_glyph": 1.8, "fx_glyph_add": 1.8, "fx_toon3d_cel": 1.6, "fx_outline3d_cel": 1.0,
	# toon puffs and toon chunks (spec 92c): a toon body plus an outline pass in one material, both counted here
	"fx_puff": 2.0, "fx_chunk": 1.8,
}
## Layers that draw over the whole screen while they play (post passes), in screens.
const FULL_SCREEN := {"stylize": 1.0, "grade": 1.0}

var _cam: Camera3D
var _size := Vector2i(1280, 720)


func _init() -> void:
	_run.call_deferred()


func _run() -> void:
	var args := OS.get_cmdline_user_args()
	if args.is_empty():
		push_error("usage: measure_perf.gd -- <file.fx.json> [out.json]")
		quit(2)
		return
	var sz := OS.get_environment("FX_PERF_SIZE").split("x")
	if sz.size() == 2:
		_size = Vector2i(int(sz[0]), int(sz[1]))
	root.size = _size
	var fps := float(OS.get_environment("FX_PERF_FPS")) if OS.get_environment("FX_PERF_FPS") != "" else 30.0
	if OS.get_environment("FX_PERF_WEB") == "1":
		Instance.web_preview = true
		Instance.anchor_grid = 240.0
	var g: Dictionary = Graph.load_file(args[0])
	if g.is_empty():
		push_error("measure_perf: cannot read " + args[0])
		quit(2)
		return
	var p = Player.instantiate()
	root.add_child(p)
	await process_frame
	p.reset_camera()
	_cam = p.cam
	Instance.ignore_hitstop = true
	Instance.fixed_step = 1.0 / fps

	# the bare stage: the same graph without layers, for the renderer's own counts
	var bare := g.duplicate(true)
	bare["layers"] = []
	bare.erase("sounds")
	p._set_graph(bare)
	p.seek(0.0)
	for i in 6:
		await process_frame
	await RenderingServer.frame_post_draw
	var base := _monitors()

	p._set_graph(g)
	var t_build := Time.get_ticks_usec()
	p.seek(0.0)
	var build_ms := (Time.get_ticks_usec() - t_build) / 1000.0
	var inst = p._current
	Instance.profile = true
	for i in 3:  # shaders compile on the first frames they draw
		await process_frame
	var length := float(g.get("length", 1.0))
	var n := int(floor(length * fps)) + 1
	var frames := []
	var per_layer := {}
	for f in n:
		if inst == null or not is_instance_valid(inst):
			break
		inst.layer_usec.clear()
		var t0 := Time.get_ticks_usec()
		if f > 0:
			inst._process(0.0)
		var cpu_us := Time.get_ticks_usec() - t0
		if not is_instance_valid(inst):
			break
		p.stage.pose(inst.time)
		await process_frame
		await RenderingServer.frame_post_draw
		if not is_instance_valid(inst):
			break
		var mon := _monitors()
		var fr := {"t": snappedf(inst.time, 0.001), "cpu_ms": cpu_us / 1000.0, "draw_calls": maxi(0, int(mon["draws"]) - int(base["draws"])),
			"objects": maxi(0, int(mon["objects"]) - int(base["objects"])), "primitives": maxi(0, int(mon["prims"]) - int(base["prims"])),
			"particles": 0, "cpu_particles": 0, "gpu_particles": 0, "overdraw": 0.0, "fill": 0.0, "draw_nodes": 0, "lights": 0}
		for pair in inst._nodes:
			var layer = pair[0]
			var node: Node3D = pair[1]
			if not node.visible:
				continue
			var idx: int = inst.recipe.layers.find(layer)
			if idx < 0 and layer.has_meta("template"):
				idx = int(layer.get_meta("template"))
			var kind: String = Graph.kind_of(layer)
			var st := _layer_stats(inst, layer, node, kind)
			st["cpu_ms"] = float(inst.layer_usec.get(node, 0)) / 1000.0
			fr["particles"] += st["particles"]
			fr["cpu_particles"] += st["cpu_particles"]
			fr["gpu_particles"] += st["gpu_particles"]
			fr["overdraw"] += st["overdraw"]
			fr["fill"] += st["fill"]
			fr["draw_nodes"] += st["draws"]
			fr["lights"] += st["lights"]
			var key := str(idx)
			if not per_layer.has(key):
				per_layer[key] = {"index": idx, "type": kind, "path": st["path"], "peak_particles": 0, "peak_draws": 0, "peak_overdraw": 0.0,
					"peak_fill": 0.0, "shader_cost": st["cost"], "peak_cpu_ms": 0.0, "sum_cpu_ms": 0.0, "frames": 0}
			var pl: Dictionary = per_layer[key]
			pl["peak_particles"] = maxi(int(pl["peak_particles"]), int(st["particles"]))
			pl["peak_draws"] = maxi(int(pl["peak_draws"]), int(st["draws"]))
			pl["peak_overdraw"] = maxf(float(pl["peak_overdraw"]), float(st["overdraw"]))
			pl["peak_fill"] = maxf(float(pl["peak_fill"]), float(st["fill"]))
			pl["shader_cost"] = maxf(float(pl["shader_cost"]), float(st["cost"]))
			pl["peak_cpu_ms"] = maxf(float(pl["peak_cpu_ms"]), float(st["cpu_ms"]))
			pl["sum_cpu_ms"] = float(pl["sum_cpu_ms"]) + float(st["cpu_ms"])
			pl["frames"] = int(pl["frames"]) + 1
		frames.append(fr)
	Instance.profile = false

	var out := _summary(g, frames, per_layer, build_ms, base)
	var text := JSON.stringify(out)
	print("PERF ", text)
	if args.size() > 1:
		var fo := FileAccess.open(args[1], FileAccess.WRITE)
		fo.store_string(text)
		fo.close()
	quit(0)


func _monitors() -> Dictionary:
	return {"draws": Performance.get_monitor(Performance.RENDER_TOTAL_DRAW_CALLS_IN_FRAME),
		"objects": Performance.get_monitor(Performance.RENDER_TOTAL_OBJECTS_IN_FRAME),
		"prims": Performance.get_monitor(Performance.RENDER_TOTAL_PRIMITIVES_IN_FRAME)}


func _summary(g: Dictionary, frames: Array, per_layer: Dictionary, build_ms: float, base: Dictionary) -> Dictionary:
	var keys := ["particles", "cpu_particles", "gpu_particles", "draw_calls", "draw_nodes", "objects", "primitives", "overdraw", "fill",
		"cpu_ms", "lights"]
	var peak := {}
	var mean := {}
	for k in keys:
		var mx := 0.0
		var sum := 0.0
		for fr in frames:
			mx = maxf(mx, float(fr[k]))
			sum += float(fr[k])
		peak[k] = snappedf(mx, 0.001)
		mean[k] = snappedf(sum / maxf(1.0, frames.size()), 0.001)
	var layers := []
	for key in per_layer:
		var pl: Dictionary = per_layer[key]
		pl["mean_cpu_ms"] = snappedf(float(pl["sum_cpu_ms"]) / maxf(1.0, float(pl["frames"])), 0.0001)
		pl.erase("sum_cpu_ms")
		for k in ["peak_overdraw", "peak_fill", "peak_cpu_ms", "shader_cost"]:
			pl[k] = snappedf(float(pl[k]), 0.001)
		layers.append(pl)
	layers.sort_custom(func(a, b): return int(a["index"]) < int(b["index"]))
	# the worst frame by fill, for the reader
	var worst := {}
	for fr in frames:
		if worst.is_empty() or float(fr["fill"]) > float(worst["fill"]):
			worst = fr
	return {"format": "fxperf", "name": str(g.get("name", "")), "style_pack": str(g.get("style_pack", "stylized-mobile")),
		"class": str(g.get("class", "")), "length": float(g.get("length", 1.0)), "size": [_size.x, _size.y], "frames": frames.size(),
		"fps": snappedf(1.0 / Instance.fixed_step, 0.01), "build_ms": snappedf(build_ms, 0.01), "renderer": RenderingServer.get_video_adapter_name(),
		"stage": {"draw_calls": int(base["draws"]), "objects": int(base["objects"])},
		"peak": peak, "mean": mean, "worst_frame": worst, "layers": layers,
		"curve": frames.map(func(fr): return [fr["t"], fr["particles"], fr["draw_calls"], snappedf(float(fr["fill"]), 0.01), snappedf(float(fr["cpu_ms"]), 0.001)])}


## What one playing layer draws this frame: pieces (CPU or GPU), draw calls, overdraw and fill.
func _layer_stats(inst, layer, node: Node3D, kind: String) -> Dictionary:
	var st := {"particles": 0, "cpu_particles": 0, "gpu_particles": 0, "overdraw": 0.0, "fill": 0.0, "draws": 0, "lights": 0,
		"cost": 0.0, "path": "cpu"}
	if FULL_SCREEN.has(kind):
		st["overdraw"] = FULL_SCREEN[kind]
		st["cost"] = 2.0
		st["fill"] = FULL_SCREEN[kind] * 2.0
		st["draws"] = 1
		st["path"] = "post"
		return st
	_walk(inst, layer, node, st)
	return st


func _walk(inst, layer, n: Node, st: Dictionary) -> void:
	if n is Light3D:
		if (n as Light3D).visible:
			st["lights"] += 1
	elif n is CanvasItem:
		if (n as CanvasItem).visible:
			st["overdraw"] += 1.0
			st["fill"] += 2.0
			st["draws"] += 1
			st["cost"] = maxf(float(st["cost"]), 2.0)
	elif n is GPUParticles3D:
		var gp := n as GPUParticles3D
		if gp.is_visible_in_tree():
			var cost := _cost(_material_of(gp))
			var alive := _gpu_alive(inst, layer, gp)
			var area := _gpu_area(inst, layer, gp)
			st["gpu_particles"] += alive
			st["particles"] += alive
			st["overdraw"] += area * alive
			st["fill"] += area * alive * cost
			st["draws"] += 1
			st["cost"] = maxf(float(st["cost"]), cost)
			st["path"] = "gpu"
	elif n is MultiMeshInstance3D:
		var mmi := n as MultiMeshInstance3D
		if mmi.is_visible_in_tree() and mmi.multimesh != null:
			var mm := mmi.multimesh
			var cost := _cost(mmi.material_override if mmi.material_override != null else (mm.mesh.surface_get_material(0) if mm.mesh != null else null))
			var cnt := mm.visible_instance_count if mm.visible_instance_count >= 0 else mm.instance_count
			var alive := 0
			var area := 0.0
			var unit := _mesh_unit_area(mm.mesh)
			for i in cnt:
				var xf := mmi.global_transform * mm.get_instance_transform(i)
				var s := xf.basis.get_scale()
				if s.x * s.y < 0.000001 or xf.origin.y < -100.0:
					continue
				alive += 1
				area += _screen_area_of(xf.origin, s.x * s.y * unit)
			st["cpu_particles"] += alive
			st["particles"] += alive
			st["overdraw"] += area
			st["fill"] += area * cost
			st["draws"] += 1 if alive > 0 else 0
			st["cost"] = maxf(float(st["cost"]), cost)
	elif n is GeometryInstance3D:
		var gi := n as GeometryInstance3D
		if gi.is_visible_in_tree():
			var cost := _cost(_material_of(gi))
			var area := _aabb_area(gi)
			if area > 0.0:
				st["overdraw"] += area
				st["fill"] += area * cost
				st["draws"] += 1
				st["cost"] = maxf(float(st["cost"]), cost)
	for c in n.get_children():
		_walk(inst, layer, c, st)


func _material_of(gi: GeometryInstance3D) -> Material:
	if gi.material_override != null:
		return gi.material_override
	if gi is GPUParticles3D:
		var dp := (gi as GPUParticles3D).draw_pass_1
		return dp.surface_get_material(0) if dp != null and dp.get_surface_count() > 0 else null
	if gi is MeshInstance3D:
		var mi := gi as MeshInstance3D
		if mi.get_surface_override_material_count() > 0 and mi.get_surface_override_material(0) != null:
			return mi.get_surface_override_material(0)
		if mi.mesh != null and mi.mesh.get_surface_count() > 0:
			return mi.mesh.surface_get_material(0)
	return null


## Per-pixel cost of a material: its shader's weight (SHADER_COST), more for the material stack's active groups, and a
## custom code group's own estimate (fx_material.gd puts it in the material's meta "code_cost").
func _cost(m: Material) -> float:
	if m == null:
		return 1.0
	if not (m is ShaderMaterial):
		return 1.2
	var sm := m as ShaderMaterial
	var path := sm.shader.resource_path.get_file().get_basename() if sm.shader != null else ""
	var c: float = SHADER_COST.get(path, 1.5)
	if path.begins_with("fx_mat") or sm.has_meta("code_cost"):
		for u in ["distort_amount", "erosion", "fresnel", "depth_fade", "mask_on", "vo_amount"]:
			var v = sm.get_shader_parameter(u)
			if v != null and float(v) != 0.0:
				c += 0.25
	if sm.has_meta("code_cost"):
		c += float(sm.get_meta("code_cost"))
	if path == "fx_smoke":  # six-way light (spec 92b): two more sheet reads per pixel
		var sw = sm.get_shader_parameter("six_way")
		if sw != null and float(sw) > 0.0:
			c += 0.5
	if path.begins_with("fx_mix") or path.begins_with("fx_add"):
		var mo = sm.get_shader_parameter("motion")
		if mo != null and float(mo) > 0.0:
			c += 0.5
	return c


## Area of a mesh in its own units (a unit quad is 1): what one instance covers before its scale.
func _mesh_unit_area(m: Mesh) -> float:
	if m == null:
		return 1.0
	var a := m.get_aabb().size
	var s := [a.x, a.y, a.z]
	s.sort()
	return maxf(float(s[1]) * float(s[2]), 0.0001)


## Pixels of a camera-facing patch of `world_area` m2 at `p`, as a share of the screen.
func _screen_area_of(p: Vector3, world_area: float) -> float:
	if _cam.is_position_behind(p):
		return 0.0
	var px_per_m := _px_per_m(p)
	return minf(world_area * px_per_m * px_per_m / float(_size.x * _size.y), 4.0)


## Screen pixels per metre at `p` (perspective; orthographic cameras use their size).
func _px_per_m(p: Vector3) -> float:
	var h := float(_size.y)
	if _cam.projection == Camera3D.PROJECTION_ORTHOGONAL:
		return h / maxf(_cam.size, 0.001)
	var depth := -(_cam.global_transform.affine_inverse() * p).z
	return h * 0.5 / (tan(deg_to_rad(_cam.fov) * 0.5) * maxf(depth, 0.05))


## Screen share of a node's bounding box: the box's 8 corners projected, their 2D bounds clipped to the screen, times
## 0.6 (shapes fill part of their box).
func _aabb_area(gi: GeometryInstance3D) -> float:
	var bb := gi.get_aabb()
	if bb.size.length() < 0.0001:
		return 0.0
	var xf := gi.global_transform
	var lo := Vector2(INF, INF)
	var hi := Vector2(-INF, -INF)
	var any := false
	for i in 8:
		var c := xf * bb.get_endpoint(i)
		if _cam.is_position_behind(c):
			continue
		any = true
		var s := _cam.unproject_position(c)
		lo = lo.min(s)
		hi = hi.max(s)
	if not any:
		return 0.0
	lo = lo.clamp(Vector2.ZERO, Vector2(_size))
	hi = hi.clamp(Vector2.ZERO, Vector2(_size))
	var a := maxf(0.0, hi.x - lo.x) * maxf(0.0, hi.y - lo.y)
	return minf(a * 0.6 / float(_size.x * _size.y), 2.0)


## GPU particles alive at the layer's time: the sparks' GPU path knows its pieces (the same as the CPU path's); a spark
## field's are born evenly over `emit_time` and live `life` x (1 - life_jitter x a random share).
func _gpu_alive(inst, layer, gp: GPUParticles3D) -> int:
	var lt: float = inst.time - layer.start
	if gp.has_meta("parts"):
		var c := 0
		for s: Dictionary in gp.get_meta("parts"):
			var a: float = lt - float(s["delay"])
			if a >= 0.0 and a <= float(s["life"]):
				c += 1
		return c
	var n := gp.amount
	var life: float = maxf(float(layer.get("life")), 0.001)
	var emit: float = maxf(float(layer.get("emit_time")) if "emit_time" in layer else 0.0, 0.0)
	var jit: float = float(layer.get("life_jitter")) if "life_jitter" in layer else 0.0
	var alive := 0.0
	for i in n:
		var born := emit * float(i) / maxf(float(n), 1.0)
		var x := (lt - born) / life
		if x < 0.0:
			continue
		if x < 1.0 - jit:
			alive += 1.0
		elif x < 1.0 and jit > 0.0:
			alive += (1.0 - x) / jit
	return int(round(alive))


## Screen share of one GPU particle: its size (and streak) at the emitter's distance.
func _gpu_area(inst, layer, gp: GPUParticles3D) -> float:
	var sc: float = inst.scale_mul
	var size: float = float(layer.get("size")) if "size" in layer else 0.05
	var stretch: float = float(layer.get("stretch")) if "stretch" in layer else 1.0
	var w := size * sc
	var at := gp.global_transform.origin
	if "offset" in layer and layer.get("offset") is Vector3:
		at = gp.global_transform * ((layer.get("offset") as Vector3) * sc)
	elif "origin" in layer and layer.get("origin") is Vector3:
		at = gp.global_transform * ((layer.get("origin") as Vector3) * sc)
	var billboard: bool = bool(layer.get("billboard")) if "billboard" in layer else false
	var orient = layer.get("orient")
	var streak := not billboard and (orient == null or int(orient) == 0)
	var len_k := (1.0 + maxf(stretch, 1.0)) * 0.5 if streak else 1.0
	if gp.has_meta("parts"):  # a sparks layer: shapes fill about half their quad
		return _screen_area_of(at, w * w * len_k * 0.6)
	return _screen_area_of(at, w * w * len_k * 0.4)  # fx_points: a soft gaussian dot or streak
