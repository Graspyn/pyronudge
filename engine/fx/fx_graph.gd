extends RefCounted
## Effect graph: an effect as plain data (JSON). This is the product's file format: the editor, the preview player,
## the render workers, the exporters and the MCP tools all read and write it. A graph holds everything needed to
## play the effect the same way again: layers with their parameters, timing, palette, seed and target.
##
## Only parameters that differ from a layer's defaults are stored, so files stay small and readable, and new
## parameters with defaults never break old files. Types are taken from the layer script on load
## (a JSON array of 3 numbers becomes a Vector3 where the layer expects one). The key "type" names the layer type.

const FORMAT := "fxgraph"
const VERSION := "0.2"
## Versions this build reads. 0.1 is 0.2 without the optional fields (docs/fxgraph-0.2.md, section 1).
const READS := ["0.1", "0.2"]
## Top-level fields of 0.2 that are not part of the recipe: kept as read and written back (stage, role) or reserved
## for later packages (phases, sounds, camera). The order is the order they are written in.
const TOP_EXTRA := ["role", "stage", "phases", "sounds", "camera"]
## Order of the top-level fields in a written file (also app/shared/src/fxgraph.ts).
const ORDER := ["format", "version", "id", "name", "style_pack", "target", "class", "role", "palette", "seed", "scale",
	"tier", "length", "impact", "focus", "tags", "stage", "phases", "sounds", "camera", "layers", "extras"]
const Recipe := preload("res://fx/fx_recipe.gd")
const SoundCues := preload("res://fx/fx_sound.gd")
const KINDS := {
	"sprite": preload("res://fx/layers/fx_sprite.gd"), "sparks": preload("res://fx/layers/fx_sparks.gd"),
	"shape": preload("res://fx/layers/fx_shape.gd"), "lightning": preload("res://fx/layers/fx_lightning.gd"),
	"projectile": preload("res://fx/layers/fx_projectile.gd"), "debris": preload("res://fx/layers/fx_debris.gd"),
	"crystals": preload("res://fx/layers/fx_crystals.gd"), "blob3d": preload("res://fx/layers/fx_blob3d.gd"),
	"light": preload("res://fx/layers/fx_light.gd"), "shake": preload("res://fx/layers/fx_shake.gd"),
	"hitflash": preload("res://fx/layers/fx_hitflash.gd"),
	"trail": preload("res://fx/layers/fx_trail.gd"), "lightning2": preload("res://fx/layers/fx_lightning2.gd"),
	"flare": preload("res://fx/layers/fx_flare.gd"),
	"spark_field": preload("res://fx/layers/fx_spark_field.gd"), "embers": preload("res://fx/layers/fx_embers.gd"),
	"ground_mark": preload("res://fx/layers/fx_ground_mark.gd"),
	"distort": preload("res://fx/layers/fx_distort.gd"), "smoke": preload("res://fx/layers/fx_smoke.gd"),
	"impact_frame": preload("res://fx/layers/fx_impact_frame.gd"), "grade": preload("res://fx/layers/fx_grade.gd"),
	"mesh": preload("res://fx/layers/fx_mesh.gd"), "beam": preload("res://fx/layers/fx_beam.gd"),
	"stylize": preload("res://fx/layers/fx_stylize.gd"),
	"tendril": preload("res://fx/layers/fx_tendril.gd"), "water": preload("res://fx/layers/fx_water.gd"),
	"slash": preload("res://fx/layers/fx_slash.gd"), "glint": preload("res://fx/layers/fx_glint.gd"),
	"glyph": preload("res://fx/layers/fx_glyph.gd"),
	"puff": preload("res://fx/layers/fx_puff.gd"),
	"sweep": preload("res://fx/layers/fx_sweep.gd"), "instances": preload("res://fx/layers/fx_instances.gd"),
	"shader": preload("res://fx/layers/fx_shader.gd"),
	"blobs": preload("res://fx/layers/fx_blobs.gd"),
}
static var _defaults := {}


static func kind_of(layer: Resource) -> String:
	return (layer.get_script() as Script).resource_path.get_file().trim_prefix("fx_").trim_suffix(".gd")


static func _props(layer: Resource) -> Array:
	var out := []
	for p in layer.get_property_list():
		if (p["usage"] & PROPERTY_USAGE_SCRIPT_VARIABLE) and (p["usage"] & PROPERTY_USAGE_STORAGE):
			out.append(p["name"])
	return out


static func _default(kind: String) -> Resource:
	if not _defaults.has(kind):
		_defaults[kind] = KINDS[kind].new()
	return _defaults[kind]


## Numbers are stored with 6 decimals: readable files (0.46, not 0.45999999999999996), and writing a graph that was
## read gives the same text again. The graph is the reference: the engine always plays what the file says.
static func _q(v):
	match typeof(v):
		TYPE_FLOAT:
			return snappedf(v, 0.000001)
		TYPE_VECTOR3:
			return Vector3(snappedf(v.x, 0.000001), snappedf(v.y, 0.000001), snappedf(v.z, 0.000001))
		TYPE_VECTOR2:
			return Vector2(snappedf(v.x, 0.000001), snappedf(v.y, 0.000001))
	return v


static func _enc(v):
	match typeof(v):
		TYPE_VECTOR3, TYPE_VECTOR3I:
			return [v.x, v.y, v.z]
		TYPE_VECTOR2, TYPE_VECTOR2I:
			return [v.x, v.y]
		TYPE_COLOR:
			return [v.r, v.g, v.b, v.a]
		TYPE_PACKED_STRING_ARRAY:
			return Array(v)
	return v


static func _dec(v, like):
	match typeof(like):
		TYPE_VECTOR3:
			return Vector3(v[0], v[1], v[2])
		TYPE_VECTOR3I:
			return Vector3i(int(v[0]), int(v[1]), int(v[2]))
		TYPE_VECTOR2:
			return Vector2(v[0], v[1])
		TYPE_VECTOR2I:
			return Vector2i(int(v[0]), int(v[1]))
		TYPE_COLOR:
			return Color(v[0], v[1], v[2], v[3])
		TYPE_PACKED_STRING_ARRAY:
			return PackedStringArray(v)
		TYPE_INT:
			return int(v)
		TYPE_FLOAT:
			return float(v)
		TYPE_BOOL:
			return bool(v)
	return v


## recipe (+ how it is played) -> graph dictionary. `play` carries palette, seed, scale, tier, extras, name.
static func to_graph(recipe: Resource, play: Dictionary = {}) -> Dictionary:
	var layers := []
	for l in recipe.layers:
		var kind := kind_of(l)
		var def := _default(kind)
		var d := {"type": kind}
		for name in _props(l):
			var v = _q(l.get(name))
			if v != _q(def.get(name)):
				d[name] = _enc(v)
		layers.append(d)
	var fx_class := "medium"
	var tags := Array(recipe.tags)
	for t in tags:
		if str(t).begins_with("class_"):
			fx_class = str(t).trim_prefix("class_")
	var g := {"format": FORMAT, "version": VERSION, "id": recipe.id, "name": play.get("name", recipe.id),
		"style_pack": play.get("style_pack", "stylized-mobile"), "target": play.get("target", "mobile"), "class": fx_class,
		"palette": play.get("palette", ""), "seed": int(play.get("seed", 0)), "scale": float(play.get("scale", 1.0)),
		"tier": int(play.get("tier", 2)), "length": _q(recipe.length), "impact": _q(recipe.impact), "focus": _enc(_q(recipe.focus)),
		"tags": tags}
	for k in TOP_EXTRA:
		var v = play.get(k, recipe.top.get(k) if "top" in recipe else null)
		if v != null:
			g[k] = v
	g["layers"] = layers
	if play.has("extras") and not (play["extras"] as Array).is_empty():
		g["extras"] = play["extras"]
	var out := {}
	for k in ORDER:
		if g.has(k):
			out[k] = g[k]
	return out


## graph dictionary -> playable recipe. Unknown layer kinds and unknown parameters are reported, not fatal.
static func to_recipe(g: Dictionary) -> Resource:
	var r := Recipe.new()
	r.id = str(g.get("id", ""))
	r.length = float(g.get("length", 1.0))
	r.impact = float(g.get("impact", 0.0))
	r.focus = _dec(g.get("focus", [0, 0.8, 0]), Vector3.ZERO)
	r.tags = PackedStringArray(g.get("tags", []))
	var ver := str(g.get("version", VERSION))
	if not ver in READS:
		push_warning("fxgraph: version '%s' is not one of %s; read as %s" % [ver, READS, VERSION])
	for k in TOP_EXTRA:
		if g.has(k):
			r.top[k] = g[k]
	# read by the layers (fx_layer.gd cell_clamp), never written back: to_graph takes the style pack from `play`
	if g.has("style_pack"):
		r.top["style_pack"] = str(g["style_pack"])
	for d in g.get("layers", []):
		var kind := str(d.get("type", ""))
		if not KINDS.has(kind):
			push_warning("fxgraph: unknown layer kind '%s' skipped" % kind)
			continue
		var l: Resource = KINDS[kind].new()
		for name in d:
			if name == "type":
				continue
			if not name in l:
				push_warning("fxgraph: %s has no parameter '%s'" % [kind, name])
				continue
			l.set(name, _dec(d[name], l.get(name)))
		r.layers.append(l)
	r.cues = SoundCues.cues(r.layers, r.impact, r.length)
	return r


static func save(g: Dictionary, path: String) -> void:
	var f := FileAccess.open(path, FileAccess.WRITE)
	f.store_string(JSON.stringify(g, "  ", false))


static func load_file(path: String) -> Dictionary:
	var d = JSON.parse_string(FileAccess.get_file_as_string(path))
	return d if d is Dictionary else {}
