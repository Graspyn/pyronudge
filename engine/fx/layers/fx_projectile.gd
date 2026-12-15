extends "res://fx/layers/fx_layer.gd"
## A projectile flying on an arc from `from` to `to`: a glowing head (any texture, spinning) and a
## camera-facing ribbon trail that tapers and fades. Impact layers are timed to start at start + life.

@export var head_texture := "glow_hard"
@export var head_size := 0.6
@export var from := Vector3(-3, 1.2, 1.5)
@export var to := Vector3(0, 0.6, 0)
## format 0.2: the anchor the `to` end follows (`from` follows `anchor`); none = `to` stays in the layer's frame
@export_enum("none", "root", "ground", "hips", "chest", "head", "hand_l", "hand_r", "weapon_grip", "weapon_tip", "foot_l",
	"foot_r", "target:root", "target:ground", "target:hips", "target:chest", "target:head", "target:hand_l",
	"target:hand_r", "target:weapon_grip", "target:weapon_tip", "target:foot_l", "target:foot_r") var anchor_to: String = "none"
@export var arc_height := 1.5
@export var trail_len := 14
@export var trail_width := 0.35
@export var trail_texture := "beam"
@export var head_spin := 8.0
@export var halo_size := 0.0  ## > 0: glow riding on the head (head + trail stay alpha-blended)
@export var halo_additive := true   ## v5 look: false = saturated colour halo (tints the ground instead of washing it out)
@export var halo_ramp := Vector2(0.55, 0.95)
@export var halo_opacity := 1.0
@export var sparkle_size := 0.0     ## > 0: white-hot 4-point flare on the head (additive, blooms)
## Body (spec 93a, off by default): a chunky 3D ball rides on the head, made of `body_count` lumpy, cel-shaded puffs
## in the puff layer's look (fx_puff.gd: hard tone steps from the palette between ramp_lo and ramp_hi, an outline of
## `body_outline` m, bumps that boil), the first one the biggest in the middle, `body_size` m across, its tones from
## `body_ramp` (shadow, light) on the palette. `body_heat` (0 to 1) keeps that much of the palette's hot end in it for the
## whole flight, so a fire ball burns white-yellow at the core.
## For the stylized look: a projectile with a body, not only a flat card and a trail.
@export var body_size := 0.0
@export var body_count := 5
@export var body_ramp := Vector2(0.25, 0.75)
@export_range(0.0, 1.0) var body_heat := 0.15
@export var body_outline := 0.025
## Particle trail (optional, off by default): the head leaves many tiny camera-facing sprites that shrink and die
## in ~0.1 s, like a GPU-particle fireball tail. Works with or without the ribbon (trail_len 0 = no ribbon).
## All sprites of one projectile are one mesh (one draw call), posed as a pure function of time.
@export var puff_rate := 0.0        ## sprites per second; 0 = off, ~150-400 for a dense tail
@export var puff_life := 0.12       ## seconds each sprite lives (keeps drawing this long after the head landed)
@export var puff_size := 0.22       ## start size (shrinks to 0 over its life)
@export var puff_texture := "glow"  ## any texture or flipbook frame 0; "glow", "puff", "smoke_soft", "spark" ...
@export var puff_jitter := 0.08     ## random offset from the path
@export var puff_rise := 0.0        ## upward drift speed (smoke/embers)
@export var puff_spread := 0.0      ## sideways drift speed away from the path
@export var puff_heat := Vector2(1.0, 0.55)  ## value multiplier at birth -> death (cools along the tail)
@export var puff_additive := true


func build(inst) -> Node3D:
	var root := Node3D.new()
	var head := MeshInstance3D.new()
	var q := QuadMesh.new()
	q.size = Vector2.ONE
	head.mesh = q
	var hm := make_material(inst, inst.lib.tex(head_texture))
	hm.set_shader_parameter("billboard", true)
	head.material_override = hm
	head.name = "Head"
	if halo_size > 0.0:
		var halo := MeshInstance3D.new()
		var hq := QuadMesh.new()
		hq.size = Vector2.ONE
		halo.mesh = hq
		var was := additive
		additive = halo_additive
		var hm2 := make_material(inst, inst.lib.tex("glow"))
		additive = was
		hm2.set_shader_parameter("billboard", true)
		hm2.set_shader_parameter("ramp_lo", halo_ramp.x)
		hm2.set_shader_parameter("ramp_hi", halo_ramp.y)
		hm2.set_shader_parameter("brightness", 0.7 if halo_additive else 1.0)
		hm2.set_shader_parameter("opacity", halo_opacity)
		if not halo_additive:
			hm2.render_priority = -1
		halo.material_override = hm2
		halo.name = "Halo"
		halo.cast_shadow = GeometryInstance3D.SHADOW_CASTING_SETTING_OFF
		root.add_child(halo)
	if sparkle_size > 0.0:
		var sp := MeshInstance3D.new()
		var sq := QuadMesh.new()
		sq.size = Vector2.ONE
		sp.mesh = sq
		var was2 := additive
		additive = true
		var sm := make_material(inst, inst.lib.tex("sparkle"))
		additive = was2
		sm.set_shader_parameter("billboard", true)
		sm.set_shader_parameter("ramp_lo", 0.0); sm.set_shader_parameter("ramp_hi", 1.0)
		sm.set_shader_parameter("brightness", 1.0)
		sm.render_priority = 2
		sp.material_override = sm
		sp.name = "Sparkle"
		sp.cast_shadow = GeometryInstance3D.SHADOW_CASTING_SETTING_OFF
		root.add_child(sp)
	if puff_rate > 0.0:
		var pm_node := MeshInstance3D.new()
		var was3 := additive
		additive = puff_additive
		var pm := make_material(inst, inst.lib.tex(puff_texture))
		additive = was3
		pm_node.material_override = pm
		pm_node.name = "Puffs"
		pm_node.cast_shadow = GeometryInstance3D.SHADOW_CASTING_SETTING_OFF
		root.add_child(pm_node)
	if body_size > 0.0:
		var bl = load("res://fx/layers/fx_puff.gd").new()
		bl.count = maxi(1, body_count)
		bl.size = body_size
		bl.spread = body_size * 0.28
		bl.flatten = 1.0
		bl.outward = 0.0
		bl.rise = 0.0
		bl.stagger = 0.0
		bl.life = life
		bl.grow = 1.0
		bl.shrink = 0.0
		bl.core_first = true
		bl.puff_pop = 0.06
		bl.puff_overshoot = 0.3
		bl.puff_squash = 0.25
		bl.lumps = 0.14
		bl.boil = 1.4
		bl.heat = body_heat
		bl.heat_time = 1000.0  # held: the core stays hot for the whole flight
		bl.outline_width = body_outline
		bl.ramp_lo = body_ramp.x
		bl.ramp_hi = body_ramp.y
		bl.brightness = brightness
		bl.priority = priority
		var bn: Node3D = bl.build(inst)
		bn.name = "Body"
		root.add_child(bn)
		root.set_meta("body_layer", bl)
	var trail := MeshInstance3D.new()
	var tm := make_material(inst, inst.lib.tex(trail_texture))
	if trail_texture == "trail_hd":  # strip carries its own colour bands
		tm.set_shader_parameter("ramp_lo", 0.0); tm.set_shader_parameter("ramp_hi", 1.0)
	trail.material_override = tm
	trail.name = "Trail"
	for c in [trail, head]:
		c.cast_shadow = GeometryInstance3D.SHADOW_CASTING_SETTING_OFF
		root.add_child(c)
	return root


func pos_at(k: float, sc: float) -> Vector3:
	var p := from.lerp(to, k)
	p.y += arc_height * 4.0 * k * (1.0 - k)
	return p * sc


## Events (fx_layer.gd): one, where the head lands at the end of its life (hit, floor and death alike).
func events(inst, _node: Node3D, _kind: String) -> Array:
	return [{"t": life, "p": pos_at(1.0, inst.scale_mul), "at": life}]


func tail() -> float:
	return puff_life if puff_rate > 0.0 else 0.0


static func _h(i: int, salt: int) -> float:  ## deterministic 0..1 hash per sprite
	var x := (i * 374761393 + salt * 668265263) & 0x7fffffff
	x = ((x ^ (x >> 13)) * 1274126177) & 0x7fffffff
	return float(x & 0xffff) / 65535.0


func _update_puffs(inst, node: Node3D, t: float, sc: float) -> void:
	var pn := node.get_node("Puffs") as MeshInstance3D
	var cb: Basis = inst.camera.global_transform.basis
	var right := cb.x.normalized(); var up := cb.y.normalized()
	var n_total := int(ceil(life * puff_rate))
	var i0 := maxi(0, int(floor((t - puff_life) * puff_rate)))
	var i1 := mini(n_total, int(floor(t * puff_rate)) + 1)
	var st := SurfaceTool.new()
	st.begin(Mesh.PRIMITIVE_TRIANGLES)
	var count := 0
	var cache: Dictionary = node.get_meta("born", {})
	node.set_meta("born", cache)
	for i in range(i0, i1):
		var te := float(i) / puff_rate
		var age := t - te
		if age < 0.0 or age > puff_life or te > life:
			continue
		var a := age / puff_life
		var p := pos_at(te / life, sc)
		var j := Vector3(_h(i, 1) - 0.5, _h(i, 2) - 0.5, _h(i, 3) - 0.5) * 2.0
		p += j * puff_jitter * sc
		p += Vector3(0, puff_rise * age, 0) * sc + Vector3(j.x, 0, j.z).normalized() * puff_spread * age * sc
		if str(anchor_follow) == "continuous" and str(anchor) != "none":  # a puff stays where it was born
			if not cache.has(i):
				cache[i] = {}
			var bf: Transform3D = inst.birth_frame(self, node, te, cache[i])
			p = bf * p
		var s := puff_size * sc * (0.6 + 0.8 * _h(i, 4)) * pow(1.0 - a, 0.8)
		var ang := _h(i, 5) * TAU
		var r := (right * cos(ang) + up * sin(ang)) * s * 0.5
		var u := (-right * sin(ang) + up * cos(ang)) * s * 0.5
		var col := Color(lerpf(puff_heat.x, puff_heat.y, a), 1, 1, 1.0 - a * a)
		var c := [[p - r - u, Vector2(0, 1)], [p + r - u, Vector2(1, 1)], [p + r + u, Vector2(1, 0)], [p - r + u, Vector2(0, 0)]]
		for idx in [0, 1, 2, 0, 2, 3]:
			st.set_color(col); st.set_uv(c[idx][1]); st.add_vertex(c[idx][0])
		count += 1
	pn.mesh = st.commit() if count > 0 else null


func update(inst, node: Node3D, t: float) -> void:
	var sc: float = inst.scale_mul
	if node.has_node("Puffs"):
		_update_puffs(inst, node, t, sc)
	var flying := t <= life
	for nm in ["Head", "Trail", "Halo", "Sparkle", "Body"]:
		if node.has_node(nm):
			(node.get_node(nm) as Node3D).visible = flying
	if not flying:
		return
	var k := clampf(t / life, 0.0, 1.0)
	var head := node.get_node("Head") as MeshInstance3D
	var trail := node.get_node("Trail") as MeshInstance3D
	var p := pos_at(k, sc)
	head.transform = Transform3D(Basis.from_scale(Vector3.ONE * head_size * sc), p)
	if node.has_node("Body"):
		var bn := node.get_node("Body") as Node3D
		bn.transform = Transform3D(Basis(), p)
		node.get_meta("body_layer").update(inst, bn, t)
	(head.material_override as ShaderMaterial).set_shader_parameter("spin", t * head_spin)
	if node.has_node("Halo"):
		var halo := node.get_node("Halo") as MeshInstance3D
		halo.transform = Transform3D(Basis.from_scale(Vector3.ONE * halo_size * sc * (0.9 + 0.1 * sin(t * 40.0))), p + Vector3(0, 0, 0.05))
	if node.has_node("Sparkle"):
		var sp := node.get_node("Sparkle") as MeshInstance3D
		var fl := 0.85 + 0.15 * sin(t * 55.0)
		sp.transform = Transform3D(Basis.from_scale(Vector3.ONE * sparkle_size * sc * fl), p + Vector3(0, 0, 0.08))
		(sp.material_override as ShaderMaterial).set_shader_parameter("spin", 0.4 * sin(t * 6.0))
	var st := SurfaceTool.new()
	st.begin(Mesh.PRIMITIVE_TRIANGLES)
	var cam: Vector3 = inst.camera.global_position
	var pts := PackedVector3Array()
	for i in trail_len:
		var kk := k - float(i) * 0.03
		if kk < 0.0:
			break
		pts.append(pos_at(kk, sc))
	for i in pts.size() - 1:
		var a := pts[i]; var b := pts[i + 1]
		var dir := (b - a).normalized()
		var wa := trail_width * sc * (1.0 - float(i) / trail_len)
		var wb := trail_width * sc * (1.0 - float(i + 1) / trail_len)
		var sa := dir.cross((cam - a).normalized()).normalized()
		var u0 := float(i) / trail_len; var u1 := float(i + 1) / trail_len
		var quad := [[a - sa * wa, Vector2(1.0 - u0, 0)], [a + sa * wa, Vector2(1.0 - u0, 1)], [b + sa * wb, Vector2(1.0 - u1, 1)],
			[a - sa * wa, Vector2(1.0 - u0, 0)], [b + sa * wb, Vector2(1.0 - u1, 1)], [b - sa * wb, Vector2(1.0 - u1, 0)]]
		for qd in quad:
			st.set_color(Color(1, 1, 1, 1.0 - (u0 * u0 if trail_texture == "trail_hd" else u0)))
			st.set_uv(qd[1]); st.add_vertex(qd[0])
	if pts.size() > 1:
		trail.mesh = st.commit()
