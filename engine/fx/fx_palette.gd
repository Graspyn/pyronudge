extends Resource
## Six colours along the gradient-map ramp: 0.00 smoke dark, 0.33 smoke light, 0.42 deep, 0.62 mid,
## 0.82 hot, 1.00 core. Every texture stores a ramp value, so the palette alone recolours an effect.

@export var id := ""
@export var colors: PackedColorArray = PackedColorArray()

const STOPS := [0.0, 0.33, 0.42, 0.62, 0.82, 1.0]


func ramp_texture() -> ImageTexture:
	var g := Gradient.new()
	g.offsets = PackedFloat32Array(STOPS)
	g.colors = colors
	var img := Image.create(256, 1, false, Image.FORMAT_RGBA8)
	for x in 256:
		img.set_pixel(x, 0, g.sample(x / 255.0))
	return ImageTexture.create_from_image(img)
