// Distortion layer (work package 80b): bends what is behind it, like hot air or the shock front of a blast. Reads the
// screen behind the mesh and draws it back shifted. `mode` 0 = ring: a lens-shaped band at radius `ring_r` of the quad
// (UV 0..1, the band pushes the picture outward on its outside and inward on its inside); 1 = heat: a soft patch of
// rising shimmer (noise scrolled upward); 2 = cone: a mesh (cone or any shape) that bends the picture along its
// view-space normal, strongest at its silhouette, with a little noise. `strength` is the shift as a share of the
// shape's own feature on screen: the ring's band width, the heat's noise cell, 15 % of the cone's radius (sizes on
// screen from `scr_scale`, the vertex shader), so a far ring bends as much as a near one relative to its size and a
// strength of 1 moves the picture by about one feature. `chroma` splits the colour channels along the shift (red moves further than blue). `rim` adds a faint
// glow of the palette colour where the bend is strongest. Drawn before the other effect layers (render priority -3),
// so it bends the stage and the characters, not other layers of the effect. `dark` (spec 97b, ring and heat) darkens a
// core out to `core` of the ring's radius (heat: of the quad) and pulls the picture inside it in towards the centre by
// `core_bend`, with a thin `core_rim` glow on its edge: a light-eating, refracting centre. dark 0 draws as before.
shader_type spatial;
render_mode blend_mix, unshaded, depth_draw_never, cull_disabled, shadows_disabled, fog_disabled;

uniform sampler2D screen_tex : hint_screen_texture, filter_linear_mipmap, repeat_disable;
uniform sampler2D noise_tex : hint_default_white, filter_linear_mipmap, repeat_enable;
uniform sampler2D ramp_tex : source_color, filter_linear, repeat_disable;
uniform sampler2D depth_tex : hint_depth_texture, filter_nearest;
uniform int mode = 0;
uniform float strength = 0.1;
uniform float ring_r = 0.8;      // ring: band centre as a fraction of the quad's half size
uniform float ring_w = 0.12;     // ring: band half width, same unit
uniform float noise_amt = 0.25;  // share of the shift that is noise
uniform float noise_scale = 3.0;
uniform float scroll = 1.0;      // heat: noise moves up this many quad sizes per second
uniform float fx_time = 0.0;
uniform float chroma = 0.0;
uniform float rim = 0.0;
uniform float color_at = 0.8;
uniform float blur = 0.0;        // > 0: reads a blurred screen (mip level) inside the bend: frosted heat
uniform float depth_fade = 0.0;  // metres: fade where the mesh meets scene geometry
uniform vec3 center = vec3(0.0);
uniform float radius_world = 1.0;
uniform float alpha_mul = 1.0;
uniform float dark = 0.0;
uniform float core = 0.6;
uniform float core_bend = 0.35;
uniform float core_rim = 0.0;

varying float scr_scale;

void vertex() {
	vec4 c0 = PROJECTION_MATRIX * (MODELVIEW_MATRIX * vec4(center, 1.0));
	vec4 c1 = PROJECTION_MATRIX * (MODELVIEW_MATRIX * vec4(center, 1.0) + vec4(radius_world, 0.0, 0.0, 0.0));
	scr_scale = length(c1.xy / c1.w - c0.xy / c0.w) * 0.5;
}

void fragment() {
	vec2 p = UV * 2.0 - 1.0;
	vec2 off = vec2(0.0);
	float mask = 0.0;
	float n1 = texture(noise_tex, UV * noise_scale + vec2(0.0, fx_time * scroll)).r - 0.5;
	float n2 = texture(noise_tex, UV * noise_scale * 1.3 + vec2(0.37, 0.61 + fx_time * scroll * 0.8)).r - 0.5;
	vec2 nv = vec2(n1, n2) * 2.0;
	if (mode == 0) {
		float r = length(p);
		vec2 dir = r > 1e-4 ? p / r : vec2(0.0);
		float d = (r - ring_r) / max(ring_w, 1e-3);
		float lens = -d * exp(-d * d * 0.5) * 1.65; // derivative of a gaussian bump, peak 1
		mask = exp(-d * d * 0.5) * (1.0 - smoothstep(0.92, 1.0, r));
		off = (dir * lens * (1.0 - noise_amt) + nv * noise_amt * mask) * strength * ring_w;
	} else if (mode == 1) {
		mask = exp(-dot(p, p) * 2.2) * (1.0 - smoothstep(0.6, 1.0, abs(p.x))) * (1.0 - smoothstep(0.6, 1.0, abs(p.y)));
		off = vec2(nv.x, nv.y * 0.6) * strength * mask / max(noise_scale, 0.1);
	} else {
		vec3 nrm = normalize(NORMAL);
		float edge = 1.0 - abs(nrm.z);
		mask = edge * (1.0 - smoothstep(0.85, 1.0, UV.y));
		// view space y points up, screen v down
		off = (vec2(nrm.x, -nrm.y) * (1.0 - noise_amt) + nv * noise_amt) * strength * mask * 0.15;
	}
	if (depth_fade > 0.0) {
		float depth = texture(depth_tex, SCREEN_UV).r;
#if CURRENT_RENDERER == RENDERER_COMPATIBILITY
		vec3 ndc = vec3(SCREEN_UV, depth) * 2.0 - 1.0;
#else
		vec3 ndc = vec3(SCREEN_UV * 2.0 - 1.0, depth);
#endif
		vec4 view = INV_PROJECTION_MATRIX * vec4(ndc, 1.0);
		float f = clamp((-view.z / view.w + VERTEX.z) / depth_fade, 0.0, 1.0);
		off *= f;
		mask *= f;
	}
	float core_m = 0.0;
	float core_edge = 0.0;
	if (dark > 0.0 && mode != 2) {
		// a dark, refracting core: the picture inside is pulled in towards the centre (magnified, as through a lens)
		float rc = max((mode == 0 ? ring_r : 1.0) * core, 0.02);
		float r = length(p);
		float q = r / rc;
		core_m = 1.0 - smoothstep(0.7, 1.0, q);
		core_edge = exp(-pow((q - 0.97) / 0.08, 2.0));
		off += -p * core_bend * core_m * (1.0 - q * q * 0.5);
		off += nv * 0.015 * core_m * noise_amt;
	}
	off *= alpha_mul * scr_scale;
	float lod = blur * mask * alpha_mul;
	vec3 col;
	if (chroma > 0.0) {
		col.r = textureLod(screen_tex, SCREEN_UV + off * (1.0 + chroma), lod).r;
		col.g = textureLod(screen_tex, SCREEN_UV + off, lod).g;
		col.b = textureLod(screen_tex, SCREEN_UV + off * (1.0 - chroma), lod).b;
	} else {
		col = textureLod(screen_tex, SCREEN_UV + off, lod).rgb;
	}
	// covers only where the bend changes the picture: the screen copy is stored with less precision than the frame (in
	// the Compatibility renderer dark tones move by a few levels), so where the shifted and the unshifted copy agree
	// (a plain backdrop, a bend under half a pixel) the frame keeps its own pixels and the shape never shows as a tint
	vec3 here = textureLod(screen_tex, SCREEN_UV, 0.0).rgb;
	vec3 dc = abs(col - here);
	float change = smoothstep(0.004, 0.03, max(dc.r, max(dc.g, dc.b)));
	if (rim > 0.0) {
		col += texture(ramp_tex, vec2(clamp(color_at, 0.01, 0.99), 0.5)).rgb * rim * mask * alpha_mul;
	}
	ALBEDO = col;
	float px = length(off * VIEWPORT_SIZE) * (1.0 + chroma);
	ALPHA = clamp(change * clamp(px - 0.5, 0.0, 1.0) * smoothstep(0.0, 0.2, mask) + rim * mask * alpha_mul, 0.0, 1.0);
	if (dark > 0.0 && mode != 2) {
		// darkest in the middle; the core always covers (a dark ground stays dark, the characters and the rest go dark)
		float shade = 1.0 - dark * core_m * (0.75 + 0.25 * (1.0 - smoothstep(0.0, 0.6, length(p) / max((mode == 0 ? ring_r : 1.0) * core, 0.02))));
		vec3 cc = textureLod(screen_tex, SCREEN_UV + off, 0.0).rgb;
		ALBEDO = mix(ALBEDO, cc * shade, core_m);
		ALBEDO += texture(ramp_tex, vec2(clamp(color_at, 0.01, 0.99), 0.5)).rgb * core_rim * core_edge * alpha_mul;
		ALPHA = clamp(max(ALPHA, max(core_m, core_edge * min(core_rim, 1.0)) * alpha_mul), 0.0, 1.0);
	}
}
