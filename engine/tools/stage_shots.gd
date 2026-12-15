extends SceneTree
## Held frames of effects on the stage of the preview player, for review and contact sheets.
## usage: xvfb-run godot --rendering-driver opengl3 --path engine -s tools/stage_shots.gd -- <out dir> <time|impact> <file.fx.json>...
## A time of "impact" holds each effect at its own impact. Several times, comma-separated ("0,0.1,0.25"), give one
## picture per time and effect (<name>_<time>.png), from one start of the engine. Camera: FX_SHOT_CAM=wide frames both characters, FX_SHOT_CAM=front looks from the side of the attack line, FX_SHOT_CAM=hero from low in front at three quarters, FX_SHOT_CAM=three_quarter from the performer's side, framed on the characters (render_clip), FX_SHOT_CAM=orbit with FX_SHOT_ORBIT="yaw,pitch,distance,x,y,z" looks from any angle, FX_SHOT_CAM=effect plays the graph's own camera track (a graph without one keeps the game view). FX_SHOT_SIZE=1280x720 sets the picture size. FX_SHOT_SETTLE=2 waits 2 frames instead of 12 after the first shot.
## FX_SHOT_CLOCK=screen reads the times as seconds on screen from the effect's start, so hit-stop holds play out as
## a viewer sees them (spec 93c); by default they are effect time.
## FX_SHOT_VIEWS=three_quarter,side,top shoots every time from each of these views in the same run (render_clip and
## render_frames views), as <name>@<view>_<time>.png; it overrides FX_SHOT_CAM. Views: game (the game camera as it is,
## high and from the side), three_quarter, side (level, across the attack line), front (low, along the attack line from
## the target's side), iso (high isometric, 55 degrees down from the corner: the semi-real look's main view) and top
## (straight down). All but game are framed on the stage's characters like three_quarter.

const Player := preload("res://player.tscn")
const ViewFrame := preload("res://tools/view_frame.gd")


func _init() -> void:
	_run.call_deferred()


func _run() -> void:
	var args := OS.get_cmdline_user_args()
	var out := args[0]
	DirAccess.make_dir_recursive_absolute(out)
	root.size = Vector2i(640, 480)
	var size := OS.get_environment("FX_SHOT_SIZE").split("x")  # e.g. FX_SHOT_SIZE=1280x720
	if size.size() == 2:
		root.size = Vector2i(int(size[0]), int(size[1]))
	var p = Player.instantiate()
	root.add_child(p)
	await process_frame
	match OS.get_environment("FX_SHOT_CAM"):
		"wide":
			p.set_camera({"distance": 40.0, "target": [-1.4, 0.9, 0.6], "pitch": 32.0, "yaw": 0.0})
		"hero":  # low three-quarter view of the fighter and the target
			p.set_camera({"distance": 34.0, "target": [-0.6, 0.9, 0.0], "pitch": 10.0, "yaw": -28.0})
		"front":
			p.set_camera({"distance": 30.0, "target": [-0.7, 0.9, 0.0], "pitch": 4.0, "yaw": 0.0})
		"three_quarter":  # framed on the stage's characters below, once each graph is loaded
			pass
		"orbit":  # any angle: FX_SHOT_ORBIT="yaw,pitch,distance,x,y,z" (degrees, m, the point looked at)
			var o := OS.get_environment("FX_SHOT_ORBIT").split(",")
			if o.size() >= 6:
				p.set_camera({"yaw": float(o[0]), "pitch": float(o[1]), "distance": float(o[2]),
					"target": [float(o[3]), float(o[4]), float(o[5])]})
				p._s_yaw = p._yaw
				p._s_pitch = p._pitch
				p._s_dist = p._dist
				p._s_tgt = p._tgt
	var views: PackedStringArray = []
	if OS.get_environment("FX_SHOT_VIEWS") != "":
		views = OS.get_environment("FX_SHOT_VIEWS").split(",", false)
	var settle := int(OS.get_environment("FX_SHOT_SETTLE")) if OS.get_environment("FX_SHOT_SETTLE") != "" else 12
	var first := true
	for i in range(2, args.size()):
		var g: Dictionary = p.Graph.load_file(args[i])
		p._set_graph(g)
		if not views.is_empty():
			for v in views:
				ViewFrame.frame_view(p, v)
				for when in args[1].split(","):
					await _shoot(p, g, when, 12 if first else settle, out.path_join(args[i].get_file().trim_suffix(".fx.json") + "@" + v + "_" + when + ".png"))
					first = false
			continue
		if OS.get_environment("FX_SHOT_CAM") == "effect":
			p.set_effect_camera(true)
		elif OS.get_environment("FX_SHOT_CAM") == "three_quarter":
			ViewFrame.frame_three_quarter(p)
		for when in args[1].split(","):
			await _shoot(p, g, when, 12 if first else settle, out.path_join(args[i].get_file().trim_suffix(".fx.json") + "_" + when + ".png"))
			first = false

	quit(0)


## One held frame: seek to the time (or the graph's impact), wait `frames` frames, save the picture.
func _shoot(p, g: Dictionary, when: String, frames: int, path: String) -> void:
	var t := float(g.get("impact", 0.0)) if when == "impact" else float(when)
	if OS.get_environment("FX_SHOT_CLOCK") == "screen" and t >= 0.0:
		p.seek_screen(t)  # seconds on screen: hit-stop holds play out (spec 93c)
	else:
		p.seek(t)
	if t < 0.0:  # inside the pre-roll: no effect yet, only the characters
		p._stop_current()
		p.stage.pose(t)
	# the camera smooths into place on the first shot; FX_SHOT_SETTLE sets the wait for the shots after it
	# (a clip of many shots at 30 fps needs only a frame or two once the camera is still)
	for f in frames:
		await process_frame
	await RenderingServer.frame_post_draw
	var img := root.get_texture().get_image()
	img.save_png(path)
	print("SHOT ", path.get_file(), " ", when, " role ", p.stage.info["role"], " preroll ", p.stage.info["preroll"])
