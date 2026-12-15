extends SceneTree
## Pictures of measured moves for review: the humanoid held at its measured contact (or release), the weapon tip's arc
## from windup to recover as a line, and a marker with its name at every event of the swing (on the weapon tip, or on
## the casting hand for casts and shots).
## usage: xvfb-run -a godot --rendering-driver opengl3 --path engine -s tools/motion_shots.gd -- <out dir> <move>...
## FX_SHOT_SIZE=1280x720 sets the picture size.

const Player := preload("res://player.tscn")
const Motion := preload("res://fx/fx_motion.gd")
const COLORS := {"windup": Color(1.0, 0.8, 0.2), "contact": Color(1.0, 0.25, 0.2), "release": Color(1.0, 0.25, 0.2),
	"recover": Color(0.3, 0.9, 0.4)}


func _init() -> void:
	_run.call_deferred()


func _run() -> void:
	var args := OS.get_cmdline_user_args()
	var out := args[0]
	DirAccess.make_dir_recursive_absolute(out)
	root.size = Vector2i(960, 600)
	var size := OS.get_environment("FX_SHOT_SIZE").split("x")
	if size.size() == 2:
		root.size = Vector2i(int(size[0]), int(size[1]))
	var p = Player.instantiate()
	root.add_child(p)
	await process_frame
	p.set_camera({"distance": 30.0, "target": [0.45, 1.05, 0.0], "pitch": 6.0, "yaw": 0.0})
	for i in range(1, args.size()):
		var move := args[i]
		var a := Motion.analyse(root, Motion.HUMANOID, move)
		var ev: Dictionary = a["events"]
		var g := {"format": "fxgraph", "version": "0.2", "name": move, "length": a["length"], "impact": 0.0, "role": "strike",
			"layers": [], "stage": {"performer": {"character": "default:fighter", "animation": move, "start": 0.0,
				"position": [0, 0, 0], "facing": 0.0}, "target": {"character": "default:target", "animation": "idle",
				"start": 0.0, "position": [Motion.TARGET_DISTANCE, 0, 0], "facing": 180.0}, "backdrop": "neutral"}}
		p._set_graph(g)
		var hold := "contact" if ev.has("contact") else ("release" if ev.has("release") else "")
		var t := float(ev[hold]["t"]) if hold != "" else 0.0
		p.seek(t)
		var marks := Node3D.new()
		root.add_child(marks)
		var arc = a["shape"].get("arc")
		if arc is Dictionary:
			var pts: Array = arc["points"]
			for k in pts.size() - 1:
				_segment(marks, _v(pts[k]), _v(pts[k + 1]), Color(0.15, 0.75, 1.0))
		for e in ["windup", "contact", "release", "recover"]:
			if not ev.has(e):
				continue
			var at := _anchor_at(a, str(a["shape"]["swing_anchor"]), float(ev[e]["t"]))
			_marker(marks, at, COLORS[e], "%s %.2f s" % [e, float(ev[e]["t"])], -0.13 if e == "recover" else 0.09)
		for f in 12:
			await process_frame
		await RenderingServer.frame_post_draw
		root.get_texture().get_image().save_png(out.path_join("%s.png" % move))
		print("SHOT ", move, " held at ", hold, " ", t)
		marks.queue_free()
	quit(0)


static func _v(p: Array) -> Vector3:
	return Vector3(float(p[1]), float(p[2]), float(p[3]))


## An anchor's position at `t` from its 30 Hz track (the weapon tip, or the casting hand).
static func _anchor_at(a: Dictionary, anchor: String, t: float) -> Vector3:
	var tr: Dictionary = a["tracks"]
	var p: Array = tr["anchors"][anchor]["p"]
	var i := clampi(int(round(t * float(tr["rate"]))), 0, p.size() - 1)
	return Vector3(float(p[i][0]), float(p[i][1]), float(p[i][2]))


static func _mat(c: Color) -> StandardMaterial3D:
	var m := StandardMaterial3D.new()
	m.albedo_color = c
	m.shading_mode = BaseMaterial3D.SHADING_MODE_UNSHADED
	m.no_depth_test = true
	m.render_priority = 10
	return m


static func _segment(parent: Node3D, a: Vector3, b: Vector3, c: Color) -> void:
	var len := a.distance_to(b)
	if len < 0.0001:
		return
	var mi := MeshInstance3D.new()
	var cy := CylinderMesh.new()
	cy.top_radius = 0.008
	cy.bottom_radius = 0.008
	cy.height = len
	cy.radial_segments = 6
	mi.mesh = cy
	mi.material_override = _mat(c)
	parent.add_child(mi)
	var up := (b - a).normalized()
	var side := up.cross(Vector3.FORWARD if absf(up.dot(Vector3.FORWARD)) < 0.9 else Vector3.RIGHT).normalized()
	mi.global_transform = Transform3D(Basis(side, up, side.cross(up)), (a + b) * 0.5)


static func _marker(parent: Node3D, at: Vector3, c: Color, text: String, label_y: float) -> void:
	var mi := MeshInstance3D.new()
	var s := SphereMesh.new()
	s.radius = 0.035
	s.height = 0.07
	mi.mesh = s
	mi.material_override = _mat(c)
	mi.position = at
	parent.add_child(mi)
	var l := Label3D.new()
	l.text = text
	l.font_size = 40
	l.pixel_size = 0.0022
	l.modulate = c
	l.outline_size = 10
	l.no_depth_test = true
	l.billboard = BaseMaterial3D.BILLBOARD_ENABLED
	l.position = at + Vector3(0, label_y, 0)
	parent.add_child(l)
