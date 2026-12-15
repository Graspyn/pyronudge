extends "res://fx/layers/fx_layer.gd"
## Lit 3D chunks (rocks, ice crystals, coins) that tumble, fall and bounce: gives impacts weight.
## One MultiMesh; colour comes from the palette (smoke or deep/hot band), shaded by the scene light.

const SparksScript := preload("res://fx/layers/fx_sparks.gd")
const Ribbons := preload("res://fx/fx_ribbons.gd")
const Chunks := preload("res://fx/fx_chunks.gd")
const LitChunks := preload("res://fx/fx_lit_chunks.gd")
const ChunkShader := preload("res://fx/fx_lit_chunk.gdshader")
## Lit chunk kinds (spec 92b, fx_lit_chunks.gd and fx_lit_chunk.gdshader): their look on the palette. base: [grey, share of the
## palette colour at `color_at`] or a fixed colour; rough, metal, spec, grain, bump; rim: fresnel glow of ice.
const CHUNK_LOOK := {
	"rock": {"grey": 0.3, "pal": 0.35, "rough": 0.9, "metal": 0.0, "spec": 0.3, "grain": 0.7, "bump": 0.5, "rim": 0.0},
	"ice": {"grey": 0.85, "pal": 0.55, "rough": 0.08, "metal": 0.0, "spec": 0.9, "grain": 0.25, "bump": 0.25, "rim": 0.8},
	"bone": {"fixed": Color(0.78, 0.73, 0.62), "pal": 0.12, "rough": 0.7, "metal": 0.0, "spec": 0.35, "grain": 0.45,
		"bump": 0.35, "rim": 0.0},
	"metal": {"grey": 0.6, "pal": 0.2, "rough": 0.32, "metal": 0.6, "spec": 0.8, "grain": 0.35, "bump": 0.2, "rim": 0.35},
}
const Bounce := preload("res://fx/fx_bounce.gd")

## WOOD and STAR (spec 92c) are made for the toon look; without `toon` they draw lit like the others.
enum Shape { ROCK, CRYSTAL, COIN, WOOD, STAR }

const Keep := preload("res://fx/fx_keep.gd")
@export var shape := Shape.ROCK
@export var count := 8
@export var origin := Vector3(0, 0.2, 0)
@export var speed_min := 2.0
@export var speed_max := 5.0
@export var cone_deg := 55.0
@export var gravity := 14.0
@export var bounce := 0.35
@export var size := 0.14
@export var size_jitter := 0.4
@export var tumble := 9.0
@export var color_at := 0.3  ## where on the ramp the chunk colour is taken (0.15 smoke, 0.62 mid, 0.9 hot)
@export var metallic := 0.0
@export var emission := 0.0
## Ribbon trails (plan D2, fx_ribbons.gd): > 0 = each chunk leaves a dusty strip over the last `ribbon` seconds,
## `ribbon_width` x its size wide, coloured from the palette at `color_at` (alpha-blended; `additive` for hot chunks).
@export var ribbon := 0.0
@export var ribbon_width := 0.8
@export var ribbon_texture := "lib_streak_soft"
## Lit chunks (spec 92b): `chunk` rock, ice, bone or metal draws faceted, textured chunk meshes (four variants mixed)
## with a lit material instead of `shape` (with `glb` set, its pieces take that material instead of the variants);
## `heat` > 0 makes their veins glow (palette's hot end), cooling to nothing over `heat_time` s. For dust where they
## land, spawn a smoke or sprite layer from this one (`spawn_from` its `id`, `spawn_on` hit). `none` = as before. `toon` wins over `chunk`.
@export_enum("none", "rock", "ice", "bone", "metal") var chunk: String = "none"
@export var heat := 0.0
@export var heat_time := 0.8
## The toon look (spec 92c), on with `toon`: chunky faceted meshes (a rock with facets, a splintered plank, a puffy
## star, a thick coin) in 3 hard tones from a soft key light, with a dark outline of `outline_width` m. `tint` (alpha
## > 0) colours them instead of the palette (grey stone, brown wood, gold coins); `color_jitter` varies each chunk;
## `shine` adds a hard highlight (coins, gems). Bouncy timing per chunk: `spawn_pop` s to pop to full size with an
## overshoot, `land_squash` squashes a chunk flat when it lands (by how hard) and lets it spring back.
@export var tint := Color(0, 0, 0, 0)
@export var color_jitter := 0.12
@export var shine := 0.0
@export var outline_width := 0.025
@export var spawn_pop := 0.0
@export var land_squash := 0.0
## A .glb whose meshes are the chunks (`asset:<id>` from make_mesh, e.g. a fractured rock, or a library mesh): chunk i
## takes piece i of the file in turn, each sized like the built-in shapes (1 at its largest side times `size`).
## Empty: the built-in `shape`. At most 8 pieces are used (one draw each).
@export var glb := ""
## Height of the floor in the layer's space (not stored; see fx_sparks.gd).
var floor_y := 0.0


func _mesh() -> Mesh:
	if toon:
		return Chunks.mesh(["rock", "crystal", "coin", "wood", "star"][clampi(shape, 0, 4)])
	match shape:
		Shape.COIN:
			var c := CylinderMesh.new()
			c.top_radius = 0.5; c.bottom_radius = 0.5; c.height = 0.14; c.radial_segments = 14; c.rings = 1
			return c
		Shape.CRYSTAL:
			var p := PrismMesh.new()
			p.size = Vector3(0.45, 1.0, 0.45)
			return p
	var s := SphereMesh.new()
	s.radius = 0.5; s.height = 0.8; s.radial_segments = 6; s.rings = 3
	return s


func _chunk_material(inst, ramp_img: Image) -> ShaderMaterial:
	var look: Dictionary = CHUNK_LOOK[chunk]
	var pal: Color = ramp_img.get_pixel(int(clampf(color_at, 0.0, 0.99) * ramp_img.get_width()), 0)
	var hot: Color = ramp_img.get_pixel(int(0.78 * ramp_img.get_width()), 0)
	var cool: Color = ramp_img.get_pixel(int(0.75 * ramp_img.get_width()), 0)
	var base: Color = look["fixed"] if look.has("fixed") else Color(look["grey"], look["grey"], look["grey"])
	base = base.lerp(pal, float(look["pal"]))
	var m := ShaderMaterial.new()
	m.shader = ChunkShader
	m.set_shader_parameter("noise_tex", inst.lib.tex("noise_fbm"))
	m.set_shader_parameter("base_color", base * brightness)
	m.set_shader_parameter("hot_color", hot)
	m.set_shader_parameter("rim_color", cool)
	for f in ["rough", "metal", "spec", "grain", "bump", "rim"]:
		m.set_shader_parameter(f, float(look[f]))
	m.set_shader_parameter("heat", heat * intensity)
	return m


func build(inst) -> Node3D:
	var rng: RandomNumberGenerator = inst.rng
	var mm := MultiMesh.new()
	mm.transform_format = MultiMesh.TRANSFORM_3D
	var lit_chunks := chunk != "none" and CHUNK_LOOK.has(chunk) and not toon
	var use_variants := lit_chunks and glb == ""  # a glb's pieces replace the built-in variants
	mm.mesh = LitChunks.combined(chunk) if use_variants else _mesh()
	if toon or use_variants:  # toon: colour per chunk; lit chunks: the variant each shows (fx_lit_chunk.gdshader)
		mm.use_custom_data = true
	mm.instance_count = count
	var mmi := MultiMeshInstance3D.new()
	mmi.multimesh = mm
	if toon:
		_toon_material(inst, mmi)
	var mat := StandardMaterial3D.new()
	Keep.keep(mat)  # its generated shader stays compiled for the next loop (fx_keep.gd)
	var ramp_img: Image = inst.ramp_image()
	if lit_chunks:
		var cm := _chunk_material(inst, ramp_img)
		mmi.material_override = cm
		mmi.set_meta("chunk_mat", cm)
	if use_variants:  # four variants mixed in one draw: chunk i shows variant i % 4
		(mmi.material_override as ShaderMaterial).set_shader_parameter("pick_variant", true)
		for i in count:
			mm.set_instance_custom_data(i, Color(i % LitChunks.VARIANTS, 0, 0, 0))
	var col: Color = ramp_img.get_pixel(int(clampf(color_at, 0.0, 0.99) * ramp_img.get_width()), 0)
	mat.albedo_color = col
	mat.metallic = metallic
	mat.roughness = 0.35 if metallic > 0.0 else 0.85
	if emission > 0.0:
		mat.emission_enabled = true
		mat.emission = col
		mat.emission_energy_multiplier = emission
	if not toon and not lit_chunks:
		mmi.material_override = mat
	mmi.cast_shadow = GeometryInstance3D.SHADOW_CASTING_SETTING_OFF
	if glb != "":
		_use_pieces(inst, mmi, mmi.material_override if toon or lit_chunks else mat)
	var parts := []
	for i in count:
		var v: Vector3 = SparksScript._cone(rng, Vector3.UP, deg_to_rad(cone_deg)) * rng.randf_range(speed_min, speed_max)
		parts.append({"p": origin + Vector3(rng.randf_range(-0.15, 0.15), 0, rng.randf_range(-0.15, 0.15)), "v": v,
			"axis": Vector3(rng.randf_range(-1, 1), rng.randf_range(-1, 1), rng.randf_range(-1, 1)).normalized(),
			"rot": rng.randf() * TAU, "size": size * (1.0 + rng.randf_range(-size_jitter, size_jitter)), "ws": rng.randf_range(0.6, 1.0)})
	if toon:
		var base: Color = tint if tint.a > 0.0 else col
		for i in count:
			var j := rng.randf_range(-color_jitter, color_jitter)
			var c := Color(base.r * (1.0 + j), base.g * (1.0 + j), base.b * (1.0 + j))
			var slot := _slot(mmi, i)
			(slot[0] as MultiMesh).set_instance_custom_data(slot[1], Color(c.r, c.g, c.b, 0.0))
			parts[i]["col"] = c
	mmi.set_meta("parts", parts)
	mmi.set_meta("t", 0.0)
	if ribbon > 0.0:
		var rb := Ribbons.make(inst, self, ribbon_texture)
		(rb.material_override as ShaderMaterial).set_shader_parameter("ramp_lo", color_at * 0.6)
		(rb.material_override as ShaderMaterial).set_shader_parameter("ramp_hi", minf(color_at * 1.3, 1.0))
		mmi.add_child(rb)
	return mmi


## The chunks of `glb`: piece 0 in the layer's own MultiMesh, the others in child MultiMeshes "Piece<n>".
func _use_pieces(inst, mmi: MultiMeshInstance3D, mat: Material) -> void:
	var pieces: Array = inst.lib.mesh_pieces(glb).slice(0, 8)
	if pieces.is_empty():
		return
	var n := mini(pieces.size(), maxi(count, 1))
	mmi.multimesh.mesh = pieces[0]
	mmi.multimesh.instance_count = (count + n - 1) / n
	for p in range(1, n):
		var mm := MultiMesh.new()
		mm.transform_format = MultiMesh.TRANSFORM_3D
		mm.use_custom_data = toon
		mm.mesh = pieces[p]
		mm.instance_count = (count - p + n - 1) / n
		var child := MultiMeshInstance3D.new()
		child.name = "Piece%d" % p
		child.multimesh = mm
		child.material_override = mat
		child.cast_shadow = GeometryInstance3D.SHADOW_CASTING_SETTING_OFF
		mmi.add_child(child)
	mmi.set_meta("pieces", n)


## The MultiMesh that draws chunk i and its index there ([MultiMesh, int]): with `glb` pieces, chunk i is piece i % n.
func _slot(mmi: MultiMeshInstance3D, i: int) -> Array:
	var np: int = mmi.get_meta("pieces", 1)
	if np > 1 and i % np != 0:
		return [(mmi.get_node("Piece%d" % (i % np)) as MultiMeshInstance3D).multimesh, i / np]
	return [mmi.multimesh, i / np]


## One fixed sub-step of every chunk. `contacts` (events()): each landing or bounce faster than 0.5 m/s is appended as
## [chunk index, local time, position on the floor].
func _step(parts: Array, dt: float, t: float, contacts = null) -> void:
	for i in parts.size():
		var s: Dictionary = parts[i]
		var v: Vector3 = s["v"]
		v.y -= gravity * dt
		var p: Vector3 = s["p"] + v * dt
		var r: float = floor_y + float(s["size"]) * 0.4
		if p.y < r and v.y < 0.0:
			if contacts != null and v.y < -0.5 and t <= life:
				contacts.append([i, t, Vector3(p.x, floor_y, p.z)])
			if land_squash > 0.0 and v.y < -0.5:
				s["hit_t"] = t
				s["hit_v"] = -v.y
			p.y = r
			v = Vector3(v.x * 0.6, -v.y * bounce, v.z * 0.6)
			s["ws"] = float(s["ws"]) * 0.5
		s["v"] = v
		s["p"] = p
		s["rot"] = float(s["rot"]) + tumble * float(s["ws"]) * dt


## Events (fx_layer.gd): the chunks are simulated once more on a copy. Every chunk dies at the end of the layer.
func events(inst, node: Node3D, kind: String) -> Array:
	var parts: Array = (node.get_meta("parts") as Array).duplicate(true)
	var sc: float = inst.scale_mul
	var contacts: Array = []
	var dt := 1.0 / 120.0
	var t := 0.0
	while t + dt <= life:
		t += dt
		_step(parts, dt, t, contacts)
	var out: Array = []
	if kind == "death":
		for s: Dictionary in parts:
			out.append({"t": life, "p": (s["p"] as Vector3) * sc, "at": 0.0})
		return out
	var seen := {}
	for c in contacts:
		if kind == "hit" and seen.has(c[0]):
			continue
		seen[c[0]] = true
		out.append({"t": c[1], "p": (c[2] as Vector3) * sc, "at": 0.0})
	return out


func _toon_material(inst, mmi: MultiMeshInstance3D) -> void:
	var body := ShaderMaterial.new()
	body.shader = load("res://fx/fx_chunk.gdshader")
	body.set_shader_parameter("shine", shine)
	if outline_width > 0.0:
		var line := ShaderMaterial.new()
		line.shader = load("res://fx/fx_chunk_line.gdshader")
		line.set_shader_parameter("width", outline_width * inst.scale_mul)
		body.next_pass = line
	mmi.material_override = body


func update(inst, node: Node3D, t: float) -> void:
	var mmi := node as MultiMeshInstance3D
	var parts: Array = mmi.get_meta("parts")
	var last: float = mmi.get_meta("t")
	var dt := 1.0 / 120.0
	var keep := int(ceil(ribbon * 120.0)) + 1
	while last + dt <= t:
		last += dt
		_step(parts, dt, last)
		if ribbon > 0.0:
			for s: Dictionary in parts:
				Ribbons.record(s, s["p"], keep)
	mmi.set_meta("t", last)
	var k := t / life
	var shrink := clampf((1.0 - k) / 0.25, 0.0, 1.0)
	var sc: float = inst.scale_mul
	var strips: Array = []
	for i in count:
		var s: Dictionary = parts[i]
		var b := Basis(s["axis"], float(s["rot"])).scaled(Vector3.ONE * float(s["size"]) * sc * shrink)
		if spawn_pop > 0.0:
			b = b.scaled(Vector3.ONE * maxf(Bounce.ease_named(t / spawn_pop, "back", 0.4), 0.0))
		if land_squash > 0.0 and s.has("hit_t"):
			var sq := 1.0 + land_squash * clampf(float(s["hit_v"]) / 6.0, 0.0, 1.0) * Bounce.wobble(t - float(s["hit_t"]), 1.4, false)
			b = Bounce.squash_basis(Vector3.UP, sq) * b
		var xf := Transform3D(b, (s["p"] as Vector3) * sc)
		var bf: Transform3D = inst.birth_frame(self, node, 0.0, s)
		if bf != Transform3D.IDENTITY:  # anchor_follow continuous: chunks stay where they were thrown
			xf = bf * xf
		var slot := _slot(mmi, i)
		(slot[0] as MultiMesh).set_instance_transform(slot[1], xf)
		if toon:
			s["xf"] = xf  # what was drawn (headless tests read it: a headless MultiMesh keeps no data)
		if ribbon > 0.0:
			var to_world: Transform3D = node.global_transform * bf
			var pts := PackedVector3Array([to_world * ((s["p"] as Vector3) * sc)])
			for q in Ribbons.past(s, keep - 1):
				pts.append(to_world * (q * sc))
			strips.append({"pts": pts, "w": float(s["size"]) * sc * shrink * ribbon_width * 0.5, "heat": 1.0, "a": shrink})
	if ribbon > 0.0:
		Ribbons.draw(mmi.get_node("Ribbons"), inst.camera.global_position, strips)
	if mmi.has_meta("chunk_mat") and heat > 0.0:
		var hk := clampf(t / maxf(heat_time, 0.001), 0.0, 1.0)
		(mmi.get_meta("chunk_mat") as ShaderMaterial).set_shader_parameter("heat", heat * intensity * (1.0 - hk) * (1.0 - hk))
