extends RefCounted
## Loads the generated textures (straight from PNG, no editor import needed in the forge), the two
## shaders and the palettes. In the game this would be an autoload with palettes as .tres files.

const Palette := preload("res://fx/fx_palette.gd")

var shader_add: Shader = preload("res://fx/fx_add.gdshader")
var shader_mix: Shader = preload("res://fx/fx_mix.gdshader")
## v19 "Above" layer: same shaders without depth test, for hit flashes and stars that must sit on top of the unit
var shader_add_top: Shader = preload("res://fx/fx_add_top.gdshader")
var shader_mix_top: Shader = preload("res://fx/fx_mix_top.gdshader")
var palettes := {}
var _tex := {}
var _ramps := {}


func _init() -> void:
	# Dark smoke end carries a cool / complementary tint, the hot end goes towards a warm or cool white.
	_pal("fire", ["3a2418", "8f7462", "c8240a", "ff7a12", "ffd04a", "fff8e0"])
	_pal("frost", ["1c2a52", "a6c4e8", "0a3cc8", "2a96ff", "6ad6ff", "e4faff"])
	_pal("toxic", ["3a2a48", "8a7a9c", "2e7a08", "6ed412", "d2ff4a", "f8ffd8"])
	_pal("gold", ["4a2810", "c09a70", "c84a00", "ffa010", "ffd23a", "fff4b0"])
	_pal("arcane", ["1a1040", "7a6aa8", "5a10c8", "b040ff", "ff8af0", "fff0ff"])
	_pal("lightning", ["202a50", "a0a8d0", "2a30e0", "4a90ff", "a0e0ff", "f4fcff"])
	_pal("holy", ["4a3a60", "d0c4e0", "e07a08", "ffbe2a", "ffe680", "fff8d8"])
	_pal("shadow", ["0a0612", "3c2a48", "3a0a5a", "8a1ab8", "e05ad0", "ffd8f4"])
	_pal("nature", ["1a3a2a", "9ab8a0", "0a7a30", "2ac850", "9cf060", "eaffd0"])
	_pal("blood", ["3a2028", "a08890", "8a0010", "e01830", "ff7a6a", "fff0e8"])
	_pal("team_blue", ["3a4a6a", "b8c4dc", "0a50e0", "3a9cff", "aee4ff", "ffffff"])
	_pal("team_red", ["4a3028", "b09a88", "c80a1a", "ff3a2a", "ff8a50", "ffe6d6"])
	# deep sea: dark violet flesh at the low end (tendrils), green-blue water in the middle, foam at the top
	_pal("abyss", ["120a1c", "8a6478", "0a3446", "1a7a8a", "8cd8dc", "f2ffff"])
	# flesh: a layer's own ramp for tentacles and other living tubes (material gradient "palette:flesh"), dark wine to
	# crimson to a pale wet pink, whatever the effect's palette
	_pal("flesh", ["1a0810", "4a1a2a", "6e0c2a", "b8404e", "f09a8a", "fff0e8"])
	# the anime look's seven elements (spec 92a, effects/style-packs/anime-elements.json): a deep saturated shade, the
	# element colour, a light tint and a white-hot core; the smoke end is the element's own dusky tone, never grey
	_pal("anime_fire", ["2c1020", "8a5a5a", "c4122a", "ff5a14", "ffc23a", "fffbe6"])
	_pal("anime_water", ["0a1838", "5a7aa8", "0a3ac0", "168cff", "7ae0ff", "f4ffff"])
	_pal("anime_ice", ["1a2448", "8aa4d0", "2a5ad8", "5ab8ff", "c0f2ff", "ffffff"])
	_pal("anime_lightning", ["1a0c34", "6a5890", "5a14d8", "9a50ff", "dcb0ff", "fdf8ff"])
	_pal("anime_wind", ["08262a", "5a8e88", "087a72", "1ed2b0", "a8fff0", "f6fffc"])
	_pal("anime_earth", ["2a180a", "8a7050", "8a4210", "d8861c", "ffd270", "fff8e2"])
	_pal("anime_nature", ["0a2614", "6e9468", "107a2a", "52c83a", "d6f26a", "fffce4"])
	# pink petals (93d): cherry blossom, deep plum shade to rose to a white core; sakura for the other looks
	_pal("anime_sakura", ["2a1028", "9a6a88", "c81a6a", "ff6aa8", "ffc0dc", "fff6fa"])
	_pal("sakura", ["3a1a30", "b89aac", "d02a72", "ff7ab0", "ffc8e0", "fff4f8"])
	# the style packs' own palettes (effects/style-packs/packs.json)
	_pal("sunburst", ["3a1a40", "c09ab8", "ff2a6a", "ff8a2a", "ffe04a", "fffbea"])  # anime: hot pink to gold
	_pal("dusk", ["262a40", "7a7890", "5a4a9a", "c06a8a", "f0b890", "fff0dc"])  # painterly: violet, rose, peach
	_pal("retro", ["1a1c2c", "5d5d7a", "a83a50", "e87850", "ffcc70", "f4f4f4"])  # pixel: few, flat, warm
	_pal("holo", ["06141c", "3a6a78", "0a8a9a", "20e0d0", "9afff0", "f0ffff"])  # sci-fi hologram: teal to cyan
	_pal("soulfire", ["0a0c10", "34403c", "0a4a3a", "20a070", "90ff80", "eaffe0"])  # dark fantasy: grave green
	# holy in the semi-real look (spec 95a): its filmic tone curve greys the bright end of the stylized holy ramp and the
	# lilac smoke end washes the body out. Warm umber smoke, deep amber, saturated gold mids and a warm cream core that
	# stays gold after the tone curve. The graph keeps palette "holy"; LOOK_PALETTES swaps it in.
	_pal("holy_lit", ["2a1808", "8c6a40", "d05800", "ff9c00", "ffc828", "ffeaa0"])


## Palettes a look draws instead of the one a graph names (spec 95a): fixed in the palette, not per effect. Only looks on
## the semi-real scene; the stylized effects and the regression set keep their ramps.
const LOOK_PALETTES := {"realistic": {"holy": "holy_lit"}, "dark_fantasy": {"holy": "holy_lit"}}


## The palette a graph is drawn with: its own, or the look's version of it.
func palette_for(graph: Dictionary) -> String:
	var id := str(graph.get("palette", "fire"))
	var look: Dictionary = LOOK_PALETTES.get(str(graph.get("style_pack", "")), {})
	return str(look.get(id, id))


func _pal(id: String, hexes: Array) -> void:
	var p := Palette.new()
	p.id = id
	var cols := PackedColorArray()
	for h in hexes:
		cols.append(Color.html(h))
	p.colors = cols
	palettes[id] = p


## Painted replacements (image-model textures), registered by tools/imagegen/paint_pipeline.py in tex/painted.json as
## {procedural name: [variant, ...]}. Variants are cycled per request so repeated effects differ. FX_PAINTED_TEX=0 turns it off.
var _painted_on := OS.get_environment("FX_PAINTED_TEX") != "0"
var _painted := {}
var _pick := {}


func _load_painted() -> void:
	var f := FileAccess.open("res://tex/painted.json", FileAccess.READ)
	if f:
		var d = JSON.parse_string(f.get_as_text())
		if d is Dictionary:
			_painted = d


## Project textures that are not in res://tex (names like "asset:<id>"): added at run time by the web player
## (fxPlayer.addTexture) or read from the folder in FX_TEX_DIR (headless renders write them there as asset_<id>.png).
## They are looked up first and never go through painted.json; without them nothing changes.
var _extra := {}
var _extra_dir := OS.get_environment("FX_TEX_DIR")


func add_texture(name: String, img: Image) -> void:
	img.generate_mipmaps()
	_extra[name] = ImageTexture.create_from_image(img)


func tex(name: String) -> Texture2D:
	if _extra.has(name):
		return _extra[name]
	# "palette:<id>": that palette's ramp, for a material's gradient (a layer coloured by another palette than the effect's)
	if name.begins_with("palette:") and palettes.has(name.trim_prefix("palette:")):
		return ramp(palettes[name.trim_prefix("palette:")])
	if _extra_dir != "":
		var p := _extra_dir.path_join(name.replace(":", "_") + ".png")
		if FileAccess.file_exists(p):
			var extra := Image.load_from_file(p)
			if extra != null:
				add_texture(name, extra)
				return _extra[name]
	var asked := name
	if _painted_on:
		if _painted.is_empty():
			_load_painted()
		var vs = _painted.get(name, [])
		if vs.size() > 0:
			var i: int = _pick.get(name, 0)
			_pick[name] = i + 1
			name = vs[i % vs.size()]
	if OS.get_environment("FX_TEXLOG") == "1":
		print("TEXLOG ", asked, " ", name)
	if not _tex.has(name):
		var img := Image.load_from_file(ProjectSettings.globalize_path("res://tex/%s.png" % name))
		if img == null:
			push_error("missing texture " + name)
			img = Image.create(4, 4, false, Image.FORMAT_RGBA8)
		img.generate_mipmaps()
		_tex[name] = ImageTexture.create_from_image(img)
	return _tex[name]


## Whether a texture of that name exists (project textures, FX_TEX_DIR or res://tex), without the painted variants and
## without the missing-texture error: companion sheets (`<name>_mv`, `<name>_n`) are optional.
func has_tex(name: String) -> bool:
	if name.begins_with("palette:"):
		return palettes.has(name.trim_prefix("palette:"))
	if _extra.has(name) or _tex.has(name):
		return true
	if _extra_dir != "" and FileAccess.file_exists(_extra_dir.path_join(name.replace(":", "_") + ".png")):
		return true
	return FileAccess.file_exists("res://tex/%s.png" % name)


func ramp(p: Resource) -> Texture2D:
	if not _ramps.has(p.id):
		_ramps[p.id] = p.ramp_texture()
	return _ramps[p.id]

## Meshes of the mesh layer's `glb` (docs/mesh-materials.md): bundled library meshes (res://meshes/<name>.glb), project
## meshes added at run time by the web player (fxPlayer.addMesh, names like "asset:<id>") or read from FX_MESH_DIR
## (headless renders write them there as asset_<id>.glb). Every mesh of the file is merged into one, in the file's
## own units and axes. A file that cannot be read gives null (the layer then draws nothing and says why).
var _meshes := {}
## (renders that set only FX_TEX_DIR get meshes and code from that folder too)
var _mesh_dir := OS.get_environment("FX_MESH_DIR") if OS.get_environment("FX_MESH_DIR") != "" else OS.get_environment("FX_TEX_DIR")


func add_mesh(name: String, glb: PackedByteArray) -> bool:
	var m := _mesh_from_glb(glb)
	if m == null:
		return false
	_meshes[name] = m
	_glbs[name] = glb
	_pieces.erase(name)
	return true


func mesh(name: String) -> Mesh:
	if _meshes.has(name):
		return _meshes[name]
	var bytes := _glb_bytes(name)
	if bytes.is_empty():
		push_error("missing mesh " + name)
		return null
	var m := _mesh_from_glb(bytes)
	if m == null:
		push_error("mesh %s: not a readable .glb" % name)
		return null
	_meshes[name] = m
	return m


func _glb_bytes(name: String) -> PackedByteArray:
	if _glbs.has(name):
		return _glbs[name]
	if _mesh_dir != "" and FileAccess.file_exists(_mesh_dir.path_join(name.replace(":", "_") + ".glb")):
		return FileAccess.get_file_as_bytes(_mesh_dir.path_join(name.replace(":", "_") + ".glb"))
	if FileAccess.file_exists("res://meshes/%s.glb" % name):
		return FileAccess.get_file_as_bytes("res://meshes/%s.glb" % name)
	return PackedByteArray()


## The pieces of a .glb (one per mesh node: the chunks of a fractured make_mesh), each moved to its own centre and
## sized to 1 at its largest side, for the debris layer's `glb`. A file of one mesh gives one piece. Empty: no file.
var _pieces := {}
var _glbs := {}


func mesh_pieces(name: String) -> Array:
	if _pieces.has(name):
		return _pieces[name]
	var out: Array = []
	var bytes := _glb_bytes(name)
	var doc := GLTFDocument.new()
	var state := GLTFState.new()
	if not bytes.is_empty() and doc.append_from_buffer(bytes, "", state) == OK:
		var scene := doc.generate_scene(state)
		if scene != null:
			var found: Array = []
			_collect_pieces(scene, Transform3D.IDENTITY, found)
			scene.free()
			for m: Mesh in found:
				var box := m.get_aabb()
				var ext := maxf(maxf(box.size.x, box.size.y), maxf(box.size.z, 0.0001))
				var st := SurfaceTool.new()
				st.append_from(m, 0, Transform3D(Basis.from_scale(Vector3.ONE / ext), -box.get_center() / ext))
				out.append(st.commit())
	if out.is_empty():
		push_error("missing mesh " + name)
	_pieces[name] = out
	return out


static func _collect_pieces(n: Node, xf: Transform3D, found: Array) -> void:
	var here := xf * (n as Node3D).transform if n is Node3D else xf
	if n is MeshInstance3D and (n as MeshInstance3D).mesh != null:
		var m: Mesh = (n as MeshInstance3D).mesh
		var st := SurfaceTool.new()
		var any := false
		for s in m.get_surface_count():
			if m.surface_get_primitive_type(s) == Mesh.PRIMITIVE_TRIANGLES:
				st.append_from(m, s, here)
				any = true
		if any:
			found.append(st.commit())
	for c in n.get_children():
		_collect_pieces(c, here, found)


static func _mesh_from_glb(bytes: PackedByteArray) -> Mesh:
	var doc := GLTFDocument.new()
	var state := GLTFState.new()
	if doc.append_from_buffer(bytes, "", state) != OK:
		return null
	var scene := doc.generate_scene(state)
	if scene == null:
		return null
	var st := SurfaceTool.new()
	var found := [false]
	_collect(scene, Transform3D.IDENTITY, st, found)
	scene.free()
	return st.commit() if found[0] else null


static func _collect(n: Node, xf: Transform3D, st: SurfaceTool, found: Array) -> void:
	var here := xf * (n as Node3D).transform if n is Node3D else xf
	if n is MeshInstance3D and (n as MeshInstance3D).mesh != null:
		var m: Mesh = (n as MeshInstance3D).mesh
		for s in m.get_surface_count():
			if m.surface_get_primitive_type(s) == Mesh.PRIMITIVE_TRIANGLES:
				st.append_from(m, s, here)
				found[0] = true
	for c in n.get_children():
		_collect(c, here, st, found)


## Custom shader code (spec 92d, docs/shader-code.md): snippets that define
## vec4 fx_code(vec2 uv, float time, float life, vec4 color, vec4 p), run at the end of the material stack. Library
## snippets live in res://fx/code/<name>.fxcode (`lib_code_...`); project snippets (`asset:<id>`) are added by the web
## player (fxPlayer.addCode) or read from FX_CODE_DIR (asset_<id>.fxcode). The app validates and compile-checks every
## snippet before it stores it (app/api/src/tools/shader-code.ts); the engine only refuses what a snippet may never hold.
var _code := {}
var _code_shaders := {}
var _code_dir := OS.get_environment("FX_CODE_DIR") if OS.get_environment("FX_CODE_DIR") != "" else OS.get_environment("FX_TEX_DIR")
const CODE_INCLUDE := "res://fx/fx_mat.gdshaderinc"
const CODE_MARK := "// @fx_code"
const CODE_MAX := 8000
const CODE_FORBIDDEN := ["#", "uniform", "varying", "shader_type", "render_mode", "while", "discard", "texture", "texelFetch",
	"SCREEN", "FRAGCOORD", "ALBEDO", "ALPHA", "EMISSION", "VERTEX", "NORMAL", "MODEL_", "VIEW_", "INV_", "PROJECTION", "/*"]


## Why a snippet cannot run, or "" when it may.
static func code_problem(text: String) -> String:
	if text.length() > CODE_MAX:
		return "longer than %d characters" % CODE_MAX
	if not text.contains("fx_code("):
		return "no fx_code() function"
	var bare := RegEx.create_from_string("//[^\n]*").sub(text, "", true)  # comments may say anything
	for w in CODE_FORBIDDEN:
		if bare.contains(w):
			return "uses " + w
	return ""


func add_code(name: String, text: String) -> bool:
	var why := code_problem(text)
	if why != "":
		push_error("code %s: %s" % [name, why])
		return false
	_code[name] = text
	for k in _code_shaders.keys():
		if str(k).begins_with(name + "|"):
			_code_shaders.erase(k)
	return true


## The text of a snippet, "" (with an error) when it is missing or refused.
func code(name: String) -> String:
	if _code.has(name):
		return _code[name]
	var text := ""
	var file := name.replace(":", "_") + ".fxcode"
	if _code_dir != "" and FileAccess.file_exists(_code_dir.path_join(file)):
		text = FileAccess.get_file_as_string(_code_dir.path_join(file))
	elif FileAccess.file_exists("res://fx/code/%s.fxcode" % name):
		text = FileAccess.get_file_as_string("res://fx/code/%s.fxcode" % name)
	if text == "":
		push_error("missing code " + name)
		return ""
	if not add_code(name, text):
		return ""
	return text


## The material stack's shader of `variant` (add, mix, add_top, mix_top) with the snippet in it, cached; null when the
## snippet is missing (the layer then draws the plain stack).
func code_shader(name: String, variant: String, base: Shader) -> Shader:
	var key := name + "|" + variant
	if _code_shaders.has(key):
		return _code_shaders[key]
	var text := code(name)
	if text == "":
		return null
	var sh := Shader.new()
	sh.code = code_source(text, base.code)
	_code_shaders[key] = sh
	return sh


## A whole shader from a variant's source (its render mode and the include line) with the include expanded, FX_CODE on
## and the snippet put at the include's mark.
static func code_source(text: String, base_code: String) -> String:
	var inc := (load(CODE_INCLUDE) as ShaderInclude).code
	inc = inc.replace(CODE_MARK, text.strip_edges())
	return base_code.replace('#include "%s"' % CODE_INCLUDE, "#define FX_CODE\n" + inc)


## Rough per-pixel cost of a snippet in sprite-shader units (the perf meter's shader cost): texture reads and heavy
## functions, times the bounds of its loops.
func code_cost(name: String) -> float:
	var text := code(name)
	if text == "":
		return 0.0
	var reads := text.count("fx_noise") + text.count("fx_tex") + text.count("fx_ramp")
	var heavy := 0
	for f in ["sin(", "cos(", "pow(", "exp(", "log(", "atan(", "sqrt(", "tan("]:
		heavy += text.count(f)
	var loops := 1.0
	var rx := RegEx.create_from_string("for\\s*\\(\\s*int\\s+\\w+\\s*=\\s*\\d+\\s*;\\s*\\w+\\s*<=?\\s*(\\d+)")
	for m in rx.search_all(text):
		loops *= maxf(1.0, float(m.get_string(1)) * 0.5)
	return snappedf(minf(12.0, (0.25 * reads + 0.05 * heavy) * loops + text.length() / 4000.0), 0.01)
