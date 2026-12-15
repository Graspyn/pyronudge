# The studio

The studio is where an effect is made. Open it from a project's **Effects** tab by clicking an effect.

![The studio](images/studio.png)

| Where | What |
|---|---|
| Middle | **The live preview.** The effect plays in a loop in the game engine itself, on a stage with a character when the effect needs one. Drag to orbit, scroll to zoom, double-click to reset the view. The line under it shows the time, the frame and the frame rate. |
| Left | **References.** The description of the effect and the pictures, videos and keyframes that show what you mean, each with a note. **Generate effect** lets the AI build the effect from them. |
| Under the preview | **Change it in words.** Type a change ("more sparks at the base, and let the pillar fade from the bottom up") and press **Apply**. |
| Bottom | **The timeline.** Every layer is a bar from when it starts to when it ends. Drag a bar to retime it; click it to select the layer. |
| Right | **Layers and the inspector.** The list of layers, and the settings of the selected one. |
| Top | **Exemplars** (start from a finished effect), the panel switches, **Save version**, **Versions** and **Export**. |

## Start an effect

- **Generate effect** (left): the AI reads the description and the references and builds the effect. You see what it
  is doing while it works, and the result is saved as a new version.
- **Exemplars** (top): a finished effect of the kind you want, which you then change. The exemplars cover many kinds
  (projectiles, slashes, impacts, auras, buffs, area effects, environment) in several looks.

## Change an effect

- **In words**: the box under the preview. Every change is saved as a new version.
- **By hand**: select a layer in the list or the timeline, and change its settings on the right. Number fields step
  with the arrow keys (hold Shift for bigger steps), `Enter` applies, `Esc` puts the old value back.
- **Several layers**: Shift-click selects a range, Ctrl-click (⌘-click on a Mac) adds one. `Del` deletes the selected
  layers.
- **With feedback**: select a layer and open "Feedback on this layer" under its settings (or "Leave feedback" in the
  row's menu), then pick chips such as "Too small" or "Wrong colour" and add a sentence if you like. "Whole effect"
  above the AI box does the same for the effect. `Ctrl+Z` takes feedback back like any edit. "Send feedback" (or "Fix
  with AI") sends all of it to your AI as one request aimed at those layers; "Great" alone just notes that you like it.

## Undo, versions and nothing lost

- **Undo** (`Ctrl+Z`) and **Redo** (`Ctrl+Shift+Z` or `Ctrl+Y`) work for every edit in the studio, also after an AI
  change.
- **Save version** (`Ctrl+S`) keeps the effect as it is now, with a short note. Versions are never overwritten.
- **Versions** lists them, newest first. Open an older one to look at it (a bar says "read-only"), then **Restore as
  new version** to continue from it, or **Back to editing**.
- A dot next to the effect's name means changes that are not saved as a version yet. When you leave the studio with
  unsaved changes, it asks first.
- Deleting an effect or archiving a project shows **Undo** for a few seconds. Deleting files from the library asks
  first, because that cannot be undone.

## Panels and view

`1`, `2` and `3` show or hide the left panel, the inspector and the timeline; `F` keeps only the preview. The camera
keys: `0` resets the camera, `.` frames the whole effect, `Shift+1` game view, `Shift+3` side view, `7` top view. The
panel sizes and what is shown are remembered.

All keys: [Keyboard shortcuts](shortcuts.md), or `?` in the app.

## The library

A project's **Library** tab holds the references you uploaded or generated (pictures and videos). Drop files onto it or
use **Upload**; the same file twice is kept once. What the AI made for an effect (textures, flipbooks, sounds) is
listed in the studio under **Made for this effect**.
