extends RefCounted
## The named camera views of the stage (stage_shots.gd's FX_SHOT_VIEWS, measure_space.gd's projections): where each
## view puts the preview player's free camera, from the stage's characters (or the effect's focus without them). Static
## functions on a player instance `p`; they set its camera without smoothing, so the first frame already has it.

## The named views of FX_SHOT_VIEWS. game is the game camera as the player starts it; the others are aimed like
## three_quarter (between performer and target, pulled back with their distance) from their own direction. The attack
## line runs along x (performer at -x, target at 0); yaw 0 looks across it from +z, yaw 90 along it from +x.
static func frame_view(p, view: String) -> void:
	if view == "game":
		p.reset_camera()
	elif view == "three_quarter":
		frame_three_quarter(p)
		return
	else:
		var a := pos(p.stage.info["performer"]["position"])
		var b := pos(p.stage.info["target"]["position"])
		var aim_y := 1.0
		if str(p.stage.info["target"]["shown"]) == "none" and str(p.stage.info["performer"]["shown"]) == "none":
			a = focus(p)  # no figures (a campfire, a torch): frame the effect's focus on the floor
			b = a
			aim_y = maxf(1.0, float(focus_y(p)))
		elif str(p.stage.info["target"]["shown"]) == "none":
			b = a
		elif str(p.stage.info["performer"]["shown"]) == "none":
			a = b
		var mid := (a + b) * 0.5
		var spread := maxf(0.0, a.distance_to(b) - 1.1)
		var d := 25.0 + 4.3 * spread
		match view:
			"side":
				p.set_camera({"distance": d, "target": [mid.x, aim_y, mid.z], "pitch": 6.0, "yaw": 0.0})
			"front":
				p.set_camera({"distance": d, "target": [mid.x, aim_y, mid.z], "pitch": 8.0, "yaw": 72.0})
			"top":
				p.set_camera({"distance": d + 4.0, "target": [mid.x, 0.5, mid.z], "pitch": 89.0, "yaw": 0.0})
			"iso":  # high isometric (spec 92b): the main view of the semi-real look, 55 degrees down, from the corner;
				# a performer far off (a shot, an area cast) stays out of it: the frame holds the target
				var c := b if a.distance_to(b) > 3.0 else mid
				p.set_camera({"distance": 24.0 if a.distance_to(b) > 3.0 else d + 2.0, "target": [c.x, 0.6 + aim_y - 1.0, c.z],
					"pitch": 55.0, "yaw": -40.0})
			_:
				push_error("unknown view " + view)
	p._s_yaw = p._yaw
	p._s_pitch = p._pitch
	p._s_dist = p._dist
	p._s_tgt = p._tgt


## The three-quarter view of render_clip: from the performer's side at 35 degrees, 14 degrees down, aimed between the
## performer and the target (only the performer when the target is hidden) and pulled back with their distance, so both
## figures stand large in the frame for a close strike and still fit for a cast from afar. It depends only on the stage,
## so an effect and its bare stage get the same framing. No smoothing into place: every shot has it from the first.
static func frame_three_quarter(p) -> void:
	var a := pos(p.stage.info["performer"]["position"])
	var b := pos(p.stage.info["target"]["position"])
	var figures_none: bool = str(p.stage.info["target"]["shown"]) == "none" and str(p.stage.info["performer"]["shown"]) == "none"
	if figures_none:
		a = focus(p)  # no figures (a campfire, a torch): frame the effect's focus, as the other views do
		b = a
	elif str(p.stage.info["target"]["shown"]) == "none":
		b = a
	elif str(p.stage.info["performer"]["shown"]) == "none":
		a = b
	var mid := (a + b) * 0.5
	var spread := maxf(0.0, a.distance_to(b) - 1.1)
	var aim_y := maxf(1.0, focus_y(p)) if figures_none else 1.0
	p.set_camera({"distance": 25.0 + 4.3 * spread, "target": [mid.x, aim_y, mid.z], "pitch": 14.0, "yaw": -35.0})
	p._s_yaw = p._yaw
	p._s_pitch = p._pitch
	p._s_dist = p._dist
	p._s_tgt = p._tgt


## The effect's focus (the graph's `focus`, default [0, 1, 0]) on the floor, and its height: where a stage without
## figures (a torch, a campfire, a waterfall) is framed.
static func focus(p) -> Vector3:
	var f = p.graph.get("focus", [0, 1, 0])
	return Vector3(float(f[0]), 0.0, float(f[2])) if f is Array and f.size() >= 3 else Vector3.ZERO


static func focus_y(p) -> float:
	var f = p.graph.get("focus", [0, 1, 0])
	return float(f[1]) if f is Array and f.size() >= 3 else 1.0


static func pos(v) -> Vector3:
	return Vector3(float(v[0]), 0.0, float(v[2])) if v is Array and v.size() >= 3 else Vector3.ZERO
