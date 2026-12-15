shader_type spatial;
// Outline of the toon puffs (layers/fx_puff.gd): the back faces pushed out by `width` metres, in a dark shade of the
// puff's own shadow tone. Overlapping puffs share one outline round the whole cluster.
render_mode unshaded, cull_front, depth_draw_opaque, shadows_disabled, fog_disabled;
#include "res://fx/fx_puff.gdshaderinc"
uniform float width = 0.03;
uniform vec3 line_color = vec3(0.2);

void vertex() {
	vec3 q;
	VERTEX = puff_vertex(VERTEX, NORMAL, INSTANCE_CUSTOM, q);
	lp = q;
	puff = INSTANCE_CUSTOM;
	float s = (length(MODEL_MATRIX[0].xyz) + length(MODEL_MATRIX[1].xyz) + length(MODEL_MATRIX[2].xyz)) / 3.0;
	VERTEX += NORMAL * width / max(s, 0.001);
}

void fragment() {
	float edge;
	if (puff_gone(lp, puff.g, edge)) discard;
	ALBEDO = mix(line_color, line_color * 0.6, puff.a);
}
