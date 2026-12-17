import { CHARACTER_LIMITS, REFUSED_EXTENSIONS } from '@fx/shared';
import css from './Characters.module.css';

// What a character file must be and how its bones are found (app/shared/src/character.ts: checkGlb, mapBones). The
// numbers and the refused extensions come from the same constants the upload check uses, so the help cannot drift.

/** Compression the server unpacks on upload (app/api/src/glb-decompress.ts) before the check, so it is not refused. */
export const UNPACKED_ON_UPLOAD = new Set(['KHR_draco_mesh_compression', 'EXT_meshopt_compression']);

const n = (v: number) => v.toLocaleString('en').replace(/,/g, ' ');
const list = (items: string[]) => (items.length < 2 ? items.join('') : `${items.slice(0, -1).join(', ')} or ${items.at(-1)}`);

/** A folded "which files work" guide for character (rigged mesh) uploads. */
export function CharacterFileHelp({ open = false }: { open?: boolean }) {
  const L = CHARACTER_LIMITS;
  const refused = [...REFUSED_EXTENSIONS]
    .filter(([ext]) => !UNPACKED_ON_UPLOAD.has(ext))
    .map(([, w]) => w)
    .map((w) => w.charAt(0).toLowerCase() + w.slice(1));
  return (
    <details className={css.help} open={open} data-testid="character-help">
      <summary>Which files work, and how to name the bones</summary>
      <dl>
        <div>
          <dt>File</dt>
          <dd>
            One <span className="mono">.glb</span> file (glTF 2.0 binary) with the mesh, the rig, the textures and the
            animations inside, or an <span className="mono">.fbx</span> file (for example from Mixamo, with skin), which
            is converted to .glb on upload. <span className="mono">.gltf</span>, <span className="mono">.obj</span> and{' '}
            <span className="mono">.blend</span> are not read: in Blender use File › Export › glTF 2.0, format glTF Binary
            (.glb). Click Add character or drop the file on the page.
          </dd>
        </div>
        {refused.length > 0 && (
          <div>
            <dt>Not supported</dt>
            <dd>{list(refused)}: the player cannot read it. Draco and meshopt mesh compression and WebP or AVIF textures are fine: they are unpacked on upload.</dd>
          </div>
        )}
        <div>
          <dt>Limits</dt>
          <dd>
            Up to {L.bytes / (1024 * 1024)} MB, {n(L.triangles)} triangles, {L.bones} bones, {L.animations} animations and{' '}
            {L.materials} materials. Textures as PNG or JPEG; a larger file has its textures made smaller (at most 2048 px)
            to fit. Sizes in metres (a person is about 1.8 tall).
          </dd>
        </div>
        <div>
          <dt>Rig</dt>
          <dd>
            A skinned mesh with an armature. Without one the model still works, but stands still and the effect anchors
            come from its outline.
          </dd>
        </div>
        <div>
          <dt>Bone names</dt>
          <dd>
            Found automatically, no renaming needed in most cases: a VRM humanoid map, Rigify deform bones (
            <span className="mono">DEF-spine</span>, <span className="mono">DEF-hand.L</span>), or names with the words{' '}
            <span className="mono">hips</span>/<span className="mono">pelvis</span>, <span className="mono">chest</span>/
            <span className="mono">spine</span>, <span className="mono">head</span>, <span className="mono">hand</span>/
            <span className="mono">wrist</span> and <span className="mono">foot</span>/<span className="mono">ankle</span>,
            with the side as <span className="mono">left</span>/<span className="mono">right</span> or{' '}
            <span className="mono">L</span>/<span className="mono">R</span>. So <span className="mono">LeftHand</span>,{' '}
            <span className="mono">mixamorig:LeftHand</span>, <span className="mono">hand.L</span> and{' '}
            <span className="mono">hand_l</span> all work. When a bone is not found, the upload says so and you pick it in
            the Library.
          </dd>
        </div>
        <div>
          <dt>Weapon</dt>
          <dd>
            Optional: a bone or empty under the hand named with <span className="mono">weapon</span>,{' '}
            <span className="mono">sword</span>, <span className="mono">blade</span> or <span className="mono">prop</span> is
            the grip; one with <span className="mono">tip</span> is the tip. Without them the weapon sits at the right hand.
          </dd>
        </div>
        <div>
          <dt>Animations</dt>
          <dd>
            Each animation (Blender action) becomes a move with its name. Names with <span className="mono">idle</span>,{' '}
            <span className="mono">walk</span>, <span className="mono">run</span>, <span className="mono">loop</span> or{' '}
            <span className="mono">breath</span> loop. Hit times (contact, release, …) come from an{' '}
            <span className="mono">events</span> property on the animation, such as{' '}
            <span className="mono">{'{"contact": 0.4}'}</span> in seconds, or you set them in the Library.
          </dd>
        </div>
      </dl>
    </details>
  );
}
