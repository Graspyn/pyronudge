extends SceneTree
## Writes the layer schema: for every layer type, each parameter an effect graph may carry, with its value type, its
## default (graphs leave out parameters that sit at the default) and, where the layer script declares them, range and
## choices. Editors read this file to build the inspector.
## usage: godot --headless --path engine -s tools/dump_schema.gd -- <absolute output file>

const Graph := preload("res://fx/fx_graph.gd")
const MatStack := preload("res://fx/fx_material.gd")
const Curves := preload("res://fx/fx_curves.gd")
const Deform := preload("res://fx/fx_deform.gd")
const Finish := preload("res://fx/fx_finish.gd")

const TYPES := {TYPE_BOOL: "bool", TYPE_INT: "int", TYPE_FLOAT: "float", TYPE_STRING: "string", TYPE_STRING_NAME: "string",
	TYPE_VECTOR2: "vec2", TYPE_VECTOR2I: "vec2i", TYPE_VECTOR3: "vec3", TYPE_VECTOR3I: "vec3i", TYPE_COLOR: "color", TYPE_ARRAY: "array", TYPE_PACKED_STRING_ARRAY: "array",
	TYPE_DICTIONARY: "object", TYPE_OBJECT: "resource"}


func _init() -> void:
	var out := {"format": "fxschema", "graph_version": Graph.VERSION, "layers": {}}
	var kinds: Array = Graph.KINDS.keys()
	kinds.sort()
	for kind in kinds:
		var layer: Resource = Graph.KINDS[kind].new()
		var params := []
		for p in layer.get_property_list():
			if not ((p["usage"] & PROPERTY_USAGE_SCRIPT_VARIABLE) and (p["usage"] & PROPERTY_USAGE_STORAGE)):
				continue
			var e := {"name": p["name"], "type": TYPES.get(p["type"], "other"), "default": Graph._enc(layer.get(p["name"]))}
			var hint: String = p["hint_string"]
			if p["hint"] == PROPERTY_HINT_RANGE:
				var r := hint.split(",")
				if r.size() >= 2:
					e["min"] = float(r[0])
					e["max"] = float(r[1])
				if r.size() >= 3 and r[2].is_valid_float():
					e["step"] = float(r[2])
			elif p["hint"] == PROPERTY_HINT_ENUM:
				e["choices"] = Array(hint.split(","))
			params.append(e)
		out["layers"][kind] = params
	# the groups and fields of a layer's `material` (fx/fx_material.gd, docs/mesh-materials.md); `keys` may animate every
	# field that is not a texture name
	var mat := {}
	for g in MatStack.GROUPS:
		var fields := {}
		for f in MatStack.GROUPS[g]:
			var d = MatStack.GROUPS[g][f][0]
			fields[f] = {"type": TYPES.get(typeof(d), "other"), "default": Graph._enc(d)}
		mat[g] = fields
	out["material"] = mat
	# curve specs (fx/fx_curves.gd, docs/any-shape-any-motion.md): sources, mods and copy fields with their defaults and
	# what they do; the `curves`, `curve` and `emit_curve` parameters of layers hold such specs
	out["curves"] = {"sources": _fields(Curves.SOURCES), "mods": _fields(Curves.MODS), "copy": _fields({"copy": Curves.COPY})["copy"]}
	# the finishing passes (spec 93c): each look's settings per pass, the keys a graph's `finish` may change
	out["finish"] = {"passes": Finish.PASSES, "looks": Finish.LOOKS}
	# deformers (fx/fx_deform.gd): the `deform` list of mesh, sweep and instances layers; every number may be animated
	# with the entry's own `keys`
	out["deformers"] = {"max": Deform.MAX, "common": _fields({"c": Deform.COMMON})["c"], "types": _fields(Deform.FIELDS)}
	var args := OS.get_cmdline_user_args()
	var f := FileAccess.open(args[0], FileAccess.WRITE)
	f.store_string(JSON.stringify(out, "\t") + "\n")
	f.close()
	print("SCHEMA WRITTEN ", kinds.size(), " layer types")
	quit(0)


## {name: {field: [default, doc]}} -> {name: {field: {"type", "default", "doc"}}}
func _fields(src: Dictionary) -> Dictionary:
	var out := {}
	for name in src:
		var f := {}
		for field in src[name]:
			var d = src[name][field][0]
			var t := "point" if (d is String and (field in ["from", "to", "center", "root", "about", "start", "end"] or d == "none")) else ""
			if t == "":
				match typeof(d):
					TYPE_FLOAT, TYPE_INT:
						t = "float"
					TYPE_BOOL:
						t = "bool"
					TYPE_STRING:
						t = "string"
					TYPE_ARRAY:
						t = "vec3" if (d as Array).size() == 3 and (d as Array).all(func(x): return x is float or x is int) else "array"
			if field in ["from", "to", "center", "root", "about", "place_center", "place_from", "place_to"] and t == "vec3":
				t = "point"
			f[field] = {"type": t, "default": d, "doc": src[name][field][1]}
		out[name] = f
	return out
