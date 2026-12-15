shader_type spatial;
// The ground of the look-aware backdrops (spec 93a, player.gd _apply_backdrop): lit by the sun, the ambient light and
// every light of the effect, receiving shadows; it never draws the effect.
// - grit (mode 0, the semi-real look): worn dark flagstones with packed earth and grit in the gaps (albedo with
//   roughness in alpha, a normal map), broken up by a second, larger noise so the 4 m tile does not repeat; a soft pool
//   around the stage, falling off into the black backdrop so there is no horizon line.
// - calm (mode 1, the anime look): a soft, mid-toned, low-saturation ground in two painted tones with a paler worn disc
//   under the characters, hazing out into the backdrop colour in the distance.
// Positions are read in world space (metres), so the pattern stays put under a moving camera.

uniform int mode = 0;
uniform sampler2D albedo_tex : source_color, filter_linear_mipmap_anisotropic, repeat_enable;
uniform sampler2D normal_tex : hint_normal, filter_linear_mipmap_anisotropic, repeat_enable;
uniform sampler2D noise_tex : filter_linear_mipmap, repeat_enable;
uniform float tile = 4.0;  // metres per texture tile
uniform vec3 tint : source_color = vec3(1.0);
uniform float normal_depth = 1.0;
uniform vec2 center = vec2(-0.6, 0.0);  // middle of the pool of the stage (between the default performer and target)
uniform float pool_near = 4.0;  // full brightness inside this radius
uniform float pool_far = 11.0;  // the pool's edge: from here on the ground sinks to `far_level`
uniform float far_level = 0.35;
uniform float fade_near = 14.0;  // the ground fades into the backdrop from here ...
uniform float fade_far = 34.0;  // ... to here
uniform vec3 fade_color : source_color = vec3(0.0);  // calm: the haze it fades to (emitted, so it matches the sky)
// calm: two tones painted by soft noise, a paler disc under the characters
uniform vec3 tone_a : source_color = vec3(0.6, 0.64, 0.56);
uniform vec3 tone_b : source_color = vec3(0.68, 0.7, 0.62);
uniform vec3 disc_color : source_color = vec3(0.78, 0.77, 0.72);
uniform float disc_radius = 2.6;

varying vec3 wpos;

void vertex() {
	wpos = (MODEL_MATRIX * vec4(VERTEX, 1.0)).xyz;
}

void fragment() {
	vec2 p = wpos.xz;
	float d = length(p - center);
	float fade = smoothstep(fade_near, fade_far, length(p));
	vec3 nz = texture(noise_tex, p / 23.0).rgb;
	vec3 nz2 = texture(noise_tex, p / 3.1).rgb;
	if (mode == 0) {
		vec4 a = texture(albedo_tex, p / tile);
		// break up the tiling: a large, slow variation of tone and a faint warm/cool shift
		float big = nz.r * 0.65 + nz.g * 0.35;
		vec3 col = a.rgb * tint * mix(0.7, 1.25, big);
		col *= mix(vec3(1.0, 0.97, 0.94), vec3(0.94, 0.97, 1.02), nz.b);
		float pool = mix(far_level, 1.0, 1.0 - smoothstep(pool_near, pool_far, d));
		ALBEDO = col * pool * (1.0 - fade);
		ROUGHNESS = clamp(a.a + (nz2.b - 0.5) * 0.08, 0.0, 1.0);
		SPECULAR = 0.35;
		NORMAL_MAP = texture(normal_tex, p / tile).rgb;
		NORMAL_MAP_DEPTH = normal_depth;
	} else {
		// soft painted patches, low contrast, with a faint fine grain so the ground is not plastic
		float patch = smoothstep(0.3, 0.7, texture(noise_tex, p / 41.0).r * 0.75 + nz.g * 0.25);
		vec3 col = mix(tone_a, tone_b, patch);
		col *= 0.94 + 0.12 * nz2.b;
		float disc = 1.0 - smoothstep(disc_radius * 0.75, disc_radius * 1.15 + nz2.g * 0.4, d);
		col = mix(col, disc_color * (0.96 + 0.08 * nz2.r), disc * 0.85);
		ALBEDO = col * tint * (1.0 - fade);
		EMISSION = fade_color * fade;
		ROUGHNESS = 0.95;
		SPECULAR = 0.2;
	}
}
