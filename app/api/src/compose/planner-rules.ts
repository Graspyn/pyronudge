import type { Catalogue, Plan } from './catalogue';

// Planner without a model: word matching. It is the fallback when no API key is set and it keeps tests offline.
// It only reads English and German keywords and cannot understand a sentence, so its plans say "partial" at best.

const ARCHETYPE_WORDS: [string, RegExp][] = [
  ['hero_meteor_shower', /meteor|komet/],
  ['hero_chain_lightning', /chain|kette/],
  ['hero_thunderstorm', /thunderstorm|gewitter|storm cloud/],
  ['hero_real_blizzard', /snow ?storm|schneesturm/],
  ['hero_blizzard', /blizzard/],
  ['hero_tornado', /tornado|whirlwind|twister|wirbel|cyclone/],
  ['hero_frost_prison', /prison|freeze|frozen|trap|einfrier|gefängnis/],
  ['hero_inferno_nova', /nova/],
  ['hero_lava_fissure', /fissure|lava|crack|riss|spalte/],
  ['hero_divine_judgment', /beam|judg|smite|pillar of light|strahl/],
  ['hero_void_rift', /rift|void|black hole|portal|vortex/],
  ['hero_plague_cloud', /cloud|gas|plague|miasma|wolke/],
  ['hero_arcane_barrage', /barrage|missiles|volley|salve/],
  ['hero_thorn_eruption', /thorn|spike|dornen|stachel/],
  ['hero_treasure_fountain', /fountain|font[aä]ne/],
  ['lightning_strike', /lightning|thunder|bolt from|blitz/],
  ['heavy_slam', /slam|stomp|smash|quake|shockwave|ground pound|stampf|schockwelle/],
  ['shield_dome', /shield|dome|barrier|bubble|schild|kuppel/],
  ['heal_pulse', /heal|cure|regenerat|heil/],
  ['level_up', /level.?up|upgrade|rank up|aufstieg/],
  ['stun_stars', /stun|dizzy|daze|bet[aä]ub/],
  ['summon', /summon|spawn|appear|magic circle|rune circle|beschw[oö]r/],
  ['coin_burst', /coin|loot|reward|m[uü]nze/],
  ['death_poof', /poof|puff|vanish|despawn|death|dies|verschwind/],
  ['buff_aura', /aura|buff|power.?up|enchant/],
  ['projectile', /projectile|arrow|bullet|fireball|missile|orb|shot|geschoss|pfeil|kugel/],
  ['melee_hit', /slash|hit|strike|punch|stab|swing|cut|claw|bite|hieb|schlag|schnitt/],
  ['aoe_blast', /explo|blast|burst|bomb|detonat|boom/],
];

const ELEMENT_WORDS: [string, RegExp][] = [
  ['frost', /frost|ice|icy|snow|cold|frozen|freez|blizzard|eis|schnee/],
  ['lightning', /lightning|electric|thunder|shock|spark|volt|blitz|elektr/],
  ['fire', /fire|flame|burn|lava|inferno|meteor|ember|feuer|flamme/],
  ['arcane', /arcane|magic|purple|violet|rune|mana|lila|magie/],
  ['holy', /holy|divine|light|angel|sacred|heilig|licht/],
  ['nature', /nature|leaf|leaves|vine|thorn|forest|natur|blatt/],
  ['toxic', /toxic|poison|acid|plague|venom|gift|s[aä]ure/],
  ['shadow', /shadow|dark|void|black|necro|curse|schatten|dunkel/],
  ['blood', /blood|blut/],
  ['gold', /gold|coin|treasure|yellow|m[uü]nze|schatz/],
  ['team_red', /\bred\b|\brot\b/],
  ['team_blue', /blue|energy|plasma|blau|energie/],
];

const first = (text: string, table: [string, RegExp][], known: Record<string, string>) =>
  table.find(([key, re]) => key in known && re.test(text))?.[0];

function hash(text: string): number {
  let h = 0;
  for (const ch of text) h = (h * 31 + ch.codePointAt(0)!) % 99991;
  return h;
}

export function planWithRules(cat: Catalogue, text: string): Plan {
  const t = text.toLowerCase();
  const archetype = first(t, ARCHETYPE_WORDS, cat.archetypes);
  const element = first(t, ELEMENT_WORDS, cat.elements);
  const big = /huge|massive|giant|big|large|boss|epic|riesig|gro[ßs]|gewaltig/.test(t);
  const small = /small|tiny|subtle|little|light|quick|klein|dezent|leicht/.test(t);
  const weapon = /claw|bite|kralle/.test(t) ? 'claw' : /hammer|mace|club|fist|punch|blunt/.test(t) ? 'blunt' : /sword|blade|slash|axe|dagger|cut|schwert|klinge/.test(t) ? 'blade' : /arrow|bow|gun|shot|pfeil/.test(t) ? 'ranged' : 'magic';
  const a = archetype ?? 'aoe_blast';
  const e = element ?? 'team_blue';
  return {
    name: text.trim().split(/\s+/).slice(0, 6).join(' ').slice(0, 60) || `${a} ${e}`,
    archetype: a,
    element: e,
    weight: big ? 2 : small ? 0 : 1,
    power: big ? 4 : small ? 1 : 2,
    weapon,
    size: big ? 1.3 : small ? 0.85 : 1,
    seed: hash(text),
    fit: archetype && element ? 'partial' : 'poor',
    note:
      'Built by keyword matching because no model key is set, so only the effect type, colour family and size were read from the description.' +
      (archetype ? '' : ' No effect type was recognised, so this is a generic blast.'),
    planner: 'rules',
  };
}
