extends "res://fx/layers/fx_spark_field.gd"
## Embers and haze motes: slow glowing dots that hang in the air after a burst (format 0.2, realistic pack). The spark
## field with other defaults: born in a box (`emit` volume, `extents`) over the first part of the life, drifting up a
## little (`gravity` below 0), wandering (`turbulence`), as camera-facing soft dots (`billboard`) that fade where they
## meet the floor or a character (`depth_fade` metres, measured as nearly free in package 32). Every spark field
## parameter applies.


func _init() -> void:
	super()
	count = 600
	budget = 1500
	emit = "volume"
	offset = Vector3(0, 1.2, 0)
	extents = Vector3(2.0, 0.8, 1.2)
	emit_time = 0.4
	direction = Vector3.UP
	spread = 180.0
	speed_min = 0.05
	speed_max = 0.4
	gravity = -0.15
	drag = 0.2
	turbulence = 1.0
	collide = false
	bounce = 0.0
	friction = 1.0
	life = 3.0
	life_jitter = 0.4
	size = 0.035
	size_jitter = 0.5
	stretch = 1.0
	heat_from = 0.9
	heat_to = 0.5
	fade_out = 0.6
	fade_in = 0.15
	soft = 4.0
	depth_fade = 0.4
	billboard = true
	intensity = 2.0
