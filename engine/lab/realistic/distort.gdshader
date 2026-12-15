// Screen-space distortion: offsets the screen texture behind the quad. strength 0 = control (no offset).
shader_type spatial;
render_mode unshaded, depth_draw_never, cull_disabled, shadows_disabled;

uniform sampler2D screen_tex : hint_screen_texture, filter_linear_mipmap;
uniform float strength = 0.03;
uniform float phase = 0.0;

void fragment() {
	vec2 off = vec2(sin(UV.y * 30.0 + phase), cos(UV.x * 25.0 + phase)) * strength;
	ALBEDO = texture(screen_tex, SCREEN_UV + off).rgb;
	ALPHA = 1.0;
}
