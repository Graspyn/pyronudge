extends SceneTree
## The colour grade's lookup table (fx/layers/fx_grade.gd): the fast table equals the plain one (grade() and
## set_pixel() per colour) byte for byte, for several grades and blends.
## usage: godot --headless --path engine -s tools/test_grade_lut.gd

const Grade := preload("res://fx/layers/fx_grade.gd")


func _init() -> void:
	var fails := 0
	var cases := [
		{},
		{"lift": Vector3(0.05, 0.02, -0.03), "gamma": Vector3(1.1, 0.9, 1.3), "gain": Vector3(0.8, 0.9, 1.25), "saturation": 0.6, "contrast": 1.2},
		{"lift": Vector3(-0.1, 0.0, 0.1), "gamma": Vector3(0.7, 1.0, 1.6), "gain": Vector3(1.3, 1.1, 0.7), "saturation": 1.4, "contrast": 0.8},
	]
	var t0 := 0
	var slow_us := 0
	var fast_us := 0
	for c: Dictionary in cases:
		var gl = Grade.new()
		for key in c:
			gl.set(key, c[key])
		for k in [0.0, 0.05, 0.35, 0.5, 0.95, 1.0]:
			t0 = Time.get_ticks_usec()
			var want: Array[Image] = gl.lut_images_plain(k)
			slow_us += Time.get_ticks_usec() - t0
			t0 = Time.get_ticks_usec()
			var got_imgs: Array[Image] = gl.lut_images(k)
			fast_us += Time.get_ticks_usec() - t0
			for b in want.size():
				if want[b].get_data() != got_imgs[b].get_data():
					fails += 1
					print("FAIL grade %s k %s slice %d" % [c, k, b])
					break
	print("grade lut: %d fails; plain %.2f ms, fast %.2f ms per table" % [fails, slow_us / 18000.0, fast_us / 18000.0])
	quit(1 if fails > 0 else 0)
