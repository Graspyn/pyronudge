// Lit ground decal (spec 92b): the lit marks of the ground_mark layer (molten, burn, frost_pool, poison_pool,
// blood_pool). The texture is packed, not the grey engine encoding: R = shade of the surface (mapped onto the palette
// between ramp_lo and ramp_hi), G = glow distance (0 on a glowing seam, 1 one seam width away), B = height (0.5 = the
// floor), A = coverage. The mark takes the scene's lights (the key light and the effect's light layers) with normals
// from its height, shifted a little with the view (`parallax`), glossy or rough (`roughness`, `specular`). Its seams
// glow where G is below `seam`: the layer shrinks `seam` and lowers the glow's palette range as the mark cools, so the
// glow retreats into the deepest cracks. `erosion` 0..1 eats the mark away through noise (how it leaves at the end of
// its life); `flow` makes a liquid surface wobble. `char_amount` (spec 97b) turns the surface to near-black soot, more
// so as it cools (`cooled` 0..1), and `embers` scatters ember specks that glow in the palette's hot colours and cool
// to black; both 0 draw as before.
shader_type spatial;
render_mode blend_mix, depth_draw_never, cull_disabled, shadows_disabled;

uniform sampler2D main_tex : filter_linear_mipmap, repeat_disable;
uniform sampler2D ramp_tex : source_color, filter_linear, repeat_disable;
uniform sampler2D noise_tex : filter_linear_mipmap, repeat_enable;
uniform float ramp_lo = 0.0;
uniform float ramp_hi = 0.15;
uniform float alpha_mul = 1.0;
uniform float erosion = 0.0;
uniform float seam = 0.3;
uniform float glow = 0.0;
uniform float glow_lo = 0.45;
uniform float glow_hi = 1.0;
uniform float relief = 1.0;
uniform float parallax = 0.02;
uniform float rough = 0.8;
uniform float spec = 0.3;
uniform float flow = 0.0;
uniform float fx_time = 0.0;
uniform float texel = 0.001;
uniform float char_amount = 0.0;
uniform float embers = 0.0;
uniform float ember_glow = 1.0;
uniform float cooled = 0.0;

float height_at(vec2 uv) {
	return texture(main_tex, uv).b;
}

void fragment() {
	vec2 uv = UV;
	// view direction in the decal's frame: a cheap one-step parallax shift
	vec3 v = normalize(vec3(dot(VIEW, TANGENT), dot(VIEW, BINORMAL), dot(VIEW, NORMAL)));
	if (parallax > 0.0) {
		uv -= v.xy / max(v.z, 0.35) * (height_at(uv) - 0.5) * parallax;
	}
	if (flow > 0.0) {
		vec2 w = texture(noise_tex, uv * 2.5 + vec2(fx_time * 0.07, fx_time * 0.05)).rg - 0.5;
		uv += w * flow * 0.012;
	}
	vec4 t = texture(main_tex, uv);
	float e = texel * 1.5;
	float hx = height_at(uv + vec2(e, 0.0)) - height_at(uv - vec2(e, 0.0));
	float hy = height_at(uv + vec2(0.0, e)) - height_at(uv - vec2(0.0, e));
	vec3 n = normalize(vec3(-hx * relief * 18.0, -hy * relief * 18.0, 1.0));
	NORMAL = normalize(TANGENT * n.x + BINORMAL * n.y + NORMAL * n.z);
	ALBEDO = texture(ramp_tex, vec2(clamp(mix(ramp_lo, ramp_hi, t.r), 0.01, 0.99), 0.5)).rgb;
	ROUGHNESS = rough;
	SPECULAR = spec;
	if (char_amount > 0.0) {
		// soot: near black whatever the palette, the surface's shade kept a little so its cracks and relief still read
		vec3 soot = vec3(0.03, 0.026, 0.023) * (0.55 + 0.9 * t.r);
		ALBEDO = mix(ALBEDO, soot, char_amount * mix(0.75, 1.0, cooled));
		ROUGHNESS = mix(rough, 1.0, char_amount);
		SPECULAR = mix(spec, 0.04, char_amount);
	}
	float a = t.a * alpha_mul;
	if (erosion > 0.0) {
		float nz = texture(noise_tex, uv * 1.7 + 0.31).r;
		float keep = nz * 0.7 + (1.0 - t.g) * 0.15 + t.a * 0.15;
		a *= smoothstep(erosion, erosion + 0.06, keep);
	}
	if (glow > 0.0 && seam > 0.0) {
		float gm = 1.0 - smoothstep(0.0, seam, t.g);
		vec3 gc = texture(ramp_tex, vec2(clamp(mix(glow_lo, glow_hi, gm), 0.01, 0.99), 0.5)).rgb;
		EMISSION = gc * gm * gm * glow * step(0.001, a);
	}
	if (embers > 0.0) {
		// ember specks: round hot spots scattered in cells over the soot, more of them with `embers`; they flicker,
		// shrink and cool from the hot end of the palette to black
		float heat = (1.0 - cooled) * (1.0 - cooled * 0.5);
		float speck = 0.0;
		for (int l = 0; l < 2; l++) {
			vec2 g = uv * (l == 0 ? 15.0 : 27.0);
			vec2 id = floor(g);
			vec3 hs = vec3(dot(id, vec2(127.1, 311.7)), dot(id, vec2(269.5, 183.3)), dot(id, vec2(419.2, 371.9)));
			vec3 h = fract(sin(hs) * 43758.5453 + float(l) * 0.37);
			if (h.z < embers * 0.55) {
				float r = (0.12 + 0.16 * h.x) * (1.0 - cooled * 0.45);
				float d = length(fract(g) - (0.2 + 0.6 * h.xy));
				speck = max(speck, 1.0 - smoothstep(r * 0.45, r, d));
			}
		}
		speck *= smoothstep(0.25, 0.6, t.a);
		float flick = 0.75 + 0.25 * sin(fx_time * 11.0 + uv.x * 90.0 + uv.y * 57.0);
		vec3 ec = texture(ramp_tex, vec2(clamp(mix(0.5, 0.97, heat), 0.01, 0.99), 0.5)).rgb;
		EMISSION += ec * speck * heat * heat * flick * ember_glow * 2.0 * step(0.001, a);
	}
	ALPHA = clamp(a, 0.0, 1.0);
}
