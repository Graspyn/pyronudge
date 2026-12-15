// Additive bright-range strip: ribbons, bolts, sparks, flashes. UV.y runs across the width (soft gaussian edge),
// COLOR.rgb tints, COLOR.a fades along the length. energy above 1 puts the colour into the glow range.
shader_type spatial;
render_mode unshaded, blend_add, depth_draw_never, cull_disabled, shadows_disabled;

uniform vec4 tint : source_color = vec4(0.45, 0.7, 1.0, 1.0);
uniform float energy = 4.0;
// 0: gaussian across UV.y only (strips); 1: radial gaussian around the quad centre (flash sprites)
uniform float radial = 0.0;
uniform float sharp = 4.0;
// soft particle fade in metres against the scene depth (0 = off): hides the line where a big sprite meets the floor
uniform float soft = 0.0;
uniform sampler2D depth_tex : hint_depth_texture, filter_nearest;

void fragment() {
	float x = UV.y * 2.0 - 1.0;
	float r2 = x * x;
	if (radial > 0.5) {
		vec2 p = UV * 2.0 - 1.0;
		r2 = dot(p, p);
	}
	float a = exp(-r2 * sharp);
	if (soft > 0.0) {
		float depth = texture(depth_tex, SCREEN_UV).r;
#if CURRENT_RENDERER == RENDERER_COMPATIBILITY
		vec3 ndc = vec3(SCREEN_UV, depth) * 2.0 - 1.0;
#else
		vec3 ndc = vec3(SCREEN_UV * 2.0 - 1.0, depth);
#endif
		vec4 view = INV_PROJECTION_MATRIX * vec4(ndc, 1.0);
		a *= clamp((-view.z / view.w + VERTEX.z) / soft, 0.0, 1.0);
	}
	ALBEDO = tint.rgb * COLOR.rgb * energy * a * COLOR.a;
}
