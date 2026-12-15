// Impact burst (work package 80b, realistic impact frame): light added over the frame for a few frames, brightest at
// `center` (the contact point on screen) and falling off towards the edges with `falloff` (a share of the frame's
// height), so the hit reads as a flash of light at the contact and not as a flat fog over the whole picture. Built in
// clip space like fx_impact_frame.gdshader. `aspect` = width / height of the view.
shader_type spatial;
render_mode blend_add, unshaded, depth_test_disabled, depth_draw_never, cull_disabled, shadows_disabled, fog_disabled;

uniform vec3 tint = vec3(1.0);
uniform float strength = 1.0;
uniform float falloff = 0.35;
uniform vec2 center = vec2(0.5);
uniform float aspect = 1.7778;
uniform float alpha_mul = 1.0;

void vertex() {
	POSITION = vec4(VERTEX.xy * 2.0, 0.0, 1.0);
}

void fragment() {
	vec2 d = (SCREEN_UV - center) * vec2(aspect, 1.0);
	float r = length(d) / max(falloff, 0.01);
	// a hot core and a wide soft skirt
	float k = exp(-r * r * 2.0) + 0.25 * exp(-r * 1.5);
	ALBEDO = tint * k * strength * alpha_mul;
	ALPHA = 1.0;
}
