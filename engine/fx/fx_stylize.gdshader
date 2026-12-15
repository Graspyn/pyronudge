// Stylize (style packs): a full-screen pass over the finished picture, effect layers and stage included, drawn on a
// canvas layer above the 3D view, so it reads what the camera shows after every transparent layer (the impact frame
// reads the opaque scene only). Each part is off at 0:
//   pixel   blocks of that many screen pixels, each one colour (pixel art), with an ordered dither before `levels`
//   paint   a Kuwahara filter of that radius in pixels: flat strokes that keep edges (painterly)
//   levels  colour steps per channel (posterize); `dither` mixes a 4 x 4 Bayer pattern into the step
//   edges   dark lines where brightness changes (ink outlines), `edge_threshold` how big a change draws one
//   grain   paper and canvas grain, changing `boil` times per second (0: still)
//   scanlines  darker lines every `scan_px` pixels where the picture is brighter than `scan_mask` (holograms), moving
//              at `scan_speed` pixels per second; `flicker` dims the bright parts at random moments
// `amount` blends the whole pass in; `t` is the effect's own time, so a held frame is the same picture.
shader_type canvas_item;
render_mode unshaded;

uniform sampler2D screen_tex : hint_screen_texture, filter_nearest, repeat_disable;
uniform float amount = 1.0;
uniform float t = 0.0;
uniform float pixel = 0.0;
uniform float paint = 0.0;
uniform float levels = 0.0;
uniform float dither = 0.0;
uniform float edges = 0.0;
uniform float edge_threshold = 0.12;
uniform vec3 ink = vec3(0.05, 0.04, 0.06);
uniform float grain = 0.0;
uniform float boil = 0.0;
uniform float scanlines = 0.0;
uniform float scan_px = 3.0;
uniform float scan_speed = 0.0;
uniform float scan_mask = 0.35;
uniform float flicker = 0.0;
uniform vec3 tint = vec3(1.0);

float luma(vec3 c) {
	return dot(c, vec3(0.2126, 0.7152, 0.0722));
}

float hash(vec2 p) {
	p = fract(p * vec2(123.34, 456.21));
	p += dot(p, p + 45.32);
	return fract(p.x * p.y);
}

float bayer4(vec2 p) {
	int x = int(mod(p.x, 4.0));
	int y = int(mod(p.y, 4.0));
	int i = x + y * 4;
	// the 4 x 4 Bayer matrix, row by row
	float m[16] = float[](0.0, 8.0, 2.0, 10.0, 12.0, 4.0, 14.0, 6.0, 3.0, 11.0, 1.0, 9.0, 15.0, 7.0, 13.0, 5.0);
	return m[i] / 16.0 - 0.5;
}

vec3 at(vec2 uv) {
	return textureLod(screen_tex, clamp(uv, vec2(0.0), vec2(1.0)), 0.0).rgb;
}

// Kuwahara: the mean of the quadrant around the pixel with the least variance
vec3 kuwahara(vec2 uv, vec2 px, int r) {
	vec3 best = at(uv);
	float best_v = 1e9;
	for (int q = 0; q < 4; q++) {
		vec2 dir = vec2(q == 0 || q == 2 ? -1.0 : 1.0, q < 2 ? -1.0 : 1.0);
		vec3 s = vec3(0.0);
		vec3 s2 = vec3(0.0);
		float n = 0.0;
		for (int j = 0; j <= r; j++) {
			for (int i = 0; i <= r; i++) {
				vec3 c = at(uv + dir * vec2(float(i), float(j)) * px);
				s += c;
				s2 += c * c;
				n += 1.0;
			}
		}
		vec3 m = s / n;
		vec3 v = abs(s2 / n - m * m);
		float vs = v.r + v.g + v.b;
		if (vs < best_v) {
			best_v = vs;
			best = m;
		}
	}
	return best;
}

void fragment() {
	vec2 px = SCREEN_PIXEL_SIZE;
	vec2 uv = SCREEN_UV;
	vec2 cell = FRAGCOORD.xy;
	if (pixel > 0.0) {
		vec2 b = px * pixel;
		uv = (floor(uv / b) + 0.5) * b;
		cell = floor(FRAGCOORD.xy / pixel);
	}
	vec3 src = at(SCREEN_UV);
	vec3 col = paint > 0.5 ? kuwahara(uv, px, int(paint)) : at(uv);
	if (edges > 0.0) {
		vec2 e = px * max(1.0, pixel);
		float tl = luma(at(uv + vec2(-e.x, -e.y)));
		float tc = luma(at(uv + vec2(0.0, -e.y)));
		float tr = luma(at(uv + vec2(e.x, -e.y)));
		float ml = luma(at(uv + vec2(-e.x, 0.0)));
		float mr = luma(at(uv + vec2(e.x, 0.0)));
		float bl = luma(at(uv + vec2(-e.x, e.y)));
		float bc = luma(at(uv + vec2(0.0, e.y)));
		float br = luma(at(uv + vec2(e.x, e.y)));
		float gx = -tl - 2.0 * ml - bl + tr + 2.0 * mr + br;
		float gy = -tl - 2.0 * tc - tr + bl + 2.0 * bc + br;
		float g = sqrt(gx * gx + gy * gy);
		float line = smoothstep(edge_threshold, edge_threshold * 1.6, g);
		col = mix(col, ink, line * edges);
	}
	if (levels > 0.5) {
		float d = dither > 0.0 ? bayer4(cell) * dither / levels : 0.0;
		col = floor(clamp(col + d, 0.0, 1.0) * levels + 0.5) / levels;
	}
	if (grain > 0.0) {
		float frame = boil > 0.0 ? floor(t * boil) : 0.0;
		float n = hash(floor(FRAGCOORD.xy / 2.0) + frame * 17.0) - 0.5;
		float n2 = hash(floor(FRAGCOORD.xy / 9.0) + frame * 5.0) - 0.5;
		col *= 1.0 + grain * (0.55 * n + 0.45 * n2);
	}
	if (scanlines > 0.0 || flicker > 0.0) {
		float lit = smoothstep(scan_mask - 0.08, scan_mask + 0.08, luma(col));
		float y = mod(FRAGCOORD.y + t * scan_speed, max(scan_px, 1.0));
		float dark = step(max(scan_px, 1.0) * 0.5, y);
		col *= 1.0 - scanlines * dark * lit * 0.6;
		float f = hash(vec2(floor(t * 24.0), 3.7));
		col *= 1.0 - flicker * lit * step(0.82, f) * 0.5;
	}
	col *= tint;
	COLOR = vec4(mix(src, col, clamp(amount, 0.0, 1.0)), 1.0);
}
