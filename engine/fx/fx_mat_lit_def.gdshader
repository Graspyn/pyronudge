shader_type spatial;
// The material stack lit by the stage (fx_mat.gdshaderinc, FX_LIT): solid, cut out at `lit_cutout`, wet specular. With deformers (fx_deform.gdshaderinc).
render_mode blend_mix, depth_draw_always, cull_back, fog_disabled;
#define FX_LIT
#define FX_DEFORM
#include "res://fx/fx_mat.gdshaderinc"
