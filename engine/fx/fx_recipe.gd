extends Resource
## An effect = a list of layers + its total length. Colours are NOT in the recipe: a palette is applied
## at play time. `impact` (s) is when the main hit lands, `focus` where; the scorer and the game use both.

@export var id := ""
@export var length := 1.0
@export var impact := 0.0
@export var focus := Vector3(0, 0.8, 0)
@export var tags := PackedStringArray()
@export var layers: Array[Resource] = []
@export var cues: Array = []  ## timed sound cues (fx_sound.gd), written to the capture json for the sound mixer
## format 0.2 top-level fields that are not played by the recipe itself (role, stage, phases, sounds, camera): kept
## so that writing a graph that was read gives the same file
var top := {}
