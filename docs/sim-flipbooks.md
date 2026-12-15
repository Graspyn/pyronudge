# Simulated flipbooks and particle shapes (spec 80a, library)

The bundled library's volumes were noise-displaced spheres (`bake3d`): solid, but round and lumpy, with no curls. The
realistic exemplars also leaned on small round glowing dots for every particle. This adds simulated flipbooks, a set
of particle shapes, and the engine features that play them well, and moves the hero exemplars onto them.

## Simulated flipbooks (`python -m fxpipe sim3d`)

Six kinds, each in a realistic and a toon style from the same simulation (`lib_sim_<kind>` and `lib_sim_<kind>_toon`):
explosion, fire body, smoke puff, dust (rolls along a floor), magic wisp (a spiralling source) and water splash (a
particle crown with a rebound jet, seen from a little above). Fire and smoke come from a grid fluid solver in numpy and
scipy (`pipeline/fxpipe/sim3d.py`): fuel burns into heat, smoke and expanding gas; buoyancy, vorticity confinement and
curl noise stir it; MacCormack advection keeps the curls; an FFT pressure solve keeps it incompressible, mirrored at
the floor for dust. A slice-by-slice light march gives the smoke its self-shadowing. 96 cells across, 64 frames: 15 s
(splash) to 4 minutes (explosion) on 4 CPU cores, free, the same sheet for the same seed.

Blender's Mantaflow was the first plan, but the pip module `bpy` (5.2.3 and 4.5.4 tested) fails inside Mantaflow's own
scripts (`'LevelsetGrid' object has no attribute 'setConst'`), and a full Blender download is blocked in the cloud
sessions. The numpy solver needs nothing new (numpy and scipy are already pipeline requirements).

Every realistic sheet has two companions at half the cell size:

- `<name>_n.png`: view-space normals of the smoke (x right, y up, z to the camera), for lit smoke.
- `<name>_mv.png`: where each pixel moves by the next frame, in cell UV (`0.5 + d / 0.16`), from the density-weighted
  fluid velocity; empty pixels take the nearest covered pixel's vector, so shapes slide into empty space.

Toon sheets carry the motion sheet only.

## Engine: motion blending, baked normals, shape cells

All off by default; without the companion sheet each stays off. The 115 stylized-mobile effects are pixel-identical
(345 stage shots at 0.1 s, the impact and 0.6 s, 1280 x 720, against main: 0 differ).

- `motion` on `sprite` and `smoke` (0 to 2): blend two frames along the motion sheet instead of cross-fading them. A
  sprite with `motion` plays smooth and ignores `fb_rate`.
- `normal_map` on `smoke` (0 to 1): light the puff with the baked normals instead of the bulge-and-slope guess.
- `cells` and `cell_rate` on `sparks`: with a shape sheet (`cells` [4, 4]) every particle shows its own cell, picked at
  random; `cell_rate` plays the cells on at that many per second (a tumbling rock, a flickering ember, crackling arcs).

Halfway between two frames six apart (a sheet played six times slower than it was baked), against the real middle
frame, mean alpha error out of 255:

| Sheet | cross-fade | motion blend |
|---|---|---|
| explosion | 3.33 | 1.40 |
| fire body | 4.88 | 2.09 |
| smoke puff | 1.77 | 1.45 |
| dust | 0.86 | 0.65 |
| wisp | 4.02 | 2.57 |
| splash | 5.95 | 3.36 |

## Particle shapes (`python -m fxpipe shapes`)

15 shapes, 16 cells each, realistic and toon (`lib_shape_<shape>` and `_toon`): hot sparks with a white core, a rock
in 16 rotations and 16 debris chunks (sphere-traced 3D solids with noise), crystal, glass and ice shards, an ember
flickering over 16 frames, curling wisps, a leaf and a petal tumbling in 3D, ash flakes (some with a burning edge),
electric arcs, droplets, splats and soft flares. Shown here with a stand-in fire ramp; the palette colours them.

## Exemplars

The realistic exemplars now use the simulated sheets (with `motion` 1, and `normal_map` 1 on smoke layers) and mix
particle shapes, with at most one field of round dots (tested in `app/api/test/exemplars.test.ts`). Three stylized
exemplars use the toon sheets. Each card says what changed.

Each row: the bench brief's key picture on the left (area fire and dash have none), 8 frames around the impact,
before on top and after below.

## Shapes that read

In the strips above the new shapes were still too small to tell apart from dots. The drawn part of a shape fills only
35 to 75 % of its cell, so a layer `size` of 0.1 showed a 4 cm ember. Each shape is now sized for what it should look
like at hero distance (rock 0.42, debris 0.4, ice 0.5, crystal 0.55, ember 0.34, ash 0.3, droplet 0.3, splat 0.6, petal
0.26, leaf 0.3, flare 1.1; 1.4 times that under the stylized game camera). Each one also goes where it belongs:

- rock and debris chunks thrown up on the heavy slam and the projectile impact,
- ice and crystal shards on area ice,
- embers and ash rising off area fire,
- flares on light hit and shield block contact,
- droplets and splats on poison,
- petals and leaves drifting on heal aura.

The stylized exemplars get the toon shapes in the same places (14 layers is the mobile cap, so the stylized projectile
gets debris only). Rock, debris, splats and ash are dark solids, so they are lifted up the ramp (`ramp_lo` and `ramp_hi`)
to show against a dark stage.

Two shader fixes for shape cells came out of the close-ups (both only on `sparks` with `cells`):

- The cell index is rounded. A varying that lands at 2.9999 on some pixels and 3.0 on others flipped the cell inside a
  2x2 pixel block, which sampled the smallest mip and drew blocky mosaic squares.
- The last 4 % of a cell fades out, where the mips mix in the neighbouring cells. A toon cut turned that faint bleed into
  a dashed square around the particle.

Close-ups at the frame where the change shows most. The first picture shows where each crop comes from; each pair is
before, then after. Both use the same engine. The dash is left out: its pebbles fly off the foot before the impact frames
shown here.

