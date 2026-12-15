// Soft particle fade: fades the quad where it comes close to the scene depth behind it. fade 0 = control (hard edge).
shader_type spatial;
render_mode unshaded, blend_add, depth_draw_never, cull_disabled, shadows_disabled;

uniform sampler2D depth_tex : hint_depth_texture, filter_nearest;
uniform float fade = 0.0;
uniform vec4 tint : source_color = vec4(0.3, 0.6, 1.0, 1.0);

void fragment() {
	float a = 0.8;
	if (fade > 0.0) {
		float depth = texture(depth_tex, SCREEN_UV).r;
#if CURRENT_RENDERER == RENDERER_COMPATIBILITY
		vec3 ndc = vec3(SCREEN_UV, depth) * 2.0 - 1.0;
#else
		vec3 ndc = vec3(SCREEN_UV * 2.0 - 1.0, depth);
#endif
		vec4 view = INV_PROJECTION_MATRIX * vec4(ndc, 1.0);
		view.xyz /= view.w;
		float scene_z = -view.z;
		float own_z = -VERTEX.z;
		a *= clamp((scene_z - own_z) / fade, 0.0, 1.0);
	}
	ALBEDO = tint.rgb * a;
}
