// Draw shader of the GPU particle layers (spark_field, embers; format 0.2, realistic pack). One quad per particle,
// built in the vertex shader from the particle's transform: a streak along the particle's Y axis (the velocity, with
// align_y; its length is the particle's Y scale, so scale over velocity stretches fast sparks) that turns its face to
// the camera, or a camera-facing dot (`billboard`). Colour from the palette ramp like every layer: the particle's
// COLOR.r is the ramp value (colour over life), COLOR.a the alpha, times `brightness` (brightness x intensity: above
// 1 it reaches the glow of the realistic pack). `depth_fade` > 0 fades the quad where it meets scene geometry.
// Motion streaks (work package 80b): `core` > 0 turns the middle of a streak white-hot while its edge keeps the ramp
// colour (`core_width`: the core's width as a share of the streak's), `tail` (layer field `tail_fade`) > 0 makes the head bright and lets the
// tail behind it fade out (the end that points back along the velocity). Both 0 = the streak of package 33.
// `flicker` > 0 lets each particle's brightness flicker as it drifts (embers); 0 = steady, as before.
shader_type spatial;
render_mode blend_add, unshaded, depth_draw_never, cull_disabled, shadows_disabled, fog_disabled;

uniform sampler2D ramp_tex : source_color, filter_linear, repeat_disable;
uniform sampler2D depth_tex : hint_depth_texture, filter_nearest;
uniform float ramp_lo = 0.0;
uniform float ramp_hi = 1.0;
uniform float brightness = 1.0;
uniform float opacity = 1.0;
uniform float billboard = 0.0;
uniform float soft = 3.0;       // gaussian falloff across the streak / around the dot (higher = harder core)
uniform float depth_fade = 0.0; // metres
uniform float core = 0.0;
uniform float core_width = 0.35;
uniform float tail = 0.0;
uniform float flicker = 0.0;       // 0..1: each particle's brightness flickers as it moves (embers)
uniform float flicker_rate = 40.0; // flicker cycles per metre travelled, phase from the particle's position

varying vec4 pcol;
varying float fl;

void vertex() {
	pcol = COLOR;
	vec3 c = MODEL_MATRIX[3].xyz;
	fl = 1.0;
	if (flicker > 0.0) {
		// a pure function of where the particle is, so a held frame always shows the same flicker
		float ph = dot(c, vec3(1.0, 0.73, 1.31)) * flicker_rate + fract(sin(dot(floor(c * 3.0), vec3(12.9898, 78.233, 37.719))) * 43758.5453) * 6.2832;
		fl = mix(1.0, 0.15 + 0.85 * (0.5 + 0.5 * sin(ph)), flicker);
	}
	vec3 ax = MODEL_MATRIX[1].xyz;
	float len = length(ax);
	float w = length(MODEL_MATRIX[0].xyz);
	vec3 wp;
	if (billboard > 0.5) {
		wp = c + INV_VIEW_MATRIX[0].xyz * VERTEX.x * w + INV_VIEW_MATRIX[1].xyz * VERTEX.y * w;
	} else {
		ax = len > 1e-6 ? ax / len : vec3(0.0, 1.0, 0.0);
		vec3 side = cross(ax, c - INV_VIEW_MATRIX[3].xyz);
		side = dot(side, side) > 1e-10 ? normalize(side) : INV_VIEW_MATRIX[0].xyz;
		wp = c + ax * VERTEX.y * len + side * VERTEX.x * w;
	}
	vec4 vp = VIEW_MATRIX * vec4(wp, 1.0);
	VERTEX = vp.xyz;
	POSITION = PROJECTION_MATRIX * vp;
}

void fragment() {
	vec2 p = UV * 2.0 - 1.0;
	float a;
	float hot = 0.0;
	if (billboard > 0.5) {
		a = exp(-dot(p, p) * soft);
		hot = core * exp(-dot(p, p) * soft / max(core_width * core_width, 0.01));
	} else {
		a = exp(-p.x * p.x * soft) * (1.0 - smoothstep(0.35, 1.0, abs(p.y)));
		if (tail > 0.0) {
			// UV.y 0 is the head (the end the particle moves towards), 1 the tail
			float h = 1.0 - UV.y;
			a *= mix(1.0, smoothstep(0.0, 1.0, h) * (1.0 - smoothstep(0.85, 1.0, h)) * 1.25, tail);
		}
		hot = core * exp(-p.x * p.x * soft / max(core_width * core_width, 0.01)) * (tail > 0.0 ? smoothstep(0.2, 0.8, 1.0 - UV.y) : 1.0);
	}
	if (depth_fade > 0.0) {
		float depth = texture(depth_tex, SCREEN_UV).r;
#if CURRENT_RENDERER == RENDERER_COMPATIBILITY
		vec3 ndc = vec3(SCREEN_UV, depth) * 2.0 - 1.0;
#else
		vec3 ndc = vec3(SCREEN_UV * 2.0 - 1.0, depth);
#endif
		vec4 view = INV_PROJECTION_MATRIX * vec4(ndc, 1.0);
		a *= clamp((-view.z / view.w + VERTEX.z) / depth_fade, 0.0, 1.0);
	}
	float v = mix(ramp_lo, ramp_hi, clamp(pcol.r, 0.0, 1.0));
	vec3 rc = texture(ramp_tex, vec2(clamp(v, 0.01, 0.99), 0.5)).rgb;
	// the core turns white at the brightness of the ramp colour's brightest channel, and up to twice as bright
	rc = mix(rc, vec3(max(rc.r, max(rc.g, rc.b))), clamp(hot, 0.0, 1.0));
	ALBEDO = rc * brightness * (1.0 + hot);
	ALPHA = clamp(a * pcol.a * opacity * fl, 0.0, 1.0);
}
