extends Node3D
## FX Forge capture: reads res://jobs.json, composes each effect, plays it with a fixed time step and
## saves per job: an FX frame sheet, a clean-plate sheet (same frames without FX, rendered by a second
## camera that skips the FX render layer) and a JSON with per-frame cost (draw calls, estimated overdraw)
## plus the recipe timing. The Python scorer reads these. Quits when done.

const Lib := preload("res://fx/fx_library.gd")
const Graph := preload("res://fx/fx_graph.gd")
const SoundCues := preload("res://fx/fx_sound.gd")
const Composer := preload("res://fx/fx_game.gd")  # superset of fx_composer (generated + hero effects)
const Instance := preload("res://fx/fx_instance.gd")
const Look := preload("res://fx/fx_look.gd")
const FPS := 30.0
const TILE := 320
const COLS := 8
const FX_LAYER := 2

var lib
var comp
var cam: Camera3D
var plate_vp: SubViewport
var plate_cam: Camera3D
var cam_base := Vector3(0, 4.3, 5.3)
var look := Vector3(0, 0.9, 0)
var _current: Node3D = null
## v19 (audit 2026-11-11): the default view is the GAME view: fight-camera pitch (64 deg down, fov 38), no bloom, meadow
## ground, plus two small extra views of the same frames on stone and on the gold arena (sheets <name>__stone.png /
## <name>__gold.png, 160 px tiles) so every effect is judged on three grounds. FX_CAM=beauty brings back the old
## showcase view (low camera, bloom, tan plaza). FX_GROUND=<hex> / FX_PLAZA=<hex> / FX_GROUND=dark still override.
const GROUNDS := {"stone": ["a39e93", "9a9488"], "gold": ["a28538", "aa8f44"]}
const MEADOW := ["548f2f", "5c9a36"]
const G_TILE := 160
## The real fight camera sits ~40 m away with fov 38: almost no perspective inside one tile. Same distance here, with
## the fov narrowed so a tile still shows ~4.3 m.
const GAME_DIST := 40.0
const GAME_FOV := 6.2
var beauty := false
var scene_root: Node3D = null  # everything _build_scene made, so a second plate can rebuild it
var g_vps := {}
var g_cams := []
var out_dir := "res://captures"
var _env: Environment
var plate_now := "game"


func _ready() -> void:
	process_priority = 100
	var args := OS.get_cmdline_user_args()
	if args.size() > 0:
		out_dir = args[0]
	out_dir = _to_path(out_dir)
	DirAccess.make_dir_recursive_absolute(ProjectSettings.globalize_path(out_dir))
	_run.call_deferred()


## An absolute path stays as it is; a relative one is meant relative to the project (res://), as before.
func _to_path(p: String) -> String:
	if p.begins_with("res://") or p.begins_with("user://") or p.is_absolute_path():
		return p
	return "res://" + p


func _process(_d: float) -> void:
	var off := Vector3.ZERO
	if _current != null and is_instance_valid(_current):
		off = _current.shake_offset
	for c in [cam, plate_cam] + g_cams:
		if not is_instance_valid(c):
			continue
		c.position = cam_base + off
		c.look_at(look + off * 0.5)


## plate "game": the scene the FX_* environment asks for (the game view by default). plate "dark": the dark showcase
## floor without bloom or extra grounds, exactly what FX_GROUND=dark FX_GLOW=0 FX_GROUNDS=0 gives.
func _build_scene(plate: String) -> void:
	if scene_root != null:
		scene_root.free()  # the capture camera, plates and props of the previous plate go with it
	scene_root = Node3D.new()
	add_child(scene_root)
	lib = Lib.new()  # fresh library and composer per plate: a plate must not inherit state from the one before
	comp = Composer.new()
	cam_base = Vector3(0, 4.3, 5.3)
	look = Vector3(0, 0.9, 0)
	g_vps = {}
	g_cams = []
	comp.view_tilt = 26.0
	comp.view_up = Vector3(0, 0.438, -0.899)
	var is_dark_plate := plate == "dark"
	var dark := is_dark_plate or OS.get_environment("FX_GROUND") == "dark"  # dark showcase floor, like FX reel videos
	# Game view (audit 2026-11-11): FX_CAM=game uses the fight camera's pitch (64 deg down, fov 38) at the forge's distance;
	# FX_GROUND=<hex> / FX_PLAZA=<hex> set the floor colours (arena grounds). Combine with FX_GLOW=0: the game has no bloom.
	beauty = OS.get_environment("FX_CAM") == "beauty" or dark
	if not beauty:
		cam_base = look + Vector3(0, 41.0, 20.0).normalized() * GAME_DIST
	var g_hex := "" if is_dark_plate else OS.get_environment("FX_GROUND")
	var p_hex := "" if is_dark_plate else OS.get_environment("FX_PLAZA")
	if not beauty and g_hex.length() != 6:
		g_hex = MEADOW[0]
		p_hex = MEADOW[1]
	var env := WorldEnvironment.new()
	var e := Environment.new()
	e.background_mode = Environment.BG_COLOR
	e.background_color = Color(0.27, 0.43, 0.17)
	e.ambient_light_source = Environment.AMBIENT_SOURCE_COLOR
	e.ambient_light_color = Color(0.8, 0.85, 0.95)
	e.ambient_light_energy = 0.4
	e.tonemap_mode = Environment.TONE_MAPPER_LINEAR
	if dark:
		e.background_color = Color(0.09, 0.1, 0.13)
	var glow_env := "0" if is_dark_plate else OS.get_environment("FX_GLOW")
	if glow_env == "1" or (beauty and glow_env != "0"):  # v5: bloom on by default (High tier look). Only white-hot pixels bloom.
		e.glow_enabled = true
		e.glow_intensity = 0.8
		e.glow_strength = 1.1
		e.glow_bloom = 0.0
		e.glow_hdr_threshold = 0.88
		e.glow_blend_mode = Environment.GLOW_BLEND_MODE_SCREEN
		e.set_glow_level(0, 0.0); e.set_glow_level(1, 1.0); e.set_glow_level(2, 1.0); e.set_glow_level(3, 0.5); e.set_glow_level(4, 0.2)
	env.environment = e
	_env = e
	scene_root.add_child(env)
	var sun := DirectionalLight3D.new()
	sun.rotation_degrees = Vector3(-55, -35, 0)
	sun.light_energy = 0.6
	sun.shadow_enabled = true
	scene_root.add_child(sun)
	cam = Camera3D.new()
	cam.fov = 40.0 if beauty else GAME_FOV
	if beauty:
		comp.view_tilt = 57.0
		comp.view_up = Vector3(0, 0.842, -0.54)
	cam.cull_mask = 1 | FX_LAYER | 4
	scene_root.add_child(cam)
	plate_vp = SubViewport.new()
	plate_vp.size = get_viewport().get_visible_rect().size
	plate_vp.world_3d = get_viewport().world_3d
	plate_vp.render_target_update_mode = SubViewport.UPDATE_ALWAYS
	scene_root.add_child(plate_vp)
	plate_cam = Camera3D.new()
	plate_cam.fov = cam.fov
	plate_cam.cull_mask = 1 | 4
	plate_vp.add_child(plate_cam)
	if not beauty and not is_dark_plate and OS.get_environment("FX_GROUNDS") != "0":
		var bit := 8
		for gname in GROUNDS:
			var vp := SubViewport.new()
			vp.size = Vector2i(G_TILE * 2, G_TILE * 2)
			vp.world_3d = get_viewport().world_3d
			vp.render_target_update_mode = SubViewport.UPDATE_ALWAYS
			scene_root.add_child(vp)
			var c := Camera3D.new()
			c.fov = cam.fov
			c.cull_mask = 1 | FX_LAYER | bit
			vp.add_child(c)
			g_cams.append(c)
			g_vps[gname] = vp
			_box(Vector3(0, -0.05, 0), Vector3(40, 0.1, 40), Color.html(GROUNDS[gname][0])).layers = bit
			var pz := MeshInstance3D.new()
			var pc := CylinderMesh.new()
			pc.top_radius = 2.4; pc.bottom_radius = 2.4; pc.height = 0.03
			pz.mesh = pc
			pz.material_override = _mat(Color.html(GROUNDS[gname][1]))
			pz.layers = bit
			scene_root.add_child(pz)
			bit *= 2
	_box(Vector3(0, -0.05, 0), Vector3(40, 0.1, 40), Color(0.09, 0.1, 0.13) if dark else (Color.html(g_hex) if g_hex.length() == 6 else Color(0.27, 0.43, 0.17))).layers = 4
	var plaza := MeshInstance3D.new()
	var cyl := CylinderMesh.new()
	cyl.top_radius = 2.4; cyl.bottom_radius = 2.4; cyl.height = 0.03
	plaza.mesh = cyl
	plaza.material_override = _mat(Color(0.17, 0.17, 0.2) if dark else (Color.html(p_hex) if p_hex.length() == 6 else Color(0.5, 0.45, 0.38)))
	plaza.layers = 4
	scene_root.add_child(plaza)
	# dummy character: body, head, belt; ~1.7 units tall
	var body := MeshInstance3D.new()
	var cap := CapsuleMesh.new()
	cap.radius = 0.34; cap.height = 1.2
	body.mesh = cap
	body.position = Vector3(0, 0.62, 0)
	body.material_override = _mat(Color(0.2, 0.36, 0.7))
	body.add_to_group("fx_target")
	scene_root.add_child(body)
	var head := MeshInstance3D.new()
	var sph := SphereMesh.new()
	sph.radius = 0.27; sph.height = 0.54
	head.mesh = sph
	head.position = Vector3(0, 1.44, 0)
	head.material_override = _mat(Color(0.93, 0.74, 0.58))
	head.add_to_group("fx_target")
	scene_root.add_child(head)
	_box(Vector3(0, 0.7, 0), Vector3(0.72, 0.1, 0.72), Color(0.45, 0.3, 0.16))
	# a few props for context (tree stumps / rocks)
	_box(Vector3(-2.9, 0.25, -1.6), Vector3(0.6, 0.5, 0.6), Color(0.5, 0.48, 0.45))
	_box(Vector3(3.0, 0.35, -2.2), Vector3(0.5, 0.7, 0.5), Color(0.45, 0.32, 0.2))


func _dummy(p: Vector3, s: float, col: Color) -> Array:
	var body := MeshInstance3D.new()
	var cap := CapsuleMesh.new()
	cap.radius = 0.34 * s; cap.height = 1.2 * s
	body.mesh = cap
	body.position = p + Vector3(0, 0.62 * s, 0)
	body.material_override = _mat(col)
	body.add_to_group("fx_target")
	add_child(body)
	var head := MeshInstance3D.new()
	var sph := SphereMesh.new()
	sph.radius = 0.27 * s; sph.height = 0.54 * s
	head.mesh = sph
	head.position = p + Vector3(0, 1.44 * s, 0)
	head.material_override = _mat(Color(0.93, 0.74, 0.58))
	head.add_to_group("fx_target")
	add_child(head)
	return [body, head]


func _mat(c: Color) -> StandardMaterial3D:
	var m := StandardMaterial3D.new()
	m.albedo_color = c
	m.roughness = 0.9
	return m


func _box(p: Vector3, s: Vector3, c: Color) -> MeshInstance3D:
	var mi := MeshInstance3D.new()
	var b := BoxMesh.new()
	b.size = s
	mi.mesh = b
	mi.material_override = _mat(c)
	mi.position = p
	scene_root.add_child(mi)
	return mi


func _run() -> void:
	Instance.fixed_step = 1.0 / FPS
	Instance.ignore_hitstop = true  # the scorer reads timing from the captured frames
	for i in 3:
		await RenderingServer.frame_post_draw
	var jobs_file := OS.get_environment("FX_JOBS")  # v19: other job list, e.g. FX_JOBS=jobs_t.json (default jobs.json)
	var f := FileAccess.open(_to_path(jobs_file if jobs_file != "" else "jobs.json"), FileAccess.READ)
	var jobs: Array = JSON.parse_string(f.get_as_text())
	f.close()
	# A job may ask for "plates": ["game", "dark"] (default ["game"]). One pass per plate over the jobs that want it,
	# in one process: the game plate writes everything as always, the dark plate writes <name>__dark.png.
	var order := []
	for j in jobs:
		for pl in j.get("plates", ["game"]):
			if not order.has(str(pl)):
				order.append(str(pl))
	if order.has("game"):
		order.erase("game")
		order.push_front("game")
	var t_all := Time.get_ticks_msec()
	for pl in order:
		plate_now = pl
		_build_scene(pl)
		for i in 3:
			await RenderingServer.frame_post_draw
		await _run_plate(jobs, pl)
	print("FORGE DONE %d jobs in %d ms" % [jobs.size(), Time.get_ticks_msec() - t_all])
	get_tree().quit()


func _run_plate(jobs: Array, pl: String) -> void:
	for gname in g_vps:  # v19: one clean plate per extra ground for the scorer (the scene is static)
		var gi: Image = g_vps[gname].get_texture().get_image()
		gi.convert(Image.FORMAT_RGB8)
		gi.resize(G_TILE, G_TILE, Image.INTERPOLATE_BILINEAR)
		gi.save_png(ProjectSettings.globalize_path("%s/_plate_%s.png" % [out_dir, gname]))
	for j in jobs:
		if (j.get("plates", ["game"]) as Array).has(pl):
			await _capture(j)


func _screen_rect(points: Array) -> Rect2:
	var r := Rect2()
	var first := true
	for p in points:
		var s: Vector2 = cam.unproject_position(p)
		if first:
			r = Rect2(s, Vector2.ZERO); first = false
		else:
			r = r.expand(s)
	return r


## Rough overdraw: sum of projected areas of visible FX quads / screen area.
func _overdraw(n: Node, vp: Vector2, acc: Array) -> void:
	if n is Node3D and not (n as Node3D).is_visible_in_tree():
		return
	var focal := vp.y * 0.5 / tan(deg_to_rad(cam.fov) * 0.5)
	if n is MultiMeshInstance3D:
		var mm := (n as MultiMeshInstance3D).multimesh
		var gt := (n as Node3D).global_transform
		for i in mm.instance_count:
			var tr := mm.get_instance_transform(i)
			var s := tr.basis.get_scale().x
			if s < 0.002:
				continue
			_add_sphere(gt * tr.origin, s * 0.6, focal, vp, acc)
	elif n is MeshInstance3D:
		var mi := n as MeshInstance3D
		if mi.mesh != null:
			var ab := mi.get_aabb()
			var gt := mi.global_transform
			var sc := gt.basis.get_scale()
			var ext := ab.size * sc
			var flat := ext.x * ext.y + ext.y * ext.z + ext.x * ext.z
			var rad := sqrt(maxf(flat, 0.0001) / PI) * 0.75
			_add_sphere(gt * ab.get_center(), rad, focal, vp, acc)
	for c in n.get_children():
		_overdraw(c, vp, acc)


func _add_sphere(p: Vector3, rad: float, focal: float, vp: Vector2, acc: Array) -> void:
	var d := (cam.global_transform.affine_inverse() * p)
	if d.z > -0.1:
		return
	var rp := rad * focal / -d.z
	var c := cam.unproject_position(p)
	var x0 := clampf(c.x - rp, 0, vp.x); var x1 := clampf(c.x + rp, 0, vp.x)
	var y0 := clampf(c.y - rp, 0, vp.y); var y1 := clampf(c.y + rp, 0, vp.y)
	acc[0] += (x1 - x0) * (y1 - y0) * 0.7 / (vp.x * vp.y)
	acc[1] += 1


func _capture(j: Dictionary) -> void:
	print("TEXLOG JOB ", j["name"])
	# A job either composes (archetype + element + profile + seed) or plays an effect graph file ("graph": path).
	var recipe
	Look.apply(_env, {})  # composed jobs: the scene as built
	var sounds = null  # placed sounds of a graph file, for tools/mix_one.py (null: automatic, the cues)
	if j.has("graph"):
		var g := Graph.load_file(str(j["graph"]))
		if plate_now != "dark":  # the dark plate is the no-glow check plate for every pack
			Look.apply(_env, g)  # glow pass for style_pack realistic
		recipe = Graph.to_recipe(g)
		sounds = SoundCues.placed(g)
		j = j.duplicate()
		j["archetype"] = str(g["tags"][0]) if g.get("tags", []).size() > 0 else "graph"
		j["element"] = str(g.get("palette", "fire"))
		j["seed"] = int(g.get("seed", 0))
		j["tier"] = int(g.get("tier", 2))
		j["profile"] = {"size": float(g.get("scale", 1.0))}
		if g.has("extras") and not j.has("extras"):
			j["extras"] = g["extras"]
	else:
		recipe = comp.compose(j["archetype"], j["element"], j["profile"], int(j["seed"]))
		recipe = Graph.to_recipe(Graph.to_graph(recipe))  # the graph is the reference: play what a saved file would play
	var extras := []
	for e in j.get("extras", []):  # extra enemy dummies for multi-target effects
		extras.append_array(_dummy(Vector3(float(e[0]), 0, float(e[1])), 0.85, Color(0.7, 0.22, 0.2)))
	var pal_id: String = j.get("palette", j["element"])
	var dump_dir := OS.get_environment("FX_DUMP")  # write every composed effect as an effect graph file
	if dump_dir != "" and not j.has("graph") and plate_now == "game":
		Graph.save(Graph.to_graph(recipe, {"name": j["name"], "palette": pal_id, "seed": int(j["seed"]),
			"scale": float(j["profile"].get("size", 1.0)), "tier": int(j.get("tier", 2)), "extras": j.get("extras", [])}),
			dump_dir.path_join(str(j["name"]) + ".fx.json"))
	var inst := Instance.new()
	add_child(inst)
	var size := float(j["profile"].get("size", 1.0))
	inst.setup(lib, recipe, lib.palettes[pal_id], cam, int(j["seed"]), size, int(j.get("tier", 2)), FX_LAYER)
	_current = inst
	var n := int(ceil(recipe.length * FPS)) + 2
	var rows := int(ceil(float(n) / COLS))
	var sheet := Image.create(COLS * TILE, rows * TILE, false, Image.FORMAT_RGB8)
	var plate := Image.create(COLS * TILE, rows * TILE, false, Image.FORMAT_RGB8)
	var g_sheets := {}
	for gname in g_vps:
		g_sheets[gname] = Image.create(COLS * G_TILE, rows * G_TILE, false, Image.FORMAT_RGB8)
	var frames := []
	var vp := get_viewport().get_visible_rect().size
	var t0 := Time.get_ticks_usec()
	for k in n:
		await RenderingServer.frame_post_draw
		var pos := Vector2i((k % COLS) * TILE, (k / COLS) * TILE)
		for pair in [[get_viewport().get_texture(), sheet], [plate_vp.get_texture(), plate]]:
			var img: Image = pair[0].get_image()
			img.convert(Image.FORMAT_RGB8)
			img.resize(TILE, TILE, Image.INTERPOLATE_BILINEAR)
			pair[1].blit_rect(img, Rect2i(0, 0, TILE, TILE), pos)
		for gname in g_vps:
			var gi: Image = g_vps[gname].get_texture().get_image()
			gi.convert(Image.FORMAT_RGB8)
			gi.resize(G_TILE, G_TILE, Image.INTERPOLATE_BILINEAR)
			g_sheets[gname].blit_rect(gi, Rect2i(0, 0, G_TILE, G_TILE), Vector2i((k % COLS) * G_TILE, (k / COLS) * G_TILE))
		var acc := [0.0, 0]
		if is_instance_valid(inst):
			_overdraw(inst, vp, acc)
		var dc_main := get_viewport().get_render_info(Viewport.RENDER_INFO_TYPE_VISIBLE, Viewport.RENDER_INFO_DRAW_CALLS_IN_FRAME)
		var dc_plate := plate_vp.get_render_info(Viewport.RENDER_INFO_TYPE_VISIBLE, Viewport.RENDER_INFO_DRAW_CALLS_IN_FRAME)
		frames.append({"dc": dc_main - dc_plate, "overdraw": snappedf(acc[0], 0.001), "quads": acc[1]})
	var name: String = j["name"]
	if plate_now != "game":  # an extra plate is the FX sheet on its own ground, nothing else
		sheet.save_png(ProjectSettings.globalize_path("%s/%s__%s.png" % [out_dir, name, plate_now]))
		_finish_job(inst, extras)
		await _settle()
		return
	sheet.save_png(ProjectSettings.globalize_path("%s/%s.png" % [out_dir, name]))
	plate.save_png(ProjectSettings.globalize_path("%s/%s__plate.png" % [out_dir, name]))
	for gname in g_sheets:
		g_sheets[gname].save_png(ProjectSettings.globalize_path("%s/%s__%s.png" % [out_dir, name, gname]))
	var ldump := []
	for l in recipe.layers:
		var d := {"k": (l.get_script() as Script).resource_path.get_file().trim_prefix("fx_").trim_suffix(".gd"), "add": l.additive,
			"t": snappedf(l.start, 0.001), "life": snappedf(l.life, 0.001), "lo": l.ramp_lo, "hi": l.ramp_hi, "op": l.opacity}
		for key in ["textures", "texture", "count", "size_to", "size_from", "size", "mode", "thickness", "width", "radius_to"]:
			if key in l:
				var v = l.get(key)
				d[key] = Array(v) if v is PackedStringArray else v
		ldump.append(d)
	var char_rect := _screen_rect([Vector3(-0.4, 0, -0.4), Vector3(0.4, 0, 0.4), Vector3(-0.4, 1.75, 0.4), Vector3(0.4, 1.75, -0.4),
		Vector3(0.4, 0, -0.4), Vector3(-0.4, 1.75, -0.4)])
	var focus_px: Vector2 = cam.unproject_position(recipe.focus * size)
	var meta := {"job": j, "id": recipe.id, "tags": Array(recipe.tags), "length": recipe.length, "impact": recipe.impact,
		"fps": FPS, "frames": n, "tile": TILE, "cols": COLS, "viewport": [vp.x, vp.y], "layers": recipe.layers.size(), "layer_list": ldump,
		"view": "beauty" if beauty else "game", "grounds": g_vps.keys(), "g_tile": G_TILE,
		"char_rect": [char_rect.position.x / vp.x, char_rect.position.y / vp.y, char_rect.size.x / vp.x, char_rect.size.y / vp.y],
		"focus": [focus_px.x / vp.x, focus_px.y / vp.y], "cues": recipe.cues, "per_frame": frames, "wall_ms": (Time.get_ticks_usec() - t0) / 1000}
	if sounds != null:
		meta["sounds"] = sounds
	var f := FileAccess.open("%s/%s.json" % [out_dir, name], FileAccess.WRITE)
	f.store_string(JSON.stringify(meta))
	f.close()
	_finish_job(inst, extras)
	await _settle()


func _finish_job(inst, extras: Array) -> void:
	if is_instance_valid(inst):
		inst.queue_free()
	_current = null
	for x in extras:
		x.queue_free()


func _settle() -> void:
	for i in 2:
		await RenderingServer.frame_post_draw
