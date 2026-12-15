// The Godot build this repository needs, with pinned checksums, and the downloads npm run setup does with them.
// Checksums: SHA-512 from the release's SHA512-SUMS.txt (godotengine/godot-builds, 4.7.2-stable); the two Web templates
// are checked by SHA-256 of the files inside the template archive, because setup reads only those two out of it.
// To move to a new Godot version, update every value below together: the SHA-512 values from the new release's
// SHA512-SUMS.txt, the Web template values with sha256sum of templates/web_nothreads_*.zip inside its .tpz.

import { createHash } from 'node:crypto';
import { chmodSync, createWriteStream, existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { Readable, Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { extractEntry, extractEntryUrl, listZip, listZipUrl } from './zip.mjs';

export const GODOT_TAG = '4.7.2-stable';
/** The folder name Godot gives this version's export templates. */
export const GODOT_TEMPLATE_VERSION = '4.7.2.stable';
const BASE = `https://github.com/godotengine/godot-builds/releases/download/${GODOT_TAG}`;

/** Per platform and CPU: the release file, its SHA-512 and the program inside it. */
export const GODOT_BUILDS = {
  'linux-x64': {
    file: `Godot_v${GODOT_TAG}_linux.x86_64.zip`,
    sha512: '9aa00f7a605200940bce3027a567b782f49bd8e940dd06ae9e987bd65aee1b1467edd56ed84fcdcbdd44354bf613bdbb4e5d2913e925850368e150c59ed54c65',
    program: `Godot_v${GODOT_TAG}_linux.x86_64`,
  },
  'linux-arm64': {
    file: `Godot_v${GODOT_TAG}_linux.arm64.zip`,
    sha512: 'dd59918da086bd49bde2f5450b5e567ff8650cbde9abbd7b8f4ca1197ff8c609baa38834666d032deafb47099078d7822279e2a0e06e5665745468f26533e7e2',
    program: `Godot_v${GODOT_TAG}_linux.arm64`,
  },
  darwin: {
    file: `Godot_v${GODOT_TAG}_macos.universal.zip`,
    sha512: '38aa16e5bba2083941fc5b3e54be0089bd4cc35e32415f5b9fd9a8a6a7b9818255d44532ea8ef94b5aef56c4b407c2d634fa4f657e4ebe681ebbf59b7bac69ca',
    program: 'Godot.app/Contents/MacOS/Godot',
  },
  'win32-x64': {
    file: `Godot_v${GODOT_TAG}_win64.exe.zip`,
    sha512: '83decd58fdf67b9d657958a1ae6bf1929c20785315a81effe245874cdc57acb709bf868e00778a96984338c1b29dafdb453c6847747694621c6ecf5da2259993',
    // the console wrapper prints to the terminal and starts the main program next to it
    program: `Godot_v${GODOT_TAG}_win64_console.exe`,
  },
  'win32-arm64': {
    file: `Godot_v${GODOT_TAG}_windows_arm64.exe.zip`,
    sha512: '683f8dd9fb087db79dfbbc52d5b2209df98218a4fef0d10d8478ec2230ae8db6032a36929677479b9f9c5a6aa0c51ee359d7e57eb5abbcb6cef4998526dec5a6',
    program: `Godot_v${GODOT_TAG}_windows_arm64_console.exe`,
  },
};

export const TEMPLATES = {
  file: `Godot_v${GODOT_TAG}_export_templates.tpz`,
  sha512: 'ca4d71c4d7b81dfc15d1a98baa07534aa95b03fdda78a0075b06672e1648d2e5f40980c9adc28d23e1b92e732ee7bf3461997aa804af74ec2fcd7a93ccb84079',
  /** The Web templates export uses (no threads: works without cross-origin isolation), by SHA-256. */
  web: {
    'web_nothreads_release.zip': 'd3ee2f08cef0cf3cf6678a6355a92a8db48ccdd35cbd2e8bfd5f0e8a0b4032a0',
    'web_nothreads_debug.zip': '08962aefef811b603541d7951ac67ef00413aad2d978855183c28adee98f626a',
  },
};

/** Key of GODOT_BUILDS for a platform and CPU, or null when there is no official build. */
export function buildKey(platform = process.platform, arch = process.arch) {
  if (platform === 'darwin') return 'darwin';
  const key = `${platform}-${arch}`;
  return GODOT_BUILDS[key] ? key : null;
}

/** Where setup puts its own Godot: <root>/.tools/godot/<tag>/. */
export const localGodotDir = (root) => path.join(root, '.tools', 'godot', GODOT_TAG);

/** The program of the Godot setup downloaded, for this platform (it may not exist yet). */
export function localGodotProgram(root, platform = process.platform, arch = process.arch) {
  const key = buildKey(platform, arch);
  return key ? path.join(localGodotDir(root), ...GODOT_BUILDS[key].program.split('/')) : null;
}

/** A stream step that hashes what passes through it. */
function hasher(algo) {
  const h = createHash(algo);
  const t = new Transform({
    transform(chunk, _enc, cb) {
      h.update(chunk);
      cb(null, chunk);
    },
  });
  t.digest = () => h.digest('hex');
  return t;
}

/** Downloads a URL to a file and checks its hash; the file is removed when the hash differs. */
export async function downloadVerified(url, dest, { algo = 'sha512', hash, onSize = () => {}, fetchFn = fetch } = {}) {
  const res = await fetchFn(url, { redirect: 'follow' });
  if (!res.ok || !res.body) throw new Error(`download failed (HTTP ${res.status}) from ${url}`);
  onSize(Number(res.headers.get('content-length') ?? 0));
  const h = hasher(algo);
  await pipeline(Readable.fromWeb(res.body), h, createWriteStream(dest));
  const got = h.digest();
  if (got !== hash) {
    rmSync(dest, { force: true });
    throw new Error(`checksum mismatch for ${path.basename(dest)}: expected ${algo} ${hash.slice(0, 16)}..., got ${got.slice(0, 16)}...`);
  }
}

const sha256File = (file) => createHash('sha256').update(readFileSync(file)).digest('hex');

/**
 * Downloads the official Godot build for this machine into <root>/.tools/godot/<tag>/ and checks its SHA-512.
 * Returns the path of the program. `say` prints progress.
 */
export async function installGodot({ root, platform = process.platform, arch = process.arch, say = () => {}, fetchFn = fetch, tmpDir }) {
  const key = buildKey(platform, arch);
  if (!key) throw new Error(`there is no official Godot build for ${platform} ${arch}; install Godot ${GODOT_TAG} yourself and set GODOT_PATH`);
  const build = GODOT_BUILDS[key];
  const dir = localGodotDir(root);
  const program = path.join(dir, ...build.program.split('/'));
  if (existsSync(program)) return program;
  const tmp = tmpDir ?? path.join(root, '.tools', 'tmp');
  mkdirSync(tmp, { recursive: true });
  const zip = path.join(tmp, build.file);
  try {
    say(`Downloading ${build.file} from the Godot release ...`);
    await downloadVerified(`${BASE}/${build.file}`, zip, {
      hash: build.sha512,
      fetchFn,
      onSize: (n) => n && say(`  ${Math.round(n / 1048576)} MB, checked against the pinned SHA-512`),
    });
    const part = `${dir}.part`;
    rmSync(part, { recursive: true, force: true });
    for (const e of await listZip(zip)) {
      const out = path.join(part, ...e.name.split('/'));
      if (!out.startsWith(part + path.sep)) throw new Error(`unsafe path in the archive: ${e.name}`);
      if (e.name.endsWith('/')) {
        mkdirSync(out, { recursive: true });
        continue;
      }
      mkdirSync(path.dirname(out), { recursive: true });
      await extractEntry(zip, e, out);
      if (platform !== 'win32' && e.mode & 0o111) chmodSync(out, e.mode);
    }
    rmSync(dir, { recursive: true, force: true });
    renameSync(part, dir);
  } finally {
    rmSync(zip, { force: true });
  }
  if (platform !== 'win32') chmodSync(program, 0o755);
  say(`Godot ${GODOT_TAG} is in ${path.relative(root, dir)}`);
  return program;
}

/**
 * Puts the two Web export templates into `dir` (Godot's export_templates/<version> folder). Reads only those two
 * entries out of the 1.3 GB template archive with HTTP range requests and checks each against its pinned SHA-256.
 * `full: true` downloads the whole archive instead (SHA-512 checked) for servers or proxies without range requests.
 */
export async function installWebTemplates({ dir, say = () => {}, fetchFn = fetch, full = false, confirmBig = async () => true, tmpDir }) {
  const url = `${BASE}/${TEMPLATES.file}`;
  const wanted = Object.keys(TEMPLATES.web);
  const part = `${dir}.part`;
  rmSync(part, { recursive: true, force: true });
  mkdirSync(part, { recursive: true });
  try {
    if (!full) {
      say('Downloading the Web export templates (about 20 MB, read out of the template archive) ...');
      const { entries } = await listZipUrl(url, fetchFn);
      for (const name of wanted) {
        const e = entries.find((x) => x.name === `templates/${name}`);
        if (!e) throw new Error(`the template archive holds no ${name}`);
        await extractEntryUrl(url, e, path.join(part, name), fetchFn);
      }
    } else {
      if (!(await confirmBig(1.3))) throw new Error('cancelled');
      const tmp = tmpDir ?? path.dirname(dir);
      mkdirSync(tmp, { recursive: true });
      const tpz = path.join(tmp, TEMPLATES.file);
      say(`Downloading ${TEMPLATES.file} (1.3 GB) ...`);
      try {
        await downloadVerified(url, tpz, { hash: TEMPLATES.sha512, fetchFn });
        const entries = await listZip(tpz);
        for (const name of wanted) {
          const e = entries.find((x) => x.name === `templates/${name}`);
          if (!e) throw new Error(`the template archive holds no ${name}`);
          await extractEntry(tpz, e, path.join(part, name));
        }
      } finally {
        rmSync(tpz, { force: true });
      }
    }
    for (const name of wanted) {
      const got = sha256File(path.join(part, name));
      if (got !== TEMPLATES.web[name]) throw new Error(`checksum mismatch for ${name}: got sha256 ${got.slice(0, 16)}...`);
    }
    writeFileSync(path.join(part, 'version.txt'), `${GODOT_TEMPLATE_VERSION}\n`);
    mkdirSync(dir, { recursive: true });
    for (const name of [...wanted, 'version.txt']) renameSync(path.join(part, name), path.join(dir, name));
    say(`Installed the Web export templates in ${dir}`);
  } finally {
    rmSync(part, { recursive: true, force: true });
  }
}
