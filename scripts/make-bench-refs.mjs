// Paints the small colour-key pictures of the agent bench (bench/briefs/*/key.png): simple shapes and gradients,
// made here, no pictures from games or films. Run once and commit the result: node scripts/make-bench-refs.mjs
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import sharp from 'sharp';

const SIZE = 256;
const g = (id, a, b) => `<radialGradient id="${id}"><stop offset="0" stop-color="${a}"/><stop offset="1" stop-color="${b}" stop-opacity="0"/></radialGradient>`;
const keys = {
  '01-light-sword-hit': `<defs>${g('a', '#fff6d0', '#f0a030')}</defs><rect width="256" height="256" fill="#1a1c22"/><path d="M40 200 Q130 60 220 70 Q140 110 40 200Z" fill="#ffe9a8"/><circle cx="215" cy="72" r="46" fill="url(#a)"/>`,
  '02-heavy-ground-slam': `<defs>${g('a', '#ffd080', '#7a4a20')}</defs><rect width="256" height="256" fill="#20201c"/><ellipse cx="128" cy="190" rx="110" ry="30" fill="url(#a)"/><path d="M128 190 L110 80 L128 120 L150 70Z" fill="#c89050"/><circle cx="60" cy="160" r="10" fill="#8a6a40"/><circle cx="200" cy="150" r="14" fill="#8a6a40"/>`,
  '03-fire-projectile': `<defs>${g('a', '#fff0a0', '#ff4010')}</defs><rect width="256" height="256" fill="#14161c"/><path d="M20 140 Q100 110 180 128 Q100 150 20 140Z" fill="#ff7020" opacity=".7"/><circle cx="185" cy="128" r="36" fill="url(#a)"/><circle cx="225" cy="128" r="18" fill="#ffe080"/>`,
  '04-ice-area-burst': `<defs>${g('a', '#e8fbff', '#3090e0')}</defs><rect width="256" height="256" fill="#10161e"/><circle cx="128" cy="128" r="100" fill="url(#a)"/><path d="M128 40 L140 118 L216 128 L140 138 L128 216 L116 138 L40 128 L116 118Z" fill="#bfefff"/>`,
  '05-lightning-from-above': `<defs>${g('a', '#ffffff', '#6080ff')}</defs><rect width="256" height="256" fill="#12141e"/><path d="M140 10 L110 100 L150 110 L100 246 L170 130 L128 120Z" fill="#f4f8ff"/><ellipse cx="110" cy="236" rx="80" ry="20" fill="url(#a)"/>`,
  '06-heal-aura': `<defs>${g('a', '#d8ffd0', '#30c060')}</defs><rect width="256" height="256" fill="#141a16"/><ellipse cx="128" cy="170" rx="90" ry="30" fill="url(#a)"/><path d="M118 70h20v30h30v20h-30v30h-20v-30h-30v-20h30z" fill="#b8ffc0"/><circle cx="60" cy="110" r="6" fill="#d8ffd0"/><circle cx="200" cy="90" r="8" fill="#d8ffd0"/>`,
  '07-poison-cloud': `<defs>${g('a', '#c8f070', '#407010')}</defs><rect width="256" height="256" fill="#161a12"/><circle cx="100" cy="140" r="70" fill="url(#a)"/><circle cx="160" cy="120" r="60" fill="url(#a)"/><circle cx="130" cy="170" r="55" fill="url(#a)"/><circle cx="150" cy="90" r="8" fill="#e0ff90"/>`,
  '08-shield-block': `<defs>${g('a', '#c0e0ff', '#3060c0')}</defs><rect width="256" height="256" fill="#14161c"/><path d="M128 30 L210 60 Q210 160 128 226 Q46 160 46 60Z" fill="#4a7ad0" opacity=".8"/><circle cx="128" cy="120" r="70" fill="url(#a)"/><path d="M70 70 L190 170" stroke="#ffffff" stroke-width="8"/>`,
  '09-charge-up-release': `<defs>${g('a', '#fff0ff', '#a030e0')}</defs><rect width="256" height="256" fill="#18121e"/><circle cx="90" cy="128" r="22" fill="url(#a)"/><circle cx="90" cy="128" r="48" fill="none" stroke="#c070f0" stroke-width="4"/><path d="M130 128 L246 90 L246 166Z" fill="#f0b0ff"/>`,
  '10-spin-lightning-strike': `<defs>${g('a', '#ffffff', '#4070ff')}</defs><rect width="256" height="256" fill="#10121c"/><circle cx="128" cy="128" r="90" fill="none" stroke="#8ab0ff" stroke-width="10" stroke-dasharray="120 40"/><path d="M128 20 L108 100 L140 108 L110 200 L160 120 L128 112Z" fill="#f4f8ff"/><circle cx="128" cy="128" r="40" fill="url(#a)"/>`,
};
for (const [name, body] of Object.entries(keys)) {
  const dir = join('bench/briefs', name);
  await mkdir(dir, { recursive: true });
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${SIZE}" height="${SIZE}">${body}</svg>`;
  await writeFile(join(dir, 'key.png'), await sharp(Buffer.from(svg)).png({ palette: true }).toBuffer());
}
console.log(`painted ${Object.keys(keys).length} colour keys`);
