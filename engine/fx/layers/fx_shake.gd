extends "res://fx/layers/fx_layer.gd"
## Camera shake: decaying, deterministic wobble added to the instance's shake offset.
## Camera punch (spec 93c): `zoom` > 0 narrows the field of view by that share (0.07 = 7 % closer) in `zoom_in` s on
## screen, then eases back out over `zoom_out` s (ease power `zoom_ease`). The time counts on screen, so the punch
## goes on through a hit-stop hold. 0 = no punch: the layer shakes exactly as before.

@export var amplitude := 0.1
@export var frequency := 28.0
@export var zoom := 0.0
@export var zoom_in := 0.03
@export var zoom_out := 0.3
@export var zoom_ease := 2.5


func build(_inst) -> Node3D:
	return Node3D.new()


## How much closer the camera is (share of the field of view) `p` s on screen after the layer's start.
func punch(p: float) -> float:
	if zoom == 0.0 or p < 0.0:
		return 0.0
	if p < zoom_in:
		return zoom * ease_k(p / maxf(zoom_in, 0.0001), 2.0)
	var k := (p - zoom_in) / maxf(zoom_out, 0.0001)
	return 0.0 if k >= 1.0 else zoom * (1.0 - ease_k(k, zoom_ease))


func update(inst, _node: Node3D, t: float) -> void:
	var k: float = t / life
	var a: float = amplitude * (1.0 - k) * (1.0 - k) * float(inst.scale_mul)
	inst.shake_offset += Vector3(sin(t * frequency * 1.3), cos(t * frequency), sin(t * frequency * 0.7 + 1.0) * 0.5) * a
	if zoom != 0.0:
		inst.cam_zoom *= 1.0 - punch(inst.screen_time(start, start + t))
