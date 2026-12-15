extends "res://fx/layers/fx_layer.gd"
## Colour grade (work package 80b): while the layer lives, the whole picture is graded: per channel
## out = gain * (in + lift * (1 - in)) ^ (1 / gamma), then `saturation` and `contrast` around mid grey. It blends in over
## `fade_in` s and out over the last `fade_out` share of its life (`amount` at the peak), so a heavy hit can cool and
## darken the world for a moment, or a holy effect warm it. Works through the environment's colour correction (a 3D
## lookup table, rebuilt only when the blend changes) and is put back as it was when the layer ends, so nothing
## carries over to the next effect. Off unless a graph has this layer.

const LUT := 17

@export var lift := Vector3.ZERO
@export var gamma := Vector3.ONE
@export var gain := Vector3.ONE
@export var saturation := 1.0
@export var contrast := 1.0
@export var amount := 1.0
@export var fade_in := 0.05
@export_range(0.0, 1.0) var fade_out := 0.4


func _init() -> void:
	life = 1.0


func build(inst) -> Node3D:
	var n := Node3D.new()
	n.set_meta("k", -1.0)
	# the grade is put back when the effect is removed too (its end, a restart, a seek), not only after the layer's life
	n.tree_exiting.connect(finish.bind(inst, n))
	return n


func _env(inst) -> Environment:
	var cam: Camera3D = inst.camera
	if cam == null:
		return null
	if cam.environment != null:
		return cam.environment
	var w := cam.get_world_3d()
	return w.environment if w != null else null


## The blend at local time `t` (0 = no grade).
func blend(t: float) -> float:
	var a := 1.0
	if fade_in > 0.0:
		a = minf(a, clampf(t / fade_in, 0.0, 1.0))
	if fade_out > 0.0:
		a = minf(a, clampf((1.0 - t / maxf(life, 0.001)) / fade_out, 0.0, 1.0))
	return clampf(a * amount, 0.0, 1.0)


## One colour through the grade at blend `k`.
func grade(c: Color, k: float) -> Color:
	var v := Vector3(c.r, c.g, c.b)
	var o := Vector3.ZERO
	for i in 3:
		var x: float = v[i] + lift[i] * (1.0 - v[i])
		x = pow(clampf(x, 0.0, 1.0), 1.0 / maxf(gamma[i], 0.01)) * gain[i]
		o[i] = x
	var l := o.dot(Vector3(0.2126, 0.7152, 0.0722))
	o = Vector3(l, l, l).lerp(o, saturation)
	o = (o - Vector3(0.5, 0.5, 0.5)) * contrast + Vector3(0.5, 0.5, 0.5)
	o = v.lerp(o, k)
	return Color(clampf(o.x, 0.0, 1.0), clampf(o.y, 0.0, 1.0), clampf(o.z, 0.0, 1.0))


## Lookup tables made so far, by grade and blend: each is 17^3 colours through grade(), several milliseconds of script
## (far more in the web player), and the same ones come back on every loop of the effect. A table is only read, never
## changed, so one copy serves every layer with the same grade.
static var _luts := {}
const MAX_LUTS := 128


func lut(k: float) -> ImageTexture3D:
	var key := [lift, gamma, gain, saturation, contrast, k]
	var hit = _luts.get(key)
	if hit != null:
		return hit
	if _luts.size() >= MAX_LUTS:
		_luts.clear()
	var t := _make_lut(k)
	_luts[key] = t
	return t


## The table at blend `k`: grade() of every grid colour, worked out the same way and in the same number types, but
## with the per-channel part (lift, gamma, gain) done once per channel value (17 x 3) instead of once per colour,
## and the bytes written straight: the same table as set_pixel(grade(...)) per colour (tools/test_grade_lut.gd).
func _make_lut(k: float) -> ImageTexture3D:
	var t := ImageTexture3D.new()
	t.create(Image.FORMAT_RGB8, LUT, LUT, LUT, false, lut_images(k))
	return t


## The table's slices (blue = 0 .. LUT - 1) at blend `k`.
func lut_images(k: float) -> Array[Image]:
	var n1 := float(LUT - 1)
	var ch: Array[PackedFloat32Array] = []  # per channel and grid value: the graded value, as grade() keeps it (32 bit)
	for i in 3:
		var row := PackedFloat32Array()
		row.resize(LUT)
		for j in LUT:
			var vj := Vector3(j / n1, j / n1, j / n1)[i]  # the grid value as a Color / Vector3 component holds it
			var x: float = vj + lift[i] * (1.0 - vj)
			row[j] = pow(clampf(x, 0.0, 1.0), 1.0 / maxf(gamma[i], 0.01)) * gain[i]
		ch.append(row)
	var luma := Vector3(0.2126, 0.7152, 0.0722)
	var mid := Vector3(0.5, 0.5, 0.5)
	var imgs: Array[Image] = []
	var bytes := PackedByteArray()
	bytes.resize(LUT * LUT * 3)
	for b in LUT:
		var o_at := 0
		for g in LUT:
			for r in LUT:
				var v := Vector3(r / n1, g / n1, b / n1)
				var o := Vector3(ch[0][r], ch[1][g], ch[2][b])
				var l := o.dot(luma)
				o = Vector3(l, l, l).lerp(o, saturation)
				o = (o - mid) * contrast + mid
				o = v.lerp(o, k)
				var c := Color(clampf(o.x, 0.0, 1.0), clampf(o.y, 0.0, 1.0), clampf(o.z, 0.0, 1.0))
				bytes[o_at] = int(c.r * 255.0)
				bytes[o_at + 1] = int(c.g * 255.0)
				bytes[o_at + 2] = int(c.b * 255.0)
				o_at += 3
		imgs.append(Image.create_from_data(LUT, LUT, false, Image.FORMAT_RGB8, bytes))
	return imgs


## The table the plain way (one grade() and set_pixel() per colour): what lut_images() must equal.
func lut_images_plain(k: float) -> Array[Image]:
	var imgs: Array[Image] = []
	for b in LUT:
		var img := Image.create(LUT, LUT, false, Image.FORMAT_RGB8)
		for g in LUT:
			for r in LUT:
				img.set_pixel(r, g, grade(Color(r / float(LUT - 1), g / float(LUT - 1), b / float(LUT - 1)), k))
		imgs.append(img)
	return imgs


func update(inst, node: Node3D, t: float) -> void:
	var e := _env(inst)
	if e == null:
		return
	if not e.has_meta("grade_base"):
		e.set_meta("grade_base", {"on": e.adjustment_enabled, "cc": e.adjustment_color_correction,
			"b": e.adjustment_brightness, "c": e.adjustment_contrast, "s": e.adjustment_saturation})
	var k := snappedf(blend(t), 0.05)
	if is_equal_approx(k, float(node.get_meta("k"))):
		return
	node.set_meta("k", k)
	var base: Dictionary = e.get_meta("grade_base")
	e.adjustment_enabled = true
	e.adjustment_brightness = base["b"]
	e.adjustment_contrast = base["c"]
	e.adjustment_saturation = base["s"]
	e.adjustment_color_correction = lut(k)


func finish(inst, node: Node3D) -> void:
	var e := _env(inst)
	if e == null or not e.has_meta("grade_base"):
		return
	var base: Dictionary = e.get_meta("grade_base")
	e.adjustment_enabled = base["on"]
	e.adjustment_color_correction = base["cc"]
	e.adjustment_brightness = base["b"]
	e.adjustment_contrast = base["c"]
	e.adjustment_saturation = base["s"]
	e.remove_meta("grade_base")
	node.set_meta("k", -1.0)
