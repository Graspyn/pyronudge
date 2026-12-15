shader_type spatial;
// Inverted-hull outline for 3D toon FX with cel shading (spec 92a; blob3d with `cel`): back faces pushed out along the
// normal, drawn in the palette at `line_value`. A copy, so blobs without cel keep fx_outline3d.gdshader as it was.
render_mode unshaded, cull_front, depth_draw_opaque, shadows_disabled, fog_disabled;
#include "res://fx/fx_toon3d.gdshaderinc"
uniform sampler2D ramp_tex : filter_linear, repeat_disable;
uniform float width = 0.035;
uniform float dissolve = 0.0;
uniform float dark = 0.35;
uniform float line_value = 0.02;  // ramp value of the line (cel: the element's deep colour instead of near black)
varying vec3 lp;
void vertex() {
	vec3 q;
	VERTEX = displaced(VERTEX, NORMAL, q);
	lp = q;
	VERTEX += NORMAL * width;
}
void fragment() {
	float dnz = n3l(lp * 1.7 + vec3(3.1, 1.3, 0.7), noise_lod - 1.0);
	if (dnz < dissolve * 1.8 + 0.02) discard;
	ALBEDO = texture(ramp_tex, vec2(line_value, 0.5)).rgb * dark;
}
