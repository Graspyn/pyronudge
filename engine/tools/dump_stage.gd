extends SceneTree
## Writes effects/schema/stage.json: roles and their defaults, the archetype -> role table, anchor names, standard
## events, backdrops and the default characters' moves with their events. The app and the agent read it.
## usage: godot --headless --path engine -s tools/dump_stage.gd -- <absolute output file>

const Stage := preload("res://fx/fx_stage.gd")


func _init() -> void:
	var f := FileAccess.open(OS.get_cmdline_user_args()[0], FileAccess.WRITE)
	f.store_string(JSON.stringify(Stage.schema(), "\t") + "\n")
	f.close()
	quit(0)
