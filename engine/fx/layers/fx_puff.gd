extends "res://fx/layers/fx_layer.gd"
## Toon puffs (spec 92c): a cluster of round, lumpy smoke balls with 2 or 3 hard tone steps from a soft warm key light,
## a dark outline round the whole cluster and bouncy timing. Each puff pops in with an overshoot and a squash and
## stretch along the way it travels, grows a little while it drifts out and up, then shrinks to nothing (or is eaten
## by holes). One MultiMesh for the bodies and one pass for the outline: two draw calls for the whole layer.
##
## Colours: `light`, `mid` and `shadow` (alpha 0 = from the palette ramp at ramp_hi, the middle of ramp_lo..ramp_hi
## and ramp_lo). White or dusty smoke sets them; element puffs (fire, poison, magic) leave them and pick the ramp range.
## `ring` > 0 lays the puffs out evenly on a ring on the ground, moving outwards (dust rings of landings and slams).

const Bounce := preload("res://fx/fx_bounce.gd")
const Curl := preload("res://fx/fx_curl.gd")

@export var count := 6
@export var offset := Vector3.ZERO
@export var spread := 0.45          ## radius of the cluster at birth (m)
@export var ring := 0.0             ## > 0: puffs sit evenly on a ring of this radius and move outwards
@export var flatten := 0.6          ## vertical squash of the cluster layout and of the directions (0 = all level)
@export var outward := 0.6          ## how far each puff travels out over its life (m)
@export var rise := 0.4             ## how far each puff rises over its life (m)
@export var drift := Vector3.ZERO   ## shared drift over the life (wind), m
@export var travel_ease := 3.0      ## > 1: fast start, hard stop
@export var size := 0.6             ## puff diameter at full size (m)
@export var size_jitter := 0.35
@export var core_first := true      ## the first puff is the biggest and sits in the middle
@export var grow := 1.25            ## size at the end of a puff's life (before it shrinks away), x size
@export var stagger := 0.06         ## puffs are born up to this many seconds after the layer starts
## > 0: each puff lives this long from its birth and the births are spread evenly over `stagger` (a stream of smoke
## from a fire or a chimney: stagger about life - puff_life); 0: every puff lives until the layer ends.
@export var puff_life := 0.0
@export var puff_pop := 0.12        ## seconds each puff takes to pop to full size
@export var puff_overshoot := 0.35  ## how far past full size the pop goes
@export var puff_squash := 0.3      ## stretch along its way at birth, then a squash, then it settles (0 = none)
@export var shrink := 0.35          ## share of each puff's life at the end in which it shrinks to nothing
@export var dissolve := 0.0         ## > 0: holes eat each puff over this share of the end of its life
@export var heat := 0.0             ## 1 = starts at the ramp's hot end and cools to its tones over `heat_time`
@export var heat_time := 0.18
@export var flash := 0.0            ## white pop flash at each puff's birth (0..1), gone after 0.07 s
@export var light := Color(0, 0, 0, 0)
@export var mid := Color(0, 0, 0, 0)
@export var shadow := Color(0, 0, 0, 0)
@export var tones := 3              ## 2 or 3 hard tone steps
@export var shade := 0.6            ## how much of each puff lies in the darker tones (0 = all lit, 1 = mostly shadow)
@export var rim := 0.5              ## bright rim on the shadow side
@export var gloss := 0.0            ## a small hard highlight (wet, glossy or magic puffs)
@export var lumps := 0.08           ## noise bumps on the surface (share of the puff's size)
@export var boil := 0.3             ## how fast the bumps roll upwards
@export var outline_width := 0.03   ## m; 0 = no outline
@export var outline_dark := 0.4     ## outline colour = shadow tone x this
@export var key_dir := Vector3(-0.45, 1.0, 0.35)  ## where the soft key light comes from
@export var segments := 20
## Finishing (spec 93c): `curl` m/s of curl-noise flow carries each puff, so a cluster curls and breaks up as it drifts
## instead of moving on straight lines (swirls about `curl_scale` m across, changing at `curl_speed`). 0 = as before.
@export var curl := 0.0
@export var curl_scale := 1.0
@export var curl_speed := 0.3

static var _mesh_cache: Dictionary = {}


static func puff_mesh(seg: int) -> Mesh:
	seg = clampi(seg, 8, 48)
	if not _mesh_cache.has(seg):
		var s := SphereMesh.new()
		s.radius = 0.5; s.height = 1.0; s.radial_segments = seg; s.rings = seg / 2
		_mesh_cache[seg] = s
	return _mesh_cache[seg]


func _ramp_col(inst, at: float) -> Color:
	var img: Image = inst.ramp_image()
	return img.get_pixel(int(clampf(at, 0.0, 0.99) * img.get_width()), 0)


func _tone(inst, c: Color, at: float) -> Color:
	return c if c.a > 0.0 else _ramp_col(inst, at)


func build(inst) -> Node3D:
	var rng: RandomNumberGenerator = inst.rng
	var mm := MultiMesh.new()
	mm.transform_format = MultiMesh.TRANSFORM_3D
	mm.use_custom_data = true
	mm.mesh = puff_mesh(segments)
	mm.instance_count = count
	var mmi := MultiMeshInstance3D.new()
	mmi.multimesh = mm
	mmi.cast_shadow = GeometryInstance3D.SHADOW_CASTING_SETTING_OFF
	var c_light := _tone(inst, light, ramp_hi)
	var c_shadow := _tone(inst, shadow, ramp_lo)
	var c_mid := _tone(inst, mid, (ramp_lo + ramp_hi) * 0.5) if mid.a > 0.0 or light.a == 0.0 or shadow.a == 0.0 \
		else c_light.lerp(c_shadow, 0.5)
	var noise: Texture2D = inst.lib.tex("noise_fbm")
	var body := ShaderMaterial.new()
	body.shader = load("res://fx/fx_puff.gdshader")
	body.set_shader_parameter("c_light", Vector3(c_light.r, c_light.g, c_light.b) * brightness)
	body.set_shader_parameter("c_mid", Vector3(c_mid.r, c_mid.g, c_mid.b) * brightness)
	body.set_shader_parameter("c_shadow", Vector3(c_shadow.r, c_shadow.g, c_shadow.b) * brightness)
	var hot := _ramp_col(inst, 0.9)
	body.set_shader_parameter("c_hot", Vector3(hot.r, hot.g, hot.b))
	body.set_shader_parameter("tones", float(tones))
	body.set_shader_parameter("band_hi", 0.52 + 0.34 * shade)
	body.set_shader_parameter("band_lo", 0.52 + 0.34 * shade - 0.2)
	body.set_shader_parameter("rim", rim)
	body.set_shader_parameter("gloss", gloss)
	body.set_shader_parameter("key_dir", key_dir)
	var mats: Array = [body]
	if outline_width > 0.0:
		var line := ShaderMaterial.new()
		line.shader = load("res://fx/fx_puff_line.gdshader")
		line.set_shader_parameter("width", outline_width * inst.scale_mul)
		line.set_shader_parameter("line_color", Vector3(c_shadow.r, c_shadow.g, c_shadow.b) * outline_dark)
		body.next_pass = line
		mats.append(line)
	for m: ShaderMaterial in mats:
		m.set_shader_parameter("noise_tex", noise)
		m.set_shader_parameter("lumps", lumps)
		m.set_shader_parameter("flow", boil)
		m.render_priority = priority
	mmi.material_override = body
	var parts := []
	for i in count:
		var p: Vector3
		var dir: Vector3
		if ring > 0.0:
			var a := TAU * (float(i) + rng.randf_range(-0.2, 0.2)) / float(maxi(count, 1))
			dir = Vector3(cos(a), rng.randf_range(0.0, 0.35) * flatten, sin(a)).normalized()
			p = Vector3(cos(a), 0.0, sin(a)) * ring * rng.randf_range(0.85, 1.15)
		else:
			dir = Vector3(rng.randf_range(-1, 1), rng.randf_range(-0.3, 1.0) * flatten, rng.randf_range(-1, 1))
			if dir.length() < 0.05:
				dir = Vector3.UP
			dir = dir.normalized()
			var r := 0.0 if (core_first and i == 0) else spread * sqrt(rng.randf_range(0.25, 1.0))
			p = Vector3(dir.x, dir.y * flatten, dir.z) * r
		var sz := 1.0 if (core_first and i == 0 and ring <= 0.0) else rng.randf_range(0.55, 0.95)
		sz *= 1.0 + rng.randf_range(-size_jitter, size_jitter) * 0.5
		var d := 0.0 if i == 0 else rng.randf_range(0.0, stagger)
		if puff_life > 0.0:
			d = stagger * (float(i) + rng.randf_range(0.0, 0.6)) / float(maxi(count, 1))
		parts.append({"p": p, "dir": dir, "sz": sz, "d": d, "seed": rng.randf() * 10.0, "spin": rng.randf() * TAU,
			"ow": rng.randf_range(0.7, 1.15)})
	mmi.set_meta("parts", parts)
	return mmi


## Where puff `s` is and how big, at local time `t` of the layer: [position (layer space, unscaled), size, k] or [] when
## it is not born yet or already gone.
func _pose(s: Dictionary, t: float) -> Array:
	var d := float(s["d"])
	var lt := t - d
	var span := maxf(puff_life if puff_life > 0.0 else life - d, 0.001)
	var k := lt / span
	if lt < 0.0 or k > 1.0:
		return []
	var p := _path(s, k)
	if curl != 0.0:
		p += Curl.drift(func(x: float) -> Vector3: return _path(s, x / span), lt, curl, curl_scale, curl_speed,
			float(s["seed"]))
	var g := Bounce.ease_named(lt / puff_pop, "back", puff_overshoot) if puff_pop > 0.0 else 1.0
	var sz := size * float(s["sz"]) * lerpf(1.0, grow, ease_k(k, 1.6)) * maxf(g, 0.0)
	if shrink > 0.0 and k > 1.0 - shrink:
		var x := (k - (1.0 - shrink)) / shrink
		sz *= 1.0 - x * x
	return [p, sz, k, lt]


## Where puff `s` is at share `k` of its life, without the curl flow (layer space, unscaled).
func _path(s: Dictionary, k: float) -> Vector3:
	var te := ease_k(k, travel_ease)
	return offset + (s["p"] as Vector3) + (s["dir"] as Vector3) * outward * float(s["ow"]) * te + Vector3.UP * rise * ease_k(k, maxf(travel_ease * 0.6, 1.0)) + drift * k


func events(inst, _node: Node3D, kind: String) -> Array:
	if kind != "death":
		return []
	var out: Array = []
	for s: Dictionary in _node.get_meta("parts"):
		var end := minf(float(s["d"]) + puff_life, life) if puff_life > 0.0 else life
		var q := _pose(s, end - 0.0001)
		if not q.is_empty():
			out.append({"t": end, "p": (q[0] as Vector3) * inst.scale_mul, "at": float(s["d"])})
	return out


func update(inst, node: Node3D, t: float) -> void:
	var mmi := node as MultiMeshInstance3D
	var mm := mmi.multimesh
	var parts: Array = mmi.get_meta("parts")
	var sc: float = inst.scale_mul
	var body := mmi.material_override as ShaderMaterial
	body.set_shader_parameter("fx_time", t)
	if body.next_pass:
		(body.next_pass as ShaderMaterial).set_shader_parameter("fx_time", t)
	for i in parts.size():
		var s: Dictionary = parts[i]
		var q := _pose(s, t)
		if q.is_empty() or float(q[1]) <= 0.0005:
			s["xf"] = Transform3D(Basis.from_scale(Vector3.ZERO), Vector3.ZERO)
			mm.set_instance_transform(i, s["xf"])
			continue
		var lt: float = q[3]
		var k: float = q[2]
		var axis: Vector3 = (s["dir"] as Vector3) + Vector3.UP * 0.6
		var sq := 1.0 + puff_squash * Bounce.wobble(lt, 1.2, true) if puff_squash != 0.0 else 1.0
		var b := Bounce.squash_basis(axis, sq) * Basis(Vector3.UP, float(s["spin"])).scaled(Vector3.ONE * float(q[1]) * sc)
		var xf := Transform3D(b, (q[0] as Vector3) * sc)
		var bf: Transform3D = inst.birth_frame(self, node, float(s["d"]), s)
		if bf != Transform3D.IDENTITY:
			xf = bf * xf
		mm.set_instance_transform(i, xf)
		s["xf"] = xf  # what was drawn (headless tests read it: a headless MultiMesh keeps no data)
		var dis := 0.0
		if dissolve > 0.0 and k > 1.0 - dissolve:
			dis = pow((k - (1.0 - dissolve)) / dissolve, 1.3) * 1.02
		var h := heat * (1.0 - clampf(lt / maxf(heat_time, 0.001), 0.0, 1.0)) if heat > 0.0 else 0.0
		var fl := flash * (1.0 - clampf(lt / 0.07, 0.0, 1.0)) if flash > 0.0 else 0.0
		mm.set_instance_custom_data(i, Color(float(s["seed"]), dis, h, fl))
