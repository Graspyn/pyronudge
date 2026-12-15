extends Node3D
## One playing effect. Builds every layer's nodes once, then poses them from the effect's own clock.

signal finished

const Light := preload("res://fx/layers/fx_light.gd")
const Bounce := preload("res://fx/fx_bounce.gd")

var lib
var recipe: Resource
var ramp: Texture2D
## The ramp's pixels, read once per ramp texture: Texture2D.get_image() reads the texture back from the GPU, which in
## the web player stalls the frame (a GPU stall due to ReadPixels) every time an effect is built.
static var _ramp_images := {}
var camera: Camera3D
var rng := RandomNumberGenerator.new()
var scale_mul := 1.0
var tier := 2
var time := 0.0
var shake_offset := Vector3.ZERO
## Camera punch (spec 93c, the shake layer's `zoom`): the frame's field of view is multiplied by this (1 = as built,
## below 1 = zoomed in). The player applies it to the free and the effect camera, like `shake_offset`.
var cam_zoom := 1.0
## Hit-stop holds (spec 93c): layers whose hitstop_hold() returns a length in seconds on screen hold the effect's clock at
## their speed for that long once the clock reaches their start. [start, seconds on screen, speed], by start.
var _holds: Array = []
const MIN_HOLD_SPEED := 0.001
var _hold_next := 0
var _hold_left := 0.0
var _hold_speed := 1.0
var render_layer := 1
## > 0: advance by this step per frame instead of real time (captures, tests).
static var fixed_step := 0.0
## The forge's scoring captures play without hit-stop: a held clock would fill the capture with one frozen frame.
static var ignore_hitstop := false
## The web player's limits (work package 33): spark fields draw at most their `budget`, at most WEB_MAX_LIGHTS light
## layers per effect, and lights with `shadows: capture` skip their shadows. Captures and native runs draw everything.
static var web_preview := OS.has_feature("web")
const WEB_MAX_LIGHTS := 4
## Anchor samples per second of effect time for anchor_points() (0 = sample every time asked). Trails sample a
## character's anchors dozens of times a frame (fx_trail.gd: `samples` points along the window, each a pose of the
## character). With a grid the points are posed once at grid times, kept for the rest of the play, and read between
## two grid points by straight lines: a few poses a frame instead of dozens. At 240 per second the sword tips of the
## realistic samples stray about a millimetre from the exact points, under a pixel of the preview (tools/
## test_anchor_grid.gd). On in the web player, where those poses made the frame time; captures and native runs sample
## every time, so their pictures stay exactly as they were.
static var anchor_grid := 240.0 if web_preview else 0.0
## anchor_points() samples by [a, b, grid index] (see anchor_grid)
var _anchor_cache := {}
## The effect time this instance last posed the whole stage at, in the frame `_posed_frame` (NAN: not known). Lets
## restore_pose() and anchor lookups skip a pose that would put the characters where they already are.
var _posed_at := NAN
var _posed_frame := -1
## The perf meter (spec 92d, tools/measure_perf.gd): with `profile` on, each frame records how long every playing
## layer's update took, in microseconds, by its node (`layer_usec`). Off everywhere else.
static var profile := false
var layer_usec := {}
## How long this frame's update (_process) took, in microseconds: the effect's own script work (fxPlayer.perf.effectMs).
var update_usec := 0
var _nodes: Array = []
## the stage (fx_stage.gd) whose characters anchored layers follow; null = no characters (every anchor is the origin)
var stage: Node3D = null
## per layer: [spawn transform or null, spawn transform of anchor_to or null, the layer's own `to`]
var _anchored := {}
var _seed := 0
## per layer with a bouncy envelope (fx_bounce.gd): the pivot node between the instance and the layer's node
var _pivots := {}


func setup(p_lib, p_recipe: Resource, palette: Resource, p_camera: Camera3D, p_seed: int, p_scale: float = 1.0, p_tier: int = 2, p_layer: int = 1) -> void:
	lib = p_lib
	recipe = p_recipe
	camera = p_camera
	ramp = lib.ramp(palette)
	rng.seed = p_seed
	_seed = p_seed
	scale_mul = p_scale
	tier = p_tier
	render_layer = p_layer
	var lights := 0
	var spawned: Array = []
	for layer in recipe.layers:
		if layer.min_tier > tier:
			continue
		if str(layer.spawn_from) != "":
			spawned.append(layer)
			continue
		if layer is Light:
			lights += 1
			if web_preview and lights > WEB_MAX_LIGHTS:
				continue
		var n: Node3D = _build_in_palette(layer)
		if n == null:
			continue
		add_child(_pivot_for(layer, n))
		_set_layers(n)
		n.visible = false
		_nodes.append([layer, n])
		_prepare_anchor(layer)
	for layer in spawned:
		_spawn_copies(layer)
	for pair in _nodes:
		var h: Vector2 = pair[0].hitstop_hold()
		if h.x > 0.0:
			# a full freeze still creeps on (0.001): the clock and time on screen stay one to one
			_holds.append([float(pair[0].start), h.x, clampf(h.y, MIN_HOLD_SPEED, 1.0)])
	_holds.sort_custom(func(a, b): return float(a[0]) < float(b[0]))


## Events between layers (fx_layer.gd, `spawn_from`): copies of `tpl` at the events of the layer it names, each in a
## node placed where its event happened. Copies take their randomness from their own generator (seed, layer, event),
## so they never change the layers around them.
func _spawn_copies(tpl) -> void:
	# every layer with that id, copies of a spawned layer included (embers from the sparks a projectile's hit spawned)
	var evs: Array = []
	for pair in _nodes.duplicate():
		var pl = pair[0]
		if str(pl.id) != str(tpl.spawn_from):
			continue
		var pn: Node3D = pair[1]
		var anchored := _anchored.has(pl)
		if anchored:  # where the layer is when its pieces land (a projectile's `to` follows its target)
			time = pl.start + pl.life
			_place(pl, pn)
		for ev: Dictionary in pl.events(self, pn, str(tpl.spawn_on)):
			if anchored and str(pl.anchor_follow) == "continuous":
				time = pl.start + float(ev["at"])
				_place(pl, pn)
			var xf: Transform3D = pn.transform
			var up := pn.get_parent()
			while up != self and up is Node3D:  # a spawned copy sits in its own placed node (and a pivot)
				xf = (up as Node3D).transform * xf
				up = up.get_parent()
			evs.append({"t": pl.start + float(ev["t"]), "p": xf * (ev["p"] as Vector3)})
	if evs.is_empty():
		return
	evs.sort_custom(func(a, b): return float(a["t"]) < float(b["t"]))
	var n := mini(evs.size(), maxi(tpl.spawn_max, 0))
	var idx: int = recipe.layers.find(tpl)
	var own: RandomNumberGenerator = rng
	for j in n:
		var ev: Dictionary = evs[j if n == evs.size() else int(round(float(j) * float(evs.size() - 1) / maxf(float(n - 1), 1.0)))]
		var copy = tpl.duplicate()
		copy.set_meta("template", idx)  # the graph's layer this copy plays (the perf meter counts it there)
		copy.spawn_from = ""
		copy.start_at = ""
		copy.anchor = "none"
		if "anchor_to" in copy:
			copy.anchor_to = "none"
		copy.start = float(ev["t"]) + tpl.start
		if "floor_y" in copy:  # pieces of a copy born in the air still land on the floor
			copy.floor_y = -(ev["p"] as Vector3).y / maxf(scale_mul, 0.0001)
		rng = RandomNumberGenerator.new()
		rng.seed = hash([_seed, idx, j])
		var n_copy: Node3D = _build_in_palette(copy)
		rng = own
		if n_copy == null:
			continue
		var at := Node3D.new()
		at.name = "Spawned%d_%d" % [idx, j]
		at.position = ev["p"]
		if copy.on_ground():
			at.position.y = 0.0
		add_child(at)
		at.add_child(_pivot_for(copy, n_copy))
		_set_layers(at)
		n_copy.visible = false
		_nodes.append([copy, n_copy])
	time = 0.0
	restore_pose()


## The node to add for a layer: its own node, or for a layer with a bouncy envelope a pivot holding it.
func _pivot_for(layer, n: Node3D) -> Node3D:
	if not Bounce.has_envelope(layer):
		return n
	var p := Node3D.new()
	p.name = "Bounce"
	p.add_child(n)
	_pivots[layer] = p
	return p


func _prepare_anchor(layer) -> void:
	var to_name: String = str(layer.get("anchor_to")) if "anchor_to" in layer else "none"
	if str(layer.anchor) == "none" and to_name == "none":
		return
	var spawn := str(layer.anchor_follow) != "continuous"
	var a = _anchor(str(layer.anchor), layer.start) if spawn and str(layer.anchor) != "none" else null
	var b = _anchor(to_name, layer.start) if spawn and to_name != "none" else null
	_anchored[layer] = [a, b, layer.get("to") if to_name != "none" else null]


func _anchor(name: String, t: float) -> Transform3D:
	if name == "none" or stage == null:
		return Transform3D.IDENTITY
	if _posed(t):
		return stage.anchor(name)
	var a: Transform3D = stage.anchor_at(name, t)
	_mark_posed(t)
	return a


## True when this instance posed the whole stage at effect time `t` in this frame and nothing posed it since.
func _posed(t: float) -> bool:
	return _posed_frame == Engine.get_process_frames() and _posed_at == t


func _mark_posed(t: float) -> void:
	_posed_at = t
	_posed_frame = Engine.get_process_frames()


## The layer frame of docs/fxgraph-0.2.md 4.3: (R, anchor position), R from anchor_orient.
static func frame_of(a: Transform3D, orient: String) -> Transform3D:
	match orient:
		"full":
			return Transform3D(a.basis.orthonormalized(), a.origin)
		"facing":
			var x := a.basis.x
			return Transform3D(Basis(Vector3.UP, atan2(-x.z, x.x)) if Vector2(x.x, x.z).length() > 0.0001 else Basis(), a.origin)
	return Transform3D(Basis(), a.origin)


## True when the stage has characters whose anchors layers can follow (not the legacy box figure, not no stage).
func has_anchors() -> bool:
	return stage != null and not stage.is_legacy()


## An anchor's position in effect space at effect time `t`. Poses the stage at `t`: call restore_pose() after sampling.
func anchor_point(name: String, t: float) -> Vector3:
	if anchor_grid > 0.0 and name != "none" and stage != null:
		return anchor_points(name, "none", t)[0]
	return _anchor(name, t).origin


## Two anchors at effect time `t` (`b` "none": only `a`), the same points anchor_point() gives, with one pose of only the
## characters they are on: a trail samples its anchors dozens of times a frame. Call restore_pose() after sampling.
func anchor_points(a: String, b: String, t: float) -> Array:
	if stage == null:
		return [Vector3.ZERO, Vector3.ZERO]
	if anchor_grid <= 0.0:
		return _pose_points(a, b, t)
	var g := t * anchor_grid
	var k := floorf(g)
	var f := g - k
	var lo := _grid_points(a, b, k)
	if f < 0.000001:
		return lo
	var hi := _grid_points(a, b, k + 1.0)
	return [(lo[0] as Vector3).lerp(hi[0], f), (lo[1] as Vector3).lerp(hi[1], f)]


## anchor_points() at grid time `k` / anchor_grid, posed once per play. Kept by anchor pair, then by grid index: a
## trail asks for its anchors twice per sample, and formatting a text key for each ask cost more than the lookup.
func _grid_points(a: String, b: String, k: float) -> Array:
	var pair = _anchor_cache.get(a + "|" + b)
	if pair == null:
		pair = {}
		_anchor_cache[a + "|" + b] = pair
	var ki := int(k)
	var hit = pair.get(ki)
	if hit != null:
		return hit
	var pts := _pose_points(a, b, k / anchor_grid)
	pair[ki] = pts
	return pts


func _pose_points(a: String, b: String, t: float) -> Array:
	_posed_at = NAN  # only some characters are posed, at another time
	var which := [stage.slot_of(a)]
	if b != "none" and not which.has(stage.slot_of(b)):
		which.append(stage.slot_of(b))
	stage.pose_slots(which, t)
	return [stage.anchor(a).origin, stage.anchor(b).origin if b != "none" else Vector3.ZERO]


## Poses the stage back at this effect's time (after anchor_point() sampled other times).
func restore_pose() -> void:
	if stage != null and not _posed(time):
		stage.pose(time)
		_mark_posed(time)


## Format 0.2 rule for anchor_follow continuous (docs/fxgraph-0.2.md 4.3): the layer's node follows the anchor, but a
## piece already born (a spark, a chunk, a puff) stays in world space. Returns the transform from the layer's frame at
## the piece's birth (local time `born`) into the node's current local space; identity when the layer does not follow
## an anchor continuously. `cache` (a Dictionary per piece) keeps the birth frame, so the stage is posed once per piece.
func birth_frame(layer, node: Node3D, born: float, cache: Dictionary) -> Transform3D:
	if str(layer.anchor_follow) != "continuous" or str(layer.anchor) == "none" or not _anchored.has(layer):
		return Transform3D.IDENTITY
	if not cache.has("bf"):
		cache["bf"] = frame_of(_anchor(str(layer.anchor), layer.start + maxf(born, 0.0)), str(layer.anchor_orient))
		restore_pose()
	return node.transform.affine_inverse() * (cache["bf"] as Transform3D)


func _place(layer, n: Node3D) -> void:
	var d: Array = _anchored[layer]
	var orient := str(layer.anchor_orient)
	var a: Transform3D = d[0] if d[0] != null else _anchor(str(layer.anchor), time)
	var f := frame_of(a, orient)
	n.transform = f
	if d[2] != null:  # the `to` end follows anchor_to, read in that anchor's frame
		var b: Transform3D = d[1] if d[1] != null else _anchor(str(layer.anchor_to), time)
		var world_to: Vector3 = frame_of(b, orient) * (d[2] * scale_mul)
		layer.to = (f.affine_inverse() * world_to) / maxf(scale_mul, 0.0001)


func _set_layers(n: Node) -> void:
	if n is VisualInstance3D:
		(n as VisualInstance3D).layers = render_layer
	for c in n.get_children():
		_set_layers(c)


## Moves the effect's clock on by `step` seconds on screen. Hit-stop holds (hitstop_hold()) run it at their speed for their
## length on screen from the moment it reaches their start; the clock stops exactly on that start, so the held frame
## is the frame of the hit. A clock set by hand (a seek) skips the holds before it.
func _advance(step: float) -> void:
	if ignore_hitstop or _holds.is_empty():
		time += step
		return
	while _hold_next < _holds.size() and float(_holds[_hold_next][0]) < time - 0.000001:
		_hold_next += 1  # a seek past it
	var left := step
	while left > 0.0:
		if _hold_left > 0.0:
			var d := minf(left, _hold_left)
			time += d * _hold_speed
			_hold_left -= d
			left -= d
			continue
		if _hold_next < _holds.size() and float(_holds[_hold_next][0]) <= time + left:
			var h: Array = _holds[_hold_next]
			_hold_next += 1
			left -= maxf(float(h[0]) - time, 0.0)
			time = maxf(time, float(h[0]))
			_hold_left = float(h[1])
			_hold_speed = float(h[2])
			continue
		time += left
		left = 0.0


## Seconds on screen from effect time `a` to effect time `b` (b >= a), the holds between them counted at their length
## on screen: what a viewer saw. A pure function of the two times, so a seek and a played clock agree (the camera punch
## of the shake layer counts its time in it).
func screen_time(a: float, b: float) -> float:
	var out := b - a
	if ignore_hitstop:
		return out
	for h in _holds:
		var s := float(h[0])
		var sp := float(h[2])  # at least MIN_HOLD_SPEED
		var span := float(h[1]) * sp  # effect time the hold covers
		if s >= b or s + span < a:
			continue
		var lo := maxf(a, s)
		var hi := minf(b, s + span)
		if hi > lo:
			out += (hi - lo) / sp - (hi - lo)
	return out


func _process(delta: float) -> void:
	var t_frame := Time.get_ticks_usec()
	_posed_at = NAN  # the player poses the stage between two frames
	var rate := 1.0
	for pair in _nodes:
		if not ignore_hitstop:
			rate = minf(rate, pair[0].time_scale(time - pair[0].start))
	_advance((fixed_step if fixed_step > 0.0 else delta) * rate)
	shake_offset = Vector3.ZERO
	cam_zoom = 1.0
	for pair in _nodes:
		var layer = pair[0]
		var n: Node3D = pair[1]
		var lt: float = time - layer.start
		var lend: float = layer.life + layer.tail()
		if lt < 0.0 or lt > lend:
			if lt > lend and n.visible:
				layer.finish(self, n)
			n.visible = false
			continue
		n.visible = true
		var t0 := Time.get_ticks_usec() if profile else 0
		if _anchored.has(layer):
			_place(layer, n)
		layer.update(self, n, lt)
		if profile:
			layer_usec[n] = Time.get_ticks_usec() - t0
		if _pivots.has(layer):
			(_pivots[layer] as Node3D).transform = Bounce.envelope_transform(layer, n.transform, lt,
				float(recipe.impact) - float(layer.start), scale_mul)
	update_usec = Time.get_ticks_usec() - t_frame
	if time > recipe.length:
		finished.emit()
		queue_free()


## The pixels of `ramp` (cached: see _ramp_images).
func ramp_image() -> Image:
	var key := ramp.get_instance_id()
	if not _ramp_images.has(key):
		if _ramp_images.size() > 256:
			_ramp_images.clear()
		_ramp_images[key] = ramp.get_image()
	return _ramp_images[key]


## Builds a layer with its own palette's ramp when it names one (the layer's `palette`), else with the effect's. The
## ramp is only read while a layer builds (its materials keep the texture), so it is swapped back right after.
func _build_in_palette(layer) -> Node3D:
	var own := str(layer.palette)
	if own == "" or lib == null or not lib.palettes.has(own):
		return layer.build(self)
	var base := ramp
	ramp = lib.ramp(lib.palettes[own])
	var n: Node3D = layer.build(self)
	ramp = base
	return n
