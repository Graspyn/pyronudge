shader_type spatial;
// fx_mat_mix_top with deformers (fx_deform.gdshaderinc, docs/any-shape-any-motion.md).
render_mode depth_test_disabled, blend_mix, unshaded, depth_draw_never, cull_disabled, shadows_disabled, fog_disabled;
#define FX_DEFORM
#include "res://fx/fx_mat.gdshaderinc"
