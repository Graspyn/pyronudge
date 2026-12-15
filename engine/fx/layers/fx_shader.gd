extends "res://fx/layers/fx_mesh.gd"
## Shader layer (spec 92d, docs/shader-code.md): a surface drawn by custom code. A mesh layer (every pose, shape, glb,
## grow, spin, face and material field of it applies) whose look is a code snippet: `code` names it (`lib_code_...` from
## the library, or `asset:<id>` made with make_shader) and `a`, `b`, `c`, `d` are its four numbers (the snippet reads
## them as p.x .. p.w; key them over the life with material keys "code.a" ...). By default a camera-facing quad with
## planar UV 0..1, so a snippet draws in the square like a texture would; on a mesh it gets the mesh's UV.

@export var code := ""
@export var a := 0.0
@export var b := 0.0
@export var c := 0.0
@export var d := 0.0


func _init() -> void:
	shape = "quad"
	face = "camera"
	fade_out = 0.2


func build(inst) -> Node3D:
	var own: Dictionary = material.duplicate(true)
	var grp: Dictionary = own.get("code", {}) if own.get("code", {}) is Dictionary else {}
	grp = grp.duplicate()
	if code != "":
		grp["shader"] = code
	for k in ["a", "b", "c", "d"]:
		if not grp.has(k):
			grp[k] = get(k)
	own["code"] = grp
	var keep := material
	material = own
	var n := super.build(inst)
	material = keep
	return n
