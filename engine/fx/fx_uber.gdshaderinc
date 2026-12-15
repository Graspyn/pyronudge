// FX Forge uber shader: flipbook (frame blend), gradient-map ramp, noise erosion, UV scroll,
// head/tail sweep, fresnel edge (domes), optional camera-facing billboard with spin.
uniform sampler2D main_tex : hint_default_white, filter_linear_mipmap, repeat_enable;
uniform sampler2D ramp_tex : source_color, filter_linear, repeat_disable;
uniform sampler2D noise_tex : hint_default_white, filter_linear_mipmap, repeat_enable;
uniform vec2 grid = vec2(1.0);
uniform float frame = 0.0;
uniform float fx_time = 0.0;
uniform float alpha_mul = 1.0;
uniform float opacity = 1.0;
uniform float fx_life = 1.0;
uniform float cool = 0.0;      // colour over life: ramp value drops by this much from birth to death (hot -> cooled)
uniform float toon = 0.0;      // 1 = cel cut-out: soft alpha becomes a solid shape with a dark rim
uniform float outline = 0.3;   // toon rim width, in alpha units
uniform float outline_dark = 0.45;
uniform float brightness = 1.0;
uniform float ramp_lo = 0.0;
uniform float ramp_hi = 1.0;
uniform float erosion = 0.0;
uniform float erosion_soft = 0.12;
uniform float noise_amount = 0.0;
uniform vec2 noise_scale = vec2(1.0);
uniform vec2 noise_scroll = vec2(0.0);
uniform vec2 uv_scroll = vec2(0.0);
uniform float sweep_head = 2.0;
uniform float sweep_tail = 0.0;
uniform float sweep_from = -1.0;
uniform float polar_sweep = 0.0;  // 1 = sweep by angle around the quad centre (painted crescent billboards)
uniform float polar_start = 0.0;  // arc start, in fract(atan(v-0.5, u-0.5)/TAU + 0.5)
uniform float polar_span = 1.0;
uniform float polar_flip = 0.0;   // 1 = the stroke's head is at the start angle
uniform bool mirror = false;      // billboard mirrored on screen (swing the other way)
uniform float fresnel = 0.0;
uniform float fresnel_pow = 2.0;
uniform bool billboard = false;
uniform float edge_fade = 0.0;  // v19: single sprites fade to zero over the outer 3% of the quad (no visible rectangle)
uniform float spin = 0.0;
// motion-vector frame blending for simulated flipbooks (see fx_smoke.gdshader): 0 = cross-fade as before
uniform sampler2D mv_tex : hint_default_black, filter_linear, repeat_disable;
uniform float motion = 0.0;
uniform float mv_range = 0.08;
// particle shape sheets (fx_sparks `cells`): each instance shows its own cell, INSTANCE_CUSTOM.x = cell index
uniform bool instance_cells = false;
// Flipbook cells read from the unwrapped UV instead of fract(UV): fract wraps on the helper pixels just outside the quad,
// the UV jump picks the smallest mip there (the whole cell averaged) and draws a faint line along the quad's edges. Off
// for the stylized-mobile pack (its 115 regression captures stay pixel-identical) and with uv_scroll (that wraps on purpose).
uniform bool cell_clamp = false;
varying float v_cell;

void vertex() {
	v_cell = instance_cells ? INSTANCE_CUSTOM.x : 0.0;
	if (billboard) {
		float c = cos(spin), s = sin(spin);
		if (mirror) { VERTEX.x = -VERTEX.x; }
		VERTEX.xy = mat2(vec2(c, s), vec2(-s, c)) * VERTEX.xy;
		vec3 sc = vec3(length(MODEL_MATRIX[0].xyz), length(MODEL_MATRIX[1].xyz), length(MODEL_MATRIX[2].xyz));
		MODELVIEW_MATRIX = VIEW_MATRIX * mat4(INV_VIEW_MATRIX[0] * sc.x, INV_VIEW_MATRIX[1] * sc.y, INV_VIEW_MATRIX[2] * sc.z, MODEL_MATRIX[3]);
		MODELVIEW_NORMAL_MATRIX = mat3(MODELVIEW_MATRIX);
	}
}

void fragment() {
	vec2 uv = UV + uv_scroll * fx_time;
	vec4 t;
	float frames = grid.x * grid.y;
	if (frames > 1.5) {
		vec2 cuv = clamp(cell_clamp && uv_scroll == vec2(0.0) ? uv : fract(uv), 0.002, 0.998);
		// a shape cell is a whole index: rounded, so a varying that lands at 2.9999 on some pixels and 3.0 on others
		// can't flip the cell inside a 2x2 pixel block (the uv jump picks the smallest mip: blocky mosaic patches)
		float f = clamp(instance_cells ? floor(v_cell + 0.5) : frame, 0.0, frames - 1.001);
		float f0 = floor(f);
		float f1 = min(f0 + 1.0, frames - 1.0);
		vec2 cell = 1.0 / grid;
		vec2 uv0 = (vec2(mod(f0, grid.x), floor(f0 / grid.x)) + cuv) * cell;
		vec2 uv1 = (vec2(mod(f1, grid.x), floor(f1 / grid.x)) + cuv) * cell;
		if (motion > 0.0) {
			float ft = fract(f);
			vec2 m0 = (texture(mv_tex, uv0).rg * 2.0 - 1.0) * mv_range * motion;
			vec2 m1 = (texture(mv_tex, uv1).rg * 2.0 - 1.0) * mv_range * motion;
			vec2 c0 = vec2(mod(f0, grid.x), floor(f0 / grid.x));
			vec2 c1 = vec2(mod(f1, grid.x), floor(f1 / grid.x));
			vec2 a0 = (c0 + clamp(cuv - m0 * ft, 0.002, 0.998)) * cell;
			vec2 a1 = (c1 + clamp(cuv + m1 * (1.0 - ft), 0.002, 0.998)) * cell;
			t = mix(texture(main_tex, a0), texture(main_tex, a1), ft);
		} else {
			t = mix(texture(main_tex, uv0), texture(main_tex, uv1), fract(f));
		}
	} else {
		t = texture(main_tex, uv);
	}
	float n = texture(noise_tex, UV * noise_scale + noise_scroll * fx_time).r;
	float m = t.a * mix(1.0, n * 1.6, noise_amount);
	float e = erosion * (1.0 + 2.0 * erosion_soft) - erosion_soft;  // v6: range-corrected so 0 = intact, 1 = fully gone
	float a = t.a * smoothstep(e, e + erosion_soft, m);
	if (sweep_tail > 0.0) {
		float su = UV.x;
		if (polar_sweep > 0.5) {
			float pa = fract(atan(UV.y - 0.5, UV.x - 0.5) / TAU + 0.5);
			float gap = 0.5 * (1.0 - polar_span);
			su = (fract(pa - polar_start + gap) - gap) / max(polar_span, 0.001);
			su = polar_flip > 0.5 ? 1.0 - su : su;
		}
		a *= smoothstep(sweep_from, sweep_from + sweep_tail, su) * (1.0 - smoothstep(sweep_head, sweep_head + 0.04, su));
	}
	if (instance_cells) {
		// a shape never touches its cell's border: fade the last 4 %, where the mips mix in the neighbouring cells
		// (a toon cut turns that faint bleed into a dashed square around the particle)
		vec2 ce = min(fract(uv), 1.0 - fract(uv));
		a *= smoothstep(0.0, 0.04, min(ce.x, ce.y));
	}
	if (edge_fade > 0.5) {
		vec2 ed = min(UV, 1.0 - UV);
		a *= smoothstep(0.0, 0.03, min(ed.x, ed.y));
	}
	if (fresnel > 0.0) {
		float fr = pow(1.0 - abs(dot(normalize(NORMAL), normalize(VIEW))), fresnel_pow);
		a *= mix(1.0, fr, fresnel);
	}
	float v = mix(ramp_lo, ramp_hi, clamp(t.r * COLOR.r * mix(1.0, 0.75 + 0.5 * n, noise_amount * 0.5), 0.0, 1.0));
	float lk = clamp(fx_time / max(fx_life, 0.001), 0.0, 1.0);
	v -= cool * lk * lk;
	float rim = 0.0;
	if (toon > 0.5) {
		float cut = 0.06;
		rim = 1.0 - smoothstep(cut + 0.03, cut + outline, a);
		a = smoothstep(cut, cut + 0.03, a);
		v = mix(v, max(ramp_lo - 0.06, 0.0), rim * 0.7);
	}
	ALBEDO = texture(ramp_tex, vec2(clamp(v, 0.01, 0.99), 0.5)).rgb * brightness * (1.0 - outline_dark * rim);
	ALPHA = clamp(a * alpha_mul * opacity * COLOR.a, 0.0, 1.0);
}
