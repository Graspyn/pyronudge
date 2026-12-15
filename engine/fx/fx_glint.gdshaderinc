// Glints (layers/fx_glint.gd, spec 92a): a star sparkle drawn in the quad. `axes` ray axes (2 = a 4-point star),
// shorter rays between them (`secondary`), rays `thin` wide at the root and pointed, a soft core of radius `core`.
// Colour: the palette from ramp_lo (ray tips) to ramp_hi (core); the core is `glow` brighter. COLOR.r = flicker.
uniform sampler2D ramp_tex : source_color, filter_linear, repeat_disable;
uniform float ramp_lo = 0.7;
uniform float ramp_hi = 1.0;
uniform float brightness = 1.0;
uniform float opacity = 1.0;
uniform float axes = 2.0;
uniform float secondary = 0.45;
uniform float thin = 0.07;
uniform float core = 0.22;
uniform float glow = 0.8;
varying float flick;

void vertex() {
	flick = COLOR.r;
}

float ray(vec2 p, float ang, float len, float w) {
	vec2 d = vec2(cos(ang), sin(ang));
	float along = abs(dot(p, d)) / len;
	float perp = abs(dot(p, vec2(-d.y, d.x)));
	float wid = w * max(1.0 - along, 0.0);
	float aa = max(fwidth(perp), 0.002);
	return (1.0 - smoothstep(wid - aa, wid + aa, perp)) * pow(max(1.0 - along, 0.0), 0.6);
}

void fragment() {
	vec2 p = UV * 2.0 - 1.0;
	float r = length(p);
	float s = 0.0;
	float n = max(floor(axes + 0.5), 1.0);
	for (int i = 0; i < 4; i++) {
		if (float(i) >= n) break;
		float ang = PI * float(i) / n;
		s = max(s, ray(p, ang, 1.0, thin));
		if (secondary > 0.0) {
			s = max(s, ray(p, ang + PI * 0.5 / n, secondary, thin * 0.75) * 0.85);
		}
	}
	float c = core > 0.0 ? pow(max(1.0 - r / core, 0.0), 1.5) : 0.0;
	float v = max(s, c);
	vec3 col = texture(ramp_tex, vec2(clamp(mix(ramp_lo, ramp_hi, clamp(v * 1.2, 0.0, 1.0)), 0.01, 0.99), 0.5)).rgb;
	ALBEDO = col * brightness * flick * (1.0 + glow * c);
	ALPHA = clamp(v * opacity, 0.0, 1.0);
}
