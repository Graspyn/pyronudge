shader_type spatial;
// Outline of the toon chunks: the back faces of the chunk scaled up from its centre by `width` metres, drawn in a dark
// shade of the chunk's own colour. Works for the convex chunks and the star.
render_mode unshaded, cull_front, depth_draw_opaque, shadows_disabled, fog_disabled;
uniform float width = 0.025;
uniform float dark = 0.3;
varying vec4 chunk;

void vertex() {
	chunk = INSTANCE_CUSTOM;
	float s = (length(MODEL_MATRIX[0].xyz) + length(MODEL_MATRIX[1].xyz) + length(MODEL_MATRIX[2].xyz)) / 3.0;
	VERTEX += normalize(VERTEX + vec3(0.0001)) * width / max(s, 0.001);   // radial: flat-shaded corners stay joined
}

void fragment() {
	ALBEDO = chunk.rgb * dark;
}
