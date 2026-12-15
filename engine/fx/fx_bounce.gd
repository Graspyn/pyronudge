extends RefCounted
## Bouncy timing for the stylized look (spec 92c): named easings (back, elastic, bounce, pop) and a scale envelope that
## gives any layer a pop in, squash and stretch on spawn and on the effect's impact, and a pop out at the end of its life.
## Everything here is opt-in: a layer whose envelope fields sit at their defaults is played exactly as before.

## The easing names a graph may use (layer `pop_ease`, the third entry of a material or puff key).
const EASES := ["linear", "out", "in", "in_out", "back", "elastic", "bounce", "pop"]


## Eased progress for x in [0, 1]. `amount` is the overshoot of back and pop (0.3 = 30 % past the end) and the swing of
## elastic. Every easing starts at 0 and ends at 1.
static func ease_named(x: float, name: String, amount: float = 0.3) -> float:
	x = clampf(x, 0.0, 1.0)
	match name:
		"linear":
			return x
		"out":
			return 1.0 - (1.0 - x) * (1.0 - x)
		"in":
			return x * x
		"in_out":
			return x * x * (3.0 - 2.0 * x)
		"back":  # one overshoot, then settles
			var c := 1.0 + amount * 5.0
			var y := x - 1.0
			return 1.0 + (c + 1.0) * y * y * y + c * y * y
		"elastic":  # a few shrinking swings round the end
			if x <= 0.0 or x >= 1.0:
				return x
			var swing := clampf(amount, 0.05, 1.0) * 3.3
			return 1.0 + pow(2.0, -10.0 * x) * sin((x * 10.0 - 0.75) * TAU / 3.0) * swing
		"bounce":  # drops onto the end and bounces twice, like a ball
			return bounce_out(x)
		"pop":  # fast and big: past the end by about `amount` in the first third, back by two thirds
			var a := 1.0 - pow(1.0 - minf(x / 0.6, 1.0), 3.0)
			return a + amount * sin(minf(x / 0.6, 1.0) * PI) * (1.0 - smoothstep(0.6, 1.0, x)) * 0.9
	return x


## The classic bouncing-ball curve: reaches 1 at x = 0.36, then two bounces of 25 % and 6 %.
static func bounce_out(x: float) -> float:
	const N := 7.5625
	const D := 2.75
	if x < 1.0 / D:
		return N * x * x
	if x < 2.0 / D:
		x -= 1.5 / D
		return N * x * x + 0.75
	if x < 2.5 / D:
		x -= 2.25 / D
		return N * x * x + 0.9375
	x -= 2.625 / D
	return N * x * x + 0.984375


## A damped wobble after a kick at t = 0, for squash and stretch: starts at `start` (1 = at its peak, 0 = at rest and
## swinging out), swings through zero about `speed` x 3.2 times a second, and settles within about 0.4 s / speed.
static func wobble(t: float, speed: float, start_at_peak: bool) -> float:
	if t < 0.0:
		return 0.0
	var w := TAU * 3.2 * maxf(speed, 0.05)
	var d := exp(-t * 7.5 * maxf(speed, 0.05))
	return (cos(w * t) if start_at_peak else -sin(w * t) * 1.35) * d


## Squash and stretch along `axis` (unit) with volume kept: `s` along the axis, 1 / sqrt(s) across it.
static func squash_basis(axis: Vector3, s: float) -> Basis:
	s = maxf(s, 0.05)
	var p := 1.0 / sqrt(s)
	var a := axis.normalized()
	if a.length_squared() < 0.5:
		a = Vector3.UP
	# p * I + (s - p) * a a^T
	var k := s - p
	return Basis(Vector3(p + k * a.x * a.x, k * a.x * a.y, k * a.x * a.z),
		Vector3(k * a.y * a.x, p + k * a.y * a.y, k * a.y * a.z),
		Vector3(k * a.z * a.x, k * a.z * a.y, p + k * a.z * a.z))


## True when the layer uses any part of the envelope (the instance then gives it a pivot node).
static func has_envelope(layer) -> bool:
	return float(layer.pop_in) > 0.0 or float(layer.pop_out) > 0.0 or absf(float(layer.squash)) > 0.0 \
		or absf(float(layer.squash_impact)) > 0.0


## The envelope's uniform scale at local time `lt` (pop in from `pop_from`, pop out to 0 at the end of the life).
static func envelope_scale(layer, lt: float) -> float:
	var g := 1.0
	var pin := float(layer.pop_in)
	if pin > 0.0:
		var e := ease_named(lt / pin, str(layer.pop_ease), float(layer.pop_amount))
		g = lerpf(float(layer.pop_from), 1.0, e)
	var pout := float(layer.pop_out)
	if pout > 0.0:
		var x := clampf((lt - (float(layer.life) - pout)) / pout, 0.0, 1.0)
		if x > 0.0:
			# a little swell first (anticipation), then gone: 1 - in-back
			var c := 1.0 + float(layer.pop_amount) * 2.5
			g *= maxf(1.0 - ((c + 1.0) * x * x * x - c * x * x), 0.0)
	return g


## The envelope's squash along `squash_axis` at local time `lt` (1 = none). `impact_lt` is the effect's impact in the
## layer's local time.
static func envelope_squash(layer, lt: float, impact_lt: float) -> float:
	var s := 1.0
	var sp := float(layer.squash_speed)
	if absf(float(layer.squash)) > 0.0:
		s += float(layer.squash) * wobble(lt, sp, true)
	if absf(float(layer.squash_impact)) > 0.0 and impact_lt >= 0.0 and lt >= impact_lt:
		s += float(layer.squash_impact) * wobble(lt - impact_lt, sp, false)
	return s


## The pivot node's transform: the envelope applied round the layer's pivot point. `n_xf` is the layer node's own
## transform (its anchor frame), so the pivot and the squash axis are read in the layer's space.
static func envelope_transform(layer, n_xf: Transform3D, lt: float, impact_lt: float, scale_mul: float) -> Transform3D:
	var c: Vector3 = n_xf * ((layer.pop_pivot as Vector3) * scale_mul)
	var axis: Vector3 = (n_xf.basis * (layer.squash_axis as Vector3)).normalized()
	var b := squash_basis(axis, envelope_squash(layer, lt, impact_lt)).scaled(Vector3.ONE * envelope_scale(layer, lt))
	return Transform3D(b, c - b * c)
