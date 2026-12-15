// Impact vignette (work package 80b): after the burst, the edges of the frame darken for a moment and recover, which
// pulls the eye to the contact point. `amount` at the edges; inside `inner` (a share of the frame's height around
// `center`) the picture stays clear. Built in clip space like fx_impact_frame.gdshader.
shader_type spatial;
render_mode blend_mix, unshaded, depth_test_disabled, depth_draw_never, cull_disabled, shadows_disabled, fog_disabled;

uniform float amount = 0.5;
uniform float inner = 0.35;
uniform vec2 center = vec2(0.5);
uniform float aspect = 1.7778;
uniform float alpha_mul = 1.0;

void vertex() {
	POSITION = vec4(VERTEX.xy * 2.0, 0.0, 1.0);
}

void fragment() {
	float r = length((SCREEN_UV - center) * vec2(aspect, 1.0));
	ALBEDO = vec3(0.0);
	ALPHA = clamp(smoothstep(inner, 1.1, r) * amount * alpha_mul, 0.0, 1.0);
}
