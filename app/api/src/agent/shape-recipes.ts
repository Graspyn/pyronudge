// The playbook's shape and motion recipes (docs/any-shape-any-motion.md, step 3): small graph fragments that
// build the hard parts of a brief from the general blocks (curves, sweep, instances, blobs, deformers, stage motions).
// Generated from rendered and checked graphs; a test parses every fragment against the schema and checks that each
// block it names is in the capability catalogue. The stress set (docs/stress/) starts from them.

import type { FxGraph } from '@fx/shared';

export type ShapeRecipe = {
  name: string;
  title: string;
  /** What it shows, in one sentence. */
  what: string;
  /** How it is built, in one sentence. */
  how: string;
  /** The catalogue blocks it uses (catalogue.ts). */
  blocks: string[];
  role: 'strike' | 'cast' | 'shot' | 'hit' | 'area' | 'buff';
  palette: string;
  length: number;
  impact: number;
  /** The layers to add (times in effect seconds; shift them to the effect's own beats). */
  layers: Record<string, unknown>[];
  /** set_stage motions per slot. */
  motions?: { performer?: Record<string, unknown>[]; target?: Record<string, unknown>[] };
  /** set_stage animations per slot. */
  animations?: { performer?: string; target?: string };
};

export const SHAPE_RECIPES: ShapeRecipe[] = [
  {
    "name": "tentacles_grab",
    "title": "Tentacles grabbing a target",
    "what": "five tentacles push out of the floor on a ring round the target, two coil round its body, it shakes and is dragged under",
    "how": "strand curves on a ring with grow (push), wrap round the target; sink on the target; wet skin with suckers in the flesh ramp (gradient palette:flesh)",
    "blocks": [
      "layer:sweep",
      "curve:strand",
      "mod:grow",
      "mod:wrap",
      "motion:shake",
      "motion:sink"
    ],
    "role": "area",
    "palette": "abyss",
    "length": 3.0,
    "impact": 0.5,
    "layers": [
      {
        "type": "sweep",
        "start": 0.0,
        "life": 3.0,
        "fade_out": 0.03,
        "ramp_lo": 0.02,
        "ramp_hi": 0.45,
        "width": 0.13,
        "tip": 0.02,
        "curves": [
          {
            "source": "strand",
            "count": 5,
            "place": "ring",
            "place_center": "target:ground",
            "place_radius": 1.3,
            "length": 2.4,
            "mods": [
              {
                "type": "grow",
                "in": 0.25,
                "style": "push",
                "stagger": 0.4
              },
              {
                "type": "wrap",
                "from": "target:hips",
                "to": "target:chest",
                "start": 0.3,
                "radius": 0.3
              }
            ]
          }
        ],
        "material": {
          "base": {
            "tex": "lib_tentacle_skin",
            "scale": [
              1.0,
              5.0
            ],
            "r_alpha": 0.0
          },
          "gradient": {
            "tex": "palette:flesh"
          }
        }
      }
    ],
    "motions": {
      "target": [
        {
          "type": "shake",
          "start": 0.9,
          "end": 1.4,
          "amount": 0.04
        },
        {
          "type": "sink",
          "start": 1.6,
          "end": 2.8,
          "depth": 1.2,
          "ease": 0.6
        }
      ]
    },
    "animations": {
      "target": "hit_heavy"
    }
  },
  {
    "name": "vines_grow_up",
    "title": "Vines growing up a body",
    "what": "three knotted vines climb the target in an uneven helix with side shoots, broad leaves unfold along them, pink and gold blossoms open round the head; the target slows to a stop",
    "how": "helix curves with noise and grow under a sweep, short wander curves for side shoots, crescent instances along the same curves, flat sphere petals on small orbits at the head (gradient palette:sunburst) with size_keys",
    "blocks": [
      "layer:sweep",
      "layer:instances",
      "curve:helix",
      "curve:orbit",
      "mod:grow",
      "motion:freeze",
      "curve:wander",
      "mod:noise"
    ],
    "role": "area",
    "palette": "nature",
    "length": 3.0,
    "impact": 0.5,
    "layers": [
      {
        "type": "sweep",
        "start": 0.0,
        "life": 3.0,
        "ramp_lo": 0.36,
        "ramp_hi": 0.58,
        "width": 0.065,
        "tip": 0.012,
        "curves": [
          {
            "source": "helix",
            "from": "target:ground",
            "to": {
              "anchor": "target:head",
              "offset": [
                0,
                0.15,
                0
              ]
            },
            "radius": 0.34,
            "radius_to": 0.272,
            "turns": 1.8,
            "count": 3,
            "place": "same",
            "vary": 0.5,
            "mods": [
              {
                "type": "noise",
                "amount": 0.14,
                "scale": 2.2,
                "speed": 0.15,
                "root": 0.4
              },
              {
                "type": "grow",
                "in": 0.55,
                "stagger": 0.2
              },
              {
                "type": "wiggle",
                "amount": 0.03
              }
            ]
          }
        ],
        "taper": 0.7,
        "pulse": 0.25,
        "pulse_freq": 9,
        "pulse_speed": 0,
        "material": {
          "base": {
            "tex": "noise_fbm",
            "scale": [
              2,
              8
            ]
          }
        }
      },
      {
        "type": "sweep",
        "start": 0.0,
        "life": 3.0,
        "ramp_lo": 0.36,
        "ramp_hi": 0.55,
        "width": 0.035,
        "tip": 0.004,
        "curves": [
          {
            "source": "wander",
            "from": {
              "anchor": "target:hips",
              "offset": [
                0.25,
                -0.1,
                0.15
              ]
            },
            "dir": [
              1,
              0.4,
              0.5
            ],
            "length": 0.55,
            "amount": 0.12,
            "scale": 2.0,
            "speed": 0.1,
            "mods": [
              {
                "type": "grow",
                "start": 0.12,
                "in": 0.25
              }
            ]
          },
          {
            "source": "wander",
            "from": {
              "anchor": "target:hips",
              "offset": [
                -0.3,
                0.05,
                -0.1
              ]
            },
            "dir": [
              -1,
              0.5,
              -0.3
            ],
            "length": 0.5,
            "amount": 0.12,
            "scale": 2.0,
            "speed": 0.1,
            "mods": [
              {
                "type": "grow",
                "start": 0.19,
                "in": 0.25
              }
            ]
          },
          {
            "source": "wander",
            "from": {
              "anchor": "target:chest",
              "offset": [
                0.28,
                -0.05,
                -0.15
              ]
            },
            "dir": [
              0.8,
              0.6,
              -0.6
            ],
            "length": 0.6,
            "amount": 0.12,
            "scale": 2.0,
            "speed": 0.1,
            "mods": [
              {
                "type": "grow",
                "start": 0.26,
                "in": 0.25
              }
            ]
          },
          {
            "source": "wander",
            "from": {
              "anchor": "target:chest",
              "offset": [
                -0.25,
                0.1,
                0.2
              ]
            },
            "dir": [
              -0.7,
              0.7,
              0.6
            ],
            "length": 0.5,
            "amount": 0.12,
            "scale": 2.0,
            "speed": 0.1,
            "mods": [
              {
                "type": "grow",
                "start": 0.33,
                "in": 0.25
              }
            ]
          },
          {
            "source": "wander",
            "from": {
              "anchor": "target:head",
              "offset": [
                0.22,
                -0.15,
                0.1
              ]
            },
            "dir": [
              0.6,
              1,
              0.3
            ],
            "length": 0.45,
            "amount": 0.12,
            "scale": 2.0,
            "speed": 0.1,
            "mods": [
              {
                "type": "grow",
                "start": 0.4,
                "in": 0.25
              }
            ]
          },
          {
            "source": "wander",
            "from": {
              "anchor": "target:hips",
              "offset": [
                0.05,
                -0.45,
                0.3
              ]
            },
            "dir": [
              0.3,
              0.3,
              1
            ],
            "length": 0.45,
            "amount": 0.12,
            "scale": 2.0,
            "speed": 0.1,
            "mods": [
              {
                "type": "grow",
                "start": 0.47000000000000003,
                "in": 0.25
              }
            ]
          }
        ]
      },
      {
        "type": "instances",
        "start": 0.0,
        "life": 3.0,
        "ramp_lo": 0.45,
        "ramp_hi": 0.72,
        "shape": "crescent",
        "count": 11,
        "size": [
          0.24,
          0.07,
          0.15
        ],
        "size_jitter": 0.35,
        "orient": "random",
        "appear": 0.15,
        "curves": [
          {
            "source": "helix",
            "from": "target:ground",
            "to": {
              "anchor": "target:head",
              "offset": [
                0,
                0.15,
                0
              ]
            },
            "radius": 0.36,
            "radius_to": 0.288,
            "turns": 1.8,
            "count": 3,
            "place": "same",
            "vary": 0.5,
            "mods": [
              {
                "type": "noise",
                "amount": 0.14,
                "scale": 2.2,
                "speed": 0.15,
                "root": 0.4
              },
              {
                "type": "grow",
                "in": 0.55,
                "stagger": 0.2
              }
            ]
          }
        ],
        "rotate_deg": [
          0,
          0,
          25
        ]
      },
      {
        "type": "instances",
        "start": 1.5,
        "life": 1.5,
        "ramp_lo": 0.38,
        "ramp_hi": 0.5,
        "shape": "sphere",
        "count": 6,
        "size": [
          0.12,
          0.035,
          0.2
        ],
        "size_keys": [
          [
            0,
            0
          ],
          [
            0.25,
            1.25
          ],
          [
            0.4,
            1
          ],
          [
            1,
            1
          ]
        ],
        "orient": "outward",
        "curves": [
          {
            "source": "orbit",
            "center": {
              "anchor": "target:head",
              "offset": [
                0.18,
                0.12,
                0.12
              ]
            },
            "radius": 0.13,
            "rise": 0.0,
            "tilt": [
              -20,
              0,
              0
            ]
          },
          {
            "source": "orbit",
            "center": {
              "anchor": "target:head",
              "offset": [
                -0.2,
                0.05,
                0.1
              ]
            },
            "radius": 0.13,
            "rise": 0.0,
            "tilt": [
              0,
              40,
              0
            ]
          },
          {
            "source": "orbit",
            "center": {
              "anchor": "target:head",
              "offset": [
                0.02,
                0.2,
                -0.18
              ]
            },
            "radius": 0.13,
            "rise": 0.0,
            "tilt": [
              20,
              80,
              0
            ]
          }
        ],
        "size_jitter": 0.15,
        "material": {
          "gradient": {
            "tex": "palette:sunburst"
          }
        }
      },
      {
        "type": "instances",
        "start": 1.5,
        "life": 1.5,
        "shape": "sphere",
        "count": 1,
        "size": [
          0.08,
          0.08,
          0.08
        ],
        "orient": "up",
        "ramp_lo": 0.8,
        "ramp_hi": 0.92,
        "size_keys": [
          [
            0,
            0
          ],
          [
            0.3,
            1.2
          ],
          [
            1,
            1
          ]
        ],
        "shading": "unshaded",
        "curves": [
          {
            "source": "points",
            "points": [
              {
                "anchor": "target:head",
                "offset": [
                  0.18,
                  0.12,
                  0.12
                ]
              },
              {
                "anchor": "target:head",
                "offset": [
                  0.18,
                  0.121,
                  0.12
                ]
              }
            ]
          },
          {
            "source": "points",
            "points": [
              {
                "anchor": "target:head",
                "offset": [
                  -0.2,
                  0.05,
                  0.1
                ]
              },
              {
                "anchor": "target:head",
                "offset": [
                  -0.2,
                  0.051000000000000004,
                  0.1
                ]
              }
            ]
          },
          {
            "source": "points",
            "points": [
              {
                "anchor": "target:head",
                "offset": [
                  0.02,
                  0.2,
                  -0.18
                ]
              },
              {
                "anchor": "target:head",
                "offset": [
                  0.02,
                  0.201,
                  -0.18
                ]
              }
            ]
          }
        ],
        "material": {
          "gradient": {
            "tex": "palette:sunburst"
          }
        }
      }
    ],
    "motions": {
      "target": [
        {
          "type": "freeze",
          "start": 0.8,
          "end": 3.0,
          "rate": 0.1
        }
      ]
    },
    "animations": {
      "target": "hit_light"
    }
  },
  {
    "name": "chain_binding",
    "title": "A chain binding the target",
    "what": "links fly in from a scatter and lock into a chain round the target and one to the floor; the target freezes and is dragged down",
    "how": "torus instances (orient tangent, roll 90, rotate_deg [90, 0, 0] so the links lie along the curve; 7 to 9 big links per curve) along a helix and a path, assembling; freeze and drag on the target",
    "blocks": [
      "layer:instances",
      "curve:helix",
      "curve:path",
      "motion:freeze",
      "motion:drag"
    ],
    "role": "area",
    "palette": "gold",
    "length": 3.0,
    "impact": 0.5,
    "layers": [
      {
        "type": "instances",
        "start": 0.2,
        "life": 2.8,
        "ramp_lo": 0.45,
        "ramp_hi": 0.75,
        "shape": "torus",
        "count": 8,
        "size": [
          0.2,
          0.26,
          0.36
        ],
        "orient": "tangent",
        "roll": 90,
        "assemble": 0.3,
        "assemble_stagger": 0.4,
        "scatter_radius": 2.5,
        "curves": [
          {
            "source": "helix",
            "from": {
              "anchor": "target:hips",
              "offset": [
                0,
                -0.1,
                0
              ]
            },
            "to": "target:chest",
            "radius": 0.45,
            "turns": 1.0
          }
        ],
        "rotate_deg": [
          90,
          0,
          0
        ],
        "specular": 0.4,
        "fill": 0.5,
        "material": {
          "fresnel": {
            "amount": 0.0,
            "power": 2.0,
            "glow": 0.35
          }
        }
      },
      {
        "type": "instances",
        "start": 0.2,
        "life": 2.8,
        "ramp_lo": 0.45,
        "ramp_hi": 0.75,
        "shape": "torus",
        "count": 7,
        "size": [
          0.2,
          0.26,
          0.36
        ],
        "orient": "tangent",
        "roll": 90,
        "assemble": 0.3,
        "assemble_stagger": 0.4,
        "curves": [
          {
            "source": "path",
            "from": "target:chest",
            "to": [
              1.6,
              0,
              0.6
            ],
            "sag": 0.3
          }
        ],
        "rotate_deg": [
          90,
          0,
          0
        ],
        "specular": 0.4,
        "fill": 0.5,
        "material": {
          "fresnel": {
            "amount": 0.0,
            "power": 2.0,
            "glow": 0.35
          }
        }
      }
    ],
    "motions": {
      "target": [
        {
          "type": "freeze",
          "start": 0.9,
          "end": 3.0
        },
        {
          "type": "drag",
          "start": 1.4,
          "end": 2.6,
          "ease": 0.6,
          "curve": {
            "source": "line",
            "from": [
              0,
              0,
              0
            ],
            "to": [
              0.8,
              -0.9,
              0.3
            ]
          },
          "face": false
        }
      ]
    },
    "animations": {
      "target": "hit_heavy"
    }
  },
  {
    "name": "fire_serpent",
    "title": "A serpent of fire circling, then lunging",
    "what": "a fire dragon circles the caster, then lunges at the target, jaws open, which is thrown back",
    "how": "a sweep on an orbit curve with travel (only a body length shows, sliding) and wiggle, a dragon head on its tip (head), a second sweep on a path to the target with travel and the same head; knockback on the target",
    "blocks": [
      "layer:sweep",
      "curve:orbit",
      "curve:path",
      "mod:travel",
      "mod:wiggle",
      "motion:knockback"
    ],
    "role": "area",
    "palette": "fire",
    "length": 3.0,
    "impact": 2.0,
    "layers": [
      {
        "type": "sweep",
        "start": 0.0,
        "life": 1.7,
        "ramp_lo": 0.12,
        "ramp_hi": 0.75,
        "shading": "unshaded",
        "additive": false,
        "width": 0.26,
        "tip": 0.26,
        "width_keys": [
          [
            0,
            0.15
          ],
          [
            0.35,
            0.8
          ],
          [
            0.8,
            1.0
          ],
          [
            1,
            0.9
          ]
        ],
        "pulse": 0.25,
        "pulse_freq": 6,
        "pulse_speed": 3,
        "material": {
          "base": {
            "tex": "noise_fbm",
            "scale": [
              6,
              1
            ],
            "scroll": [
              2.0,
              0.0
            ]
          }
        },
        "curves": [
          {
            "source": "orbit",
            "center": "chest",
            "radius": 1.1,
            "rise": 0.4,
            "spin": 240,
            "tilt": [
              12,
              0,
              0
            ],
            "mods": [
              {
                "type": "travel",
                "body": 0.5,
                "in": 0.6
              },
              {
                "type": "wiggle",
                "amount": 0.12,
                "freq": 2.5,
                "speed": 3
              }
            ]
          }
        ],
        "head": {
          "kind": "dragon",
          "jaw": 28
        },
        "fade_out": 0.06
      },
      {
        "type": "sweep",
        "start": 1.6,
        "life": 1.2,
        "ramp_lo": 0.12,
        "ramp_hi": 0.75,
        "shading": "unshaded",
        "additive": false,
        "width": 0.26,
        "tip": 0.26,
        "width_keys": [
          [
            0,
            0.15
          ],
          [
            0.35,
            0.8
          ],
          [
            0.8,
            1.0
          ],
          [
            1,
            0.9
          ]
        ],
        "material": {
          "base": {
            "tex": "noise_fbm",
            "scale": [
              6,
              1
            ],
            "scroll": [
              2.0,
              0.0
            ]
          }
        },
        "curves": [
          {
            "source": "path",
            "from": "chest",
            "to": "target:chest",
            "arc": 0.8,
            "s_curve": 0.3,
            "mods": [
              {
                "type": "travel",
                "body": 0.5,
                "in": 0.35,
                "ease": 2
              }
            ]
          }
        ],
        "head": {
          "kind": "dragon",
          "jaw": 28
        }
      }
    ],
    "motions": {
      "target": [
        {
          "type": "knockback",
          "start": 2.0,
          "end": 2.6,
          "distance": 1.2,
          "height": 0.3,
          "tumble": 25
        }
      ]
    },
    "animations": {
      "target": "hit_heavy"
    }
  },
  {
    "name": "swarm_hand",
    "title": "A swarm forming a shape",
    "what": "shards fly in from the caster and lock into a giant open hand above the target, hold, then burst apart",
    "how": "spike instances along points curves that draw the shape (a palm outline and five fingers), assemble from a scatter, disperse_at",
    "blocks": [
      "layer:instances",
      "curve:points"
    ],
    "role": "area",
    "palette": "arcane",
    "length": 3.0,
    "impact": 0.5,
    "layers": [
      {
        "type": "instances",
        "start": 0.0,
        "life": 3.0,
        "ramp_lo": 0.5,
        "ramp_hi": 1.0,
        "shape": "spike",
        "count": 70,
        "size": [
          0.07,
          0.18,
          0.07
        ],
        "size_jitter": 0.3,
        "orient": "tangent",
        "assemble": 0.35,
        "assemble_stagger": 0.5,
        "scatter_radius": 3,
        "scatter_from": "chest",
        "disperse_at": 0.85,
        "curves": [
          {
            "source": "points",
            "points": [
              [
                -0.35,
                1.9,
                0.0
              ],
              [
                -0.42,
                2.5,
                0.0
              ],
              [
                -0.45,
                2.95,
                0.0
              ]
            ],
            "mods": [
              {
                "type": "move",
                "offset": [
                  0,
                  0,
                  0
                ]
              }
            ]
          },
          {
            "source": "points",
            "points": [
              [
                -0.12,
                2.0,
                0.0
              ],
              [
                -0.14,
                2.7,
                0.0
              ],
              [
                -0.15,
                3.25,
                0.0
              ]
            ]
          },
          {
            "source": "points",
            "points": [
              [
                0.12,
                2.0,
                0.0
              ],
              [
                0.13,
                2.75,
                0.0
              ],
              [
                0.14,
                3.3,
                0.0
              ]
            ]
          },
          {
            "source": "points",
            "points": [
              [
                0.35,
                1.95,
                0.0
              ],
              [
                0.4,
                2.55,
                0.0
              ],
              [
                0.42,
                3.0,
                0.0
              ]
            ]
          },
          {
            "source": "points",
            "points": [
              [
                -0.45,
                1.3,
                0.0
              ],
              [
                -0.7,
                1.65,
                0.0
              ],
              [
                -0.85,
                2.0,
                0.0
              ]
            ]
          },
          {
            "source": "points",
            "points": [
              [
                -0.4,
                1.95,
                0.0
              ],
              [
                0.4,
                1.95,
                0.0
              ],
              [
                0.42,
                1.3,
                0.0
              ],
              [
                -0.42,
                1.3,
                0.0
              ],
              [
                -0.4,
                1.95,
                0.0
              ]
            ],
            "smooth": false
          }
        ]
      }
    ]
  },
  {
    "name": "goo_eruption",
    "title": "A goo eruption that pulls back into a ball",
    "what": "goo bursts up under the target in blobs that land and spread, then draws back into one ball; the target is bounced up",
    "how": "a blobs layer with mode erupt and gather keys; lift with back on the target",
    "blocks": [
      "layer:blobs",
      "motion:lift"
    ],
    "role": "area",
    "palette": "nature",
    "length": 3.0,
    "impact": 0.5,
    "layers": [
      {
        "type": "blobs",
        "start": 0.3,
        "life": 2.6,
        "mode": "erupt",
        "count": 12,
        "offset": [
          0,
          0.2,
          0
        ],
        "radius": 0.2,
        "speed": 4.2,
        "cone_deg": 45,
        "gather": [
          [
            0,
            0
          ],
          [
            0.45,
            0
          ],
          [
            0.85,
            1
          ]
        ],
        "gather_grow": 1.0,
        "bumps": 0.03,
        "ramp_lo": 0.25,
        "ramp_hi": 0.85,
        "shrink_out": 0.1
      }
    ],
    "motions": {
      "target": [
        {
          "type": "lift",
          "start": 0.4,
          "end": 0.9,
          "height": 0.5,
          "ease": 2,
          "back": 0.5
        }
      ]
    },
    "animations": {
      "target": "hit_heavy"
    }
  },
  {
    "name": "ice_shell_shatter",
    "title": "An ice shell that grows round the target and shatters",
    "what": "an ice shell grows round the target, which freezes inside; at the impact it shatters into falling shards and the target is pushed back",
    "how": "a mesh sphere grown from 0 with deform noise and shatter, fresnel material, sparks at the break; freeze then knockback on the target",
    "blocks": [
      "layer:mesh",
      "deform:noise",
      "deform:shatter",
      "motion:freeze",
      "motion:knockback"
    ],
    "role": "area",
    "palette": "frost",
    "length": 3.0,
    "impact": 1.65,
    "layers": [
      {
        "type": "mesh",
        "start": 0.2,
        "life": 2.6,
        "shape": "sphere",
        "segments": 24,
        "rings": 16,
        "offset": [
          0,
          0.95,
          0
        ],
        "size": [
          1.0,
          1.25,
          1.0
        ],
        "grow_from": 0.0,
        "grow_to": 1.0,
        "grow_ease": 3.0,
        "fade_out": 0.05,
        "ramp_lo": 0.35,
        "ramp_hi": 0.95,
        "opacity": 0.75,
        "material": {
          "fresnel": {
            "amount": 1.0,
            "power": 1.6,
            "glow": 0.6
          }
        },
        "deform": [
          {
            "type": "noise",
            "amount": 0.07,
            "freq": 5,
            "speed": 0
          },
          {
            "type": "shatter",
            "at": 0.55,
            "cells": 36,
            "force": 2.0,
            "gravity": 7,
            "vanish": 0.5
          }
        ]
      },
      {
        "type": "sparks",
        "start": 1.65,
        "life": 0.8,
        "count": 40,
        "speed_min": 2,
        "speed_max": 6,
        "cone_deg": 180,
        "gravity": 6,
        "ramp_lo": 0.7,
        "ramp_hi": 1.0,
        "origin": [
          0,
          1.0,
          0
        ],
        "origin_radius": 0.5
      }
    ],
    "motions": {
      "target": [
        {
          "type": "freeze",
          "start": 0.6,
          "end": 1.65
        },
        {
          "type": "knockback",
          "start": 1.65,
          "end": 2.2,
          "distance": 0.8,
          "height": 0.2
        }
      ]
    },
    "animations": {
      "target": "hit_heavy"
    }
  },
  {
    "name": "vortex_lift",
    "title": "A vortex funnel lifting the target",
    "what": "a twisting funnel rises round the target, shards circle up it on a spiral, and the target is lifted, leaning back, spinning",
    "how": "a sweep on a line with width_keys (a lathe), twist and twist_speed and a scrolling noise material, spike instances on a rising spiral; lift and spin on the target",
    "blocks": [
      "layer:sweep",
      "layer:instances",
      "curve:line",
      "curve:spiral",
      "motion:lift",
      "motion:spin"
    ],
    "role": "area",
    "palette": "arcane",
    "length": 3.0,
    "impact": 0.5,
    "layers": [
      {
        "type": "sweep",
        "start": 0.0,
        "life": 3.0,
        "ramp_lo": 0.3,
        "ramp_hi": 0.8,
        "shading": "unshaded",
        "additive": true,
        "width": 0.3,
        "tip": 0.3,
        "twist": 300,
        "twist_speed": 240,
        "sides": 24,
        "width_keys": [
          [
            0,
            0.4
          ],
          [
            0.5,
            1.4
          ],
          [
            1,
            3.6
          ]
        ],
        "opacity": 0.5,
        "curves": [
          {
            "source": "line",
            "from": [
              0,
              0,
              0
            ],
            "to": [
              0,
              3.0,
              0
            ],
            "mods": [
              {
                "type": "grow",
                "in": 0.2
              }
            ]
          }
        ],
        "material": {
          "base": {
            "tex": "noise_fbm",
            "scale": [
              2,
              1
            ],
            "scroll": [
              0.6,
              0.4
            ]
          }
        }
      },
      {
        "type": "instances",
        "start": 0.0,
        "life": 3.0,
        "ramp_lo": 0.6,
        "ramp_hi": 1.0,
        "shading": "unshaded",
        "additive": true,
        "shape": "spike",
        "count": 30,
        "size": [
          0.04,
          0.18,
          0.04
        ],
        "orient": "tangent",
        "flow": 0.6,
        "curves": [
          {
            "source": "spiral",
            "center": [
              0,
              0,
              0
            ],
            "radius_from": 0.5,
            "radius_to": 1.6,
            "height_from": 0.1,
            "height_to": 2.8,
            "turns": 3,
            "spin": 200
          }
        ]
      }
    ],
    "motions": {
      "target": [
        {
          "type": "lift",
          "start": 0.4,
          "end": 2.5,
          "height": 1.3,
          "bob": 0.05,
          "tilt": -15,
          "ease": 3.0,
          "back": 0.3
        },
        {
          "type": "spin",
          "start": 0.4,
          "end": 2.8,
          "deg": 900,
          "ease": 0.8
        }
      ]
    },
    "animations": {
      "target": "hit_heavy"
    }
  },
  {
    "name": "liquid_stream",
    "title": "A liquid stream drawn between two points",
    "what": "a thick, wet stream of blood pulls out of the target's chest and arcs into the caster's hand, bulging as it flows, breaking into droplets at its end, splashing where it lands and leaving a wet pool",
    "how": "a lit circle sweep with the liquid material (a dark deep core, a fresnel rim, specular streaks sliding along the flow, fake refraction, droplets breaking off at the tip; shading lit, width 0.1, pulse bulges running along it) on a path curve that grows in and retracts to its tip, two thinner strands beside it, droplet sparks breaking off at the hand and the chest, a splash puff, a ground pool and wet splats; the dark end of the palette (ramp 0.36 to 0.52) keeps it wet, not candy",
    "blocks": [
      "layer:sweep",
      "curve:path",
      "mod:grow",
      "mod:retract",
      "mod:wiggle",
      "layer:sparks",
      "layer:ground_mark",
      "motion:lift",
      "motion:shake"
    ],
    "role": "shot",
    "palette": "blood",
    "length": 2.4,
    "impact": 0.5,
    "layers": [
      {
        "type": "sweep",
        "start": 0.5,
        "id": "stream",
        "curves": [
          {
            "source": "path",
            "from": "target:chest",
            "to": "hand_r",
            "arc": 0.35,
            "side": 0.3,
            "s_curve": 0.12,
            "mods": [
              {
                "type": "grow",
                "in": 0.28,
                "ease": 1.6
              },
              {
                "type": "retract",
                "out": 0.3,
                "to": "tip",
                "ease": 0.7
              },
              {
                "type": "wiggle",
                "amount": 0.045,
                "freq": 2.2,
                "speed": 2.5,
                "root": 0.3
              }
            ]
          }
        ],
        "profile": "circle",
        "sides": 12,
        "width": 0.1,
        "tip": 0.06,
        "taper": 1,
        "pulse": 0.45,
        "pulse_freq": 4.5,
        "pulse_speed": 3.2,
        "shading": "lit",
        "roughness": 0.08,
        "specular": 0.9,
        "rim": 0.7,
        "rim_value": 0.66,
        "fill": 0.22,
        "ramp_lo": 0.36,
        "ramp_hi": 0.52,
        "segments": 64,
        "material": {
          "base": {
            "tex": "noise_fbm",
            "scale": [
              1,
              3
            ],
            "scroll": [
              0,
              -2.4
            ],
            "r_alpha": 0
          },
          "liquid": {
            "amount": 1,
            "streaks": 1,
            "streak_scale": [
              6,
              1.5
            ],
            "speed": 2.4,
            "core": 0.7,
            "rim": 0.8,
            "rim_value": 0.55,
            "refract": 0.06,
            "breakup": 0.22,
            "drops": 12
          }
        },
        "fade_out": 0.12,
        "life": 1.5
      },
      {
        "type": "sweep",
        "start": 0.6,
        "id": "strands",
        "curves": [
          {
            "source": "path",
            "from": "target:chest",
            "to": "hand_r",
            "arc": 0.5,
            "side": -0.25,
            "s_curve": 0.12,
            "mods": [
              {
                "type": "grow",
                "in": 0.3,
                "ease": 1.6,
                "stagger": 0.08
              },
              {
                "type": "retract",
                "out": 0.3,
                "to": "tip",
                "ease": 0.7
              },
              {
                "type": "wiggle",
                "amount": 0.07,
                "freq": 2.6,
                "speed": 3,
                "root": 0.3
              }
            ],
            "count": 2,
            "vary": 0.3
          }
        ],
        "profile": "circle",
        "sides": 8,
        "width": 0.04,
        "tip": 0.025,
        "pulse": 0.5,
        "pulse_freq": 5,
        "pulse_speed": 3.6,
        "shading": "lit",
        "roughness": 0.15,
        "specular": 0.8,
        "rim": 0.6,
        "rim_value": 0.66,
        "fill": 0.22,
        "ramp_lo": 0.36,
        "ramp_hi": 0.5,
        "material": {
          "base": {
            "tex": "noise_fbm",
            "scale": [
              1,
              3
            ],
            "scroll": [
              0,
              -2.8
            ],
            "r_alpha": 0
          },
          "liquid": {
            "amount": 1,
            "streaks": 0.8,
            "streak_scale": [
              4,
              1.5
            ],
            "speed": 2.8,
            "core": 0.6,
            "rim": 0.7,
            "rim_value": 0.55,
            "breakup": 0.35,
            "drops": 10
          }
        },
        "fade_out": 0.15,
        "life": 1.3
      },
      {
        "type": "spark_field",
        "start": 0.65,
        "count": 120,
        "emit": "path",
        "emit_curve": {
          "source": "path",
          "from": "target:chest",
          "to": "hand_r",
          "arc": 0.35,
          "side": 0.3,
          "s_curve": 0.12
        },
        "direction": [
          0,
          1,
          0
        ],
        "spread": 60,
        "speed_min": 0.2,
        "speed_max": 0.9,
        "gravity": 7,
        "drag": 0.4,
        "size": 0.022,
        "stretch": 2,
        "heat_from": 0.46,
        "heat_to": 0.4,
        "life": 1.2
      },
      {
        "type": "sparks",
        "start": 0.8,
        "textures": [
          "lib_shape_droplet"
        ],
        "cells": [
          4,
          4
        ],
        "orient": 1,
        "count": 34,
        "origin": [
          0,
          0,
          0
        ],
        "origin_radius": 0.12,
        "direction": [
          0.6,
          0.3,
          0
        ],
        "cone_deg": 70,
        "speed_min": 0.8,
        "speed_max": 2.6,
        "gravity": 11,
        "drag": 0.5,
        "bounce": 0.15,
        "friction": 0.6,
        "life_min": 0.4,
        "size": 0.06,
        "size_jitter": 0.4,
        "stretch": 1.6,
        "delay_jitter": 0.9,
        "heat_min": 0.4,
        "heat_max": 0.52,
        "shrink": 0.3,
        "life": 1.4,
        "anchor": "hand_r"
      },
      {
        "type": "sparks",
        "start": 0.82,
        "textures": [
          "lib_shape_droplet"
        ],
        "cells": [
          4,
          4
        ],
        "orient": 1,
        "count": 22,
        "origin": [
          0,
          0,
          0
        ],
        "origin_radius": 0.08,
        "direction": [
          0,
          1,
          0
        ],
        "cone_deg": 85,
        "speed_min": 1.5,
        "speed_max": 3.6,
        "gravity": 12,
        "drag": 0.6,
        "life_min": 0.35,
        "size": 0.07,
        "size_jitter": 0.4,
        "stretch": 1.4,
        "heat_min": 0.4,
        "heat_max": 0.52,
        "shrink": 0.3,
        "life": 0.8,
        "anchor": "hand_r"
      },
      {
        "type": "sprite",
        "start": 0.8,
        "textures": [
          "lib_sim_smoke_puff"
        ],
        "grid": [
          8,
          8
        ],
        "frames": 64,
        "count": 3,
        "offset": [
          0,
          0,
          0
        ],
        "spread": 0.15,
        "size_from": 0.35,
        "size_to": 0.9,
        "fade_out": 0.5,
        "fb_rate": 0,
        "motion": 1,
        "ramp_lo": 0.36,
        "ramp_hi": 0.44,
        "opacity": 0.4,
        "life": 0.9,
        "anchor": "hand_r"
      },
      {
        "type": "sparks",
        "start": 0.5,
        "textures": [
          "lib_shape_droplet"
        ],
        "cells": [
          4,
          4
        ],
        "orient": 1,
        "count": 26,
        "origin": [
          0,
          0,
          0
        ],
        "origin_radius": 0.15,
        "direction": [
          -1,
          0.5,
          0.3
        ],
        "cone_deg": 55,
        "speed_min": 1.5,
        "speed_max": 4,
        "gravity": 12,
        "drag": 0.6,
        "bounce": 0.2,
        "friction": 0.5,
        "life_min": 0.4,
        "size": 0.07,
        "size_jitter": 0.4,
        "stretch": 1.5,
        "heat_min": 0.4,
        "heat_max": 0.52,
        "shrink": 0.3,
        "life": 0.9,
        "anchor": "target:chest"
      },
      {
        "type": "ground_mark",
        "start": 0.55,
        "mark": "blood_pool",
        "size": 1.2,
        "grow": 0.5,
        "fade_out": 0.5,
        "life": 2,
        "ramp_lo": 0.38,
        "ramp_hi": 0.46,
        "anchor": "target:ground"
      },
      {
        "type": "sparks",
        "start": 0.9,
        "textures": [
          "lib_shape_splat"
        ],
        "cells": [
          4,
          4
        ],
        "orient": 1,
        "count": 5,
        "origin": [
          0.25,
          0.03,
          0
        ],
        "origin_radius": 0.4,
        "direction": [
          0,
          1,
          0
        ],
        "cone_deg": 5,
        "speed_min": 0,
        "speed_max": 0.05,
        "gravity": 0,
        "drag": 4,
        "life_min": 1.2,
        "size": 0.22,
        "size_jitter": 0.4,
        "delay_jitter": 0.5,
        "heat_min": 0.4,
        "heat_max": 0.52,
        "shrink": 0.1,
        "life": 1.5,
        "anchor": "ground"
      },
      {
        "type": "light",
        "start": 0.8,
        "offset": [
          0,
          0,
          0
        ],
        "energy": 2.2,
        "light_range": 2.5,
        "color_at": 0.5,
        "pop": 0.05,
        "hold": 0.6,
        "decay": 0.4,
        "life": 1.1,
        "anchor": "hand_r"
      },
      {
        "type": "light",
        "start": 0.5,
        "offset": [
          0,
          0.9,
          0.3
        ],
        "energy": 1.2,
        "light_range": 3,
        "color_at": 0.5,
        "pop": 0.02,
        "hold": 0.5,
        "decay": 0.5,
        "life": 1.4,
        "anchor": "target:ground"
      },
      {
        "type": "shake",
        "start": 0.5,
        "amplitude": 0.04,
        "frequency": 22,
        "life": 0.25
      }
    ],
    "motions": {
      "target": [
        {
          "end": 0.8,
          "back": 0.5,
          "tilt": -14,
          "type": "lift",
          "start": 0.5,
          "height": 0.15
        },
        {
          "end": 1.6,
          "type": "shake",
          "start": 0.5,
          "amount": 0.025
        }
      ]
    },
    "animations": {
      "performer": "cast",
      "target": "hit_heavy"
    }
  },
  {
    "name": "fire_column",
    "title": "A solid fire column",
    "what": "a solid column of holy fire erupts from a scorched ring under the target, reads as one body from the side, burns gold and white and rolls off into dark smoke at its top",
    "how": "two nested additive cylinders (an outer gold one 0.8 m across, an inner white-hot core) that stretch up from the ground with scrolling streaks and distortion, flame tongues licking up their surface (material flame: fire noise panning up that cuts them into tongues, hot at their roots) and an erode that eats them at the end, a few fire-body flipbook puffs inside the column, a fire sprite at the base, fast rising streaks inside the column and a white-hot core disc on the ground under it (the high iso camera looks down into the open cylinders: the disc and the streaks are what make it a pillar from above, not a ring of flames), embers, dark smoke at the top, heat haze and a scorch that cools to char; the holy palette is gold under the semi-real tonemap",
    "blocks": [
      "layer:mesh",
      "layer:smoke",
      "layer:spark_field",
      "layer:ground_mark",
      "motion:lift"
    ],
    "role": "area",
    "palette": "holy",
    "length": 2.6,
    "impact": 0.4,
    "layers": [
      {
        "type": "ground_mark",
        "start": 0.25,
        "mark": "burn",
        "charred": 0.7,
        "size": 1.8,
        "grow": 0.4,
        "fade_out": 0.9,
        "cool_time": 1.4,
        "erode": 0.4,
        "glow": 1.1,
        "life": 2.4,
        "anchor": "target:ground"
      },
      {
        "type": "sprite",
        "start": 0.2,
        "textures": [
          "lib_sim_fire_body"
        ],
        "mode": 1,
        "grid": [
          8,
          8
        ],
        "frames": 64,
        "offset": [
          0,
          0.04,
          0
        ],
        "size_from": 0.8,
        "size_to": 2.4,
        "size_ease": 3,
        "fade_in": 0.1,
        "fade_out": 0.4,
        "fb_rate": 0,
        "motion": 1,
        "ramp_lo": 0.3,
        "ramp_hi": 0.95,
        "opacity": 0.8,
        "life": 1.4,
        "anchor": "target:ground"
      },
      {
        "type": "mesh",
        "start": 0.4,
        "shape": "cylinder",
        "segments": 32,
        "rings": 16,
        "top": 0.6,
        "size": [
          0.8,
          2.9,
          0.8
        ],
        "offset": [
          0,
          0,
          0
        ],
        "stretch_from": [
          0.6,
          0.08,
          0.6
        ],
        "stretch_to": [
          1,
          1,
          1
        ],
        "stretch_ease": 4,
        "additive": true,
        "ramp_lo": 0.42,
        "ramp_hi": 0.9,
        "opacity": 0.8,
        "intensity": 1.2,
        "material": {
          "base": {
            "tex": "lib_noise_streaks",
            "scale": [
              2,
              0.7
            ],
            "rotate": 1.5708,
            "scroll": [
              0,
              -1.3
            ]
          },
          "distort": {
            "tex": "noise_fbm",
            "amount": 0.09,
            "scale": [
              1.5,
              1
            ],
            "scroll": [
              0,
              -0.9
            ]
          },
          "erode": {
            "tex": "noise_fbm",
            "amount": 0.12,
            "by_v": 0,
            "edge": 0.06,
            "scale": [
              1.5,
              0.8
            ],
            "scroll": [
              0,
              -1.2
            ],
            "glow": 1.4
          },
          "fresnel": {
            "amount": 0.75,
            "invert": true,
            "power": 1.3
          },
          "edges": {
            "v0": 0.12,
            "v1": 0.4
          },
          "keys": {
            "erode.amount": [
              [
                0,
                0.15
              ],
              [
                0.55,
                0.15
              ],
              [
                1,
                0.95,
                0.6
              ]
            ]
          },
          "flame": {
            "amount": 1,
            "tongues": 8,
            "stretch": 1.8,
            "speed": 1.6,
            "height": 0.9,
            "soft": 0.1,
            "glow": 0.4
          }
        },
        "fade_in": 0.03,
        "fade_out": 0.25,
        "life": 1.7,
        "anchor": "target:ground"
      },
      {
        "type": "mesh",
        "start": 0.4,
        "shape": "cylinder",
        "segments": 32,
        "rings": 16,
        "top": 0.5,
        "size": [
          0.42,
          2.6,
          0.42
        ],
        "offset": [
          0,
          0,
          0
        ],
        "stretch_from": [
          0.6,
          0.08,
          0.6
        ],
        "stretch_to": [
          1,
          1,
          1
        ],
        "stretch_ease": 4,
        "additive": true,
        "ramp_lo": 0.75,
        "ramp_hi": 1,
        "opacity": 0.9,
        "intensity": 1.5,
        "material": {
          "base": {
            "tex": "lib_noise_streaks",
            "scale": [
              2,
              0.7
            ],
            "rotate": 1.5708,
            "scroll": [
              0,
              -2.1
            ]
          },
          "distort": {
            "tex": "noise_fbm",
            "amount": 0.09,
            "scale": [
              1.5,
              1
            ],
            "scroll": [
              0,
              -0.9
            ]
          },
          "erode": {
            "tex": "noise_fbm",
            "amount": 0.12,
            "by_v": 0,
            "edge": 0.06,
            "scale": [
              1.5,
              0.8
            ],
            "scroll": [
              0,
              -1.2
            ],
            "glow": 1.4
          },
          "fresnel": {
            "amount": 0.85,
            "invert": true,
            "power": 1.3
          },
          "edges": {
            "v0": 0.12,
            "v1": 0.4
          },
          "keys": {
            "erode.amount": [
              [
                0,
                0.15
              ],
              [
                0.55,
                0.15
              ],
              [
                1,
                0.95,
                0.6
              ]
            ]
          },
          "flame": {
            "amount": 1,
            "tongues": 5,
            "stretch": 1.8,
            "speed": 2.2,
            "height": 0.95,
            "soft": 0.1,
            "glow": 0.4
          }
        },
        "fade_in": 0.03,
        "fade_out": 0.25,
        "life": 1.7,
        "anchor": "target:ground"
      },
      {
        "type": "smoke",
        "start": 0.42,
        "texture": "lib_sim_fire_body",
        "grid": [
          8,
          8
        ],
        "frames": 64,
        "count": 12,
        "emit": "column",
        "offset": [
          0,
          0.1,
          0
        ],
        "radius": 0.45,
        "height": 2,
        "emit_time": 0.9,
        "direction": [
          0,
          1,
          0
        ],
        "spread": 12,
        "speed_min": 0.8,
        "speed_max": 1.8,
        "drag": 0.8,
        "rise": 0.8,
        "puff_life": 0.6,
        "life_jitter": 0.3,
        "size_from": 0.6,
        "size_to": 1,
        "fade_in": 0.05,
        "fade_out": 0.4,
        "color_at": 0.55,
        "smoke_sat": 0.8,
        "motion": 1,
        "sheet_glow": 1.2,
        "glow_hi": 0.95,
        "upright": true,
        "life": 1.4,
        "anchor": "target:ground",
        "opacity": 0.7
      },
      {
        "type": "smoke",
        "start": 0.4,
        "texture": "lib_lit_fire_burst",
        "count": 2,
        "emit": "ring",
        "offset": [
          0,
          0.2,
          0
        ],
        "radius": 0.5,
        "speed_min": 0.4,
        "speed_max": 1.2,
        "outward": 0.6,
        "drag": 2,
        "rise": 0.4,
        "puff_life": 0.7,
        "size_from": 0.9,
        "size_to": 1.5,
        "color_at": 0.3,
        "smoke_sat": 0.7,
        "motion": 1,
        "six_way": 1,
        "sheet_glow": 1.1,
        "glow_hi": 0.95,
        "life": 0.8,
        "anchor": "target:ground",
        "opacity": 0.55,
        "fire": 1
      },
      {
        "type": "spark_field",
        "start": 0.4,
        "count": 300,
        "emit": "volume",
        "offset": [
          0,
          0.1,
          0
        ],
        "direction": [
          0,
          1,
          0
        ],
        "extents": [
          0.35,
          0.05,
          0.35
        ],
        "emit_time": 1.2,
        "spread": 4,
        "speed_min": 5,
        "speed_max": 10,
        "gravity": -1,
        "drag": 0.2,
        "size": 0.03,
        "stretch": 14,
        "heat_from": 1,
        "heat_to": 0.85,
        "life": 1.5,
        "anchor": "target:ground"
      },
      {
        "type": "sprite",
        "start": 0.4,
        "textures": [
          "glow"
        ],
        "mode": 1,
        "offset": [
          0,
          0.05,
          0
        ],
        "size_from": 0.6,
        "size_to": 1.3,
        "size_ease": 4,
        "fade_in": 0.05,
        "fade_out": 0.4,
        "additive": true,
        "ramp_lo": 0.75,
        "ramp_hi": 1,
        "intensity": 1.8,
        "life": 1.6,
        "anchor": "target:ground"
      },
      {
        "type": "embers",
        "start": 0.5,
        "count": 60,
        "offset": [
          0,
          0.6,
          0
        ],
        "radius": 0.6,
        "life": 2,
        "anchor": "target:ground"
      },
      {
        "type": "smoke",
        "start": 0.75,
        "texture": "lib_lit_smoke_column",
        "count": 5,
        "emit": "column",
        "offset": [
          0,
          2,
          0
        ],
        "radius": 0.4,
        "height": 0.8,
        "speed_min": 0.3,
        "speed_max": 0.8,
        "rise": 0.7,
        "puff_life": 1.4,
        "size_from": 0.9,
        "size_to": 2,
        "fade_out": 0.9,
        "color_at": 0.04,
        "smoke_sat": 0.1,
        "motion": 1,
        "six_way": 1,
        "life": 1.8,
        "opacity": 0.75,
        "anchor": "target:ground"
      },
      {
        "type": "distort",
        "start": 0.4,
        "shape": "heat",
        "offset": [
          0,
          1.4,
          0
        ],
        "size": 1.6,
        "height": 3,
        "strength": 0.35,
        "life": 1.6,
        "anchor": "target:ground"
      },
      {
        "type": "flare",
        "start": 0.4,
        "offset": [
          0,
          0.4,
          0
        ],
        "size": 1,
        "streak": 2,
        "pop": 0.02,
        "decay": 0.08,
        "life": 0.14,
        "intensity": 1.4,
        "anchor": "target:ground"
      },
      {
        "type": "light",
        "start": 0.4,
        "offset": [
          0,
          1.2,
          0.3
        ],
        "energy": 1.6,
        "light_range": 3.2,
        "color_at": 0.8,
        "pop": 0.03,
        "hold": 0.8,
        "decay": 0.6,
        "flicker": 0.3,
        "life": 1.7,
        "anchor": "target:ground"
      },
      {
        "type": "hitflash",
        "start": 0.4,
        "strength": 0.25,
        "life": 0.1
      },
      {
        "type": "shake",
        "start": 0.4,
        "amplitude": 0.1,
        "frequency": 24,
        "life": 0.35
      }
    ],
    "motions": {
      "target": [
        {
          "end": 0.9,
          "back": 0.35,
          "type": "lift",
          "start": 0.4,
          "height": 0.45
        }
      ]
    },
    "animations": {
      "performer": "cast",
      "target": "hit_heavy"
    }
  },
  {
    "name": "fiery_landing",
    "title": "A fiery landing that keeps burning",
    "what": "something burning lands on the target: a hard burst of fire, a molten mark with glowing cracks, and a pool of flames that keeps burning on the ground for a second and more before it gutters into dark smoke; it reads as fire, not dust, from the high isometric camera",
    "how": "a molten ground_mark, a short lib_lit_fire_burst at the impact (fire 0.4, sheet_glow 3.5), a pool of lib_lit_fire_loop flames born over a second on a disc round the landing (smoke emit disc, fire 1, sheet_glow 3.2, glow 0.42 to 0.9, upright, loop_cycles, depth_fade 0.05 so the flames are not faded into the floor from above), dark smoke columns over it, sparks, embers, hot rock chunks, heat haze, a flare and a low orange light that flickers while it burns (a strong yellow light washes the fire and the floor to cream)",
    "blocks": [
      "layer:ground_mark",
      "layer:smoke",
      "layer:spark_field",
      "layer:embers",
      "layer:debris",
      "layer:distort",
      "layer:light"
    ],
    "role": "hit",
    "palette": "fire",
    "length": 2.6,
    "impact": 0.4,
    "layers": [
      {
        "type": "ground_mark",
        "start": 0.4,
        "mark": "molten",
        "size": 2.6,
        "grow": 0.2,
        "fade_out": 0.5,
        "cool_time": 2,
        "life": 2.2,
        "anchor": "target:ground",
        "glow": 1.4
      },
      {
        "type": "smoke",
        "start": 0.4,
        "texture": "lib_lit_fire_burst",
        "count": 3,
        "emit": "point",
        "offset": [
          0,
          0.4,
          0
        ],
        "radius": 0.3,
        "speed_min": 0.2,
        "speed_max": 0.8,
        "outward": 0.6,
        "drag": 2,
        "rise": 0.6,
        "puff_life": 0.8,
        "size_from": 1,
        "size_to": 1.7,
        "color_at": 0.06,
        "smoke_sat": 0.4,
        "motion": 1,
        "six_way": 1,
        "sheet_glow": 3.5,
        "glow_lo": 0.45,
        "glow_hi": 0.92,
        "life": 0.9,
        "anchor": "target:ground",
        "fire": 0.4
      },
      {
        "type": "smoke",
        "start": 0.42,
        "texture": "lib_lit_fire_loop",
        "count": 12,
        "emit": "disc",
        "offset": [
          0,
          0,
          0
        ],
        "radius": 0.85,
        "emit_time": 0.9,
        "speed_min": 0,
        "speed_max": 0,
        "rise": 0,
        "puff_life": 1.3,
        "life_jitter": 0.3,
        "size_from": 0.9,
        "size_to": 1.25,
        "spin": 0,
        "fade_in": 0.12,
        "fade_out": 0.4,
        "color_at": 0.06,
        "smoke_sat": 0.5,
        "six_way": 1,
        "sheet_glow": 3.2,
        "glow_lo": 0.42,
        "glow_hi": 0.9,
        "loop_cycles": 1.6,
        "upright": true,
        "depth_fade": 0.05,
        "life": 2,
        "anchor": "target:ground",
        "fire": 1
      },
      {
        "type": "smoke",
        "start": 0.75,
        "texture": "lib_lit_smoke_column",
        "count": 3,
        "emit": "disc",
        "offset": [
          0,
          0.9,
          0
        ],
        "radius": 0.5,
        "emit_time": 0.6,
        "speed_min": 0,
        "speed_max": 0.2,
        "rise": 0.6,
        "puff_life": 1.4,
        "size_from": 1.2,
        "size_to": 2.2,
        "fade_in": 0.2,
        "fade_out": 0.6,
        "color_at": 0.03,
        "smoke_sat": 0.1,
        "six_way": 1,
        "loop_cycles": 1,
        "opacity": 0.6,
        "upright": true,
        "life": 1.8,
        "anchor": "target:ground"
      },
      {
        "type": "spark_field",
        "start": 0.4,
        "count": 400,
        "offset": [
          0,
          0.2,
          0
        ],
        "direction": [
          0,
          1,
          0
        ],
        "spread": 60,
        "speed_min": 3,
        "speed_max": 7,
        "gravity": 8,
        "drag": 1,
        "size": 0.016,
        "stretch": 5,
        "heat_from": 1,
        "heat_to": 0.4,
        "life": 1.1,
        "anchor": "target:ground"
      },
      {
        "type": "embers",
        "start": 0.5,
        "count": 50,
        "offset": [
          0,
          0.4,
          0
        ],
        "radius": 0.9,
        "life": 2,
        "anchor": "target:ground"
      },
      {
        "type": "debris",
        "start": 0.4,
        "id": "chunks",
        "chunk": "rock",
        "heat": 3,
        "heat_time": 1.2,
        "count": 8,
        "origin": [
          0,
          0.2,
          0
        ],
        "speed_min": 2.5,
        "speed_max": 5,
        "cone_deg": 45,
        "gravity": 14,
        "bounce": 0.3,
        "size": 0.16,
        "size_jitter": 0.4,
        "tumble": 8,
        "color_at": 0.1,
        "life": 1.8,
        "anchor": "target:ground"
      },
      {
        "type": "distort",
        "start": 0.45,
        "shape": "heat",
        "offset": [
          0,
          0.8,
          0
        ],
        "size": 1.6,
        "height": 1.8,
        "strength": 0.3,
        "life": 1.8,
        "anchor": "target:ground"
      },
      {
        "type": "light",
        "start": 0.4,
        "offset": [
          0,
          0.7,
          0.3
        ],
        "energy": 1.4,
        "light_range": 3,
        "color_at": 0.55,
        "pop": 0.02,
        "hold": 0.9,
        "decay": 0.6,
        "flicker": 0.35,
        "life": 2,
        "anchor": "target:ground"
      },
      {
        "type": "flare",
        "start": 0.4,
        "offset": [
          0,
          0.4,
          0
        ],
        "size": 1.3,
        "streak": 2,
        "pop": 0.02,
        "decay": 0.08,
        "life": 0.14,
        "intensity": 1.4,
        "anchor": "target:ground"
      },
      {
        "type": "shake",
        "start": 0.4,
        "amplitude": 0.12,
        "frequency": 24,
        "life": 0.3
      }
    ],
    "animations": {
      "performer": "cast",
      "target": "hit_heavy"
    }
  },
  {
    "name": "lava_fissure",
    "title": "A lava fissure that burns along its line",
    "what": "the ground cracks open in a line from the caster to the target, molten light runs along the crack, a wall of flames burns along it from end to end while molten gobs spew up and fall back, and it ends in a fiery burst at the target",
    "how": "a thin glowing crack (a ribbon sweep face up along a line, grown in, eroded at the end), molten ground_marks along the line, lib_lit_fire_loop flames emitted along the line (smoke emit line from offset to offset + line, born over 0.45 s so the fire runs to the target, fire 1, depth_fade 0.05), a spark_field spewing up along the same line, glowing droplet gobs (sparks lib_shape_droplet, heat 0.75 to 0.95, additive) that fall back, dark smoke along the line, a fire burst and hot rocks at the target, heat haze and a flickering orange light",
    "blocks": [
      "layer:sweep",
      "curve:line",
      "mod:grow",
      "layer:ground_mark",
      "layer:smoke",
      "layer:spark_field",
      "layer:sparks",
      "layer:debris",
      "layer:light"
    ],
    "role": "area",
    "palette": "fire",
    "length": 2.6,
    "impact": 0.55,
    "layers": [
      {
        "type": "ground_mark",
        "start": 0.3,
        "mark": "molten",
        "offset": [
          -2,
          0,
          0
        ],
        "size": 1.4,
        "grow": 0.25,
        "fade_out": 0.5,
        "cool_time": 1.8,
        "glow": 1.4,
        "life": 2.3
      },
      {
        "type": "ground_mark",
        "start": 0.42,
        "mark": "molten",
        "offset": [
          -1,
          0,
          0
        ],
        "size": 1.5,
        "grow": 0.25,
        "fade_out": 0.5,
        "cool_time": 1.8,
        "glow": 1.4,
        "life": 2.2
      },
      {
        "type": "ground_mark",
        "start": 0.55,
        "mark": "molten",
        "offset": [
          0,
          0,
          0
        ],
        "size": 2,
        "grow": 0.25,
        "fade_out": 0.5,
        "cool_time": 1.8,
        "glow": 1.4,
        "life": 2.1
      },
      {
        "type": "sweep",
        "start": 0.3,
        "id": "crack",
        "curves": [
          {
            "source": "line",
            "from": [
              -2.6,
              0.03,
              0
            ],
            "to": [
              0.2,
              0.03,
              0
            ],
            "mods": [
              {
                "type": "grow",
                "in": 0.18,
                "ease": 1.4
              },
              {
                "type": "wiggle",
                "amount": 0.12,
                "freq": 3,
                "speed": 0,
                "root": 0
              }
            ]
          }
        ],
        "profile": "ribbon",
        "face": "up",
        "width": 0.09,
        "tip": 0.05,
        "taper": 0.4,
        "segments": 64,
        "shading": "unshaded",
        "additive": true,
        "ramp_lo": 0.4,
        "ramp_hi": 0.85,
        "intensity": 1,
        "material": {
          "base": {
            "tex": "noise_fbm",
            "scale": [
              1,
              4
            ],
            "scroll": [
              0,
              -0.6
            ],
            "r_alpha": 0
          },
          "erode": {
            "amount": 0.2,
            "edge": 0.08,
            "scale": [
              1,
              3
            ],
            "glow": 1.4
          },
          "keys": {
            "erode.amount": [
              [
                0,
                0.15
              ],
              [
                0.6,
                0.2
              ],
              [
                1,
                0.9
              ]
            ]
          }
        },
        "fade_out": 0.35,
        "life": 2.2
      },
      {
        "type": "smoke",
        "start": 0.35,
        "texture": "lib_lit_fire_loop",
        "count": 14,
        "emit": "line",
        "offset": [
          -2.5,
          0,
          0
        ],
        "line": [
          2.6,
          0,
          0
        ],
        "radius": 0.18,
        "emit_time": 0.45,
        "speed_min": 0,
        "speed_max": 0,
        "rise": 0,
        "puff_life": 1.3,
        "life_jitter": 0.3,
        "size_from": 0.8,
        "size_to": 1.2,
        "spin": 0,
        "fade_in": 0.1,
        "fade_out": 0.4,
        "color_at": 0.06,
        "smoke_sat": 0.5,
        "six_way": 1,
        "sheet_glow": 3.2,
        "glow_lo": 0.42,
        "glow_hi": 0.9,
        "fire": 1,
        "loop_cycles": 1.6,
        "upright": true,
        "depth_fade": 0.05,
        "life": 1.9
      },
      {
        "type": "smoke",
        "start": 0.55,
        "texture": "lib_lit_fire_burst",
        "count": 2,
        "emit": "point",
        "offset": [
          0,
          0.4,
          0
        ],
        "radius": 0.3,
        "speed_min": 0.2,
        "speed_max": 0.8,
        "outward": 0.6,
        "drag": 2,
        "rise": 0.6,
        "puff_life": 0.8,
        "size_from": 1,
        "size_to": 1.7,
        "color_at": 0.06,
        "smoke_sat": 0.4,
        "motion": 1,
        "six_way": 1,
        "sheet_glow": 3.5,
        "glow_lo": 0.45,
        "glow_hi": 0.92,
        "fire": 0.8,
        "life": 0.9
      },
      {
        "type": "spark_field",
        "start": 0.35,
        "count": 500,
        "emit": "path",
        "emit_curve": {
          "source": "line",
          "from": [
            -2.5,
            0.05,
            0
          ],
          "to": [
            0,
            0.05,
            0
          ]
        },
        "emit_time": 0.6,
        "direction": [
          0,
          1,
          0
        ],
        "spread": 20,
        "speed_min": 2.5,
        "speed_max": 6,
        "gravity": 9,
        "drag": 0.3,
        "size": 0.02,
        "stretch": 4,
        "heat_from": 1,
        "heat_to": 0.45,
        "life": 1.4
      },
      {
        "type": "sparks",
        "start": 0.4,
        "textures": [
          "lib_shape_droplet"
        ],
        "cells": [
          4,
          4
        ],
        "orient": 1,
        "count": 36,
        "origin": [
          -1.2,
          0.05,
          0
        ],
        "origin_radius": 1.3,
        "direction": [
          0,
          1,
          0
        ],
        "cone_deg": 25,
        "speed_min": 2.5,
        "speed_max": 4.5,
        "gravity": 10,
        "drag": 0.3,
        "bounce": 0.1,
        "size": 0.1,
        "size_jitter": 0.4,
        "stretch": 1.5,
        "delay_jitter": 0.6,
        "heat_min": 0.75,
        "heat_max": 0.95,
        "shrink": 0.3,
        "life": 1.5,
        "additive": true,
        "intensity": 1.4
      },
      {
        "type": "smoke",
        "start": 0.7,
        "texture": "lib_lit_smoke_column",
        "count": 4,
        "emit": "line",
        "offset": [
          -2.2,
          0.8,
          0
        ],
        "line": [
          2.2,
          0,
          0
        ],
        "radius": 0.2,
        "emit_time": 0.5,
        "speed_min": 0,
        "speed_max": 0.2,
        "rise": 0.6,
        "puff_life": 1.4,
        "size_from": 1,
        "size_to": 1.9,
        "fade_in": 0.2,
        "fade_out": 0.6,
        "color_at": 0.03,
        "smoke_sat": 0.1,
        "six_way": 1,
        "loop_cycles": 1,
        "opacity": 0.55,
        "upright": true,
        "life": 1.6
      },
      {
        "type": "debris",
        "start": 0.55,
        "chunk": "rock",
        "heat": 3,
        "heat_time": 1.2,
        "count": 8,
        "origin": [
          0,
          0.2,
          0
        ],
        "speed_min": 2.5,
        "speed_max": 5,
        "cone_deg": 45,
        "gravity": 14,
        "bounce": 0.3,
        "size": 0.16,
        "size_jitter": 0.4,
        "tumble": 8,
        "color_at": 0.1,
        "life": 1.6
      },
      {
        "type": "embers",
        "start": 0.5,
        "count": 50,
        "offset": [
          -1.2,
          0.4,
          0
        ],
        "radius": 1.2,
        "life": 1.8
      },
      {
        "type": "distort",
        "start": 0.4,
        "shape": "heat",
        "offset": [
          -1.2,
          0.6,
          0
        ],
        "size": 2.4,
        "height": 1.4,
        "strength": 0.25,
        "life": 1.6
      },
      {
        "type": "light",
        "start": 0.35,
        "offset": [
          -1.2,
          0.6,
          0.3
        ],
        "energy": 1.4,
        "light_range": 3.5,
        "color_at": 0.55,
        "pop": 0.02,
        "hold": 0.9,
        "decay": 0.6,
        "flicker": 0.35,
        "life": 2
      },
      {
        "type": "shake",
        "start": 0.55,
        "amplitude": 0.1,
        "frequency": 24,
        "life": 0.3
      }
    ],
    "animations": {
      "performer": "cast",
      "target": "hit_heavy"
    }
  }
];

/** A recipe as a whole effect graph (a light, its layers and its stage), as rendered for docs/stress and the tests. */
export function recipeGraph(r: ShapeRecipe): FxGraph {
  const stage: Record<string, Record<string, unknown>> = {};
  for (const slot of ['performer', 'target'] as const) {
    const m = r.motions?.[slot];
    const a = r.animations?.[slot];
    if (m || a) stage[slot] = { ...(a ? { animation: a } : {}), ...(m ? { motions: m } : {}) };
  }
  return {
    format: 'fxgraph',
    version: '0.2',
    name: r.title,
    style_pack: 'realistic',
    role: r.role,
    palette: r.palette,
    length: r.length,
    impact: r.impact,
    ...(Object.keys(stage).length ? { stage } : {}),
    layers: [{ type: 'light', life: r.length }, ...r.layers],
  } as unknown as FxGraph;
}

/** A recipe's fragment as plan_parts hands it out: its role, timing, palette, layers and stage. */
export type RecipeFragment = Pick<ShapeRecipe, 'role' | 'length' | 'impact' | 'palette' | 'layers'> & {
  stage?: { animations?: ShapeRecipe['animations']; motions: NonNullable<ShapeRecipe['motions']> };
};

export const recipeNames = (): string[] => SHAPE_RECIPES.map((r) => r.name);

/**
 * The fragments of the named recipes, by name; unknown names are left out. The playbook lists every recipe in one line
 * and plan_parts carries the layers of the ones a brief needs, so the system prompt does not carry all of them on every
 * request (token cost).
 */
export function recipeFragments(names: Iterable<string>): Record<string, RecipeFragment> {
  const out: Record<string, RecipeFragment> = {};
  for (const n of names) {
    const r = SHAPE_RECIPES.find((x) => x.name === n);
    if (!r || out[n]) continue;
    out[n] = {
      role: r.role,
      length: r.length,
      impact: r.impact,
      palette: r.palette,
      layers: r.layers,
      ...(r.motions ? { stage: { ...(r.animations ? { animations: r.animations } : {}), motions: r.motions } } : {}),
    };
  }
  return out;
}

/**
 * The recipes for the playbook: each one's use and how it is built, in one line. The layers themselves come from
 * plan_parts (for the recipes it names, or any by name with its recipes input), never from the system prompt.
 */
export function shapeRecipesText(updateTool: string, planTool = 'plan_parts'): string {
  const intro = `Hard parts (tentacles, vines, chains, serpents, swarms that form shapes, goo, shells that shatter, funnels that carry the target) are built from general blocks, not special layers: curves (line, points, path, helix, orbit, spiral, wander, chain, strand) with mods (grow, retract, wiggle, noise, seek, wrap, pin, move, jitter, lash, travel) under a sweep (a profile swept along them) or an instances layer (a mesh repeated along them, assembling and dispersing); blobs for goo and liquid bodies; a deform list on mesh, sweep and instances (bend, twist, taper, wave, noise, squash, inflate, melt, shatter, follow a curve); and stage motions on the characters. ${planTool} names the blocks and the recipe for each part it knows, and gives the whole catalogue when a part is new. Before you say the engine cannot build a part, compose it from these blocks; "cannot" is for what no composition reads as (text, a character's own skin changing), and it is named in the note.

Each recipe below is a checked fragment (layers and stage motions). ${planTool} returns the fragments of the recipes it names under "recipes", and ${planTool} with recipes: [names] gives any of them by name: take the layers from there, never write a recipe from memory. Add its layers with ${updateTool} (shift their start to the effect's beats, scale sizes to the brief), set its motions with set_stage, and check it from at least two views. Points may be [x, y, z] in metres, an anchor name or {anchor, offset}.`;
  const items = SHAPE_RECIPES.map((r) => `- ${r.title} (${r.name}, role ${r.role}, ${r.length} s, palette ${r.palette}): ${r.what}. Built from ${r.how}.`);
  return [intro, ...items].join('\n');
}
