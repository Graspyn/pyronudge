# Export

**Export** (top right in the studio, or **Export…** in an effect's menu in the project) downloads the effect. It
exports the latest saved version; save first (`Ctrl+S`) if you want your latest changes in it.

![The export dialog](images/export.png)

There are three kinds:

## Godot package (.zip)

A folder to drop into a Godot 4 project. It holds:

| Path | What |
|---|---|
| `fx_effects/<name>/<name>.tscn` | A scene with the effect. Instance it anywhere. |
| `fx_effects/<name>/<name>.fx.json` | The effect itself. |
| `fx_effects/<name>/assets/`, `sounds/` | The textures, flipbooks, meshes and sounds made for this effect. |
| `fx_effects/fx_effect.gd` | The node that plays effects. |
| `fx_effects/README.txt` | These steps, short. |
| `fx/`, `tex/`, `meshes/`, `characters/` | The effect runtime (about 110 MB), with **Include the runtime** ticked. A game needs it once: tick it for the first effect you export into a game project, and leave it off for the next ones. |

To use it:

1. For the first effect in a game, tick **Include the runtime** before you download.
2. Unpack the zip into the root of your Godot project (where `project.godot` is) and let Godot import the files.
3. Open `fx_effects/<name>/<name>.tscn`, or instance it in your scene.
4. It plays on start. In code:

```gdscript
var fx = preload("res://fx_effects/fireball/fireball.tscn").instantiate()
add_child(fx)
fx.global_position = hit_point
fx.play()            # again from the start
await fx.finished    # emitted when it ends (not when it loops)
fx.queue_free()
```

The node's settings in the inspector: **Autoplay**, **Loop**, and the render layers the effect draws on. In an export
of your game, include the effect files: the README lists the filter to put under *Export → Resources → Filters to
export non-resource files*.

## Web player (.zip)

A page that plays the effect in a browser, for a portfolio, a review or a game made for the web. Unpack it and put the
folder on any web server, then open `index.html`. Embed it in another page with:

```html
<iframe src="fireball/index.html" width="640" height="360" style="border:0"></iframe>
```

The page needs to come from a web server: opened straight from the disk (`file://`), browsers refuse to load the
player. To try it on your computer, run `npx serve` in the unpacked folder. This export needs the player build on your
machine; if it is missing, the dialog says to run `npm run setup`.

## Effect graph (.fx.json)

The effect as one file. Import it into another PyroNudge project (**Import effect graph** in the project), keep it in
version control, or read it with your own tools. Textures and sounds the AI made are referenced by name, not included:
use the Godot package to take them along.
