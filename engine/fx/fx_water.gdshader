shader_type spatial;
// Water body of the water layer (fx/layers/fx_water.gd): a round surface on the floor that can swell into a mound in the
// middle and draw down into a whirlpool funnel, with ripples running in and foam streaks spiralling to the centre. The
// mesh is a unit disc (U angle, V radius); its height, normals and flow are made here from the uniforms, so the layer
// only sets numbers each frame. Colour comes from the palette ramp: deep water at ramp_lo, foam towards ramp_hi.
// The surface dips below the floor (the funnel), so it does its own depth test against the opaque scene, in which the
// floor does not count: a scene point lying on the floor is drawn over, anything else in front hides the water.
render_mode blend_mix, depth_draw_never, depth_test_disabled, cull_disabled, fog_disabled;

uniform sampler2D ramp_tex : source_color, filter_linear, repeat_disable;
uniform sampler2D flow_tex : hint_default_white, filter_linear_mipmap, repeat_enable;
uniform sampler2D foam_tex : hint_default_white, filter_linear_mipmap, repeat_enable;
uniform sampler2D depth_tex : hint_depth_texture, filter_nearest;
uniform float floor_y = 0.0;       // world height of the floor's top
uniform float fx_time = 0.0;
uniform float ramp_lo = 0.3;
uniform float ramp_hi = 0.95;
uniform float brightness = 1.0;
uniform float opacity = 1.0;
uniform float alpha_mul = 1.0;
uniform float radius_m = 1.0;      // the disc's radius now (m, the mesh is scaled to it); heights below are in m
uniform float swell = 0.0;         // height of the mound in the middle
uniform float swell_width = 0.35;  // its width (share of the radius)
uniform float whirl = 0.0;         // depth of the funnel in the middle
uniform float whirl_width = 0.22;  // the funnel's throat (share of the radius)
uniform float ripple = 0.03;       // height of the rings running inwards
uniform float ripple_freq = 7.0;   // rings over the radius
uniform float ripple_speed = 1.2;  // rings per second
uniform float swirl_angle = 0.0;   // turned so far (radians at the rim; the layer integrates the keyed swirl speed)
uniform float spiral = 1.6;        // how tightly the foam arms wind towards the centre
uniform float arms = 3.0;
uniform float inflow = 0.25;       // radius shares per second the foam drifts inwards
uniform float foam = 0.6;
uniform float foam_scale = 1.0;
uniform float edge_foam = 0.6;     // the bright ring where the water meets the ground
uniform float depth_value = 0.0;   // ramp value of the deep throat (share between ramp_lo and ramp_hi)
uniform float roughness = 0.08;
uniform float specular = 0.8;
uniform float clarity = 0.15;      // 0 opaque water .. 1 see-through in the shallows

varying float v_r;
varying float v_depth;
varying vec2 v_p;

float height(vec2 p) {
	float r = length(p);
	float h = swell * exp(-pow(r / max(swell_width, 0.01), 2.0));
	float w0 = 1.0 / (1.0 + pow(1.0 / max(whirl_width, 0.01), 2.0));
	float w = (1.0 / (1.0 + pow(r / max(whirl_width, 0.01), 2.0)) - w0) / (1.0 - w0);
	h -= whirl * max(w, 0.0);
	float a = atan(p.y, p.x);
	h += ripple * sin(6.2831853 * (ripple_freq * r + ripple_speed * fx_time) + a * arms + swirl_angle) * smoothstep(0.0, 0.2, r);
	return h * smoothstep(1.0, 0.82, r);
}

void vertex() {
	vec2 p = VERTEX.xz;
	float h = height(p);
	float e = 0.01;
	float hx = height(p + vec2(e, 0.0));
	float hz = height(p + vec2(0.0, e));
	VERTEX.y = h;
	vec3 tx = vec3(e, hx - h, 0.0);
	vec3 tz = vec3(0.0, hz - h, e);
	NORMAL = normalize(cross(tz, tx));
	TANGENT = normalize(tx);
	BINORMAL = normalize(tz);
	v_r = length(p);
	v_depth = clamp(-h / max(whirl, 0.001), 0.0, 1.0) * step(0.001, whirl);
	v_p = p;
}

void fragment() {
	float sd = texture(depth_tex, SCREEN_UV).r;
#if CURRENT_RENDERER == RENDERER_COMPATIBILITY
	vec3 ndc = vec3(SCREEN_UV, sd) * 2.0 - 1.0;
#else
	vec3 ndc = vec3(SCREEN_UV * 2.0 - 1.0, sd);
#endif
	vec4 sv = INV_PROJECTION_MATRIX * vec4(ndc, 1.0);
	sv.xyz /= sv.w;
	float sy = (INV_VIEW_MATRIX * vec4(sv.xyz, 1.0)).y;
	if (abs(sy - floor_y) > 0.045 && sv.z > VERTEX.z + 0.005) {
		discard;
	}
	float r = v_r;
	float a = atan(v_p.y, v_p.x) / 6.2831853;
	// flow coordinates: the angle turns faster towards the throat and winds into a spiral, the radius drifts inwards
	float turn = swirl_angle / 6.2831853 * (0.35 + 0.65 / (r + 0.25));
	vec2 fuv = vec2(a * arms + turn + spiral * log(r + 0.06), r * 2.0 + inflow * fx_time) * vec2(1.0, foam_scale);
	float f1 = texture(flow_tex, fuv).r;
	float f2 = texture(foam_tex, fuv * vec2(2.0, 1.7) + vec2(0.37, 0.11)).r;
	float streak = smoothstep(0.55, 0.85, f1 * 0.65 + f2 * 0.45);
	float rimf = smoothstep(0.7, 0.93, r) * (1.0 - smoothstep(0.93, 1.0, r));
	float fo = clamp(streak * foam * (0.4 + 0.6 * smoothstep(0.05, 0.5, r)) + rimf * edge_foam * (0.6 + 0.4 * f2), 0.0, 1.0);
	float v = mix(0.55, depth_value, v_depth) + 0.1 * (f1 - 0.5);
	float fr = pow(1.0 - clamp(dot(normalize(NORMAL), normalize(VIEW)), 0.0, 1.0), 4.0);
	v = mix(v, 1.0, fo * 0.85);
	v += fr * 0.18;
	float rv = mix(ramp_lo, ramp_hi, clamp(v, 0.0, 1.0));
	vec3 col = texture(ramp_tex, vec2(clamp(rv, 0.01, 0.99), 0.5)).rgb;
	// small ripples on the surface for the highlights
	vec2 nn = vec2(texture(flow_tex, fuv * 3.0 + vec2(fx_time * 0.2, 0.0)).r, texture(foam_tex, fuv * 2.6 - vec2(0.0, fx_time * 0.3)).r) - 0.5;
	NORMAL = normalize(NORMAL + (TANGENT * nn.x + BINORMAL * nn.y) * 0.35);
	ALBEDO = col * brightness;
	ROUGHNESS = mix(roughness, 0.6, fo);
	SPECULAR = specular;
	float body = mix(1.0 - clarity, 1.0, max(v_depth, fo));
	float edge = 1.0 - smoothstep(0.9, 1.0, r);
	ALPHA = clamp(body * edge * opacity * alpha_mul, 0.0, 1.0);
}
