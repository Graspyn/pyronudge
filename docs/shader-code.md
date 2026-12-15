# Shader code (spec 92d)

A layer can draw with a small piece of shader code instead of, or on top of, its textures. The AI writes it with
`make_shader`; it is checked, compiled in the engine and stored as an asset of the project (kind `shader`, a `.fxcode`
file) that ships with the effect like a texture.

The five library snippets as `check_code.gd` draws them (three moments of their life; blended over the colour above,
added below): `lib_code_glyph_ring`, `lib_code_energy_swirl`, `lib_code_caustics`; `lib_code_hex_shield`,
`lib_code_cel_fire`.

## The snippet

One function, with helper functions above it if wanted:

```glsl
vec4 fx_code(vec2 uv, float time, float life, vec4 color, vec4 p) {
	vec2 q = fx_polar(uv);                       // angle 0..1, radius 0..1 at the edge of the square
	float n = fx_noise(vec2(q.x, q.y - time * 0.3));
	return vec4(fx_ramp(n), smoothstep(1.0, 0.7, q.y) * color.a);
}
```

| input | what it is |
|---|---|
| `uv` | 0..1 over the surface (a quad's square, a mesh's own UV) |
| `time` | seconds since the layer started |
| `life` | 0..1 over the layer's life |
| `color` | what the material stack made (colour, alpha) before the snippet |
| `p` | the layer's `a`, `b`, `c`, `d` (keyable as `code.a` ... in `material.keys`) |

It returns the colour and alpha; the stack then applies brightness, opacity, the fade and the blend (mix or add) as
for any layer.

Helpers: `fx_ramp(v)` the palette's colour at v (0 dark, 1 hot), `fx_noise(uv)` tiling noise 0..1 (the layer's erode
texture), `fx_noise2(uv)` two noises (its distort texture), `fx_tex(uv)` the layer's main texture, `fx_hash(q)` 0..1,
`fx_polar(uv)`. Constants `PI`, `TAU`, `E`. Everything else is GLSL maths.

## Where it goes

- A `shader` layer: a mesh layer (every pose, shape, glb, grow, spin, face and material field applies) whose look is the
  snippet. `code` names it (`asset:<id>` or a library snippet), `a` .. `d` its numbers. By default a camera-facing quad.
- A material's `code` group on any layer with the material stack (mesh, sprite-like, ribbons):
  `"material": {"code": {"shader": "asset:<id>", "a": 2}}`. The snippet runs last in the stack.

Library snippets (`engine/fx/code/`): `lib_code_glyph_ring`, `lib_code_energy_swirl`, `lib_code_caustics`,
`lib_code_hex_shield`, `lib_code_cel_fire`.

## The checks

`checkShaderCode` (`app/shared/src/made.ts`) refuses before the engine sees it, with reasons the AI can act on:
preprocessor lines, `/* */` comments, `while`, `do`, `switch`, uniforms, varyings, texture reads other than the
helpers, screen reads, derivatives, any built-in in capitals except `PI`, `TAU`, `E`, unknown names, loops that are not
`for (int i = A; i < B; i++)` with literal bounds, a loop over 64 steps, nested loops over 256 together, more than 8000
characters. The engine (`fx_library.gd`, `code_problem`) refuses the same words again, then `tools/check_code.gd`
compiles the snippet into the material stack (both blends) and draws it at life 0.15, 0.5 and 0.85: compile errors
come back as the answer, with the line they point at. A snippet that does not compile is not stored.

Cost: `shaderCodeCost` estimates a per-pixel price in sprite-shader units (texture reads, heavy functions, loop
bounds). The perf meter multiplies the layer's covered screen area by it (the `fill` budget).

## How it is built

`fx_mat.gdshaderinc` has an `#ifdef FX_CODE` block with the helpers and a mark; `fx_library.gd` `code_shader()` makes a
copy of the stack's shader with the include expanded, `FX_CODE` defined and the snippet at the mark, cached per snippet
and blend. Layers without code use the stack's shaders as before, so every existing effect draws the same pixels.
Headless renders find project snippets in `FX_CODE_DIR` (or `FX_TEX_DIR`) as `asset_<id>.fxcode`; the web player gets
them with `fxPlayer.addCode(name, text)`.
