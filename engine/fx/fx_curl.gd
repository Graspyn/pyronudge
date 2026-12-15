extends RefCounted
## Curl-noise advection for pieces whose path is a pure function of their age (spec 93c): smoke puffs, toon puffs. The
## piece is carried by a swirling flow without sources or sinks (the curl noise of the sparks' `turbulence`), so smoke
## curls and drifts apart instead of moving on straight lines, and never bunches up. A held frame is the same picture
## every time: the drift is integrated from the piece's birth in a fixed number of steps.

const Sparks := preload("res://fx/layers/fx_sparks.gd")
const STEPS := 4


## How far the flow has carried a piece `age` s after its birth. `base` (Callable(age) -> Vector3) is where the piece
## would be without the flow (its own path), in the same space as the flow; `strength` m/s, swirls about `scale` m
## across, the field changing at `speed`; `phase` (any number, per piece) moves each piece to its own part of the
## field, so neighbours do not all curl the same way. The flow eases in over the first `ease_in` s of its life.
## The own path is read at its start, middle and end only and followed as a parabola through those three points (the
## flow is smooth at the scale of a piece's path, and this keeps the cost at three path reads and four field reads).
static func drift(base: Callable, age: float, strength: float, scale: float, speed: float, phase: float,
		ease_in := 0.15) -> Vector3:
	if strength == 0.0 or age <= 0.0:
		return Vector3.ZERO
	var b0: Vector3 = base.call(0.0)
	var bm: Vector3 = base.call(age * 0.5)
	var b1: Vector3 = base.call(age)
	var d := Vector3.ZERO
	var dt := age / STEPS
	var off := Vector3(phase * 1.37, phase * 0.61, phase * 2.03)
	var ie := 1.0 / maxf(ease_in, 0.0001)
	for i in STEPS:
		var u := (float(i) + 0.5) / STEPS
		var a := u * age
		# the parabola through b0 (u = 0), bm (u = 0.5) and b1 (u = 1)
		var p := b0 * ((2.0 * u - 1.0) * (u - 1.0)) + bm * (4.0 * u * (1.0 - u)) + b1 * (u * (2.0 * u - 1.0)) + d
		d += Sparks.curl(p + off, a, scale, speed) * (strength * clampf(a * ie, 0.0, 1.0) * dt)
	return d
