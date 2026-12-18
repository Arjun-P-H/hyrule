/**
 * Two players and one thrown rock, with ?physics=jolt (docs/PHYSICS.md, multiplayer).
 * ---------------------------------------------------------------------------
 * Needs the game server running in development (node server.mjs: the page sets window.__hyrule there).
 * Two headless Chrome clients enter one world through the lobby. The first is stood before a small stone, lifts it
 * (E) and throws it (J), three stones in turn; when each has come to rest, the second client's rock of the same cell
 * must lie within 0.5 m of the first's.
 *
 *   bun bench/physicsSync.ts --base=http://localhost:3100
 *   bun bench/physicsSync.ts --base=http://localhost:3100 --prop    a crate or barrel of the spawn camp instead of stones;
 *                                                                   also saves bench/out/props.png (the first client at the camp).
 *                                                                   It stands the hero by writing `cam.hero`, not by walking.
 *   bun bench/physicsSync.ts --base=http://localhost:3100 --push    the hero walks (W, 2 s) into a 0.8 m crate, then the 1.3 m one:
 *                                                                   the first is pushed 1–4.5 m, the second stays (docs/PHYSICS.md).
 *   bun bench/physicsSync.ts --base=http://localhost:3100 --stick   the hero lifts a 0.8 m crate, arms it (K), puts it down beside the other:
 *                                                                   walked into, the stuck crate stays; lifted off and put down alone, it is pushed.
 *   bun bench/physicsSync.ts --base=http://localhost:3100 --rewind  the hero walks a 0.8 m crate away (W, 2 s), steps 5 m back, looks at it and
 *                                                                   presses Y: it goes back to where it was, for the other player too.
 *   bun bench/physicsSync.ts --base=http://localhost:3100 --forces  P from 2 m blows a 0.8 m crate away; O floats the 1.3 m crate 1 m up, the hero
 *                                                                   walks into it (W, 2 s), and after 8 s it is back on the land.
 *   bun bench/physicsSync.ts --base=http://localhost:3100 --conjure ; makes the player's crate appear before the hero, on both screens; again 6 m on,
 *                                                                   it is there and nowhere else; then it is lifted (E).
 *   bun bench/physicsSync.ts --base=http://localhost:3100 --portal  two linked portals 20 m apart are planted (the game's own plant(), called in the page);
 *                                                                   a crate thrown into the first comes to rest by the second, for the other player too.
 *   bun bench/physicsSync.ts --base=http://localhost:3100 --cart    ' makes the player's cart appear before the hero (a deck, four wheels, a board), on both
 *                                                                   screens; walked into (W, 3 s) it rolls, for the other player too.
 *   bun bench/physicsSync.ts --base=http://localhost:3100 --limp    the hero is thrown limp (the game's throwHero, called in the page) at a ruin's pillar
 *                                                                   from 3 m: it stays before it and gets up on the stone.
 *   bun bench/physicsSync.ts --base=http://localhost:3100 --more    what the other modes leave out: the barrel pushed, a crate stacked on another, the hero
 *                                                                   riding a crate that moves, a thrown crate rewound. (Rocks are set moving in the page.)
 *   bun bench/physicsSync.ts --base=http://localhost:3100 --knock   a camp barrel hurled at the hero 3 m off at 9 m/s throws it limp (2 quarters)
 *   bun bench/physicsSync.ts --base=http://localhost:3100 --world   others see it (docs/PHYSICS.md): the first player tears the spawn camp's banner,
 *                                                                   fells a birch and hauls the camp's wagon 3 s; the second sees each, and the haul
 *                                                                   rope; then a third player joins and finds them as they were left. Last, both go to
 *                                                                   a ruin's drawbridge: the first pulls its lever, down and up, the second watching.
 *   bun bench/physicsSync.ts --base=http://localhost:3100 --rest    others see the rest (docs/PHYSICS.md, "Others see it"): the first player kicks the
 *                                                                   spawn camp's ball, breaks a crate (let fall), lets off and sets their cart's brake
 *                                                                   and walks onto a rocking stone; the second, near, sees each; a third who joins finds
 *                                                                   the ball where it lies and the crate gone.
 *   bun bench/physicsSync.ts --base=http://localhost:3100 --seat    a cart's seat (docs/PHYSICS.md, "The seat"): the first player makes a cart, the
 *                                                                   second sits on it with the action key; held on the seat in both games, its owner's
 *                                                                   deck lower for their weight; the first hauls it 3 s, the rider on it; the jump key
 *                                                                   stands them up, and both games let them be. They sit (the rig's pose, both games);
 *                                                                   sat again, a crate thrown at them knocks them (4 m/s) or throws them off (8 m/s).
 *                                                                   The HUD's hint (the whole HUD on): no Sit by the board (the brake), Sit beside
 *                                                                   the deck, Stand up while sat, no Stand up once stood up.
 *                                                                   With --frame=33 each page's frames take 33 ms and more, as on a loaded machine
 *                                                                   (docs/PHYSICS.md, "Hauling", "a steady slow frame").
 *   bun bench/physicsSync.ts --base=http://localhost:3100 --big     the spawn camp's barrel set alight and its big crate struck break, in both games.
 *   bun bench/physicsSync.ts --base=http://localhost:3100 --ride    the nearest raft cast off by its rider: the other player's goes with it.
 *                                                                   With --late (here and with --seat) a third player joins after: here once both
 *                                                                   have gone 400 m off, and finds the raft where it was left; with --seat once the
 *                                                                   cart is hauled and braked, and finds it there, on its wheels, braked, its rider
 *                                                                   held on its seat (docs/PHYSICS.md, "Rides others see", kept as left).
 *   bun bench/physicsSync.ts --base=http://localhost:3100 --lantern a ruin cage's lantern alight in both games, out in both once its chain is cut.
 *   bun bench/physicsSync.ts --base=http://localhost:3100 --shove   players shove each other (docs/PHYSICS.md, "Players shove each other"): the
 *                                                                   first walks into the second for 2.5 s; in the first's game they never come
 *                                                                   nearer than their two bodies, in the second's own game the second is pushed
 *                                                                   1 m or more the first's way and stops soon after the first stops.
 *   bun bench/physicsSync.ts --base=http://localhost:3100 --slime   slimes (docs/PHYSICS.md, "Slimes"): the first player stands by the slimes nearest
 *                                                                   the spawn, which hop at them and bite; then strikes the nearest till it bursts.
 */
import { launchChrome, connectToPage, type CDPSession, type ChromeHandle } from './lib/chrome';
import { CHARACTERS } from '../src/lib/hero/characters';
import { PLAYER } from '../src/lib/constants';
import { elevation, slope, waterLevel } from '../src/lib/terrainMath';
import { stoneClass } from '../src/lib/combat/stones';
import { spawnCamp } from '../src/lib/combat/foes';
import { PROP_TIER, ROCK_PROP_KIND } from '../src/lib/rocks/tiers';
import { ruinSiteAt, ruinSitesNear, toBoxLocal } from '../src/lib/ruins';
import { mkdirSync } from 'node:fs';
import { trunksNear, type Trunk } from '../src/lib/forest/collision';
import { rockBodiesNear, type RockBody } from '../src/lib/rocks/field';
import { ROCK_KINDS } from '../src/lib/rocks/models';
import { GROUND, MATTER, WOOD, groundKind } from '../src/lib/physics/ground';
import { BANNER, bannerSites, type BannerSite } from '../src/lib/physics/banners';
import { CAGE, DRAW, LOGAN, PLATE, Props, RAFT, ZIP, cageOf, cellName, loganAt, raftAt, standardOf } from '../src/lib/physics/props';
import { ballSite } from '../src/lib/physics/balls';
import { SLIME, slimeSites } from '../src/lib/physics/slimes';
import { WIND } from '../src/lib/physics/forces';
import { WAGON, wagonOf } from '../src/lib/physics/wagons';
import { FELL } from '../src/lib/physics/felling';
import { turned, type Cable } from '../src/lib/physics/joints';

const PUSH = process.argv.includes('--push');
const STICK = process.argv.includes('--stick');
const REWIND = process.argv.includes('--rewind');
const FORCES = process.argv.includes('--forces');
const CONJURE = process.argv.includes('--conjure');
/** --portal --far: the second portal beyond the land the engine knows (60 m off); the hero follows the crate through. */
const FAR = process.argv.includes('--far');
const PORTAL = process.argv.includes('--portal');
/** --break: a crate let fall 6 m breaks: gone from both players' games. */
const BREAK = process.argv.includes('--break');
const CART_MODE = process.argv.includes('--cart');
const LIMP = process.argv.includes('--limp');
const MORE = process.argv.includes('--more');
const KNOCK = process.argv.includes('--knock');
/** --ruin: a crate conjured on the nearest ruin's platform rests on the stone; thrown at a pillar it does not pass. */
const RUIN = process.argv.includes('--ruin');
const WORLD = process.argv.includes('--world');
const REST = process.argv.includes('--rest');
const SEAT = process.argv.includes('--seat');
const SHOVE = process.argv.includes('--shove');
/** --frame=MS: each page's animation frames held to MS ms and more (a busy wait in each), as a loaded machine has them. */
const FRAME = Number(process.argv.find((a) => a.startsWith('--frame='))?.slice(8) ?? 0);
/**
 * --ride: both players by the stake of the raft nearest the spawn; the first stands on its middle log and casts it off
 * (the action key: the session's pull); for 8 s the river carries it, and the other player's raft goes with it: its
 * middle log, read in both every 250 ms, a middle read under 0.2 m from the rider's, at most 2 over 0.5 m, under 0.5
 * at the end; no page errors.
 */
const RIDE = process.argv.includes('--ride');
/**
 * --zip: both players by the top post of the zipline nearest the spawn; the first hangs from its trolley (the action
 * key: the session's pull) and rides it down; in the other player's game its cable's motor is let off as in the rider's
 * (read every 100 ms while it goes: 'free' or 'brake', never 'back'), the trolley going with the rider's (each read
 * stamped by the clock both pages share, the other's carried on by its velocity to the rider's stamp: the middle gap
 * under 0.5 m); no page errors.
 */
const ZIPRIDE = process.argv.includes('--zip');
/**
 * --slime: the slimes nearest the spawn camp; the first player stands 4 m from their spot, the second 12 m: for 8 s
 * they hop at the first and bite (its health down at least a quarter), the other player's slimes going with the first's
 * (each read in both every 250 ms: a middle read under 0.2 m, at most 2 over 0.5 m), drawn (a screenshot then,
 * bench/out/slimes.png); then the first strikes the nearest (J, from 1 m, facing it; at most 8 swings) till it bursts,
 * gone in the other player's game too within 2 s; no page errors.
 */
const SLIMES = process.argv.includes('--slime');
const LATE = process.argv.includes('--late');
/**
 * --lantern: both players on the platform of the ruin nearest the spawn that has a hanging cage, facing it: its lantern
 * alight in both games (the session's lanterns) and drawn (a screenshot, bench/out/lantern.png); at midnight its light
 * on the stones and the land round it (lantern-night.png, and lantern-night-off.png with the session's lanternLights
 * giving none: the pixels it brightens and warms); the first player's arrow-like stroke through its chain puts it out
 * in both, with no page errors.
 */
const LANTERN = process.argv.includes('--lantern');
/**
 * --fire: both players 3 m from the spawn camp's standard, facing its banner: the first's game sets it alight at its
 * foot (the session's ignite, as a camp's fire or a foe alight does); flames on it in both games within 1.5 s (the
 * other's by the word told), drawn (a screenshot, bench/out/banner-fire.png); burnt through in both by 12 s (no face
 * left, no flame); then the first walks through the camp's ball: heard as leather (cloth) in both games; no page
 * errors, none from WebGPU in the console.
 */
const FIRE = process.argv.includes('--fire');
/**
 * --sound: the spawn camp's objects let fall by the hero (a crate, a barrel): the game's impact events name what met
 * (physics/ground.ts MATTER), and its sounds are made (Web Audio nodes, the context running), with no page errors; and
 * a crate shoved along the land is heard sliding each tick it goes, wood on the ground there, its voices made; and another
 * crate set on that one and shoved across it is heard sliding wood on wood.
 */
const SOUND = process.argv.includes('--sound');
/**
 * --big: the spawn camp's barrel set alight (the session's ignite) burns through and breaks into charred staves, gone
 * from both games; the camp's 1.3 m crate, struck by the hero's swing (J), breaks, gone from both games, its boards heard
 * landing; no page errors.
 */
const BIG = process.argv.includes('--big');
/**
 * --kindle: a barrel struck by a swing (J) breaks into its staves and two round heads (bench/out/lids.png); in the
 * Emberhide, a swing at the camp's 0.8 m crate sets it alight, whole, in both games, and a second swing breaks it;
 * the camp's other crate sent at a foe held dazed breaks on it, and its boards harm a foe held beside it, each foe
 * once at most, none in the other player's game; no page errors.
 */
const KINDLE = process.argv.includes('--kindle');
/** The Emberhide's model number (ARMOR_MODEL.emberhide, combat/weapons.ts: the owner's armor work, not committed). */
const EMBERHIDE = 1;
const PROP = PUSH || STICK || REWIND || FORCES || CONJURE || PORTAL || RUIN || BREAK || CART_MODE || LIMP || MORE || KNOCK || BIG || KINDLE || process.argv.includes('--prop');
const BASE = process.argv.slice(2).find((a) => a.startsWith('--base='))?.split('=')[1] ?? 'http://localhost:3100';

async function evalIn<T>(cdp: CDPSession, expression: string): Promise<T> {
  const r = await cdp.send<{ result: { value: T }; exceptionDetails?: { text: string; exception?: { description?: string } } }>('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
  if (r.exceptionDetails) throw new Error(`page: ${r.exceptionDetails.text} ${r.exceptionDetails.exception?.description ?? ''} (in: ${expression.slice(0, 120)})`);
  return r.result.value;
}
async function waitFor(cdp: CDPSession, expression: string, what: string, ms: number): Promise<void> {
  const until = Date.now() + ms;
  while (Date.now() < until) {
    if (await evalIn<boolean>(cdp, `!!(${expression})`)) return;
    await Bun.sleep(100);
  }
  throw new Error(`timed out waiting for ${what}`);
}
async function tap(cdp: CDPSession, code: string, key: string, vk: number): Promise<void> {
  await cdp.send('Input.dispatchKeyEvent', { type: 'keyDown', code, key, windowsVirtualKeyCode: vk });
  await Bun.sleep(80);
  await cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', code, key, windowsVirtualKeyCode: vk });
}

const LOBBY_INPUT = `document.querySelector('input[placeholder$=" hero"]')`;
const LOBBY_ENTER = `${LOBBY_INPUT}?.closest('form')?.querySelector('button[type=submit]')`;

/** One client through the lobby into the world, its physics session running. */
async function join(name: string, char: number): Promise<{ chrome: ChromeHandle; cdp: CDPSession }> {
  const chrome = await launchChrome({ url: 'about:blank', remoteDebugging: true, width: 1280, height: 720, extraArgs: SOUND ? ['--autoplay-policy=no-user-gesture-required'] : [] });
  const cdp = await connectToPage(chrome.wsEndpoint!);
  await cdp.send('Page.enable');
  // (the page's errors, told if it does not get in)
  const errors: string[] = [];
  await cdp.send('Runtime.enable');
  cdp.on('Runtime.exceptionThrown', (p) => { const e = (p as { exceptionDetails: { text: string; exception?: { description?: string } } }).exceptionDetails; errors.push(e.exception?.description ?? e.text); });
  cdp.on('Runtime.consoleAPICalled', (p) => { const e = p as { type: string; args: { value?: unknown; description?: string }[] }; if (e.type === 'error' || e.type === 'warning') errors.push(e.args.map((a) => a.value ?? a.description).join(' ')); });
  const loaded = new Promise<void>((r) => cdp.on('Page.loadEventFired', () => r()));
  await cdp.send('Page.navigate', { url: `${BASE}/game?renderer=webgpu&foes=0&physics=jolt` });
  await loaded;
  await waitFor(cdp, LOBBY_INPUT, 'the lobby', 120_000);
  await evalIn(cdp, `(() => {
    const input = ${LOBBY_INPUT};
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, ${JSON.stringify(name)});
    input.dispatchEvent(new Event('input', { bubbles: true }));
    [...document.querySelectorAll('button')].find((b) => b.type !== 'submit' && b.textContent.includes(${JSON.stringify(CHARACTERS[char].name)}))?.click();
  })()`);
  await waitFor(cdp, `${LOBBY_ENTER} && !${LOBBY_ENTER}.disabled`, 'the enter button', 30_000);
  await evalIn(cdp, `${LOBBY_ENTER}.click()`);
  await waitFor(cdp, `!${LOBBY_INPUT}`, `${name} entering the world`, 60_000);
  try {
    await waitFor(cdp, `document.querySelector('canvas')?.dataset.physics === 'jolt'`, `${name}'s physics session`, 60_000);
  } catch (e) {
    console.log(`${name}: physics ${await evalIn<string>(cdp, `String(document.querySelector('canvas')?.dataset.physics)`)}; the page said:\n  ${errors.slice(-12).join('\n  ') || '(nothing)'}`);
    await chrome.close();
    throw e;
  }
  return { chrome, cdp };
}

type Seen = { state: string; x: number; y: number; z: number } | null;
const rockIn = (cdp: CDPSession, b: RockBody) => evalIn<Seen>(cdp, `(() => {
  const r = window.__hyrule.freeRocks().find((r) => r.tier === ${b.tier} && r.ix === ${b.ix} && r.iz === ${b.iz});
  return r ? { state: r.state, x: r.x, y: r.y, z: r.z } : null;
})()`);

const a = await join('Alpha', 0);
const b = await join('Bravo', 1);
let ok = true;
try {
  await waitFor(b.cdp, `window.__hyrule.seed === ${await evalIn<number>(a.cdp, `window.__hyrule.seed`)}`, 'one seed', 40_000);
  const seed = await evalIn<number>(a.cdp, `window.__hyrule.seed`);
  // (a wait in the game's step, once a frame: it ends FRAME − 9 ms after the step began, and with the frame's other work
  // the next comes FRAME ms on)
  if (FRAME > 0) for (const p of [a, b]) await evalIn(p.cdp, `(() => { const c = window.__hyrule.combat, step = c.step; c.step = function (dt, i) { const e = performance.now() + ${FRAME - 9}; while (performance.now() < e); return step.call(this, dt, i); }; })()`);
  const [hx, hz] = await evalIn<[number, number]>(a.cdp, `[window.__hyrule.cam.hero.x, window.__hyrule.cam.hero.z]`);
  let stones: RockBody[];
  if (SOUND) {
    stones = [];
    const errs: string[] = [];
    a.cdp.on('Runtime.exceptionThrown', (p) => { errs.push((p as { exceptionDetails: { text: string } }).exceptionDetails.text); });
    // (every impact the game hears, and the sound nodes made; a press on the canvas wakes the sound, as a player's first does)
    await evalIn(a.cdp, `(() => {
      const c = window.__hyrule.combat, step = c.step, w = window;
      w.__heard = []; w.__rubbed = []; w.__nodes = 0; w.__filters = 0; w.__audio = null;
      c.step = function (dt, i) { const r = step.call(this, dt, i); for (let k = 0; k < this.eventCount; k++) { const e = this.events[k]; if (e.type === 'impact') w.__heard.push([e.m, e.n, e.a, e.x, e.z]); if (e.type === 'slide' || e.type === 'roll') w.__rubbed.push([e.type === 'roll' ? 1 : 0, e.m, e.n, e.a, e.x, e.z, performance.now()]); } return r; };
      { const g = AudioContext.prototype.createBiquadFilter; AudioContext.prototype.createBiquadFilter = function () { w.__filters++; return g.call(this); }; }
      // (a voice for what goes along the land is kept up by setTargetAtTime, which no other sound uses: its loudest gain asked)
      w.__kept = 0; w.__loud = 0;
      { const g = AudioParam.prototype.setTargetAtTime; AudioParam.prototype.setTargetAtTime = function (v, t, c) { w.__kept++; if (this.__gain) w.__loud = Math.max(w.__loud, v); return g.call(this, v, t, c); }; }
      { const g = AudioContext.prototype.createGain; AudioContext.prototype.createGain = function () { const n = g.call(this); n.gain.__gain = true; return n; }; }
      for (const f of ['createBufferSource', 'createOscillator']) { const g = AudioContext.prototype[f]; AudioContext.prototype[f] = function () { w.__nodes++; w.__audio = this; return g.call(this); }; }
    })()`);
    await a.cdp.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: 640, y: 360, button: 'left', clickCount: 1 });
    await a.cdp.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: 640, y: 360, button: 'left', clickCount: 1 });
    // (by the spawn camp, among its crates and barrels; 3 s for them to come into play)
    const camp = spawnCamp(seed);
    if (!camp) throw new Error('no spawn camp');
    await evalIn(a.cdp, `(() => { const c = window.__hyrule.cam, h = c.hero; h.x = ${camp.x + 4}; h.y = ${elevation(camp.x + 4, camp.z, seed, 0) + PLAYER.groundBias}; h.z = ${camp.z}; h.vx = 0; h.vy = 0; h.vz = 0; })()`);
    await Bun.sleep(3000);
    type Near = { tier: number; ix: number; iz: number; kind: number; x: number; z: number } | null;
    // (a camp's sacks are its quintains' bags, held by a joint: not let fall)
    const KINDS: Array<[string, number[], number]> = [['a crate', [ROCK_KINDS.indexOf('crate')], WOOD], ['a barrel', [ROCK_KINDS.indexOf('barrel')], WOOD]];
    for (const [what, kinds, want] of KINDS) {
      const r = await evalIn<Near>(a.cdp, `(() => { const h = window.__hyrule.cam.hero; const r = window.__hyrule.freeRocks().filter((r) => ${JSON.stringify(kinds)}.includes(r.kind) && r.size < 1.4 && (r.state === 'loose' || r.state === 'ground') && Math.hypot(r.x - h.x, r.z - h.z) > 2.5 && Math.hypot(r.x - h.x, r.z - h.z) < 40).sort((p, q) => Math.hypot(p.x - h.x, p.z - h.z) - Math.hypot(q.x - h.x, q.z - h.z))[0]; return r ? { tier: r.tier, ix: r.ix, iz: r.iz, kind: r.kind, x: r.x, z: r.z } : null; })()`);
      if (!r) { console.log(`${what}: FAILED: none 2.5 to 40 m from the hero`); ok = false; continue; }
      const n0 = await evalIn<number>(a.cdp, `window.__nodes`);
      const y0 = await evalIn<number>(a.cdp, `(() => { window.__heard.length = 0; const r = window.__hyrule.freeRocks().find((r) => r.tier === ${r.tier} && r.ix === ${r.ix} && r.iz === ${r.iz}); const y = r.y; r.y += 4; r.vx = 0; r.vy = 0; r.vz = 0; r.still = 0; r.state = 'flying'; return y; })()`);
      // (its height over where it lay, every 0.1 s, as it falls)
      const ys: number[] = [];
      for (let k = 0; k < 30; k++) { ys.push((await evalIn<number | null>(a.cdp, `window.__hyrule.freeRocks().find((r) => r.tier === ${r.tier} && r.ix === ${r.ix} && r.iz === ${r.iz})?.y ?? null`) ?? NaN) - y0); await Bun.sleep(100); }
      console.log(`${what}: its height over where it lay, every 0.1 s: ${ys.filter((_, k) => k < 12).map((v) => v.toFixed(2)).join(' ')}`);
      const heard = await evalIn<number[][]>(a.cdp, `window.__heard.slice()`), nodes = (await evalIn<number>(a.cdp, `window.__nodes`)) - n0;
      const state = await evalIn<string>(a.cdp, `String(window.__audio?.state)`);
      const near = heard.filter((h) => Math.hypot(h[3] - r.x, h[4] - r.z) < 3);
      const good = near.length > 0 && near[0][0] === want && near[0][1] < GROUND.length && nodes > 0 && state === 'running';
      console.log(`${what} let fall 4 m: ${good ? 'ok' : 'FAILED'}: heard ${near.map((h) => `${MATTER[h[0]]} on ${MATTER[h[1]]} ${h[2].toFixed(2)} m/s`).join(', ') || 'nothing'} (the ground there by groundKind: ${MATTER[groundKind(r.x, r.z, seed)]}); ${nodes} sound nodes made, the audio ${state}`);
      if (!good) ok = false;
    }
    {
      // (a crate shoved along the land at 4 m/s, as a blow sends one skidding: heard each tick it slides. One tied in
      // none of the camp's stacks, set down 2.5 m past the hero away from the camp first: one in a pile stops dead)
      const r = await evalIn<Near>(a.cdp, `(() => { const h = window.__hyrule.cam.hero, ph = window.__hyrule.combat.rockPhysics, J = ph.world.joints; const tied = (r) => { const k = ph.rocks.handle(r); return k === undefined || [...J.values()].some((o) => o.a === k || o.b === k); }; const r = window.__hyrule.freeRocks().filter((r) => r.kind === ${ROCK_KINDS.indexOf('crate')} && r.size < 1.4 && (r.state === 'loose' || r.state === 'ground') && !tied(r) && Math.hypot(r.x - h.x, r.z - h.z) > 2.5 && Math.hypot(r.x - h.x, r.z - h.z) < 40).sort((a, b) => Math.hypot(a.x - h.x, a.z - h.z) - Math.hypot(b.x - h.x, b.z - h.z))[0]; return r ? { tier: r.tier, ix: r.ix, iz: r.iz, kind: r.kind, x: r.x, z: r.z } : null; })()`);
      if (!r) { console.log('a crate shoved: FAILED: none 2.5 to 40 m from the hero'); ok = false; }
      else {
        const px = camp.x + 6.5, pz = camp.z;
        await evalIn(a.cdp, `(() => { const r = window.__hyrule.freeRocks().find((r) => r.tier === ${r.tier} && r.ix === ${r.ix} && r.iz === ${r.iz}); r.x = ${px}; r.z = ${pz}; r.y = ${elevation(px, pz, seed, 0)} + 0.5 * r.size + 0.05; r.vx = 0; r.vy = 0; r.vz = 0; r.still = 0; r.state = 'flying'; })()`);
        await Bun.sleep(800);
        r.x = px; r.z = pz;
        const k0 = await evalIn<number>(a.cdp, `window.__kept`);
        await evalIn(a.cdp, `(() => { window.__rubbed.length = 0; window.__loud = 0; const r = window.__hyrule.freeRocks().find((r) => r.tier === ${r.tier} && r.ix === ${r.ix} && r.iz === ${r.iz}); r.vx = 4; r.vz = 0; r.vy = 0; r.still = 0; r.state = 'rolling'; })()`);
        const went: string[] = [];
        for (let k = 0; k < 10; k++) { await Bun.sleep(200); const p = await rockIn(a.cdp, { tier: r.tier, ix: r.ix, iz: r.iz } as RockBody); went.push(p ? `${Math.hypot(p.x - r.x, p.z - r.z).toFixed(2)} ${p.state}` : '-'); }
        console.log(`the crate shoved: from where it lay every 0.2 s: ${went.join(', ')}; ${await evalIn<number>(a.cdp, `window.__rubbed.length`)} slides and rolls heard anywhere`);
        const rubbed = await evalIn<number[][]>(a.cdp, `window.__rubbed.slice()`), kept = (await evalIn<number>(a.cdp, `window.__kept`)) - k0, loud = await evalIn<number>(a.cdp, `window.__loud`);
        const filters = await evalIn<number>(a.cdp, `window.__filters`);
        const it = rubbed.filter((e) => Math.hypot(e[4] - r.x, e[5] - r.z) < 4), slid = it.filter((e) => e[0] === 0);
        const fast = it.length ? Math.max(...it.map((e) => e[3])) : 0, span = it.length ? (it[it.length - 1][6] - it[0][6]) / 1000 : 0;
        const good = slid.length >= 5 && slid.every((e) => e[1] === WOOD && e[2] < GROUND.length) && kept >= 5 * slid.length && loud > 0;
        console.log(`a crate shoved along the land at 4 m/s: ${good ? 'ok' : 'FAILED'}: heard ${it.length} ticks over ${span.toFixed(2)} s (${slid.length} sliding, ${it.length - slid.length} rolling), up to ${fast.toFixed(2)} m/s, ${[...new Set(it.map((e) => `${MATTER[e[1]]} on ${MATTER[e[2]]}`))].join(', ') || 'nothing'} (the ground there by groundKind: ${MATTER[groundKind(r.x, r.z, seed)]}); its voice kept up ${kept} times, at most ${loud.toFixed(4)} loud (${filters} filters made in all)`);
        if (!good) ok = false;
        // (another crate, no bigger, untied, set on it a quarter of its width back and shoved across it at 2 m/s: wood on wood)
        const o = await evalIn<Near>(a.cdp, `(() => { const h = window.__hyrule.cam.hero, ph = window.__hyrule.combat.rockPhysics, J = ph.world.joints, f = window.__hyrule.freeRocks(), b = f.find((r) => r.tier === ${r.tier} && r.ix === ${r.ix} && r.iz === ${r.iz}); const tied = (r) => { const k = ph.rocks.handle(r); return k === undefined || [...J.values()].some((o) => o.a === k || o.b === k); }; const r = f.filter((r) => r !== b && r.kind === ${ROCK_KINDS.indexOf('crate')} && r.size <= b.size && (r.state === 'loose' || r.state === 'ground') && !tied(r) && Math.hypot(r.x - h.x, r.z - h.z) < 40).sort((a, b) => Math.hypot(a.x - h.x, a.z - h.z) - Math.hypot(b.x - h.x, b.z - h.z))[0]; return r ? { tier: r.tier, ix: r.ix, iz: r.iz, kind: r.kind, x: r.x, z: r.z } : null; })()`);
        if (!o) { console.log('a crate shoved over another: FAILED: no second crate'); ok = false; }
        else {
          await evalIn(a.cdp, `(() => { const f = window.__hyrule.freeRocks(), b = f.find((r) => r.tier === ${r.tier} && r.ix === ${r.ix} && r.iz === ${r.iz}), o = f.find((r) => r.tier === ${o.tier} && r.ix === ${o.ix} && r.iz === ${o.iz}); o.x = b.x - 0.25 * b.size; o.z = b.z; o.y = b.y + 0.5 * (b.size + o.size) + 0.03; o.vx = 0; o.vy = 0; o.vz = 0; o.wx = 0; o.wy = 0; o.wz = 0; o.qx = 0; o.qy = 0; o.qz = 0; o.qw = 1; o.still = 0; o.state = 'flying'; })()`);
          await Bun.sleep(800);
          const k1 = await evalIn<number>(a.cdp, `window.__kept`), set = await rockIn(a.cdp, { tier: o.tier, ix: o.ix, iz: o.iz } as RockBody);
          await evalIn(a.cdp, `(() => { window.__rubbed.length = 0; window.__loud = 0; const f = window.__hyrule.freeRocks(), o = f.find((r) => r.tier === ${o.tier} && r.ix === ${o.ix} && r.iz === ${o.iz}); o.vx = 2; o.vz = 0; o.vy = 0; o.still = 0; o.state = 'rolling'; })()`);
          await Bun.sleep(1500);
          const base = await rockIn(a.cdp, { tier: r.tier, ix: r.ix, iz: r.iz } as RockBody), top = await rockIn(a.cdp, { tier: o.tier, ix: o.ix, iz: o.iz } as RockBody);
          const rubbed2 = await evalIn<number[][]>(a.cdp, `window.__rubbed.slice()`), kept2 = (await evalIn<number>(a.cdp, `window.__kept`)) - k1, loud2 = await evalIn<number>(a.cdp, `window.__loud`);
          const on = base ? rubbed2.filter((e) => Math.hypot(e[4] - base.x, e[5] - base.z) < 1.5) : [], wood = on.filter((e) => e[0] === 0 && e[1] === WOOD && e[2] === WOOD);
          const still = !!base && !!top && !!set && Math.hypot(set.x - top.x, set.z - top.z) > 0.05;
          const good2 = wood.length >= 3 && kept2 >= 5 * wood.length && loud2 > 0 && still;
          console.log(`a crate shoved over another at 2 m/s: ${good2 ? 'ok' : 'FAILED'}: set on it ${set && base ? (set.y - base.y).toFixed(2) : '-'} m over its middle, it went ${set && top ? Math.hypot(top.x - set.x, top.z - set.z).toFixed(2) : '-'} m, ending ${top && base ? (top.y - base.y).toFixed(2) : '-'} m over it; heard ${on.length} ticks by it (${wood.length} sliding wood on wood; ${[...new Set(on.map((e) => `${e[0] ? 'rolling' : 'sliding'} ${MATTER[e[1]]} on ${MATTER[e[2]]}`))].join(', ') || 'none'}), up to ${on.length ? Math.max(...on.map((e) => e[3])).toFixed(2) : '0'} m/s; voices kept up ${kept2} times, the loudest gain ${loud2.toFixed(4)}`);
          if (!good2) ok = false;
        }
      }
    }
    console.log(`page errors: ${errs.length ? errs.join(' | ') : 'none'}`);
    if (errs.length) ok = false;
  } else if (WORLD) {
    stones = [];
    const camp = spawnCamp(seed);
    if (!camp) throw new Error('no spawn camp');
    const E = (x: number, z: number) => elevation(x, z, seed, 0);
    const stand = (cdp: CDPSession, x: number, z: number, yaw: number) => evalIn(cdp, `(() => { const c = window.__hyrule.cam, h = c.hero; h.x = ${x}; h.y = ${E(x, z) + PLAYER.groundBias}; h.z = ${z}; h.vx = 0; h.vy = 0; h.vz = 0; h.yaw = ${yaw}; c.yaw = ${yaw}; c.pitch = 0.1; })()`);
    const SES = 'window.__hyrule.combat.rockPhysics';
    // (the camp's banner, as tests/physicsSync.test.ts finds it, and a blade through it from its downwind side)
    const HALF = (BANNER.nx - 1) * BANNER.s / 2, sd = standardOf(camp, seed)!;
    const bn = bannerSites(camp.x, camp.z, 10, seed, []).find((o) => Math.hypot(o.x + o.ux * HALF - sd.x, o.y - (sd.y - 0.03), o.z + o.uz * HALF - sd.z) < 0.01) as BannerSite;
    const wl = Math.hypot(WIND.x, WIND.z), sg = -bn.uz * WIND.x / wl + bn.ux * WIND.z / wl >= 0 ? 1 : -1, nx = -bn.uz * sg, nz = bn.ux * sg;
    const hx = bn.x + bn.ux * HALF + 1.5 * nx, hz = bn.z + bn.uz * HALF + 1.5 * nz, hy = E(hx, hz) + PLAYER.groundBias;
    const blade = [hx - nx * 0.5, hy + 0.3, hz - nz * 0.5, hx - nx * 2.25, hy + 0.3, hz - nz * 2.25];
    const faces = (cdp: CDPSession) => evalIn<number>(cdp, `(() => { const h = ${SES}?.banners.hung.get(${JSON.stringify(bn.key)}); return h ? h.drawn.faces.length / 3 : -1; })()`);
    // (a birch by the camp, as the test fells it: two slashes of eight strokes, a frame apart)
    const T: Trunk[] = [], [BX, BZ] = [19093.6, 21194.9];
    const birch = trunksNear(BX, BZ, seed, T, false).filter((u) => u.prof && !u.sky).sort((p, q) => Math.hypot(p.x - BX, p.z - BZ) - Math.hypot(q.x - BX, q.z - BZ))[0];
    const logs = (cdp: CDPSession) => evalIn<number>(cdp, `window.__hyrule.freeRocks().filter((r) => r.tier === ${PROP_TIER} && r.ix >= ${FELL.from} && r.ix < ${FELL.to} && Math.hypot(r.x - ${birch.x}, r.z - ${birch.z}) < 8).length`);
    // (the camp's wagon: its bed's place, as each game has it)
    const site = wagonOf(camp, seed)!, FX = Math.sin(site.yaw), FZ = Math.cos(site.yaw);
    const bed = (cdp: CDPSession) => evalIn<number[] | null>(cdp, `(() => { const s = ${SES}, o = s?.wagons.out.get(${JSON.stringify(site.key)}); if (!o) return null; const b = new Float64Array(13); s.world.read(o.h, b); return [b[0], b[1], b[2]]; })()`);
    const gap = (p: number[] | null, q: number[] | null) => p && q ? Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]) : Infinity;
    const check = (what: string, good: boolean, how: string) => { console.log(`${what}: ${good ? 'ok' : 'FAILED'}: ${how}`); if (!good) ok = false; };

    await stand(a.cdp, hx, hz, Math.atan2(-nx, -nz));
    await stand(b.cdp, camp.x, camp.z + 5, 0);
    await waitFor(a.cdp, `${SES}?.banners.hung.has(${JSON.stringify(bn.key)})`, "the first player's banner", 30_000);
    await waitFor(b.cdp, `${SES}?.banners.hung.has(${JSON.stringify(bn.key)})`, "the second player's banner", 30_000);
    await Bun.sleep(3000);
    const cut = await evalIn<boolean>(a.cdp, `${SES}.cut(${blade.join(', ')})`);
    await Bun.sleep(1500);
    const [fa, fb] = [await faces(a.cdp), await faces(b.cdp)];
    check('banner', cut && fa < 64 && fb < 64, `the stroke tore it to ${fa} of 64 faces here, ${fb} in the other game`);

    const fy = 0.6, ffx = Math.sin(fy), ffz = Math.cos(fy), fd = birch.r + 0.4, sx = birch.x - ffx * fd, sz = birch.z - ffz * fd, sy = E(sx, sz) + PLAYER.groundBias + 0.3;
    await stand(a.cdp, sx, sz, fy);
    await stand(b.cdp, birch.x + 6, birch.z, 0);
    await Bun.sleep(2000);
    for (let k = 0; k < 2; k++) {
      for (let i = 0; i < 8; i++) { await evalIn(a.cdp, `${SES}.cut(${sx + ffx * 0.5}, ${sy}, ${sz + ffz * 0.5}, ${sx + ffx * 2.25}, ${sy}, ${sz + ffz * 2.25})`); await Bun.sleep(20); }
      await Bun.sleep(100);
    }
    await Bun.sleep(2500);
    const [la, lb] = [await logs(a.cdp), await logs(b.cdp)];
    check('felled', la === 1 && lb === 1, `a log by the birch here: ${la}, in the other game: ${lb}`);

    const d0 = WAGON.tip + 0.6, px = site.x + FX * d0, pz = site.z + FZ * d0;
    await stand(a.cdp, px, pz, site.yaw);
    await stand(b.cdp, site.x - FX * 8, site.z - FZ * 8, site.yaw);
    await waitFor(a.cdp, `${SES}?.wagons.out.has(${JSON.stringify(site.key)})`, "the first player's wagon", 30_000);
    await waitFor(b.cdp, `${SES}?.wagons.out.has(${JSON.stringify(site.key)})`, "the second player's wagon", 30_000);
    await Bun.sleep(1500);
    const start = await bed(a.cdp);
    const took = await evalIn<boolean>(a.cdp, `${SES}.haul(window.__hyrule.cam.hero)`);
    await a.cdp.send('Input.dispatchKeyEvent', { type: 'keyDown', code: 'KeyW', key: 'w', windowsVirtualKeyCode: 87 });
    let rope = 0;
    for (let i = 0; i < 15; i++) { await Bun.sleep(200); if (await evalIn<boolean>(b.cdp, `${SES}.ropesHeard.size === 1`)) rope++; }
    await a.cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', code: 'KeyW', key: 'w', windowsVirtualKeyCode: 87 });
    await evalIn(a.cdp, `${SES}.haul(window.__hyrule.cam.hero)`);
    await Bun.sleep(3000);
    const [wa, wb] = [await bed(a.cdp), await bed(b.cdp)], went = gap(start, wa);
    check('haul rope', took && rope >= 10, `the other game drew it in ${rope} of 15 looks while it was hauled`);
    check('wagon', went > 2 && gap(wa, wb) < 0.3, `hauled ${went.toFixed(2)} m; the other game's ${gap(wa, wb).toFixed(3)} m from the hauler's`);

    // (a ruin's drawbridge, as the test pulls it: the second player's deck, read every 100 ms while the first pulls)
    const BR: [number, number] = [16014.7, 20969.5], ruin = ruinSiteAt(BR[0], BR[1], seed)!;
    const deckOf = (cdp: CDPSession) => evalIn<{ up: number; x: number; z: number; lx: number; lz: number } | null>(cdp, `(() => {
      const ps = window.__hyrule.freeRocks().filter((r) => r.tier === ${PROP_TIER} && r.ix >= ${DRAW.from} && r.ix < ${PLATE.from} && Math.hypot(r.x - ${BR[0]}, r.z - ${BR[1]}) < 40);
      const d = ps.find((r) => (r.iz & 1) === 0), l = ps.find((r) => (r.iz & 1) === 1);
      return d && l ? { up: 1 - 2 * (d.qx * d.qx + d.qz * d.qz), x: d.x, z: d.z, lx: l.x, lz: l.z } : null;
    })()`);
    await stand(a.cdp, BR[0], BR[1], 0);
    await stand(b.cdp, BR[0] + 3, BR[1], 0);
    await waitFor(a.cdp, `window.__hyrule.freeRocks().some((r) => r.ix >= ${DRAW.from} && r.ix < ${PLATE.from})`, "the first player's drawbridge", 30_000);
    await waitFor(b.cdp, `window.__hyrule.freeRocks().some((r) => r.ix >= ${DRAW.from} && r.ix < ${PLATE.from})`, "the second player's drawbridge", 30_000);
    await Bun.sleep(3000);
    const da = (await deckOf(a.cdp))!;
    await evalIn(a.cdp, `(() => { const c = window.__hyrule.cam, h = c.hero; h.x = ${da.lx + 0.8}; h.y = ${ruin.top + PLAYER.groundBias}; h.z = ${da.lz}; h.vx = 0; h.vy = 0; h.vz = 0; })()`);
    await Bun.sleep(500);
    const watch = async (s: number) => { const ups: number[] = []; for (let i = 0; i < s * 10; i++) { ups.push((await deckOf(b.cdp))?.up ?? NaN); await Bun.sleep(100); } return ups; };
    for (const down of [true, false]) {
      const pulled = await evalIn<boolean>(a.cdp, `window.__hyrule.combat.rockPhysics.pull(window.__hyrule.cam.hero)`);
      const ups = await watch(4);
      await Bun.sleep(3000);
      const [ea, eb] = [(await deckOf(a.cdp))!, (await deckOf(b.cdp))!];
      // (each step's change against the way it should go: a deck that is moved back and forth turns back)
      let back = 0;
      for (let i = 1; i < ups.length; i++) if ((down ? 1 : -1) * (ups[i] - ups[i - 1]) > 0.02) back++;
      const good = pulled && (down ? ea.up < 0.5 && eb.up < 0.5 : ea.up > 0.95 && eb.up > 0.95) && back === 0;
      check(`drawbridge ${down ? 'down' : 'up'}`, good, `the deck's upright here ${ea.up.toFixed(3)}, in the other game ${eb.up.toFixed(3)} 7 s after the pull; there it went ${ups.filter((_, i) => i % 5 === 0).map((u) => u.toFixed(2)).join(' ')} (every 0.5 s), turning back ${back} times`);
    }

    // (a third player joins now, at the camp: it is told what was left as it was)
    const c = await join('Charlie', 2);
    try {
      await waitFor(c.cdp, `window.__hyrule.seed === ${seed}`, 'the joiner in the seed', 40_000);
      await stand(c.cdp, site.x - FX * 8, site.z - FZ * 8, site.yaw);
      await waitFor(c.cdp, `${SES}?.wagons.out.has(${JSON.stringify(site.key)})`, "the joiner's wagon", 30_000);
      await Bun.sleep(3000);
      const wc = await bed(c.cdp);
      await stand(c.cdp, birch.x + 6, birch.z, 0);
      await Bun.sleep(3000);
      const lc = await logs(c.cdp);
      await stand(c.cdp, camp.x, camp.z + 5, 0);
      await waitFor(c.cdp, `${SES}?.banners.hung.has(${JSON.stringify(bn.key)})`, "the joiner's banner", 30_000);
      await Bun.sleep(3000);
      const fc = await faces(c.cdp);
      check('late joiner', gap(wa, wc) < 0.3 && lc === 1 && fc < 64, `its wagon ${gap(wa, wc).toFixed(3)} m from the hauler's, ${lc} log by the birch, the banner ${fc} of 64 faces`);
    } finally {
      await c.chrome.close();
    }
  } else if (REST) {
    stones = [];
    const camp = spawnCamp(seed);
    if (!camp) throw new Error('no spawn camp');
    const E = (x: number, z: number) => elevation(x, z, seed, 0);
    const SES = 'window.__hyrule.combat.rockPhysics';
    const stand = (cdp: CDPSession, x: number, z: number, yaw: number, y = E(x, z) + PLAYER.groundBias) => evalIn(cdp, `(() => { const c = window.__hyrule.cam, h = c.hero; h.x = ${x}; h.y = ${y}; h.z = ${z}; h.vx = 0; h.vy = 0; h.vz = 0; h.yaw = ${yaw}; c.yaw = ${yaw}; c.pitch = 0.1; })()`);
    const gap = (p: number[] | null, q: number[] | null) => p && q ? Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]) : Infinity;
    const check = (what: string, good: boolean, how: string) => { console.log(`${what}: ${good ? 'ok' : 'FAILED'}: ${how}`); if (!good) ok = false; };
    const hold = async (cdp: CDPSession, ms: number) => {
      await cdp.send('Input.dispatchKeyEvent', { type: 'keyDown', code: 'KeyW', key: 'w', windowsVirtualKeyCode: 87 });
      await Bun.sleep(ms);
      await cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', code: 'KeyW', key: 'w', windowsVirtualKeyCode: 87 });
    };

    // (the camp's ball: the first player runs through it from 2 m on the fire's side, the second watches from 20 m)
    const site = ballSite(camp, seed)!, bl = Math.hypot(site.x - camp.x, site.z - camp.z), ux = (site.x - camp.x) / bl, uz = (site.z - camp.z) / bl;
    const ballAt = (cdp: CDPSession) => evalIn<number[] | null>(cdp, `(() => { const s = ${SES}, o = s?.balls.out.get(${JSON.stringify(site.key)}); return o ? [...s.world.ballState(o.b, new Float64Array(6)).subarray(0, 3)] : null; })()`);
    await stand(a.cdp, site.x - ux * 2, site.z - uz * 2, Math.atan2(ux, uz));
    await stand(b.cdp, site.x - ux * 20, site.z - uz * 20, Math.atan2(ux, uz));
    await waitFor(a.cdp, `${SES}?.balls.out.has(${JSON.stringify(site.key)})`, "the first player's ball", 30_000);
    await waitFor(b.cdp, `${SES}?.balls.out.has(${JSON.stringify(site.key)})`, "the second player's ball", 30_000);
    await Bun.sleep(3000);
    const b0 = await ballAt(a.cdp);
    await hold(a.cdp, 900);
    let worst = 0;
    for (let i = 0; i < 40; i++) { await Bun.sleep(150); worst = Math.max(worst, gap(await ballAt(a.cdp), await ballAt(b.cdp))); }
    const [ba, bb] = [await ballAt(a.cdp), await ballAt(b.cdp)];
    check('ball', gap(b0, ba) > 1 && gap(ba, bb) < 0.1, `kicked ${gap(b0, ba).toFixed(2)} m; at rest the other game's ${gap(ba, bb).toFixed(3)} m from the kicker's (as it rolled, read 150 ms apart one after the other, at most ${worst.toFixed(2)} m)`);

    // (a crate of the camp thrown down hard by the first player's game: the second sees it break where it broke)
    await stand(a.cdp, camp.x, camp.z + 5, 0);
    await stand(b.cdp, camp.x + 5, camp.z, 0);
    await waitFor(a.cdp, `window.__hyrule.freeRocks().some((r) => r.tier === ${PROP_TIER} && r.kind === ${ROCK_PROP_KIND})`, "the first player's crates", 30_000);
    await Bun.sleep(3000);
    await evalIn(b.cdp, `(() => { const c = window.__hyrule.combat, step = c.step, w = window; w.__shatter = 0; c.step = function (dt, i) { const r = step.call(this, dt, i); for (let k = 0; k < this.eventCount; k++) if (this.events[k].type === 'shatter') w.__shatter++; return r; }; })()`);
    // (let go 6 m up, as --break does)
    const cr = await evalIn<{ ix: number; iz: number } | null>(a.cdp, `(() => { const r = window.__hyrule.freeRocks().filter((r) => r.tier === ${PROP_TIER} && r.kind === ${ROCK_PROP_KIND} && Math.abs(r.size - 0.8) < 0.01 && r.state === 'loose' && Math.hypot(r.x - ${camp.x}, r.z - ${camp.z}) < 15 && ${SES}.breakable(r))[0]; if (!r) return null; r.y += 6; r.vx = 0; r.vy = 0; r.vz = 0; r.still = 0; r.state = 'flying'; return { ix: r.ix, iz: r.iz }; })()`);
    if (!cr) throw new Error('no crate at rest by the camp with a body that breaks');
    const CR = `window.__hyrule.freeRocks().some((r) => r.tier === ${PROP_TIER} && r.ix === ${cr.ix} && r.iz === ${cr.iz})`;
    const boards = (cdp: CDPSession) => evalIn<number[][]>(cdp, `${SES}.splinters.list.slice(-8).map((p) => { const o = new Float64Array(13); ${SES}.world.read(p.h, o); return [o[0], o[1], o[2]]; })`);
    await Bun.sleep(4000);
    const [pa, pb] = [await boards(a.cdp), await boards(b.cdp)], [ga, gb] = [await evalIn<boolean>(a.cdp, CR), await evalIn<boolean>(b.cdp, CR)];
    const apart = pa.length === 8 && pb.length === 8 ? pa.map((p, k) => gap(p, pb[k])) : [Infinity], heard = await evalIn<number>(b.cdp, 'window.__shatter');
    check('crate broken', !ga && !gb && heard === 1 && Math.max(...apart) < 0.5, `gone here ${!ga}, there ${!gb}; heard breaking there ${heard} time(s); ${pb.length} boards there, on average ${(apart.reduce((s, v) => s + v, 0) / apart.length).toFixed(3)} m from these (at most ${Math.max(...apart).toFixed(3)})`);

    // (the first player's cart made by them on the level ground by the camp; its brake set and let off from by its board)
    const deck = async (cdp: CDPSession, ix: number) => evalIn<boolean | null>(cdp, `(() => { const d = window.__hyrule.freeRocks().find((r) => r.tier === ${PROP_TIER} && r.ix === ${ix} && r.iz === 1); return d ? ${SES}.stuck.braked(d) : null; })()`);
    let made = false;
    for (let k = 0; k < 16 && !made; k++) {
      const yaw = k * Math.PI / 8, x = camp.x + Math.sin(yaw) * 9, z = camp.z + Math.cos(yaw) * 9;
      await stand(a.cdp, x, z, yaw);
      await Bun.sleep(300);
      made = await evalIn<boolean>(a.cdp, `${SES}.cart(window.__hyrule.cam.hero)`);
    }
    if (!made) throw new Error('no cart made by the camp');
    const ix = await evalIn<number>(a.cdp, `${SES}.carted[0].ix`);
    await Bun.sleep(3000);
    // (0.9 m behind its board, away from its deck)
    await evalIn(a.cdp, `(() => { const s = ${SES}, d = s.carted[0], q = s.carted[5], l = Math.hypot(q.x - d.x, q.z - d.z), h = window.__hyrule.cam.hero; h.x = q.x + (q.x - d.x) / l * 0.9; h.z = q.z + (q.z - d.z) / l * 0.9; h.y = q.y; h.vx = 0; h.vy = 0; h.vz = 0; })()`);
    await Bun.sleep(500);
    // (as made, braked or not by the land's slope; then each pull turns it over, in both games)
    const seen: (boolean | null)[][] = [[true, await deck(a.cdp, ix), await deck(b.cdp, ix)]];
    for (let k = 0; k < 2; k++) {
      const pulled = await evalIn<boolean>(a.cdp, `${SES}.pull(window.__hyrule.cam.hero)`);
      await Bun.sleep(1000);
      seen.push([pulled, await deck(a.cdp, ix), await deck(b.cdp, ix)]);
    }
    const turned = seen.every(([p, h, t], k) => p === true && typeof h === 'boolean' && t === h && (k === 0 || h !== seen[k - 1][1]));
    check('cart brake', turned, `braked here and there as made: ${seen[0].slice(1).join(', ')}; pulled: ${seen[1].slice(1).join(', ')}; pulled again: ${seen[2].slice(1).join(', ')}`);

    // (the rocking stone nearest the spawn: the first player walks onto it, 0.8 m from its middle; the second 6 m off)
    let st: { cx: number; cz: number; x: number; z: number } | null = null;
    const x0 = Math.floor(camp.x / LOGAN.cell), z0 = Math.floor(camp.z / LOGAN.cell);
    for (let r = 0; r <= 12 && !st; r++) for (let cx = x0 - r; cx <= x0 + r; cx++) for (let cz = z0 - r; cz <= z0 + r; cz++) {
      const s = Math.max(Math.abs(cx - x0), Math.abs(cz - z0)) === r ? loganAt(cx, cz, seed) : null;
      if (s && (!st || Math.hypot(s.x - camp.x, s.z - camp.z) < Math.hypot(st.x - camp.x, st.z - camp.z))) st = { cx, cz, x: s.x, z: s.z };
    }
    if (!st) throw new Error('no rocking stone near the spawn');
    const SN = `window.__hyrule.freeRocks().find((r) => r.tier === ${PROP_TIER} && r.ix === ${cellName(LOGAN, st.cx)} && r.iz === ${st.cz})`;
    // (its lean toward +x: its own up's x, as tests/physicsLogan.test.ts reads it)
    const lean = (cdp: CDPSession) => evalIn<number | null>(cdp, `(() => { const r = ${SN}; return r ? 2 * (r.qx * r.qy - r.qw * r.qz) : null; })()`);
    await stand(b.cdp, st.x - 6, st.z, Math.PI / 2);
    await stand(a.cdp, st.x - 6, st.z + 3, Math.PI / 2);
    await waitFor(a.cdp, SN, "the first player's rocking stone", 30_000);
    await waitFor(b.cdp, SN, "the second player's rocking stone", 30_000);
    await Bun.sleep(3000);
    // (on its top 1.1 m from its middle, as the test puts the hero (its top there as the first game's engine has it: no
    // fall onto it, whose blow only that game would feel), then walked in toward it at the walk's pace, about 0.3 m)
    const top = await evalIn<number[]>(a.cdp, `(() => { const r = ${SN}, o = new Float64Array(1); ${SES}.world.bodyDown(r.x + 1.1, r.y + r.height + 1, r.z, r.height + 3, o); return [r.x, o[0], r.z]; })()`);
    await stand(a.cdp, top[0] + 1.1, top[2], -Math.PI / 2, top[1] + PLAYER.groundBias);
    await Bun.sleep(1500);
    const [la0, lb0] = [await lean(a.cdp), await lean(b.cdp)];
    await a.cdp.send('Input.dispatchKeyEvent', { type: 'keyDown', code: 'ControlLeft', key: 'Control', windowsVirtualKeyCode: 17 });
    await hold(a.cdp, 200);
    await a.cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', code: 'ControlLeft', key: 'Control', windowsVirtualKeyCode: 17 });
    // (its lean as it settles: the mean of 2 s, 6 s on, in each game: a swing's moment is not its lean)
    await Bun.sleep(6000);
    let sa = 0, sb = 0;
    for (let i = 0; i < 20; i++) { sa += (await lean(a.cdp)) ?? NaN; sb += (await lean(b.cdp)) ?? NaN; await Bun.sleep(100); }
    const [la, lb] = [sa / 20, sb / 20], ha = await evalIn<number[]>(a.cdp, `(() => { const h = window.__hyrule.cam.hero; return [h.x - ${top[0]}, h.y - ${top[1]} - ${PLAYER.groundBias}, h.z - ${top[2]}]; })()`);
    const deg = (v: number | null) => v === null ? 'none' : (Math.asin(v) * 180 / Math.PI).toFixed(2) + '°';
    check('rocking stone', la > Math.sin(0.4 * Math.PI / 180) && lb > Math.sin(0.4 * Math.PI / 180) && Math.abs(la - lb) < Math.sin(0.3 * Math.PI / 180), `the first player ${ha.map((v) => v.toFixed(2)).join(', ')} m from its middle, over its top: it leans ${deg(la)} toward +x here (${deg(la0)} as they stood on it), ${deg(lb)} in the other game (${deg(lb0)}), each the mean of 2 s from 6 s on`);
    await stand(a.cdp, st.x - 6, st.z + 3, Math.PI / 2);

    // (a third player joins now, at the camp: the ball where it lies, the crate gone)
    const c = await join('Charlie', 2);
    try {
      await waitFor(c.cdp, `window.__hyrule.seed === ${seed}`, 'the joiner in the seed', 40_000);
      await stand(c.cdp, camp.x + 5, camp.z, 0);
      await waitFor(c.cdp, `${SES}?.balls.out.has(${JSON.stringify(site.key)})`, "the joiner's ball", 30_000);
      await waitFor(c.cdp, `window.__hyrule.freeRocks().some((r) => r.tier === ${PROP_TIER} && r.kind === ${ROCK_PROP_KIND} && Math.hypot(r.x - ${camp.x}, r.z - ${camp.z}) < 15)`, "the joiner's crates", 30_000);
      await Bun.sleep(3000);
      const [bc, gc] = [await ballAt(c.cdp), await evalIn<boolean>(c.cdp, CR)];
      check('late joiner', gap(ba, bc) < 0.1 && !gc, `its ball ${gap(ba, bc).toFixed(3)} m from where the kicker's lies; the crate ${gc ? 'still there' : 'gone'}`);
    } finally {
      await c.chrome.close();
    }
  } else if (FIRE) {
    stones = [];
    const sp = spawnCamp(seed);
    if (!sp) throw new Error('no spawn camp');
    const st = standardOf(sp, seed), HALF = (BANNER.nx - 1) * BANNER.s / 2;
    const bn = st && bannerSites(sp.x, sp.z, 10, seed, []).find((q) => Math.hypot(q.x + q.ux * HALF - st.x, q.y - (st.y - 0.03), q.z + q.uz * HALF - st.z) < 0.01);
    if (!bn) throw new Error('no banner on the spawn camp\'s standard');
    const SES = 'window.__hyrule.combat.rockPhysics', errs: string[] = [];
    for (const p of [a, b]) {
      p.cdp.on('Runtime.exceptionThrown', (e) => { errs.push((e as { exceptionDetails: { text: string } }).exceptionDetails.text); });
      p.cdp.on('Runtime.consoleAPICalled', (e) => {
        const m = e as { type: string; args: { value?: unknown; description?: string }[] };
        const t = m.args.map((x) => String(x.value ?? x.description ?? '')).join(' ');
        if ((m.type === 'error' || m.type === 'warning') && /wgsl|shader|gpuvalidation|pipeline/i.test(t)) errs.push(t);
      });
    }
    // (3 m off its middle on the downwind side, facing it)
    const mx = bn.x + bn.ux * HALF, mz = bn.z + bn.uz * HALF, wl = Math.hypot(WIND.x, WIND.z);
    const sg = -bn.uz * WIND.x / wl + bn.ux * WIND.z / wl >= 0 ? 1 : -1, nx = -bn.uz * sg, nz = bn.ux * sg, yaw = Math.atan2(-nx, -nz);
    const hx = mx + 3 * nx, hz = mz + 3 * nz;
    for (const p of [a, b]) await evalIn(p.cdp, `(() => { const cm = window.__hyrule.cam, h = cm.hero; h.x = ${hx}; h.y = ${elevation(hx, hz, seed, 0) + PLAYER.groundBias}; h.z = ${hz}; h.vx = 0; h.vy = 0; h.vz = 0; h.yaw = ${yaw}; cm.yaw = ${yaw}; })()`);
    await Bun.sleep(3000);
    // (the banner as one game holds it: its faces left, by its name)
    const faces = (cdp: CDPSession) => evalIn<number>(cdp, `(() => { const s = ${SES}, h = s.banners.hung.get(${JSON.stringify(bn.key)}); return h ? s.world.clothFaces(h.c).length / 3 : -1; })()`);
    const flames = (cdp: CDPSession) => evalIn<number>(cdp, `${SES}.clothFlames.length / 3`);
    const before = [await faces(a.cdp), await faces(b.cdp)];
    // (its foot: 1.6 m under its top row's middle, give or take the wind: the fire reaches 0.6 m)
    const lit = await evalIn<boolean>(a.cdp, `${SES}.ignite(${mx + 0.2 * nx}, ${bn.y - 1.5}, ${mz + 0.2 * nz}, 0.6)`);
    const t0 = Date.now();
    for (const p of [a, b]) await waitFor(p.cdp, `${SES}.clothFlames.length > 0`, 'flames on the banner', 1500);
    const caught = (Date.now() - t0) / 1000;
    await Bun.sleep(2500);
    mkdirSync('bench/out', { recursive: true });
    const shot = await a.cdp.send<{ data: string }>('Page.captureScreenshot', { format: 'png' });
    await Bun.write('bench/out/banner-fire.png', Buffer.from(shot.data, 'base64'));
    const mid = [await faces(a.cdp), await faces(b.cdp), await flames(a.cdp), await flames(b.cdp)];
    for (const p of [a, b]) await waitFor(p.cdp, `(() => { const s = ${SES}, h = s.banners.hung.get(${JSON.stringify(bn.key)}); return h && s.world.clothFaces(h.c).length === 0 && s.clothFlames.length === 0; })()`, 'the banner burnt through', 12_000);
    const burnt = (Date.now() - t0) / 1000;
    console.log(`the banner: ${before.join(' / ')} faces; set alight (${lit}), flames in both games ${caught.toFixed(2)} s on; 3 s later ${mid[0]} / ${mid[1]} faces, ${mid[2]} / ${mid[3]} flames (bench/out/banner-fire.png); burnt through in both ${burnt.toFixed(1)} s on`);
    // (then through the camp's ball at a run: heard as leather on what it met, in both games)
    const bs = ballSite(sp, seed);
    if (!bs) throw new Error('no ball by the spawn camp');
    for (const p of [a, b]) await evalIn(p.cdp, `(() => {
      const c = window.__hyrule.combat, step = c.step, w = window;
      w.__heard = [];
      c.step = function (dt, i) { const r = step.call(this, dt, i); for (let k = 0; k < this.eventCount; k++) { const e = this.events[k]; if (e.type === 'impact') w.__heard.push([e.m, e.n, e.a]); } return r; };
    })()`);
    const bx = bs.x - 3 * nx, bz = bs.z - 3 * nz, by = (await evalIn<number[] | null>(a.cdp, `(() => { const s = ${SES}, o = [...s.balls.out.values()][0]; if (!o) return null; const t = new Float64Array(6); s.world.ballState(o.b, t); return [t[0], t[1], t[2]]; })()`));
    if (!by) throw new Error('the camp\'s ball not in play');
    const ux = (by[0] - bx) / Math.hypot(by[0] - bx, by[2] - bz), uz = (by[2] - bz) / Math.hypot(by[0] - bx, by[2] - bz);
    await evalIn(a.cdp, `(() => { const cm = window.__hyrule.cam, h = cm.hero; h.x = ${by[0] - 3 * ux}; h.y = ${elevation(by[0] - 3 * ux, by[2] - 3 * uz, seed, 0) + PLAYER.groundBias}; h.z = ${by[2] - 3 * uz}; h.vx = 0; h.vz = 0; h.yaw = ${Math.atan2(ux, uz)}; cm.yaw = ${Math.atan2(ux, uz)}; })()`);
    await Bun.sleep(3000);
    for (const p of [a, b]) await evalIn(p.cdp, 'window.__heard.length = 0');
    await a.cdp.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'w', code: 'KeyW', windowsVirtualKeyCode: 87 });
    await Bun.sleep(1500);
    await a.cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'w', code: 'KeyW', windowsVirtualKeyCode: 87 });
    await Bun.sleep(1500);
    const heardA = (await evalIn<number[][]>(a.cdp, 'window.__heard.slice()')).filter((e) => e[0] === MATTER.indexOf('cloth')), heardB = (await evalIn<number[][]>(b.cdp, 'window.__heard.slice()')).filter((e) => e[0] === MATTER.indexOf('cloth'));
    console.log(`walked through the camp's ball: heard as leather ${heardA.map((e) => `on ${MATTER[e[1]]} (${e[2].toFixed(2)})`).join(', ') || 'never'} in the first's game; ${heardB.length} in the other's`);
    const check = (what: string, good: boolean, how: string) => { console.log(`${what}: ${good ? 'ok' : 'FAILED'}: ${how}`); if (!good) ok = false; };
    check('set alight in the first\'s game', lit && before[0] > 0, `faces before ${before.join(' / ')}`);
    check('flames in both games', caught < 1.5, `${caught.toFixed(2)} s`);
    check('burning in both after 3 s', mid[0] > 0 && mid[1] > 0 && mid[2] > 0 && mid[3] > 0, mid.join(' / '));
    check('burnt through in both', burnt < 12, `${burnt.toFixed(1)} s`);
    check('the ball heard as leather in both games', heardA.length > 0 && heardB.length > 0, `${heardA.length} / ${heardB.length}`);
    check('page errors', errs.length === 0, errs.slice(0, 3).join(' | ') || 'none');
  } else if (LANTERN) {
    stones = [];
    const sp = spawnCamp(seed);
    if (!sp) throw new Error('no spawn camp');
    const site = ruinSitesNear(sp.x, sp.z, 4000, seed, 60).find((r) => cageOf(r));
    if (!site) throw new Error('no ruin with a cage near the spawn');
    const c = cageOf(site)!, SES = 'window.__hyrule.combat.rockPhysics';
    const errs: string[] = [];
    for (const p of [a, b]) p.cdp.on('Runtime.exceptionThrown', (e) => { errs.push((e as { exceptionDetails: { text: string } }).exceptionDetails.text); });
    // (2.5 m from it across the lintel, on the platform, facing it)
    const nx = Math.sin(c.yaw), nz = Math.cos(c.yaw), yaw = Math.atan2(nx, nz);
    for (const p of [a, b]) await evalIn(p.cdp, `(() => { const cm = window.__hyrule.cam, h = cm.hero; h.x = ${c.x - nx * 2.5}; h.y = ${c.top + PLAYER.groundBias}; h.z = ${c.z - nz * 2.5}; h.vx = 0; h.vy = 0; h.vz = 0; h.yaw = ${yaw}; cm.yaw = ${yaw}; })()`);
    const lit = (cdp: CDPSession) => evalIn<number>(cdp, `(${SES}.lanterns ?? []).filter((b) => b.ix >= ${CAGE.from} && b.ix < ${CAGE.to} && Math.hypot(b.x - ${c.x}, b.z - ${c.z}) < 3).length`);
    for (const p of [a, b]) await waitFor(p.cdp, `(${SES}.lanterns ?? []).some((b) => Math.hypot(b.x - ${c.x}, b.z - ${c.z}) < 3)`, 'the cage in play', 30_000);
    await Bun.sleep(2000);
    const before = [await lit(a.cdp), await lit(b.cdp)];
    mkdirSync('bench/out', { recursive: true });
    const shot = await a.cdp.send<{ data: string }>('Page.captureScreenshot', { format: 'png' });
    await Bun.write('bench/out/lantern.png', Buffer.from(shot.data, 'base64'));
    // (and at midnight, if the game's clock takes it)
    const day = await evalIn<number>(a.cdp, 'window.__hyrule.clock.days');
    // (the clock held, or the moon and the sky change between the shots compared)
    const paused = await evalIn<boolean>(a.cdp, 'window.__hyrule.clock.paused');
    await evalIn(a.cdp, `(() => { const k = window.__hyrule.clock; k.days = ${Math.floor(day) + 1}; k.paused = true; })()`);
    await Bun.sleep(1500);
    const night = await a.cdp.send<{ data: string }>('Page.captureScreenshot', { format: 'png' });
    await Bun.write('bench/out/lantern-night.png', Buffer.from(night.data, 'base64'));
    // (the same, with the session giving the light map no lights: what the cage's light adds)
    await evalIn(a.cdp, `(() => { const s = ${SES}; s.lanternLights = () => ({ pts: new Float64Array(0), n: 0, version: -1 }); })()`);
    await Bun.sleep(1000);
    const dark = await a.cdp.send<{ data: string }>('Page.captureScreenshot', { format: 'png' });
    await Bun.write('bench/out/lantern-night-off.png', Buffer.from(dark.data, 'base64'));
    // (and a light on the open land 9 m on past the cage, beyond the platform: the land's shader, not the ruin's)
    const gx = c.x + nx * 9, gz = c.z + nz * 9, gy = elevation(gx, gz, seed, 0) + 1.5;
    await evalIn(a.cdp, `(() => { const s = ${SES}; s.lanternLights = () => ({ pts: new Float64Array([${gx}, ${gy}, ${gz}, ${CAGE.light}]), n: 1, version: -2 }); })()`);
    await Bun.sleep(1000);
    const land = await a.cdp.send<{ data: string }>('Page.captureScreenshot', { format: 'png' });
    await Bun.write('bench/out/lantern-land.png', Buffer.from(land.data, 'base64'));
    // (none again: what changes between two shots without it, the grass in the wind, the flame's flicker)
    await evalIn(a.cdp, `(() => { const s = ${SES}; s.lanternLights = () => ({ pts: new Float64Array(0), n: 0, version: -3 }); })()`);
    await Bun.sleep(1000);
    const dark2 = await a.cdp.send<{ data: string }>('Page.captureScreenshot', { format: 'png' });
    await evalIn(a.cdp, `delete ${SES}.lanternLights`);
    // (compared in the page: Chrome's screenshots are RGB PNGs, which bench/lib/image.ts does not read)
    type Lit = { brighter: number; warm: number; gain: number; px: number };
    const [{ brighter, warm, gain, px }, onLand, noise] = await evalIn<[Lit, Lit, Lit]>(a.cdp, `(async () => {
      const read = async (b64) => {
        const im = await createImageBitmap(await (await fetch('data:image/png;base64,' + b64)).blob());
        const c = new OffscreenCanvas(im.width, im.height).getContext('2d');
        c.drawImage(im, 0, 0);
        return c.getImageData(0, 0, im.width, im.height).data;
      };
      const off = await read(${JSON.stringify(dark.data)});
      const vs = async (b64) => {
        const on = await read(b64);
        let brighter = 0, warm = 0, gain = 0;
        for (let i = 0; i < on.length; i += 4) {
          const dr = on[i] - off[i], dg = on[i + 1] - off[i + 1], db = on[i + 2] - off[i + 2];
          if (dr + dg + db > 6) { brighter++; gain += (dr + dg + db) / 3; if (dr - db >= 5) warm++; }
        }
        return { brighter, warm, gain, px: on.length / 4 };
      };
      return [await vs(${JSON.stringify(night.data)}), await vs(${JSON.stringify(land.data)}), await vs(${JSON.stringify(dark2.data)})];
    })()`);
    const say = (l: Lit) => `${(100 * l.brighter / px).toFixed(1)}% of the frame brighter, ${(100 * l.warm / px).toFixed(2)}% clearly warmer (red up 5 levels more than blue), by ${l.brighter ? (l.gain / l.brighter).toFixed(1) : 0} levels on average`;
    console.log(`lantern at midnight, its light against none: ${say({ brighter, warm, gain, px })}`);
    console.log(`a light on the land 9 m past the cage against none: ${say(onLand)}`);
    console.log(`none against none (the noise): ${say(noise)}`);
    if (warm - noise.warm < 0.05 * px || onLand.warm - noise.warm < 0.002 * px) ok = false;
    await evalIn(a.cdp, `(() => { const k = window.__hyrule.clock; k.days = ${day}; k.paused = ${paused}; })()`);
    // (an arrow's step across the chain's middle, along the lintel, falling 0.1 m)
    const top = c.under - c.len / 2, ux = Math.cos(c.yaw), uz = -Math.sin(c.yaw);
    const cut = await evalIn<boolean>(a.cdp, `${SES}.cut(${c.x - ux}, ${top + 0.05}, ${c.z - uz}, ${c.x + ux}, ${top - 0.05}, ${c.z + uz})`);
    await Bun.sleep(2000);
    const after = [await lit(a.cdp), await lit(b.cdp)];
    const shot2 = await a.cdp.send<{ data: string }>('Page.captureScreenshot', { format: 'png' });
    await Bun.write('bench/out/lantern-out.png', Buffer.from(shot2.data, 'base64'));
    const good = before[0] === 1 && before[1] === 1 && cut && after[0] === 0 && after[1] === 0 && !errs.length;
    console.log(`lantern: ${good ? 'ok' : 'FAILED'}: the ruin ${Math.hypot(site.x - sp.x, site.z - sp.z).toFixed(0)} m from the spawn; alight in each game ${before.join(', ')}; its chain cut ${cut}; 2 s on alight ${after.join(', ')}; page errors: ${errs.length ? errs.join(' | ') : 'none'}`);
    if (!good) ok = false;
  } else if (RIDE) {
    stones = [];
    const E = (x: number, z: number) => elevation(x, z, seed, 0), SES = 'window.__hyrule.combat.rockPhysics';
    const sp = spawnCamp(seed);
    if (!sp) throw new Error('no spawn camp');
    let best: { cx: number; cz: number; s: NonNullable<ReturnType<typeof raftAt>> } | null = null;
    const x0 = Math.floor(sp.x / RAFT.cell), z0 = Math.floor(sp.z / RAFT.cell);
    for (let cx = x0 - 12; cx <= x0 + 12; cx++) for (let cz = z0 - 12; cz <= z0 + 12; cz++) {
      const s = raftAt(cx, cz, seed);
      if (s && (!best || Math.hypot(s.x - sp.x, s.z - sp.z) < Math.hypot(best.s.x - sp.x, best.s.z - sp.z))) best = { cx, cz, s };
    }
    if (!best) throw new Error('no raft near the spawn');
    const ix = cellName(RAFT, best.cx), iz = best.cz * 8 + 2, [sx, , sz] = best.s.stake;
    const errs: string[] = [];
    for (const p of [a, b]) p.cdp.on('Runtime.exceptionThrown', (e) => { errs.push((e as { exceptionDetails: { text: string } }).exceptionDetails.text); });
    const stand = (cdp: CDPSession, x: number, z: number, y = E(x, z) + PLAYER.groundBias) => evalIn(cdp, `(() => { const c = window.__hyrule.cam, h = c.hero; h.x = ${x}; h.y = ${y}; h.z = ${z}; h.vx = 0; h.vy = 0; h.vz = 0; })()`);
    type P = { x: number; y: number; z: number } | null;
    const mid = (cdp: CDPSession) => evalIn<P>(cdp, `(() => { const r = window.__hyrule.freeRocks().find((r) => r.tier === ${PROP_TIER} && r.ix === ${ix} && r.iz === ${iz}); return r ? { x: r.x, y: r.y, z: r.z } : null; })()`);
    for (const p of [a, b]) await stand(p.cdp, sx, sz);
    for (const p of [a, b]) await waitFor(p.cdp, `!!window.__hyrule.freeRocks().find((r) => r.tier === ${PROP_TIER} && r.ix === ${ix} && r.iz === ${iz})`, 'the raft in play', 30_000);
    await Bun.sleep(3000);
    // (stood on its middle log where it is now, it riding the swell; again if the press found them off it)
    let cast = false, m0 = (await mid(a.cdp))!, tries = 0;
    while (!cast && tries++ < 3) {
      m0 = (await mid(a.cdp))!;
      await stand(a.cdp, m0.x, m0.z, m0.y + RAFT.log[1] / 2 + PLAYER.groundBias);
      await Bun.sleep(600);
      cast = await evalIn<boolean>(a.cdp, `${SES}.pull(window.__hyrule.cam.hero)`);
    }
    let worst = 0, n = 0, last: P = null;
    const gaps: number[] = [];
    for (let k = 0; k < 32; k++) {
      await Bun.sleep(250);
      const [p, q] = await Promise.all([mid(a.cdp), mid(b.cdp)]);
      if (!p || !q) continue;
      n++; last = p;
      gaps.push(Math.hypot(p.x - q.x, p.y - q.y, p.z - q.z));
      worst = Math.max(worst, gaps[gaps.length - 1]);
    }
    const went = last ? Math.hypot(last.x - m0.x, last.z - m0.z) : 0, theirs = await mid(b.cdp), end = last && theirs ? Math.hypot(last.x - theirs.x, last.z - theirs.z) : Infinity;
    // (a page's frame now and then late: one read far off, the next back; so the middle read, and how many are far)
    const midGap = [...gaps].sort((p, q) => p - q)[gaps.length >> 1] ?? Infinity, far = gaps.filter((g) => g > 0.5).length;
    const good = cast && went > 3 && n >= 24 && midGap < 0.2 && far <= 2 && end < 0.5 && !errs.length;
    console.log(`ride: ${good ? 'ok' : 'FAILED'}: the raft ${Math.hypot(best.s.x - sp.x, best.s.z - sp.z).toFixed(0)} m from the spawn, cast off ${cast} (press ${tries}); it went ${went.toFixed(2)} m in 8 s; the other player's middle log ${worst.toFixed(2)} m from the rider's at worst of ${n} reads (the middle ${midGap.toFixed(2)}, ${far} over 0.5 m: ${gaps.map((g) => g.toFixed(2)).join(' ')}), ${end.toFixed(2)} m at the end; page errors: ${errs.length ? errs.join(' | ') : 'none'}`);
    if (!good) ok = false;
    if (LATE) {
      // (both go 400 m off, out of the raft's play; then a third player joins, at its stake)
      const met = (cdp: CDPSession) => evalIn<P & { puppet?: boolean }>(cdp, `(() => { const s = ${SES}, r = s.props.met(${ix}, ${iz}); return r ? { x: r.x, y: r.y, z: r.z, puppet: s.puppets.has(r) } : null; })()`);
      for (const p of [a, b]) await stand(p.cdp, sx + 400, sz);
      await Bun.sleep(5000);
      const left0 = (await met(a.cdp))!;
      await Bun.sleep(2000);
      const left = (await met(a.cdp))!, still = Math.hypot(left.x - left0.x, left.z - left0.z);
      const c = await join('Charlie', 2);
      try {
        await waitFor(c.cdp, `window.__hyrule.seed === ${seed}`, 'the joiner in the seed', 40_000);
        await stand(c.cdp, sx, sz);
        await waitFor(c.cdp, `!!window.__hyrule.freeRocks().find((r) => r.tier === ${PROP_TIER} && r.ix === ${ix} && r.iz === ${iz})`, "the joiner's raft in play", 30_000);
        const lc = (await met(c.cdp))!, gapC = Math.hypot(lc.x - left.x, lc.z - left.z), fromStake = Math.hypot(lc.x - sx, lc.z - sz);
        await Bun.sleep(3000);
        const la = (await met(a.cdp))!, lc3 = (await met(c.cdp))!;
        const fine = gapC < 0.5 && fromStake > 5 && !errs.length;
        console.log(`late joiner: ${fine ? 'ok' : 'FAILED'}: its raft as it came into play ${gapC.toFixed(3)} m from where the rider's game left it (that one moved ${still.toFixed(3)} m in 2 s out of play), ${fromStake.toFixed(2)} m from its stake${lc.puppet ? ', moved by a word' : ''}; 3 s on ${Math.hypot(lc3.x - la.x, lc3.z - la.z).toFixed(3)} m from the rider's game's`);
        if (!fine) ok = false;
      } finally {
        await c.chrome.close();
      }
    }
  } else if (SLIMES) {
    stones = [];
    const E = (x: number, z: number) => elevation(x, z, seed, 0), SES = 'window.__hyrule.combat.rockPhysics';
    const sp = spawnCamp(seed);
    if (!sp) throw new Error('no spawn camp');
    // (the slimes' spot nearest the spawn camp, found as the game finds it)
    let group: ReturnType<typeof slimeSites> = [];
    const x0 = Math.floor(sp.x / SLIME.cell), z0 = Math.floor(sp.z / SLIME.cell);
    for (let cx = x0 - 8; cx <= x0 + 8; cx++) for (let cz = z0 - 8; cz <= z0 + 8; cz++) {
      const g = slimeSites(cx, cz, seed);
      if (g.length && (!group.length || Math.hypot(g[0].hx - sp.x, g[0].hz - sp.z) < Math.hypot(group[0].hx - sp.x, group[0].hz - sp.z))) group = g;
    }
    if (!group.length) throw new Error('no slimes near the spawn');
    const { hx, hz } = group[0], n = group.length;
    const errs: string[] = [];
    for (const p of [a, b]) p.cdp.on('Runtime.exceptionThrown', (e) => { errs.push((e as { exceptionDetails: { text: string } }).exceptionDetails.text); });
    const stand = (cdp: CDPSession, x: number, z: number, yaw = 0) => evalIn(cdp, `(() => { const c = window.__hyrule.cam, h = c.hero; h.x = ${x}; h.y = ${E(x, z) + PLAYER.groundBias}; h.z = ${z}; h.vx = 0; h.vy = 0; h.vz = 0; h.yaw = ${yaw}; c.yaw = ${yaw}; })()`);
    type Seen = Record<string, { x: number; y: number; z: number }>;
    const seen = (cdp: CDPSession) => evalIn<Seen>(cdp, `(() => { const s = ${SES}.slimes, o = {}; for (const [k, q] of s.out) { const m = s.world.ballState(q.b, new Float64Array(6)); o[k] = { x: m[0], y: m[1], z: m[2] }; } return o; })()`);
    // (both facing the spot, -x)
    await stand(a.cdp, hx + 4, hz, -Math.PI / 2);
    await stand(b.cdp, hx + 12, hz, -Math.PI / 2);
    for (const p of [a, b]) await waitFor(p.cdp, `${SES}.slimes.out.size === ${n}`, 'the slimes in play', 30_000);
    await Bun.sleep(1000);
    const h0 = await evalIn<number>(a.cdp, `window.__hyrule.combat.health`);
    let h1 = h0, worst = 0, reads = 0;
    const gaps: number[] = [];
    for (const until = Date.now() + 8000; Date.now() < until;) {
      await Bun.sleep(250);
      const [p, q, health] = await Promise.all([seen(a.cdp), seen(b.cdp), evalIn<number>(a.cdp, `window.__hyrule.combat.health`)]);
      h1 = Math.min(h1, health);
      reads++;
      for (const k of Object.keys(p)) if (q[k]) { gaps.push(Math.hypot(p[k].x - q[k].x, p[k].y - q[k].y, p[k].z - q[k].z)); worst = Math.max(worst, gaps[gaps.length - 1]); }
    }
    const midGap = [...gaps].sort((u, v) => u - v)[gaps.length >> 1] ?? Infinity, far = gaps.filter((g) => g > 0.5).length;
    mkdirSync('bench/out', { recursive: true });
    const shot = await a.cdp.send<{ data: string }>('Page.captureScreenshot', { format: 'png' });
    await Bun.write('bench/out/slimes.png', Buffer.from(shot.data, 'base64'));
    // (the nearest struck from 1 m, facing it, till it bursts: it hops and is knocked, so aimed again each swing)
    const target = await (async () => { const p = await seen(a.cdp), h = await evalIn<number[]>(a.cdp, `[window.__hyrule.cam.hero.x, window.__hyrule.cam.hero.z]`); return Object.keys(p).sort((u, v) => Math.hypot(p[u].x - h[0], p[u].z - h[1]) - Math.hypot(p[v].x - h[0], p[v].z - h[1]))[0]; })();
    let swings = 0, burst = false;
    const each: string[] = [];
    while (!burst && swings < 8) {
      // (a bite's knock leaves the hero hurt a moment, when no swing comes: as a player would, it is waited out)
      for (const until = Date.now() + 1500; Date.now() < until && (await evalIn<string>(a.cdp, `window.__hyrule.combat.act`)) === 'hurt';) await Bun.sleep(50);
      const t = (await seen(a.cdp))[target];
      if (!t) { burst = true; break; }
      const h = await evalIn<number[]>(a.cdp, `[window.__hyrule.cam.hero.x, window.__hyrule.cam.hero.z]`), dx = h[0] - t.x, dz = h[1] - t.z, d = Math.hypot(dx, dz) || 1;
      await stand(a.cdp, t.x + dx / d, t.z + dz / d, Math.atan2(-dx, -dz));
      await Bun.sleep(300);
      // (where it is as the key goes down, and what the hero is doing)
      const [act, hy, hx2, hz2] = await evalIn<[string, number, number, number]>(a.cdp, `[window.__hyrule.combat.act, window.__hyrule.cam.hero.yaw, window.__hyrule.cam.hero.x, window.__hyrule.cam.hero.z]`), u = (await seen(a.cdp))[target];
      await tap(a.cdp, 'KeyJ', 'j', 74);
      swings++;
      await Bun.sleep(700);
      const left = await evalIn<number>(a.cdp, `${SES}.slimes.health.get(${JSON.stringify(target)}) ?? ${SLIME.health}`);
      const off = u ? Math.hypot(u.x - hx2, u.z - hz2) : NaN, side = u ? Math.atan2(u.x - hx2, u.z - hz2) - hy : NaN;
      each.push(`${act} ${off.toFixed(2)} m ${((((side + 3 * Math.PI) % (2 * Math.PI)) - Math.PI) * 180 / Math.PI).toFixed(0)}° → ${left}`);
      burst = !(await seen(a.cdp))[target];
    }
    console.log(`slime: the swings (the hero's act, the slime's distance and bearing off their facing as the key went down → its health after): ${each.join('; ')}`);
    const t1 = Date.now();
    let theirs = true;
    while (burst && theirs && Date.now() - t1 < 2000) { theirs = !!(await seen(b.cdp))[target]; if (theirs) await Bun.sleep(100); }
    const late = (Date.now() - t1) / 1000;
    const good = h0 - h1 >= SLIME.quarters && reads >= 24 && midGap < 0.2 && far <= 2 && burst && !theirs && !errs.length;
    console.log(`slime: ${good ? 'ok' : 'FAILED'}: ${n} slimes ${Math.hypot(hx - sp.x, hz - sp.z).toFixed(0)} m from the spawn; the first player bitten, health −${h0 - h1} quarters in 8 s; the other player's slimes a middle ${midGap.toFixed(3)} m from the first's (worst ${worst.toFixed(2)}, ${far} of ${gaps.length} over 0.5 m); struck ${swings} times: ${burst ? 'burst' : 'whole'}, the other player's ${theirs ? 'still there 2 s on' : `gone ${late.toFixed(2)} s on`}; page errors: ${errs.length ? errs.join(' | ') : 'none'}`);
    if (!good) ok = false;
  } else if (ZIPRIDE) {
    stones = [];
    const E = (x: number, z: number) => elevation(x, z, seed, 0), SES = 'window.__hyrule.combat.rockPhysics';
    const sp = spawnCamp(seed);
    if (!sp) throw new Error('no spawn camp');
    // (the zipline nearest the spawn: its trolley's name and cable, made here as the game makes them)
    const cables: Array<{ b: RockBody; c: Cable }> = [], props = new Props(seed, undefined, undefined, undefined, (b, c) => cables.push({ b, c }));
    let best: { ix: number; iz: number; c: Cable } | null = null;
    const x0 = Math.floor(sp.x / ZIP.cell), z0 = Math.floor(sp.z / ZIP.cell);
    for (let cx = x0 - 12; cx <= x0 + 12; cx++) for (let cz = z0 - 12; cz <= z0 + 12; cz++) {
      const t = props.ofCell(cellName(ZIP, cx), cz * 4 + 2), c = t && cables.find((k) => k.b === t)?.c;
      if (t && c && (!best || Math.hypot(c.x1 - sp.x, c.z1 - sp.z) < Math.hypot(best.c.x1 - sp.x, best.c.z1 - sp.z))) best = { ix: t.ix, iz: t.iz, c };
    }
    if (!best) throw new Error('no zipline near the spawn');
    const { ix, iz, c } = best;
    const errs: string[] = [];
    for (const p of [a, b]) p.cdp.on('Runtime.exceptionThrown', (e) => { errs.push((e as { exceptionDetails: { text: string } }).exceptionDetails.text); });
    const stand = (cdp: CDPSession, x: number, z: number) => evalIn(cdp, `(() => { const h = window.__hyrule.cam.hero; h.x = ${x}; h.y = ${E(x, z) + PLAYER.groundBias}; h.z = ${z}; h.vx = 0; h.vy = 0; h.vz = 0; })()`);
    type T = { x: number; y: number; z: number; vx: number; vy: number; vz: number; t: number; mode: string; puppet: boolean } | null;
    const trolley = (cdp: CDPSession) => evalIn<T>(cdp, `(() => { const s = ${SES}, r = window.__hyrule.freeRocks().find((r) => r.tier === ${PROP_TIER} && r.ix === ${ix} && r.iz === ${iz}); if (!r) return null; const z = s.zips.get(r); return { x: r.x, y: r.y, z: r.z, vx: r.vx, vy: r.vy, vz: r.vz, t: Date.now(), mode: z ? z.mode : '-', puppet: s.puppets.has(r) }; })()`);
    for (const p of [a, b]) await stand(p.cdp, c.x1, c.z1);
    for (const p of [a, b]) await waitFor(p.cdp, `!!window.__hyrule.freeRocks().find((r) => r.tier === ${PROP_TIER} && r.ix === ${ix} && r.iz === ${iz})`, 'the trolley in play', 30_000);
    await Bun.sleep(3000);
    const t0 = (await trolley(a.cdp))!;
    await stand(a.cdp, t0.x, t0.z);
    await Bun.sleep(300);
    const rode = await evalIn<boolean>(a.cdp, `${SES}.pull(window.__hyrule.cam.hero)`);
    const gaps: number[] = [], modes: string[] = [];
    let last: T = null;
    for (let k = 0; k < 40; k++) {
      await Bun.sleep(100);
      const [p, q] = await Promise.all([trolley(a.cdp), trolley(b.cdp)]);
      if (!p || !q) continue;
      // (while the rider's goes: the other's carried on to the rider's stamp)
      if (p.mode === 'back' || Math.hypot(p.vx, p.vy, p.vz) < 0.5) continue;
      const dt = (p.t - q.t) / 1000;
      gaps.push(Math.hypot(p.x - q.x - q.vx * dt, p.y - q.y - q.vy * dt, p.z - q.z - q.vz * dt));
      modes.push(q.mode + (q.puppet ? '' : ' (not a puppet)'));
      last = p;
    }
    const went = last ? Math.hypot(last.x - t0.x, last.z - t0.z) : 0, midGap = [...gaps].sort((p, q) => p - q)[gaps.length >> 1] ?? Infinity;
    const back = modes.filter((m) => !m.startsWith('free') && !m.startsWith('brake')).length;
    const good = rode && went > 5 && gaps.length >= 10 && back === 0 && midGap < 0.5 && !errs.length;
    console.log(`zip: ${good ? 'ok' : 'FAILED'}: the zipline ${Math.hypot(c.x1 - sp.x, c.z1 - sp.z).toFixed(0)} m from the spawn, hung from ${rode}; it went ${went.toFixed(2)} m in ${gaps.length} reads while it went; the other player's trolley's motor: ${[...new Set(modes)].map((m) => `${m} ${modes.filter((n) => n === m).length}`).join(', ')}; their trolley from the rider's, the middle read ${midGap.toFixed(3)} m, at worst ${Math.max(0, ...gaps).toFixed(3)} m; page errors: ${errs.length ? errs.join(' | ') : 'none'}`);
    if (!good) ok = false;
  } else if (SEAT) {
    stones = [];
    const camp = spawnCamp(seed);
    if (!camp) throw new Error('no spawn camp');
    const E = (x: number, z: number) => elevation(x, z, seed, 0);
    const SES = 'window.__hyrule.combat.rockPhysics';
    const stand = (cdp: CDPSession, x: number, z: number, yaw: number, y = E(x, z) + PLAYER.groundBias) => evalIn(cdp, `(() => { const c = window.__hyrule.cam, h = c.hero; h.x = ${x}; h.y = ${y}; h.z = ${z}; h.vx = 0; h.vy = 0; h.vz = 0; h.yaw = ${yaw}; c.yaw = ${yaw}; c.pitch = 0.1; })()`);
    const check = (what: string, good: boolean, how: string) => { console.log(`${what}: ${good ? 'ok' : 'FAILED'}: ${how}`); if (!good) ok = false; };
    const errs: string[] = [];
    for (const p of [a, b]) p.cdp.on('Runtime.exceptionThrown', (e) => { errs.push((e as { exceptionDetails: { text: string } }).exceptionDetails.text); });
    // (the first player's cart, made by them 12 m from the camp facing it: its board toward them, so that hauled it goes
    // away from the camp, into the open)
    let made = false;
    for (let k = 0; k < 16 && !made; k++) {
      const yaw = k * Math.PI / 8, x = camp.x + Math.sin(yaw) * 12, z = camp.z + Math.cos(yaw) * 12;
      await stand(a.cdp, x, z, yaw + Math.PI);
      await Bun.sleep(300);
      made = await evalIn<boolean>(a.cdp, `${SES}.cart(window.__hyrule.cam.hero)`);
    }
    if (!made) throw new Error('no cart made by the camp');
    const ix = await evalIn<number>(a.cdp, `${SES}.carted[0].ix`);
    // (0.9 m behind its board, facing away from its deck: from there the action key is its brake, and the cart key takes it)
    const behind = () => evalIn(a.cdp, `(() => { const s = ${SES}, d = s.carted[0], q = s.carted[5], l = Math.hypot(q.x - d.x, q.z - d.z), c = window.__hyrule.cam, h = c.hero; h.x = q.x + (q.x - d.x) / l * 0.9; h.z = q.z + (q.z - d.z) / l * 0.9; h.y = q.y; h.vx = 0; h.vy = 0; h.vz = 0; h.yaw = Math.atan2(q.x - d.x, q.z - d.z); c.yaw = h.yaw; c.pitch = 0.1; })()`);
    // (held still for the weighing: its brake set, as the slope may have left it off)
    const brake = async () => { if (!(await evalIn<boolean>(a.cdp, `${SES}.stuck.braked(${SES}.carted[0])`))) await evalIn(a.cdp, `${SES}.pull(window.__hyrule.cam.hero)`); return evalIn<boolean>(a.cdp, `${SES}.stuck.braked(${SES}.carted[0])`); };
    await behind();
    await Bun.sleep(500);
    if (!(await brake())) throw new Error('the cart\'s brake would not set');
    // (the HUD's hint by the action key: the prompt drawn, with the whole HUD on (the + key))
    const promptIn = (cdp: CDPSession) => evalIn<string>(cdp, `[...document.querySelectorAll('kbd')].map((k) => k.textContent + '|' + (k.nextElementSibling?.textContent ?? '')).join(' / ')`);
    for (const p of [a, b]) await tap(p.cdp, 'Equal', '=', 187);
    await Bun.sleep(500);
    const hints: string[] = [await promptIn(a.cdp)];
    type Pose = { x: number; y: number; z: number; qx: number; qy: number; qz: number; qw: number; size: number; ay: number };
    const DECK = `window.__hyrule.freeRocks().find((r) => r.tier === ${PROP_TIER} && r.ix === ${ix} && r.iz === 1)`;
    const deckIn = (cdp: CDPSession) => evalIn<Pose | null>(cdp, `(() => { const r = ${DECK}; return r ? { x: r.x, y: r.y, z: r.z, qx: r.qx, qy: r.qy, qz: r.qz, qw: r.qw, size: r.size, ay: r.ay } : null; })()`);
    // (the seat's feet as tests/physicsCart.test.ts has them: its top, 0.3 m from its middle away from its board)
    const off = (p: number[] | null, d: Pose | null) => {
      if (!p || !d) return Infinity;
      const s = turned(d, [0, 0.5 * d.size * d.ay, 0.3]);
      return Math.hypot(p[0] - s[0], p[1] - PLAYER.groundBias - s[1], p[2] - s[2]);
    };
    const heroIn = (cdp: CDPSession) => evalIn<number[]>(cdp, `(() => { const h = window.__hyrule.cam.hero; return [h.x, h.y, h.z, h.yaw, +h.clinging]; })()`);
    const rivalIn = (cdp: CDPSession) => evalIn<number[] | null>(cdp, `(() => { const r = window.__hyrule.combat.rivals[0]?.body; return r ? [r.x, r.y, r.z, r.yaw] : null; })()`);
    const deckY = async (cdp: CDPSession) => { let s = 0; for (let i = 0; i < 20; i++) { s += (await deckIn(cdp))?.y ?? NaN; await Bun.sleep(50); } return s / 20; };
    const away = (d: Pose) => Math.atan2(-2 * (d.qx * d.qz + d.qw * d.qy), 2 * (d.qx * d.qx + d.qy * d.qy) - 1);
    const wrap = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));
    // (each game step's place of the one who sits, as their own game has them and as the owner's has them)
    // (and whether this game hauls, and when and with what pull its haul was let go: window.__let)
    const track = `(() => { const c = window.__hyrule.combat, step = c.step, w = window, s = ${SES}, let0 = s.letHaul; w.__track = null; w.__let = []; s.letHaul = function () { const r = this.hauled, a = r && this.actors.get(r.a), T = [0, 0, 0], ok = !!r && this.tied(r, T); w.__let.push(r ? { t: performance.now(), f: Math.round(r.f), dt: dt0, d: a ? +Math.hypot(a.x - T[0], a.y - T[1], a.z - T[2]).toFixed(3) : null, len: +r.len.toFixed(3), joined: this.world.joined(r.j), tied: ok, by: (new Error().stack || '').split('\\n').slice(2, 4).map((l) => l.trim().split(' ')[1]).join(' < ') } : { t: performance.now(), none: true }); return let0.call(this); }; let dt0 = 0; c.step = function (dt, i) { dt0 = dt; const r = step.call(this, dt, i); const h = window.__hyrule.cam.hero, o = c.rivals[0]?.body, d = ${DECK}; if (w.__track) w.__track.push([performance.now(), h.x, h.z, o ? o.x : NaN, o ? o.z : NaN, d ? d.x : NaN, d ? d.z : NaN, d ? d.state : '', o ? o.y : NaN, d ? d.y : NaN, +s.hauling, +s.braked, dt]); return r; }; })()`;
    const tracks: Record<string, number[][]> = {};
    const record = async () => { await evalIn(a.cdp, 'window.__track = []'); await evalIn(b.cdp, 'window.__track = []'); };
    const keep = async (name: string) => { tracks[name + 'Owner'] = await evalIn<number[][]>(a.cdp, 'window.__track.splice(0)'); tracks[name + 'Rider'] = await evalIn<number[][]>(b.cdp, 'window.__track.splice(0)'); await evalIn(a.cdp, 'window.__track = null'); await evalIn(b.cdp, 'window.__track = null'); };
    // (the one who sits and a deck, read in one go: one frame's)
    const both = (cdp: CDPSession, who: 'hero' | 'rival') => evalIn<[number[] | null, Pose | null]>(cdp, `(() => { const h = ${who === 'hero' ? 'window.__hyrule.cam.hero' : 'window.__hyrule.combat.rivals[0]?.body'}, r = ${DECK}; return [h ? [h.x, h.y, h.z, h.yaw] : null, r ? { x: r.x, y: r.y, z: r.z, qx: r.qx, qy: r.qy, qz: r.qz, qw: r.qw, size: r.size, ay: r.ay } : null]; })()`);
    await evalIn(a.cdp, track);
    await evalIn(b.cdp, track);
    // (the second player 3 m beside it; 3 s for their game to have it)
    const d0 = (await deckIn(a.cdp))!, side = turned(d0, [3, 0, 0]);
    await stand(b.cdp, side[0], side[2], Math.atan2(d0.x - side[0], d0.z - side[2]));
    await waitFor(b.cdp, DECK, "the second player's copy of the cart", 30_000);
    await Bun.sleep(3000);
    const p0 = (await deckIn(a.cdp))!, y0 = await deckY(a.cdp);
    // (1 m beside its deck, 0.1 m behind its middle (away from its board), facing it: the action key)
    const db0 = (await deckIn(b.cdp))!, by = turned(db0, [1, 0, 0.1]);
    await stand(b.cdp, by[0], by[2], Math.atan2(db0.x - by[0], db0.z - by[2]));
    await Bun.sleep(800);
    hints.push(await promptIn(b.cdp));
    await record();
    await tap(b.cdp, 'KeyE', 'e', 69);
    await Bun.sleep(300);
    if (!(await evalIn<boolean>(b.cdp, `${SES}.seated`))) {
      console.log('sat: FAILED: the action key sat no one; ' + await evalIn<string>(b.cdp, `(() => { const h = window.__hyrule.cam.hero, d = ${DECK}; return 'move ' + h.move + ', act ' + window.__hyrule.combat.act + ', clinging ' + h.clinging + ', ' + (d ? Math.hypot(h.x - d.x, h.z - d.z).toFixed(2) + ' m from the deck, feet ' + (h.y - ${PLAYER.groundBias} - d.y).toFixed(2) + ' m over its middle' : 'no deck'); })()`));
      throw new Error('not seated');
    }
    await Bun.sleep(1500);
    hints.push(await promptIn(b.cdp));
    const [hb, rb, da, db] = [await heroIn(b.cdp), await rivalIn(a.cdp), await deckIn(a.cdp), await deckIn(b.cdp)];
    const told = await evalIn<boolean>(a.cdp, `${SES}.sitters.get(${ix})?.body === window.__hyrule.combat.rivals[0]?.body`);
    check('sat', hb[4] === 1 && off(hb, db) < 0.01 && Math.abs(wrap(hb[3] - away(db!))) < 0.01 && told && off(rb, da) < 0.02,
      `their own game holds them ${off(hb, db).toFixed(4)} m off its seat, facing the board ${Math.abs(wrap(hb[3] - away(db!))).toFixed(3)} rad off; the owner's game found their body (${told}) and holds it ${off(rb, da).toFixed(4)} m off its own seat`);
    // (the rider sits: the seated flag, and the hips (the rig's pelvis, hero-local) low, in their own game and as drawn in the owner's)
    const hips = `[window.__hyrule.cam.hero.seated, window.__hyrule.rig.local[1]]`, rivalHips = `[window.__hyrule.combat.rivals[0]?.body.seated, window.__hyrule.combat.rivals[0]?.rig.local[1]]`;
    const [sb, hipB] = await evalIn<[boolean, number]>(b.cdp, hips), [sa, hipA] = await evalIn<[boolean, number]>(a.cdp, rivalHips);
    mkdirSync('bench/out', { recursive: true });
    for (const [p, f] of [[b, 'seat-sit-rider'], [a, 'seat-sit-owner']] as const) {
      const shot = await p.cdp.send<{ data: string }>('Page.captureScreenshot', { format: 'png' });
      await Bun.write(`bench/out/${f}.png`, Buffer.from(shot.data, 'base64'));
    }
    check('sitting', sb && sa && hipB < 0.25 && hipA < 0.25, `seated in their own game ${sb}, the hips ${hipB.toFixed(2)} m over the deck; drawn in the owner's: seated ${sa}, ${hipA.toFixed(2)} m`);
    const y1 = await deckY(a.cdp), p1 = (await deckIn(a.cdp))!, moved = Math.hypot(p1.x - p0.x, p1.z - p0.z);
    await keep('sit');
    check('weight', y0 - y1 > 0.005 && moved < 0.02, `the owner's deck ${((y0 - y1) * 1000).toFixed(1)} mm lower with them on it (the mean of 1 s; it moved ${(moved * 1000).toFixed(0)} mm meanwhile)`);
    // (the first player takes it by its board, 0.9 m behind it, and walks away 3 s: it goes board first, the rider facing them)
    await behind();
    await Bun.sleep(500);
    const took = await evalIn<boolean>(a.cdp, `${SES}.haul(window.__hyrule.cam.hero)`);
    // (in hand: the cart key's hint is to let go)
    await Bun.sleep(300);
    const holding = await promptIn(a.cdp);
    const from = (await deckIn(a.cdp))!;
    await evalIn(a.cdp, 'window.__track = []');
    await evalIn(b.cdp, 'window.__track = []');
    await a.cdp.send('Input.dispatchKeyEvent', { type: 'keyDown', code: 'KeyW', key: 'w', windowsVirtualKeyCode: 87 });
    let worstB = 0, worstA = 0, apart = 0;
    for (let i = 0; i < 30; i++) {
      await Bun.sleep(100);
      const [[h, d1], [r, d2]] = [await both(b.cdp, 'hero'), await both(a.cdp, 'rival')];
      worstB = Math.max(worstB, off(h, d1)); worstA = Math.max(worstA, off(r, d2));
      if (d1 && d2) apart = Math.max(apart, Math.hypot(d1.x - d2.x, d1.z - d2.z));
    }
    await a.cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', code: 'KeyW', key: 'w', windowsVirtualKeyCode: 87 });
    const [ta, tb] = [await evalIn<number[][]>(a.cdp, 'window.__track.splice(0)'), await evalIn<number[][]>(b.cdp, 'window.__track.splice(0)')];
    await evalIn(b.cdp, 'window.__track = null');
    const to = (await deckIn(a.cdp))!, went = Math.hypot(to.x - from.x, to.z - from.z);
    // (stopped, it stops under the hands; braked there, then let go of)
    await Bun.sleep(1000);
    const hold = `(() => { const s = ${SES}, h = window.__hyrule.cam.hero, q = s.carted[5]; return 'hauling ' + s.hauling + ', braked ' + s.braked + ', the board ' + Math.hypot(q.x - h.x, q.z - h.z).toFixed(2) + ' m from the hero level, ' + (q.y - h.y).toFixed(2) + ' m up; let go at ' + JSON.stringify(window.__let ?? []); })()`;
    const before = await evalIn<string>(a.cdp, hold);
    const set = await brake();
    tracks.stopOwner = await evalIn<number[][]>(a.cdp, 'window.__track.splice(0)');
    await evalIn(a.cdp, 'window.__track = null');
    console.log(`the brake after the haul: ${set ? 'took' : 'DID NOT TAKE'}; before it ${before}; after it ${await evalIn<string>(a.cdp, hold)}`);
    // (let go of, if still in hand: taken up again, the brake would be let off)
    await evalIn(a.cdp, `${SES}.hauling && ${SES}.haul(window.__hyrule.cam.hero)`);
    check('hauled', took && went > 2 && worstB < 0.01 && worstA < 0.02,
      `taken by its board ${took}; it went ${went.toFixed(2)} m in 3 s; the rider at most ${worstB.toFixed(4)} m off the seat in their game, ${worstA.toFixed(4)} m in the owner's (the two games' decks at most ${apart.toFixed(2)} m apart, read one after the other)`);
    // (how evenly the rider goes, step by step, in each game: their camera follows them)
    const even = (t: number[][], k: number) => {
      const d = t.slice(1).map((p, i) => Math.hypot(p[k] - t[i][k], p[k + 1] - t[i][k + 1])).filter((v) => Number.isFinite(v));
      const m = [...d].sort((p, q) => p - q)[Math.floor(d.length / 2)] ?? NaN;
      return `${d.length} steps, the median ${(m * 1000).toFixed(1)} mm, the most ${(Math.max(...d) * 1000).toFixed(1)} mm, still in ${d.filter((v) => v < 0.25 * m).length}`;
    };
    console.log(`the rider as they went: in their own game ${even(tb, 1)}; in the owner's ${even(ta, 3)}`);
    console.log(`the deck as it went: in the rider's game ${even(tb, 5)}; in the owner's ${even(ta, 5)}; the hauler in the owner's ${even(ta, 1)}`);
    mkdirSync('bench/out', { recursive: true });
    tracks.haulOwner = ta; tracks.haulRider = tb;
    await Bun.sleep(1500);
    if (LATE) {
      // (a third player joins now, beside the cart: told it as it was left, its brake and its rider, who sat before it
      // went)
      const c = await join('Charlie', 2);
      try {
        await waitFor(c.cdp, `window.__hyrule.seed === ${seed}`, 'the joiner in the seed', 40_000);
        const dp = (await deckIn(a.cdp))!, at = turned(dp, [4, 0, 0]);
        await stand(c.cdp, at[0], at[2], Math.atan2(dp.x - at[0], dp.z - at[2]));
        await waitFor(c.cdp, DECK, "the joiner's copy of the cart", 30_000);
        await Bun.sleep(3000);
        const [dc, da2] = [(await deckIn(c.cdp))!, (await deckIn(a.cdp))!];
        const [wheels, braked, bound] = await evalIn<[number, boolean, number[] | null]>(c.cdp, `(() => { const s = ${SES}, d = ${DECK}, t = s.sitters.get(${ix}); return [s.stuck.decks.get(d)?.on.length ?? 0, s.stuck.braked(d), t?.body ? [t.body.x, t.body.y, t.body.z] : null]; })()`);
        const gapC = Math.hypot(dc.x - da2.x, dc.y - da2.y, dc.z - da2.z);
        check('late joiner', gapC < 0.05 && wheels === 4 && braked && off(bound, dc) < 0.02,
          `its copy of the cart ${gapC.toFixed(3)} m from the owner's, on ${wheels} wheels, braked ${braked}; the rider (sat ${went.toFixed(2)} m back) ${bound ? `held ${off(bound, dc).toFixed(4)} m off its seat` : 'NOT FOUND'}`);
      } finally {
        await c.chrome.close();
      }
    }
    const p3 = (await deckIn(a.cdp))!, y3 = await deckY(a.cdp);
    // (the jump key stands them up)
    await record();
    await tap(b.cdp, 'Space', ' ', 32);
    await Bun.sleep(300);
    const [still, cl] = await evalIn<[boolean, boolean]>(b.cdp, `[${SES}.seated, window.__hyrule.cam.hero.clinging]`);
    await Bun.sleep(1500);
    const left = await evalIn<number>(a.cdp, `${SES}.sitters.size`), y4 = await deckY(a.cdp), p4 = (await deckIn(a.cdp))!, moved4 = Math.hypot(p4.x - p3.x, p4.z - p3.z);
    await keep('stand');
    const [sb2, hipB2] = await evalIn<[boolean, number]>(b.cdp, hips), [sa2, hipA2] = await evalIn<[boolean, number]>(a.cdp, rivalHips);
    check('standing', !sb2 && !sa2 && hipB2 > 0.7 && hipA2 > 0.7, `seated in their own game ${sb2}, the hips ${hipB2.toFixed(2)} m over the feet; drawn in the owner's: seated ${sa2}, ${hipA2.toFixed(2)} m`);
    await Bun.write('bench/out/seat-tracks.json', JSON.stringify(tracks));
    hints.push(await promptIn(b.cdp));
    // (by the board, its brake set: the action key lets it off, the cart key takes it; taken, the cart key lets go)
    check('hint', !hints[0].includes('|Sit') && hints[0].includes('E|Let off the brake') && hints[0].includes("'  Haul") && holding.includes("'|Let go")
      && hints[1].includes('E|Sit') && hints[2].includes('E|Stand up') && !hints[3].includes('Stand up'),
      `the owner by the board "${hints[0]}", the cart in hand "${holding}"; the rider beside the deck "${hints[1]}", sat "${hints[2]}", stood up "${hints[3]}"`);
    check('stood up', !still && !cl && left === 0 && set && y4 - y3 > 0.005 && moved4 < 0.02, `seated ${still}, clinging ${cl}; the owner's game holds ${left} told rider(s); its deck (braked again: ${set}) ${((y4 - y3) * 1000).toFixed(1)} mm higher, moved ${(moved4 * 1000).toFixed(0)} mm`);
    // (sat again, then this player's crate thrown at them in their own game from their left, at its highest as it meets them
    // (as tests/physicsCart.test.ts throws it): at 4 m/s a knock and they stay on; at 8 m/s thrown limp off it, and the
    // owner's game lets their body go)
    if (!(await evalIn<boolean>(b.cdp, `${SES}.seated`))) {
      const d1 = (await deckIn(b.cdp))!, by1 = turned(d1, [1, 0, 0.1]);
      await stand(b.cdp, by1[0], by1[2], Math.atan2(d1.x - by1[0], d1.z - by1[2]));
      await Bun.sleep(800);
      await tap(b.cdp, 'KeyE', 'e', 69);
      await Bun.sleep(1500);
    }
    const throwAt = async (v: number) => {
      const [hx, hy, hz, yaw] = await evalIn<number[]>(b.cdp, `(() => { const h = window.__hyrule.cam.hero; return [h.x, h.y, h.z, h.yaw]; })()`);
      const lx = -Math.cos(yaw), lz = Math.sin(yaw), t = 0.15, d = 0.75 + v * t, g = PLAYER.gravity, feet = hy - PLAYER.groundBias, gx = hx + lx * 5, gz = hz + lz * 5;
      const thrown = await evalIn<boolean>(b.cdp, `(() => { const s = ${SES}; if (!s.conjure({ x: ${gx}, y: ${E(gx, gz) + PLAYER.groundBias}, z: ${gz}, yaw: ${Math.atan2(lx, lz)} })) return false;
        const c = s.mine; c.x = ${hx + lx * d}; c.y = ${feet + 0.5 - (g * t * t) / 2}; c.z = ${hz + lz * d}; c.vx = ${-lx * v}; c.vy = ${g * t}; c.vz = ${-lz * v};
        c.wx = 0; c.wy = 0; c.wz = 0; c.state = 'flying'; c.still = 0; c.struck = 0; window.__acts = new Set(); window.__h0 = window.__hyrule.combat.health; return true; })()`);
      for (let i = 0; i < 30; i++) { await evalIn(b.cdp, 'window.__acts.add(window.__hyrule.combat.act)'); await Bun.sleep(50); }
      return { thrown, acts: await evalIn<string[]>(b.cdp, '[...window.__acts]'), lost: await evalIn<number>(b.cdp, 'window.__h0 - window.__hyrule.combat.health'), seated: await evalIn<boolean>(b.cdp, `${SES}.seated`) };
    };
    const sat2 = await evalIn<boolean>(b.cdp, `${SES}.seated`);
    const soft = await throwAt(4);
    await Bun.sleep(2500);
    const hard = await throwAt(8);
    await Bun.sleep(1500);
    const held = await evalIn<number>(a.cdp, `${SES}.sitters.size`);
    check('struck sat', sat2 && soft.thrown && soft.acts.includes('hurt') && !soft.acts.includes('thrown') && soft.lost === 1 && soft.seated
      && hard.thrown && hard.acts.includes('thrown') && hard.lost > 0 && !hard.seated && held === 0,
      `sat again ${sat2}; a crate at 4 m/s: ${soft.acts.join(', ')}, ${soft.lost} quarter(s) lost, seated ${soft.seated}; at 8 m/s: ${hard.acts.join(', ')}, ${hard.lost} lost, seated ${hard.seated}; the owner's game holds ${held} told rider(s)`);
    check('page errors', errs.length === 0, errs.join(' | ') || 'none');
  } else if (SHOVE) {
    stones = [];
    const camp = spawnCamp(seed);
    if (!camp) throw new Error('no spawn camp');
    const E = (x: number, z: number) => elevation(x, z, seed, 0);
    const check = (what: string, good: boolean, how: string) => { console.log(`${what}: ${good ? 'ok' : 'FAILED'}: ${how}`); if (!good) ok = false; };
    const errs: string[] = [];
    for (const p of [a, b]) p.cdp.on('Runtime.exceptionThrown', (e) => { errs.push((e as { exceptionDetails: { text: string } }).exceptionDetails.text); });
    // (level dry land 12 to 150 m from the spawn camp: within 10 % for 1 m either side, 1 m back and 8 m on along +z)
    let L: [number, number] | null = null;
    for (let d = 12; d < 150 && !L; d += 2) for (let k = 0; k < 48 && !L; k++) {
      const x = camp.x + d * Math.cos(k * Math.PI / 24), z = camp.z + d * Math.sin(k * Math.PI / 24);
      let worst = 0;
      for (let t = -1; t <= 8; t++) for (const o of [-1, 0, 1]) worst = Math.max(worst, slope(x + o, z + t, seed));
      if (worst < 0.1 && E(x, z) > waterLevel(x, z, seed) + 1) L = [x, z];
    }
    if (!L) throw new Error('no level land');
    const [X, Z] = L;
    const stand = (cdp: CDPSession, x: number, z: number, yaw: number) => evalIn(cdp, `(() => { const c = window.__hyrule.cam, h = c.hero; h.x = ${x}; h.y = ${E(x, z) + PLAYER.groundBias}; h.z = ${z}; h.vx = 0; h.vy = 0; h.vz = 0; h.yaw = ${yaw}; c.yaw = ${yaw}; c.pitch = 0.1; })()`);
    const heroIn = (cdp: CDPSession) => evalIn<[number, number]>(cdp, `[window.__hyrule.cam.hero.x, window.__hyrule.cam.hero.z]`);
    // (the first facing +z, the second 3 m on facing them; 3 s for each to see the other where they stand)
    await stand(a.cdp, X, Z, 0);
    await stand(b.cdp, X, Z + 3, Math.PI);
    await Bun.sleep(3000);
    const track = `(() => { const c = window.__hyrule.combat, step = c.step, w = window; w.__track = []; c.step = function (dt, i) { const r = step.call(this, dt, i); const h = window.__hyrule.cam.hero, o = c.rivals[0]?.body; w.__track.push([performance.now(), h.x, h.z, o ? o.x : NaN, o ? o.z : NaN]); return r; }; })()`;
    for (const p of [a, b]) await evalIn(p.cdp, track);
    const sees = await evalIn<number[] | null>(a.cdp, `(() => { const o = window.__hyrule.combat.rivals[0]?.body; return o ? [o.x, o.z] : null; })()`);
    check('the first sees the second', !!sees && Math.hypot(sees[0] - X, sees[1] - Z - 3) < 0.5, sees ? `${Math.hypot(sees[0] - X, sees[1] - Z - 3).toFixed(3)} m from where they stand` : 'not at all');
    const b0 = await heroIn(b.cdp);
    await a.cdp.send('Input.dispatchKeyEvent', { type: 'keyDown', code: 'KeyW', key: 'w', windowsVirtualKeyCode: 87 });
    await Bun.sleep(2500);
    await a.cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', code: 'KeyW', key: 'w', windowsVirtualKeyCode: 87 });
    const b1 = await heroIn(b.cdp);
    await Bun.sleep(500);
    const b2 = await heroIn(b.cdp);
    await Bun.sleep(1000);
    const b3 = await heroIn(b.cdp), a3 = await heroIn(a.cdp);
    const ta = await evalIn<number[][]>(a.cdp, `window.__track`), tb = await evalIn<number[][]>(b.cdp, `window.__track`);
    const seen = ta.filter((r) => r[3] === r[3]), least = Math.min(...seen.map((r) => Math.hypot(r[1] - r[3], r[2] - r[4])));
    const every = (t: number[][], i: number) => t.filter((_, k) => k % 15 === 0).map((r) => (r[i] - (i === 2 || i === 4 ? Z : X)).toFixed(2)).join(' ');
    console.log(`the first's game, every 15 frames (z from the first's start): the first ${every(ta, 2)}; the second as seen ${every(ta, 4)}`);
    console.log(`the second's game: the second ${every(tb, 2)}; the first as seen ${every(tb, 4)}`);
    check('not through them in the first’s game', seen.length > 0 && least >= 0.6, `nearest ${least.toFixed(3)} m between their middles there`);
    check('pushed in the second’s own game', b1[1] - b0[1] >= 1, `the second went ${(b1[1] - b0[1]).toFixed(2)} m on, ${(b1[0] - b0[0]).toFixed(2)} m aside while the first walked into them; the first ended ${(a3[1] - Z).toFixed(2)} m on`);
    check('stops once the first stops', Math.hypot(b3[0] - b2[0], b3[1] - b2[1]) < 0.3, `${Math.hypot(b3[0] - b2[0], b3[1] - b2[1]).toFixed(3)} m between 0.5 s and 1.5 s after`);
    console.log(`page errors: ${errs.length ? errs.join(' | ') : 'none'}`);
    if (errs.length) ok = false;
  } else if (PROP) {
    // stood at the spawn camp, the first client waits for its objects to have bodies, then reads them from the game
    const camp = spawnCamp(seed);
    if (!camp) throw new Error('no spawn camp');
    const y0 = elevation(camp.x, camp.z + 5, seed, 0) + PLAYER.groundBias;
    await evalIn(a.cdp, `(() => { const c = window.__hyrule.cam, h = c.hero; h.x = ${camp.x}; h.y = ${y0}; h.z = ${camp.z + 5}; h.vx = 0; h.vy = 0; h.vz = 0; })()`);
    await waitFor(a.cdp, `window.__hyrule.freeRocks().some((r) => r.tier === ${PROP_TIER})`, 'the camp\'s objects in play', 30_000);
    await Bun.sleep(3000);
    const free = await evalIn<RockBody[]>(a.cdp, `window.__hyrule.freeRocks().filter((r) => r.tier === ${PROP_TIER}).map((r) => ({ tier: r.tier, ix: r.ix, iz: r.iz, key: r.key, x: r.x, y: r.y, z: r.z, reach: r.reach, height: r.height, size: r.size, state: r.state }))`);
    stones = free.filter((r) => stoneClass(r) === 2).sort((p, q) => Math.hypot(p.x - camp.x, p.z - camp.z) - Math.hypot(q.x - camp.x, q.z - camp.z)).slice(0, 3);
    console.log(`camp at ${camp.x.toFixed(0)}, ${camp.z.toFixed(0)}: ${free.length} objects in play, ${stones.length} liftable`);
    if (stones.length < 3) throw new Error(`only ${stones.length} liftable objects in play at the camp`);
    // the camera turned to the objects, a few metres out from the fire, towards them
    const yaw = Math.atan2(free.reduce((m, r) => m + r.x, 0) / free.length - camp.x, free.reduce((m, r) => m + r.z, 0) / free.length - camp.z);
    await evalIn(a.cdp, `(() => { const c = window.__hyrule.cam, h = c.hero; h.x = ${camp.x + Math.sin(yaw) * 3.5}; h.z = ${camp.z + Math.cos(yaw) * 3.5}; h.y = ${elevation(camp.x + Math.sin(yaw) * 3.5, camp.z + Math.cos(yaw) * 3.5, seed, 0) + PLAYER.groundBias}; h.yaw = ${yaw}; c.yaw = ${yaw}; c.pitch = 0.1; })()`);
    await Bun.sleep(1500);
    mkdirSync('bench/out', { recursive: true });
    const shot = await a.cdp.send<{ data: string }>('Page.captureScreenshot', { format: 'png' });
    await Bun.write('bench/out/props.png', Buffer.from(shot.data, 'base64'));
    if (STICK) {
      const [A, B] = free.filter((f) => Math.abs(f.size - 0.8) < 0.01);
      const stand = (x: number, z: number, yaw: number) => evalIn(a.cdp, `(() => { const c = window.__hyrule.cam, h = c.hero; h.x = ${x}; h.y = ${elevation(x, z, seed, 0) + PLAYER.groundBias}; h.z = ${z}; h.vx = 0; h.vy = 0; h.vz = 0; h.yaw = ${yaw}; c.yaw = ${yaw}; c.pitch = 0.1; })()`);
      const settled = async (r: RockBody) => { await waitFor(a.cdp, `window.__hyrule.freeRocks().find((r) => r.tier === ${r.tier} && r.iz === ${r.iz} && r.ix === ${r.ix})?.state === 'loose'`, 'the crate at rest', 15_000); await Bun.sleep(1500); };
      /** Lift A (from the side away from B), carry it to `far` m from B on A's side, arm it or not, put it down. */
      const move = async (far: number, arm: boolean) => {
        const at = (await rockIn(a.cdp, A))!, b = (await rockIn(a.cdp, B))!;
        const d = Math.hypot(at.x - b.x, at.z - b.z), ux = (at.x - b.x) / d, uz = (at.z - b.z) / d;
        await stand(at.x + ux * (0.6 + A.reach), at.z + uz * (0.6 + A.reach), Math.atan2(-ux, -uz));
        await Bun.sleep(500);
        await tap(a.cdp, 'KeyE', 'e', 69);
        await waitFor(a.cdp, `window.__hyrule.combat.act === 'carry'`, 'the crate in hand', 5000);
        await stand(b.x + ux * (0.4 + A.reach + far), b.z + uz * (0.4 + A.reach + far), Math.atan2(-ux, -uz));
        await Bun.sleep(300);
        if (arm) { await tap(a.cdp, 'KeyK', 'k', 75); await Bun.sleep(200); }
        await tap(a.cdp, 'KeyE', 'e', 69);
        await Bun.sleep(1500);
        await settled(A);
      };
      /** Walk into A for 2 s, across the line from B to A, away from the fire: how far A went, and the two clients' gaps. */
      const walkInto = async () => {
        const at = (await rockIn(a.cdp, A))!;
        const d = Math.hypot(at.x - camp.x, at.z - camp.z), vx = (at.x - camp.x) / d, vz = (at.z - camp.z) / d;
        await stand(at.x - vx * 1.5, at.z - vz * 1.5, Math.atan2(vx, vz));
        await Bun.sleep(500);
        await a.cdp.send('Input.dispatchKeyEvent', { type: 'keyDown', code: 'KeyW', key: 'w', windowsVirtualKeyCode: 87 });
        await Bun.sleep(2000);
        await a.cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', code: 'KeyW', key: 'w', windowsVirtualKeyCode: 87 });
        await Bun.sleep(2500);
        const now = (await rockIn(a.cdp, A))!;
        const gaps: number[] = [];
        for (const r of [A, B]) { const m = (await rockIn(a.cdp, r))!, t = await rockIn(b.cdp, r); gaps.push(t ? Math.hypot(m.x - t.x, m.y - t.y, m.z - t.z) : Infinity); }
        const o = (await rockIn(a.cdp, B))!;
        return { moved: Math.hypot(now.x - at.x, now.z - at.z), apart: Math.hypot(now.x - o.x, now.y - o.y, now.z - o.z), gap: Math.max(...gaps) };
      };
      // (a stuck pair is too heavy to slide but can pivot about its far end, so the test is that the two stay as far apart as they were)
      const between = async () => { const p = (await rockIn(a.cdp, A))!, o = (await rockIn(a.cdp, B))!; return Math.hypot(p.x - o.x, p.y - o.y, p.z - o.z); };
      await move(0.7, true);
      const d1 = await between(), one = await walkInto();
      console.log(`stuck: A put down ${d1.toFixed(2)} m from B; walked into, A moved ${one.moved.toFixed(2)} m and is ${one.apart.toFixed(2)} m from B; the other player's crates within ${one.gap.toFixed(3)} m`);
      await move(3, false);
      const d2 = await between(), two = await walkInto();
      console.log(`lifted off and put down alone, not armed: A ${d2.toFixed(2)} m from B; walked into, A moved ${two.moved.toFixed(2)} m and is ${two.apart.toFixed(2)} m from B; the other player's crates within ${two.gap.toFixed(3)} m`);
      const good = Math.abs(one.apart - d1) < 0.05 && one.gap <= 0.5 && two.moved > 0.8 && two.gap <= 0.5;
      console.log(`stick: ${good ? 'ok' : 'FAILED'}`);
      if (!good) ok = false;
      stones = [];
    }
    if (PORTAL) {
      type End = { x: number; y: number; z: number; yaw: number };
      const stand = (x: number, z: number, yaw: number) => evalIn(a.cdp, `(() => { const c = window.__hyrule.cam, h = c.hero; h.x = ${x}; h.y = ${elevation(x, z, seed, 0) + PLAYER.groundBias}; h.z = ${z}; h.vx = 0; h.vy = 0; h.vz = 0; h.yaw = ${yaw}; c.yaw = ${yaw}; c.pitch = 0.1; })()`);
      const gentle = (t: number, ds: number[]) => ds.every((d) => slope(camp.x + Math.sin(t) * d, camp.z + Math.cos(t) * d, seed) < 0.3);
      const mid = Math.atan2(free.reduce((m, r) => m + r.x, 0) / free.length - camp.x, free.reduce((m, r) => m + r.z, 0) / free.length - camp.z) + Math.PI;
      const turns = [...Array(12)].map((_, k) => (k % 2 ? -1 : 1) * Math.ceil(k / 2) * Math.PI / 6);
      const way = mid + (turns.find((t) => gentle(mid + t, [10.5, 13.5, 16])) ?? 0);
      const D2 = FAR ? 60 : 16;
      const way2 = way + Math.PI / 2 + (turns.find((t) => gentle(way + Math.PI / 2 + t, [D2, D2 + 1.5, D2 + 6, D2 + 12])) ?? 0);
      const at = (t: number, d: number): [number, number] => [camp.x + Math.sin(t) * d, camp.z + Math.cos(t) * d];
      const plant = () => evalIn<End[]>(a.cdp, `(() => { const c = window.__hyrule.combat; c.portals.plant('veil', c.hero, c.time, window.__hyrule.seed); const p = c.portals.pairs[0]; return p ? [p.a, p.b].filter(Boolean).map((e) => ({ x: e.x, y: e.y, z: e.z, yaw: e.yaw })) : []; })()`);
      // the crate in hand
      const A = free.find((f) => Math.abs(f.size - 0.8) < 0.01)!, dA = Math.hypot(A.x - camp.x, A.z - camp.z), ax = (A.x - camp.x) / dA, az = (A.z - camp.z) / dA;
      await stand(A.x - ax * (0.6 + A.reach), A.z - az * (0.6 + A.reach), Math.atan2(ax, az));
      await Bun.sleep(500);
      await tap(a.cdp, 'KeyE', 'e', 69);
      await waitFor(a.cdp, `window.__hyrule.combat.act === 'carry'`, 'the crate in hand', 5000);
      // the pair
      await stand(...at(way, 12), way);
      await Bun.sleep(400);
      await plant();
      await stand(...at(way2, D2), way2);
      await Bun.sleep(400);
      const ends = await plant(), linked = Date.now();
      if (ends.length !== 2) throw new Error(`the pair is not linked (${ends.length} portals)`);
      const [p1, p2] = ends;
      await waitFor(b.cdp, `window.__hyrule.combat.portals.pairs.some((p) => p.b)`, 'the other player seeing the linked pair', 5000);
      // the throw, from 3 m behind the first
      await stand(...at(way, 10.5), way);
      await Bun.sleep(500);
      await tap(a.cdp, 'KeyJ', 'j', 74);
      const threw = (Date.now() - linked) / 1000;
      let flew = false, mine: Seen = null;
      const until = Date.now() + 12_000;
      while (Date.now() < until) {
        mine = await rockIn(a.cdp, A);
        if (mine?.state === 'flying' || mine?.state === 'rolling') flew = true;
        if (flew && (!mine || mine.state === 'loose')) break;
        await Bun.sleep(50);
      }
      await Bun.sleep(1000);
      mine = await rockIn(a.cdp, A);
      let on = NaN, hungOver = NaN;
      if (FAR && mine) {
        // it waits in the air at the far side; the hero comes (3 m behind the far portal), and it moves on
        const hung = mine, f = (m: NonNullable<Seen>) => (m.x - p2.x) * Math.sin(p2.yaw) + (m.z - p2.z) * Math.cos(p2.yaw);
        hungOver = hung.y - elevation(hung.x, hung.z, seed, 0);
        await stand(p2.x - Math.sin(p2.yaw) * 3, p2.z - Math.cos(p2.yaw) * 3, p2.yaw);
        const till = Date.now() + 15_000;
        let moved = false;
        while (Date.now() < till) {
          mine = await rockIn(a.cdp, A);
          if (mine && mine.state !== 'loose') moved = true;
          if (moved && mine?.state === 'loose') break;
          await Bun.sleep(50);
        }
        await Bun.sleep(1000);
        mine = await rockIn(a.cdp, A);
        if (mine) on = f(mine) - f(hung);
        console.log(`far: it waited ${Math.hypot(hung.x - p2.x, hung.z - p2.z).toFixed(2)} m from the second portal, its middle ${hungOver.toFixed(2)} m over the land; when the hero came it went on ${on.toFixed(2)} m along the portal's facing`);
      }
      const theirs = await rockIn(b.cdp, A);
      const d1 = mine ? Math.hypot(mine.x - p1.x, mine.z - p1.z) : NaN, d2 = mine ? Math.hypot(mine.x - p2.x, mine.z - p2.z) : NaN;
      const front = mine ? (mine.x - p2.x) * Math.sin(p2.yaw) + (mine.z - p2.z) * Math.cos(p2.yaw) : NaN;
      const gap = mine && theirs ? Math.hypot(mine.x - theirs.x, mine.y - theirs.y, mine.z - theirs.z) : Infinity;
      const good = flew && threw <= 12 && (FAR ? on > 1.5 && d2 <= 40 : d2 <= 15) && d1 > 12 && gap <= 0.5 && !!mine && mine.y - elevation(mine.x, mine.z, seed, 0) < 0.6;
      console.log(`portals ${Math.hypot(p1.x - p2.x, p1.z - p2.z).toFixed(1)} m apart; thrown ${threw.toFixed(1)} s after the link; the crate lies ${d2.toFixed(2)} m from the second (${front.toFixed(2)} m before its front), ${d1.toFixed(2)} m from the first, its middle ${mine ? (mine.y - elevation(mine.x, mine.z, seed, 0)).toFixed(2) : '?'} m over the land; the other player's ${gap.toFixed(3)} m from it`);
      console.log(`portal: ${good ? 'ok' : 'FAILED'}`);
      if (!good) ok = false;
      stones = [];
    }
    if (BREAK) {
      const A = free.find((f) => Math.abs(f.size - 0.8) < 0.01)!;
      const before = [!!(await rockIn(a.cdp, A)), !!(await rockIn(b.cdp, A))];
      // (let go 6 m up by the bench: no throw of the hero's is that sure a blow)
      await evalIn(a.cdp, `(() => { const r = window.__hyrule.freeRocks().find((r) => r.tier === ${A.tier} && r.ix === ${A.ix} && r.iz === ${A.iz}); r.y += 6; r.vx = 0; r.vy = 0; r.vz = 0; r.still = 0; r.state = 'flying'; })()`);
      let gone = false;
      const until = Date.now() + 8000;
      while (Date.now() < until && !gone) { gone = !(await rockIn(a.cdp, A)); await Bun.sleep(50); }
      await Bun.sleep(1000);
      const theirs = await rockIn(b.cdp, A);
      console.log(`break: the 0.8 m crate let fall 6 m is ${gone ? 'gone' : 'still there'}; the other player's is ${theirs ? 'still there' : 'gone'}`);
      const good = before[0] && before[1] && gone && !theirs;
      console.log(`break: ${good ? 'ok' : 'FAILED'}`);
      if (!good) ok = false;
      stones = [];
    }
    if (BIG) {
      type Named = { tier: number; ix: number; iz: number; x: number; y: number; z: number; size: number } | null;
      const errs: string[] = [];
      a.cdp.on('Runtime.exceptionThrown', (p) => { errs.push((p as { exceptionDetails: { text: string } }).exceptionDetails.text); });
      const find = (q: string) => evalIn<Named>(a.cdp, `(() => { const r = window.__hyrule.freeRocks().find((r) => r.tier === ${PROP_TIER} && ${q}); return r ? { tier: r.tier, ix: r.ix, iz: r.iz, x: r.x, y: r.y, z: r.z, size: r.size } : null; })()`);
      const C = await find(`r.kind === ${ROCK_KINDS.indexOf('crate')} && r.size > 1.2`), barrel = await find(`r.kind === ${ROCK_KINDS.indexOf('barrel')} && r.ay >= 0.5`);
      // (every impact the game hears from here on, and what broke)
      await evalIn(a.cdp, `(() => { const c = window.__hyrule.combat, step = c.step, w = window; w.__heard = []; c.step = function (dt, i) { const r = step.call(this, dt, i); for (let k = 0; k < this.eventCount; k++) { const e = this.events[k]; if (e.type === 'impact') w.__heard.push([e.m, e.n, e.a, e.x, e.z, performance.now()]); } return r; }; })()`);
      const SPL = 'window.__hyrule.combat.rockPhysics.splinters.list';
      if (!C || !barrel) { console.log(`big: FAILED: the big crate ${C ? 'found' : 'not found'}, the barrel ${barrel ? 'found' : 'not found'}`); ok = false; }
      else {
        const gone = async (cdp: CDPSession, r: NonNullable<Named>, ms: number) => { const until = Date.now() + ms; while (Date.now() < until) { if (!(await rockIn(cdp, r as RockBody))) return true; await Bun.sleep(50); } return false; };
        // the barrel set alight
        const n0 = await evalIn<number>(a.cdp, `${SPL}.length`), t0 = Date.now();
        const lit = await evalIn<boolean>(a.cdp, `window.__hyrule.combat.rockPhysics.ignite(${barrel.x}, ${barrel.y}, ${barrel.z}, 0.1)`);
        const burnt = await gone(a.cdp, barrel, 10_000), took = (Date.now() - t0) / 1000, t1 = Date.now();
        // (the other player's, as soon as it goes: up to 5 s)
        const theirs = !(await gone(b.cdp, barrel, 5000)), late = (Date.now() - t1) / 1000;
        await Bun.sleep(500);
        const staves = await evalIn<boolean[]>(a.cdp, `${SPL}.slice(${n0}).map((p) => p.charred)`);
        const bOk = lit && burnt && staves.length === 10 && staves.every(Boolean) && !theirs;
        console.log(`the barrel (${barrel.size.toFixed(2)} m) set alight: ${bOk ? 'ok' : 'FAILED'}: lit ${lit}, broke ${burnt ? `${took.toFixed(1)} s on` : 'not'}, into ${staves.length} pieces, ${staves.filter(Boolean).length} charred; the other player's ${theirs ? 'still there 5 s on' : `gone ${late.toFixed(2)} s after`}`);
        if (!bOk) ok = false;
        // the big crate struck by the hero's swing, facing it from 0.6 m off its side
        const h0 = await evalIn<[number, number]>(a.cdp, `[window.__hyrule.cam.hero.x, window.__hyrule.cam.hero.z]`);
        const dx = h0[0] - C.x, dz = h0[1] - C.z, d = Math.hypot(dx, dz), off = 0.5 * C.size + 0.6, sx = C.x + dx / d * off, sz = C.z + dz / d * off, yaw = Math.atan2(-dx, -dz);
        await evalIn(a.cdp, `(() => { const c = window.__hyrule.cam, h = c.hero; h.x = ${sx}; h.y = ${elevation(sx, sz, seed, 0) + PLAYER.groundBias}; h.z = ${sz}; h.vx = 0; h.vy = 0; h.vz = 0; h.yaw = ${yaw}; c.yaw = ${yaw}; })()`);
        await Bun.sleep(800);
        const n1 = await evalIn<number>(a.cdp, `${SPL}.length`);
        await evalIn(a.cdp, `window.__heard.length = 0`);
        await tap(a.cdp, 'KeyJ', 'j', 74);
        const cut = await gone(a.cdp, C, 3000), t2 = Date.now();
        const theirs2 = !(await gone(b.cdp, C, 5000)), late2 = (Date.now() - t2) / 1000;
        await Bun.sleep(Math.max(0, 2000 - (Date.now() - t2)));
        const boards = (await evalIn<number>(a.cdp, `${SPL}.length`)) - n1;
        const heard = (await evalIn<number[][]>(a.cdp, `window.__heard.slice()`)).filter((e) => Math.hypot(e[3] - C.x, e[4] - C.z) < 8);
        const cOk = cut && boards === 8 && !theirs2 && heard.length >= 3 && heard.every((e) => e[0] === WOOD);
        console.log(`the big crate (${C.size.toFixed(2)} m) struck by a swing: ${cOk ? 'ok' : 'FAILED'}: ${cut ? 'broke' : 'whole'}, ${boards} boards; the other player's ${theirs2 ? 'still there 5 s on' : `gone ${late2.toFixed(2)} s after`}; heard ${heard.length} after: ${heard.map((e) => `${MATTER[e[0]]} on ${MATTER[e[1]]} ${e[2].toFixed(2)}`).join(', ')}`);
        if (!cOk) ok = false;
      }
      console.log(`page errors: ${errs.length ? errs.join(' | ') : 'none'}`);
      if (errs.length) ok = false;
      stones = [];
    }
    if (KINDLE) {
      type Named = { tier: number; ix: number; iz: number; x: number; y: number; z: number; size: number } | null;
      const errs: string[] = [];
      a.cdp.on('Runtime.exceptionThrown', (p) => { errs.push((p as { exceptionDetails: { text: string } }).exceptionDetails.text); });
      const C = 'window.__hyrule.combat', RP = `${C}.rockPhysics`, SPL = `${RP}.splinters.list`;
      const find = (q: string) => evalIn<Named>(a.cdp, `(() => { const r = window.__hyrule.freeRocks().find((r) => r.tier === ${PROP_TIER} && ${q}); return r ? { tier: r.tier, ix: r.ix, iz: r.iz, x: r.x, y: r.y, z: r.z, size: r.size } : null; })()`);
      const alight = (cdp: CDPSession, r: NonNullable<Named>) => evalIn<boolean>(cdp, `[...${RP}.alight].some((r) => r.tier === ${r.tier} && r.ix === ${r.ix} && r.iz === ${r.iz})`);
      const gone = async (cdp: CDPSession, r: NonNullable<Named>, ms: number) => { const until = Date.now() + ms; while (Date.now() < until) { if (!(await rockIn(cdp, r as RockBody))) return true; await Bun.sleep(50); } return false; };
      // (each step: the hits each game's hero lands, and the foes the bench holds dazed where it put them, kept
      // awake (the engine puts foes away without WebGPU), no camp woken)
      for (const cdp of [a.cdp, b.cdp]) await evalIn(cdp, `(() => { const c = ${C}, step = c.step, w = window; w.__hits = []; w.__held = []; c.step = function (dt, i) { if (w.__held.length) { this.foesOn = true; this.campsOn = false; } for (const f of w.__held) { f.roused = true; f.mind = 'stun'; f.t = 0; f.move = -1; f.draw = 0; } const r = step.call(this, dt, i); for (let k = 0; k < this.eventCount; k++) { const e = this.events[k]; if (e.type === 'hit') w.__hits.push([e.x, e.y, e.z, e.a]); } return r; }; })()`);
      // (the hero stood 0.6 m off r's side, facing it)
      const stand = async (r: NonNullable<Named>) => {
        const h0 = await evalIn<[number, number]>(a.cdp, `[window.__hyrule.cam.hero.x, window.__hyrule.cam.hero.z]`);
        const dx = h0[0] - r.x, dz = h0[1] - r.z, d = Math.hypot(dx, dz), off = 0.5 * r.size + 0.6, sx = r.x + dx / d * off, sz = r.z + dz / d * off, yaw = Math.atan2(-dx, -dz);
        await evalIn(a.cdp, `(() => { const c = window.__hyrule.cam, h = c.hero; h.x = ${sx}; h.y = ${elevation(sx, sz, seed, 0) + PLAYER.groundBias}; h.z = ${sz}; h.vx = 0; h.vy = 0; h.vz = 0; h.yaw = ${yaw}; c.yaw = ${yaw}; })()`);
        await Bun.sleep(800);
      };
      const K = await find(`r.kind === ${ROCK_KINDS.indexOf('crate')} && Math.abs(r.size - 0.8) < 0.01`);
      const barrel = await find(`r.kind === ${ROCK_KINDS.indexOf('barrel')} && r.ay >= 0.5`);
      if (!K || !barrel) { console.log(`kindle: FAILED: the 0.8 m crate ${K ? 'found' : 'not found'}, the barrel ${barrel ? 'found' : 'not found'}`); ok = false; }
      else {
        // the barrel struck by a swing: ten pieces, two of them round
        await stand(barrel);
        const n0 = await evalIn<number>(a.cdp, `${SPL}.length`);
        await tap(a.cdp, 'KeyJ', 'j', 74);
        const cut = await gone(a.cdp, barrel, 3000);
        await Bun.sleep(1500);
        const pieces = await evalIn<boolean[]>(a.cdp, `${SPL}.slice(${n0}).map((p) => p.round)`);
        // (the camera over a head, looking down at it from 2 m)
        const head = await evalIn<number[] | null>(a.cdp, `(() => { const p = ${RP}, q = p.splinters.list.slice(${n0}).find((q) => q.round); if (!q) return null; const P = new Float64Array(13); p.world.read(q.h, P); return [P[0], P[1], P[2]]; })()`);
        if (head) {
          const yaw = await evalIn<number>(a.cdp, 'window.__hyrule.cam.yaw'), sx = head[0] - Math.sin(yaw) * 1.2, sz = head[2] - Math.cos(yaw) * 1.2;
          await evalIn(a.cdp, `(() => { const c = window.__hyrule.cam, h = c.hero; h.x = ${sx}; h.y = ${elevation(sx, sz, seed, 0) + PLAYER.groundBias}; h.z = ${sz}; h.vx = 0; h.vy = 0; h.vz = 0; c.pitch = -0.9; c.zoom = 2; c.boom = 2; })()`);
          await Bun.sleep(1200);
        }
        const shot = await a.cdp.send<{ data: string }>('Page.captureScreenshot', { format: 'png' });
        await Bun.write('bench/out/lids.png', Buffer.from(shot.data, 'base64'));
        const lOk = cut && pieces.length === 10 && pieces.filter(Boolean).length === 2;
        console.log(`lids: ${lOk ? 'ok' : 'FAILED'}: the barrel ${cut ? 'broke' : 'stood'} into ${pieces.length} pieces, ${pieces.filter(Boolean).length} round`);
        if (!lOk) ok = false;
        // the Emberhide on: the first swing sets the crate alight, whole, in both games; the second, a second on,
        // breaks it
        const was = await evalIn<number>(a.cdp, `(() => { const c = ${C}, was = c.armorOn; for (let i = 0; i < c.armors.length; i++) { c.armorOn = i; if (c.power() === ${EMBERHIDE}) return was; } c.armorOn = was; return -2; })()`);
        await stand(K);
        await tap(a.cdp, 'KeyJ', 'j', 74);
        const t0 = Date.now();
        await Bun.sleep(1000);
        // (the other player's game told of it: up to 3 s)
        let lit2 = false;
        while (!lit2 && Date.now() - t0 < 3000) { lit2 = await alight(b.cdp, K); if (!lit2) await Bun.sleep(50); }
        const late = (Date.now() - t0) / 1000, lit = [!!(await rockIn(a.cdp, K as RockBody)), await alight(a.cdp, K), lit2];
        await tap(a.cdp, 'KeyJ', 'j', 74);
        const broke = await gone(a.cdp, K, 3000), took = (Date.now() - t0) / 1000, theirs = !(await gone(b.cdp, K, 5000));
        await evalIn(a.cdp, `${C}.armorOn = ${was}`);
        const kOk = was !== -2 && lit.every(Boolean) && broke && !theirs;
        console.log(`kindle: ${kOk ? 'ok' : 'FAILED'}: the first swing in the Emberhide left the crate ${lit[0] ? 'whole' : 'broken'}, ${lit[1] ? '' : 'not '}alight here, ${lit[2] ? '' : 'not '}alight in the other player's game (${late.toFixed(2)} s on); the second ${broke ? `broke it ${took.toFixed(2)} s after the first` : 'left it whole'}, the other player's ${theirs ? 'still there 5 s on' : 'gone'}`);
        if (!kOk) ok = false;
        // boards: three foes woken 3.5 m on from the camp's other crate, out from the camp, 0.9 m apart across, held
        // dazed; that crate sent at the middle one at 10.5 m/s, 3 m/s up
        const T = await find(`r.kind === ${ROCK_KINDS.indexOf('crate')} && r.size < 1 && !(r.ix === ${K.ix} && r.iz === ${K.iz})`);
        type Held = { hp: number[]; at: number[][]; n: number };
        const hold = (x: number, z: number, fx: number, fz: number, yaw: number) => evalIn<Held>(a.cdp, `(() => { const c = ${C}, w = window, fs = []; for (const s of [0, 0.9, -0.9]) { const f = c.spawnFoe(0, ${x} + ${fx} * 3.5 + ${fz} * s, ${z} + ${fz} * 3.5 - ${fx} * s, ${yaw + Math.PI}); if (f) fs.push(f); } w.__held = fs; return { hp: fs.map((f) => f.hp), at: fs.map((f) => [f.body.x, f.body.z]), n: fs.length }; })()`);
        if (!T) { console.log('boards: FAILED: no other crate'); ok = false; }
        else {
          const ox = T.x - camp.x, oz = T.z - camp.z, fx = ox / Math.hypot(ox, oz), fz = oz / Math.hypot(ox, oz);
          const held0 = await hold(T.x, T.z, fx, fz, Math.atan2(fx, fz));
          // (their feet on the land, then held a second)
          for (const [i, [x, z]] of held0.at.entries()) await evalIn(a.cdp, `window.__held[${i}].body.y = ${elevation(x, z, seed, 0) + PLAYER.groundBias}`);
          await Bun.sleep(1000);
          const hp0 = await evalIn<number[]>(a.cdp, `window.__held.map((f) => f.hp)`);
          for (const cdp of [a.cdp, b.cdp]) await evalIn(cdp, `window.__hits.length = 0`);
          // (its body sent, as the bench cannot throw it: the game's rock alone would take its body's speed again)
          await evalIn(a.cdp, `(() => { const p = ${RP}, r = window.__hyrule.freeRocks().find((r) => r.tier === ${T.tier} && r.ix === ${T.ix} && r.iz === ${T.iz}), h = p.rocks.handle(r); r.vx = ${fx * 10.5}; r.vy = 3; r.vz = ${fz * 10.5}; r.still = 0; r.struck = 0; r.state = 'flying'; if (h !== undefined) p.world.setVelocity(h, ${fx * 10.5}, 3, ${fz * 10.5}); })()`);
          const tb = await gone(a.cdp, T, 3000), tt = !(await gone(b.cdp, T, 5000));
          await Bun.sleep(1000);
          const after = await evalIn<number[]>(a.cdp, `window.__held.map((f) => f.hp)`);
          const hits = await evalIn<number[][]>(a.cdp, `window.__hits.slice()`), theirHits = await evalIn<number>(b.cdp, `window.__hits.length`);
          await evalIn(a.cdp, `(() => { window.__held = []; ${C}.campsOn = true; })()`);
          // (each foe harmed once at most: as many hits as foes harmed)
          const drop = hp0.map((v, i) => +(v - after[i]).toFixed(1)), harmed = drop.filter((d) => d > 0).length;
          const bOk = held0.n === 3 && tb && !tt && (drop[1] > 0 || drop[2] > 0) && hits.length === harmed && theirHits === 0;
          console.log(`boards: ${bOk ? 'ok' : 'FAILED'}: ${held0.n} foes held; the crate thrown ${tb ? 'broke' : 'stayed whole'}, the other player's ${tt ? 'still there 5 s on' : 'gone'}; harm to the middle, left, right foe ${drop.join(', ')} (${hits.length} hits: ${hits.map((e) => e[3].toFixed(1)).join(', ')}); hits in the other player's game ${theirHits}`);
          if (!bOk) ok = false;
        }
      }
      console.log(`page errors: ${errs.length ? errs.join(' | ') : 'none'}`);
      if (errs.length) ok = false;
      stones = [];
    }
    if (RUIN) {
      type P = { ix: number; state: string; x: number; y: number; z: number };
      const mine = (cdp: CDPSession) => evalIn<P | null>(cdp, `(() => { const r = window.__hyrule.freeRocks().find((r) => r.tier === ${PROP_TIER} && r.ix >= 524288); return r ? { ix: r.ix, state: r.state, x: r.x, y: r.y, z: r.z } : null; })()`);
      const site = ruinSitesNear(camp.x, camp.z, 3000, seed, 1)[0], plat = site.boxes[0], cs = Math.cos(plat.yaw), sn = Math.sin(plat.yaw);
      const pillar = site.boxes.find((q) => q.hx === 0.6 && q.hz === 0.6 && q.hy > 2)!;
      const at = (u: number, v: number): [number, number] => [site.x + cs * u + sn * v, site.z - sn * u + cs * v];
      const stand = (x: number, z: number, yaw: number) => evalIn(a.cdp, `(() => { const c = window.__hyrule.cam, h = c.hero; h.x = ${x}; h.y = ${site.top + PLAYER.groundBias}; h.z = ${z}; h.vx = 0; h.vy = 0; h.vz = 0; h.yaw = ${yaw}; c.yaw = ${yaw}; c.pitch = 0.1; })()`);
      // conjured on the platform
      const along = Math.atan2(cs, -sn);
      await stand(...at(-1.6, 0), along);
      await Bun.sleep(4000);
      await tap(a.cdp, 'Semicolon', ';', 186);
      await Bun.sleep(3000);
      const c1 = await mine(a.cdp), t1 = await mine(b.cdp);
      const off = c1 ? c1.y - (site.top + 0.4) : NaN, gap1 = c1 && t1 ? Math.hypot(c1.x - t1.x, c1.y - t1.y, c1.z - t1.z) : Infinity;
      console.log(`ruin ${Math.hypot(site.x - camp.x, site.z - camp.z).toFixed(0)} m from the camp, its top ${(site.top - elevation(site.x, site.z, seed, 0)).toFixed(2)} m over the land at its middle; the conjured crate is ${c1?.state}, its middle ${off.toFixed(2)} m off resting height on the stone; the other player's ${gap1.toFixed(3)} m from it`);
      // lifted, and thrown at a pillar from 3.5 m
      let lifted = !!c1;
      if (c1) {
        await stand(c1.x - cs * 1.17, c1.z + sn * 1.17, along);
        await Bun.sleep(500);
        await tap(a.cdp, 'KeyE', 'e', 69);
        try { await waitFor(a.cdp, `window.__hyrule.combat.act === 'carry'`, 'the conjured crate in hand', 5000); } catch { lifted = false; }
      }
      const [pu, pv] = toBoxLocal(plat, pillar.x, pillar.z), side = pu > 0 ? -1 : 1, from = at(pu + side * 3.5, pv);
      const dx = (pillar.x - from[0]) / 3.5, dz = (pillar.z - from[1]) / 3.5;
      await stand(...from, Math.atan2(dx, dz));
      await Bun.sleep(600);
      await tap(a.cdp, 'KeyJ', 'j', 74);
      let flew = false, c2: P | null = null;
      const until = Date.now() + 12_000;
      while (Date.now() < until) {
        c2 = await mine(a.cdp);
        if (c2?.state === 'flying' || c2?.state === 'rolling') flew = true;
        if (flew && (!c2 || c2.state === 'loose')) break;
        await Bun.sleep(50);
      }
      await Bun.sleep(1000);
      c2 = await mine(a.cdp);
      const t2 = await mine(b.cdp), went = c2 ? (c2.x - from[0]) * dx + (c2.z - from[1]) * dz : NaN, gap2 = c2 && t2 ? Math.hypot(c2.x - t2.x, c2.y - t2.y, c2.z - t2.z) : Infinity;
      console.log(`lifted: ${lifted ? 'yes' : 'no'}; thrown at a pillar 3.5 m off (${(2 * pillar.hy).toFixed(1)} m tall): it ${flew ? 'flew' : 'did not fly'} and lies ${went.toFixed(2)} m along the throw; the other player's ${gap2.toFixed(3)} m from it`);
      // (a throw square on the pillar can break the crate: then it is gone from both games)
      const brokeIt = flew && !c2 && !t2;
      if (brokeIt) console.log('it broke on the pillar: gone from both games');
      const good = !!c1 && c1.state === 'loose' && Math.abs(off) < 0.1 && gap1 <= 0.5 && lifted && flew && (brokeIt || (went < 3.5 - 0.6 && gap2 <= 0.5));
      console.log(`ruin: ${good ? 'ok' : 'FAILED'}`);
      if (!good) ok = false;
      stones = [];
    }
    const find = (r: RockBody) => `window.__hyrule.freeRocks().find((r) => r.tier === ${r.tier} && r.ix === ${r.ix} && r.iz === ${r.iz})`;
    const stand = (x: number, y: number, z: number, yaw: number) => evalIn(a.cdp, `(() => { const c = window.__hyrule.cam, h = c.hero; h.x = ${x}; h.y = ${y}; h.z = ${z}; h.vx = 0; h.vy = 0; h.vz = 0; h.yaw = ${yaw}; c.yaw = ${yaw}; c.pitch = 0.1; })()`);
    const land = (x: number, z: number) => elevation(x, z, seed, 0) + PLAYER.groundBias;
    const barrel = free.find((f) => Math.abs(f.size - 0.9) < 0.01)!;
    if (MORE) {
      const atRest = (r: RockBody) => waitFor(a.cdp, `${find(r)}?.state === 'loose'`, 'the object at rest', 12_000);
      const gapOf = (m: Seen, t: Seen) => m && t ? Math.hypot(m.x - t.x, m.y - t.y, m.z - t.z) : Infinity;
      const [A, B] = free.filter((f) => Math.abs(f.size - 0.8) < 0.01), C = free.find((f) => f.size > 1.2)!;
      const out = (r: RockBody) => { const d = Math.hypot(r.x - camp.x, r.z - camp.z); return [(r.x - camp.x) / d, (r.z - camp.z) / d]; };
      let good = true;
      // the barrel, walked into from the fire's side
      {
        const [dx, dz] = out(barrel), was = (await rockIn(a.cdp, barrel))!;
        await stand(was.x - dx * 1.5, land(was.x - dx * 1.5, was.z - dz * 1.5), was.z - dz * 1.5, Math.atan2(dx, dz));
        await Bun.sleep(500);
        await a.cdp.send('Input.dispatchKeyEvent', { type: 'keyDown', code: 'KeyW', key: 'w', windowsVirtualKeyCode: 87 });
        await Bun.sleep(2000);
        await a.cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', code: 'KeyW', key: 'w', windowsVirtualKeyCode: 87 });
        await Bun.sleep(4000);
        const mine = (await rockIn(a.cdp, barrel))!, gap = gapOf(mine, await rockIn(b.cdp, barrel)), moved = Math.hypot(mine.x - was.x, mine.z - was.z);
        const fine = moved >= 0.5 && gap <= 0.5;
        console.log(`the barrel walked into for 2 s: ${fine ? 'ok' : 'FAILED'}: moved ${moved.toFixed(2)} m (${mine.state}); the other player's ${gap.toFixed(3)} m from it`);
        if (!fine) good = false;
      }
      // the ride: the hero on the big crate, which is set sliding
      {
        const c0 = (await rockIn(a.cdp, C))!, [dx, dz] = out(C);
        await stand(c0.x, c0.y + 0.65 + PLAYER.groundBias, c0.z, Math.atan2(dx, dz));
        await Bun.sleep(1000);
        const [hx0, hy0, hz0] = await evalIn<[number, number, number]>(a.cdp, `[window.__hyrule.cam.hero.x, window.__hyrule.cam.hero.y, window.__hyrule.cam.hero.z]`);
        await evalIn(a.cdp, `(() => { const r = ${find(C)}; r.vx = ${dx * 4}; r.vy = 0; r.vz = ${dz * 4}; r.still = 0; r.state = 'rolling'; })()`);
        await Bun.sleep(300);
        await atRest(C);
        await Bun.sleep(500);
        const c1 = (await rockIn(a.cdp, C))!, [hx1, hy1, hz1] = await evalIn<[number, number, number]>(a.cdp, `[window.__hyrule.cam.hero.x, window.__hyrule.cam.hero.y, window.__hyrule.cam.hero.z]`);
        const slid = (c1.x - c0.x) * dx + (c1.z - c0.z) * dz, rode = (hx1 - hx0) * dx + (hz1 - hz0) * dz, on = hy1 - PLAYER.groundBias - (c1.y + 0.65), gap = gapOf(c1, await rockIn(b.cdp, C));
        const fine = Math.abs(hy0 - PLAYER.groundBias - (c0.y + 0.65)) < 0.15 && slid > 0.2 && Math.abs(rode - slid) < 0.3 && Math.abs(on) < 0.15 && gap <= 0.5;
        console.log(`the ride: ${fine ? 'ok' : 'FAILED'}: the 1.3 m crate set sliding at 4 m/s went ${slid.toFixed(2)} m, the hero on it ${rode.toFixed(2)} m, its feet ${on.toFixed(2)} m over the crate's top after; the other player's crate ${gap.toFixed(3)} m from it`);
        if (!fine) good = false;
      }
      // a stack: one 0.8 m crate let go over the other
      {
        await stand(camp.x, land(camp.x, camp.z + 5), camp.z + 5, 0);
        const b0 = (await rockIn(a.cdp, B))!;
        await evalIn(a.cdp, `(() => { const r = ${find(A)}; r.x = ${b0.x}; r.y = ${b0.y + 1.1}; r.z = ${b0.z}; r.qx = 0; r.qy = 0; r.qz = 0; r.qw = 1; r.vx = 0; r.vy = 0; r.vz = 0; r.wx = 0; r.wy = 0; r.wz = 0; r.still = 0; r.state = 'flying'; })()`);
        await Bun.sleep(300);
        await atRest(A);
        await Bun.sleep(1500);
        const top = (await rockIn(a.cdp, A))!, under = (await rockIn(a.cdp, B))!, gap = gapOf(top, await rockIn(b.cdp, A));
        const fine = Math.abs(top.y - under.y - 0.8) < 0.1 && Math.hypot(top.x - under.x, top.z - under.z) < 0.3 && gap <= 0.5;
        console.log(`a stack: ${fine ? 'ok' : 'FAILED'}: the crate let go over the other rests ${(top.y - under.y).toFixed(2)} m over it, ${Math.hypot(top.x - under.x, top.z - under.z).toFixed(2)} m off its middle; the other player's ${gap.toFixed(3)} m from it`);
        if (!fine) good = false;
      }
      // a thrown crate rewound (thrown in the page, from 12 m out on the far side of the camp's objects)
      {
        const [dx, dz] = out(B), yaw = Math.atan2(dx, dz), x = B.x + dx * 6, z = B.z + dz * 6;
        await evalIn(a.cdp, `(() => { const r = ${find(A)}; r.x = ${x}; r.y = ${elevation(x, z, seed, 0) + 0.45}; r.z = ${z}; r.qx = 0; r.qy = 0; r.qz = 0; r.qw = 1; r.vx = 0; r.vy = 0; r.vz = 0; r.wx = 0; r.wy = 0; r.wz = 0; r.still = 0; r.state = 'flying'; })()`);
        await Bun.sleep(300);
        await atRest(A);
        await Bun.sleep(1500);
        const was = (await rockIn(a.cdp, A))!;
        await evalIn(a.cdp, `(() => { const r = ${find(A)}; r.vx = ${dx * 6}; r.vy = 5; r.vz = ${dz * 6}; r.still = 0; r.state = 'flying'; })()`);
        await Bun.sleep(500);
        await atRest(A);
        await Bun.sleep(1000);
        const far = await rockIn(a.cdp, A);
        if (far) {
          await stand(far.x - dx * 5, land(far.x - dx * 5, far.z - dz * 5), far.z - dz * 5, yaw);
          await Bun.sleep(700);
          await tap(a.cdp, 'KeyY', 'y', 89);
          await Bun.sleep(400);
          await atRest(A);
          await Bun.sleep(1000);
        }
        const mine = await rockIn(a.cdp, A), gap = gapOf(mine, await rockIn(b.cdp, A));
        const went = far ? Math.hypot(far.x - was.x, far.z - was.z) : NaN, off = mine ? Math.hypot(mine.x - was.x, mine.y - was.y, mine.z - was.z) : NaN;
        const fine = went > 2 && off <= 0.3 && gap <= 0.5;
        console.log(`a thrown crate rewound: ${fine ? 'ok' : 'FAILED'}: thrown ${went.toFixed(2)} m${far ? '' : ' (it broke)'}; after Y it rests ${off.toFixed(3)} m from where it was thrown from; the other player's ${gap.toFixed(3)} m from it`);
        if (!fine) good = false;
      }
      console.log(`more: ${good ? 'ok' : 'FAILED'}`);
      if (!good) ok = false;
      stones = [];
    }
    if (KNOCK) {
      // the hero 3 m down the camp's slope from the barrel, which is hurled down at it (a standing barrel does not roll)
      const was = (await rockIn(a.cdp, barrel))!, E = (x: number, z: number) => elevation(x, z, seed, 0);
      const gx = E(was.x + 0.5, was.z) - E(was.x - 0.5, was.z), gz = E(was.x, was.z + 0.5) - E(was.x, was.z - 0.5), g = Math.hypot(gx, gz) || 1, dx = -gx / g, dz = -gz / g;
      const hx = was.x + dx * 3, hz = was.z + dz * 3;
      await stand(hx, land(hx, hz), hz, Math.atan2(-dx, -dz));
      await Bun.sleep(500);
      const h0 = await evalIn<number>(a.cdp, `window.__hyrule.combat.health`);
      await evalIn(a.cdp, `(() => { const r = ${find(barrel)}; r.y = ${E(was.x, was.z) + 1} - r.roll; r.vx = ${dx * 9}; r.vy = 2; r.vz = ${dz * 9}; r.state = 'flying'; r.still = 0; r.struck = 0; })()`);
      let thrown = false, h1 = h0;
      for (const until = Date.now() + 4000; Date.now() < until;) {
        const [act, health] = await evalIn<[string, number]>(a.cdp, `[window.__hyrule.combat.act, window.__hyrule.combat.health]`);
        if (act === 'thrown') thrown = true;
        h1 = Math.min(h1, health);
        await Bun.sleep(30);
      }
      const fine = thrown && h0 - h1 === 2;
      console.log(`knock: a barrel at 9 m/s ${thrown ? 'threw' : 'did not throw'} the hero; health −${h0 - h1} quarters`);
      console.log(`knock: ${fine ? 'ok' : 'FAILED'}`);
      if (!fine) ok = false;
      stones = [];
    }
    if (LIMP) {
      const site = ruinSitesNear(camp.x, camp.z, 3000, seed, 1)[0];
      const pillar = site.boxes.find((q) => q.hx === 0.6 && q.hz === 0.6 && q.hy > 2)!;
      const d = Math.hypot(pillar.x - site.x, pillar.z - site.z), ux = (pillar.x - site.x) / d, uz = (pillar.z - site.z) / d;
      const x0 = pillar.x - ux * 3, z0 = pillar.z - uz * 3, yaw = Math.atan2(ux, uz);
      await evalIn(a.cdp, `(() => { const c = window.__hyrule.cam, h = c.hero; h.x = ${x0}; h.y = ${site.top + PLAYER.groundBias}; h.z = ${z0}; h.vx = 0; h.vy = 0; h.vz = 0; h.yaw = ${yaw}; c.yaw = ${yaw}; c.pitch = 0.1; })()`);
      await Bun.sleep(4000);
      const [sx, sz] = await evalIn<[number, number]>(a.cdp, `[window.__hyrule.cam.hero.x, window.__hyrule.cam.hero.z]`);
      await evalIn(a.cdp, `window.__hyrule.combat.throwHero(${ux * 9}, 2, ${uz * 9}, window.__hyrule.rig.local)`);
      let far = -Infinity, limp = false, act = '', hero = [0, 0, 0];
      const until = Date.now() + 12_000;
      while (Date.now() < until) {
        [act, ...hero] = await evalIn<[string, number, number, number]>(a.cdp, `[window.__hyrule.combat.act, window.__hyrule.cam.hero.x, window.__hyrule.cam.hero.y, window.__hyrule.cam.hero.z]`) as [string, number, number, number];
        if (act === 'thrown') { limp = true; far = Math.max(far, (hero[0] - sx) * ux + (hero[2] - sz) * uz); }
        if (limp && act !== 'thrown' && act !== 'rising') break;
        await Bun.sleep(30);
      }
      await Bun.sleep(1000);
      const [hx2, hy2, hz2] = await evalIn<[number, number, number]>(a.cdp, `[window.__hyrule.cam.hero.x, window.__hyrule.cam.hero.y, window.__hyrule.cam.hero.z]`);
      const over = hy2 - PLAYER.groundBias - site.top, on = (hx2 - sx) * ux + (hz2 - sz) * uz;
      console.log(`limp: thrown at a pillar 3 m off at 9 m/s the hero ${limp ? 'went limp' : 'did not go limp'}; its middle got ${far.toFixed(2)} m at most (the pillar's near face is at about 2.4 m); up again (${act}) ${on.toFixed(2)} m on, its feet ${over.toFixed(2)} m over the stone`);
      const good = limp && far < 3 && far > 1 && act !== 'thrown' && act !== 'rising' && Math.abs(over) < 0.3;
      console.log(`limp: ${good ? 'ok' : 'FAILED'}`);
      if (!good) ok = false;
      stones = [];
    }
    if (CART_MODE) {
      type P = { ix: number; iz: number; state: string; x: number; y: number; z: number };
      const parts = (cdp: CDPSession) => evalIn<P[]>(cdp, `window.__hyrule.freeRocks().filter((r) => r.tier === ${PROP_TIER} && r.ix >= 524288 && r.iz > 0).map((r) => ({ ix: r.ix, iz: r.iz, state: r.state, x: r.x, y: r.y, z: r.z })).sort((p, q) => p.iz - q.iz)`);
      // the flattest 11 m near the camp (it stands on a hillside: a cart let go there rolls off by itself)
      let x = camp.x, z = camp.z, way = 0, flat = Infinity;
      const out: RockBody[] = [], trunks: Trunk[] = [];
      for (let dx = -120; dx <= 120; dx += 8) for (let dz = -120; dz <= 120; dz += 8) for (let k = 0; k < 4; k++) {
        if (Math.hypot(dx, dz) < 12) continue;
        const t = k * Math.PI / 2, px = camp.x + dx, pz = camp.z + dz;
        const worst = Math.max(...[0, 2.4, 5, 8, 11].map((d) => slope(px + Math.sin(t) * d, pz + Math.cos(t) * d, seed)));
        if (worst >= flat || elevation(px, pz, seed, 0) < waterLevel(px, pz, seed) + 1) continue;
        // (nothing to climb or to stop the cart on the way: no rock, no tree)
        let clear = true;
        for (let d = 0; d <= 12 && clear; d += 2) {
          const qx = px + Math.sin(t) * d, qz = pz + Math.cos(t) * d;
          clear = rockBodiesNear(qx, qz, seed, 1, out).every((r) => Math.hypot(r.x - qx, r.z - qz) > r.reach + 2.5) && trunksNear(qx, qz, seed, trunks, false).every((r) => Math.hypot(r.x - qx, r.z - qz) > 3);
        }
        if (clear) { flat = worst; x = px; z = pz; way = t; }
      }
      console.log(`cart: ${Math.hypot(x - camp.x, z - camp.z).toFixed(0)} m from the camp, the land's slope at most ${flat.toFixed(2)} over 11 m`);
      await evalIn(a.cdp, `(() => { const c = window.__hyrule.cam, h = c.hero; h.x = ${x}; h.y = ${elevation(x, z, seed, 0) + PLAYER.groundBias}; h.z = ${z}; h.vx = 0; h.vy = 0; h.vz = 0; h.yaw = ${way}; c.yaw = ${way}; c.pitch = 0.1; })()`);
      await Bun.sleep(500);
      await tap(a.cdp, 'Quote', "'", 222);
      await Bun.sleep(3000);
      const gapOf = (m: P[], t: P[]) => m.length === t.length && m.length ? Math.max(...m.map((q, i) => Math.hypot(q.x - t[i].x, q.y - t[i].y, q.z - t[i].z))) : Infinity;
      if (!(await parts(a.cdp)).length) console.log('no cart from the key; the hook: ' + await evalIn<string>(a.cdp, `(() => { const w = window.__hyrule.combat, p = w.rockPhysics; return !p ? 'no session' : !p.cart ? 'no cart()' : 'cart() says ' + p.cart(w.hero) + ', act ' + w.act; })()`));
      const m1 = await parts(a.cdp), t1 = await parts(b.cdp), deck = m1.find((q) => q.iz === 1);
      const off = deck ? Math.hypot(deck.x - (x + Math.sin(way) * 2.4), deck.z - (z + Math.cos(way) * 2.4)) : Infinity;
      const over = deck ? deck.y - elevation(deck.x, deck.z, seed, 0) : NaN, gap1 = gapOf(m1, t1);
      console.log(`cart: ${m1.length} / ${t1.length} parts (this player / the other); the deck ${off.toFixed(2)} m from the place, its middle ${over.toFixed(2)} m over the land; the other player's parts at most ${gap1.toFixed(3)} m from this one's`);
      // walked into from behind
      await a.cdp.send('Input.dispatchKeyEvent', { type: 'keyDown', code: 'KeyW', key: 'w', windowsVirtualKeyCode: 87 });
      await Bun.sleep(3000);
      await a.cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', code: 'KeyW', key: 'w', windowsVirtualKeyCode: 87 });
      await Bun.sleep(4000);
      const m2 = await parts(a.cdp), t2 = await parts(b.cdp), deck2 = m2.find((q) => q.iz === 1);
      const [hx2, hy2, hz2, act2] = await evalIn<[number, number, number, string]>(a.cdp, `[window.__hyrule.cam.hero.x, window.__hyrule.cam.hero.y, window.__hyrule.cam.hero.z, window.__hyrule.combat.act + '/' + window.__hyrule.combat.hero.move]`);
      console.log(`the hero went ${((hx2 - x) * Math.sin(way) + (hz2 - z) * Math.cos(way)).toFixed(2)} m, is ${(hy2 - elevation(hx2, hz2, seed, 0)).toFixed(2)} m over the land (${act2})`);
      const went = deck && deck2 ? (deck2.x - deck.x) * Math.sin(way) + (deck2.z - deck.z) * Math.cos(way) : NaN, gap2 = gapOf(m2, t2);
      // (whole: each part as far from the deck as it was)
      const bent = deck && deck2 && m2.length === m1.length ? Math.max(...m2.map((q, i) => Math.abs(Math.hypot(q.x - deck2.x, q.y - deck2.y, q.z - deck2.z) - Math.hypot(m1[i].x - deck.x, m1[i].y - deck.y, m1[i].z - deck.z)))) : Infinity;
      console.log(`walked into for 3 s: the deck went ${went.toFixed(2)} m the way the hero walked, ${deck2 ? (deck2.y - elevation(deck2.x, deck2.z, seed, 0)).toFixed(2) : '?'} m over the land; its parts moved at most ${bent.toFixed(3)} m against the deck; the other player's parts at most ${gap2.toFixed(3)} m from this one's`);
      const good = m1.length === 6 && t1.length === 6 && off <= 0.5 && over > 0.2 && over < 0.7 && gap1 <= 0.5 && went >= 1.5 && bent <= 0.1 && gap2 <= 0.5;
      console.log(`cart: ${good ? 'ok' : 'FAILED'}`);
      if (!good) ok = false;
      stones = [];
    }
    if (CONJURE) {
      type P = { ix: number; state: string; x: number; y: number; z: number };
      const all = (cdp: CDPSession) => evalIn<P[]>(cdp, `window.__hyrule.freeRocks().filter((r) => r.tier === ${PROP_TIER}).map((r) => ({ ix: r.ix, state: r.state, x: r.x, y: r.y, z: r.z }))`);
      const stand = (x: number, z: number, yaw: number) => evalIn(a.cdp, `(() => { const c = window.__hyrule.cam, h = c.hero; h.x = ${x}; h.y = ${elevation(x, z, seed, 0) + PLAYER.groundBias}; h.z = ${z}; h.vx = 0; h.vy = 0; h.vz = 0; h.yaw = ${yaw}; c.yaw = ${yaw}; c.pitch = 0.1; })()`);
      // away from the camp's objects, on gentle land
      const mid = Math.atan2(free.reduce((m, r) => m + r.x, 0) / free.length - camp.x, free.reduce((m, r) => m + r.z, 0) / free.length - camp.z) + Math.PI;
      let way = mid;
      for (let k = 0; k < 12; k++) {
        const t = mid + (k % 2 ? -1 : 1) * Math.ceil(k / 2) * Math.PI / 6;
        if ([13.6, 19.6].every((d) => slope(camp.x + Math.sin(t) * d, camp.z + Math.cos(t) * d, seed) < 0.3)) { way = t; break; }
      }
      const at = (d: number): [number, number] => [camp.x + Math.sin(way) * d, camp.z + Math.cos(way) * d];
      const n0 = [(await all(a.cdp)).length, (await all(b.cdp)).length];
      let good = true;
      const places: [number, number][] = [];
      for (const d of [12, 18]) {
        await stand(...at(d), way);
        await Bun.sleep(500);
        await tap(a.cdp, 'Semicolon', ';', 186);
        await Bun.sleep(2500);
        const want = at(d + 1.6), pa = await all(a.cdp), pb = await all(b.cdp);
        const ma = pa.filter((r) => r.ix >= 524288), mb = pb.filter((r) => r.ix >= 524288);
        const offA = ma[0] ? Math.hypot(ma[0].x - want[0], ma[0].z - want[1]) : Infinity, offB = mb[0] ? Math.hypot(mb[0].x - want[0], mb[0].z - want[1]) : Infinity;
        const gap = ma[0] && mb[0] ? Math.hypot(ma[0].x - mb[0].x, ma[0].y - mb[0].y, ma[0].z - mb[0].z) : Infinity;
        const old = places.length ? Math.min(...[...pa, ...pb].map((r) => Math.hypot(r.x - places[0][0], r.z - places[0][1]))) : Infinity;
        const fine = pa.length === n0[0] + 1 && pb.length === n0[1] + 1 && ma.length === 1 && mb.length === 1 && ma[0].state === 'loose' && offA <= 0.5 && offB <= 0.5 && gap <= 0.5 && old > 1;
        console.log(`conjured ${d} m from the fire: ${pa.length - n0[0]} / ${pb.length - n0[1]} more objects (this player / the other); ${ma[0]?.state}, ${offA.toFixed(2)} m from the place; the other player's ${offB.toFixed(2)} m from it, ${gap.toFixed(3)} m from this one's${places.length ? `; nearest object to the old place ${old.toFixed(2)} m` : ''}`);
        if (!fine) good = false;
        places.push(want);
      }
      const c = (await all(a.cdp)).find((r) => r.ix >= 524288)!;
      await stand(c.x - Math.sin(way) * 1.17, c.z - Math.cos(way) * 1.17, way);
      await Bun.sleep(500);
      await tap(a.cdp, 'KeyE', 'e', 69);
      let lifted = true;
      try { await waitFor(a.cdp, `window.__hyrule.combat.act === 'carry'`, 'the conjured crate in hand', 5000); } catch { lifted = false; }
      console.log(`lifted with E: ${lifted ? 'yes' : 'no'}`);
      console.log(`conjure: ${good && lifted ? 'ok' : 'FAILED'}`);
      if (!good || !lifted) ok = false;
      stones = [];
    }
    if (FORCES) {
      const stand = (x: number, z: number, yaw: number) => evalIn(a.cdp, `(() => { const c = window.__hyrule.cam, h = c.hero; h.x = ${x}; h.y = ${elevation(x, z, seed, 0) + PLAYER.groundBias}; h.z = ${z}; h.vx = 0; h.vy = 0; h.vz = 0; h.yaw = ${yaw}; c.yaw = ${yaw}; c.pitch = 0.1; })()`);
      const atRest = (r: RockBody) => `window.__hyrule.freeRocks().find((r) => r.tier === ${r.tier} && r.iz === ${r.iz} && r.ix === ${r.ix})?.state === 'loose'`;
      const out = (r: RockBody) => { const d = Math.hypot(r.x - camp.x, r.z - camp.z); return [(r.x - camp.x) / d, (r.z - camp.z) / d]; };
      const gap = async (r: RockBody) => { const m = (await rockIn(a.cdp, r))!, t = await rockIn(b.cdp, r); return t ? Math.hypot(m.x - t.x, m.y - t.y, m.z - t.z) : Infinity; };
      // the gust
      const A = free.find((f) => Math.abs(f.size - 0.8) < 0.01)!, [ax, az] = out(A);
      await stand(A.x - ax * 2, A.z - az * 2, Math.atan2(ax, az));
      await Bun.sleep(500);
      const wasA = (await rockIn(a.cdp, A))!;
      await tap(a.cdp, 'KeyP', 'p', 80);
      await Bun.sleep(500);
      await waitFor(a.cdp, atRest(A), 'the blown crate at rest', 10_000);
      await Bun.sleep(1000);
      const nowA = (await rockIn(a.cdp, A))!, blown = Math.hypot(nowA.x - wasA.x, nowA.z - wasA.z), gapA = await gap(A);
      console.log(`gust: the 0.8 m crate went ${blown.toFixed(2)} m (${(nowA.y - wasA.y).toFixed(2)} m in height); the other player's ${gapA.toFixed(3)} m from it`);
      // the gust on the big crate
      const C = free.find((f) => f.size > 1.2)!, [cx, cz] = out(C);
      await stand(C.x - cx * 2, C.z - cz * 2, Math.atan2(cx, cz));
      await Bun.sleep(1200);
      const C0 = (await rockIn(a.cdp, C))!;
      await tap(a.cdp, 'KeyP', 'p', 80);
      await Bun.sleep(500);
      await waitFor(a.cdp, atRest(C), 'the blown big crate at rest', 10_000);
      await Bun.sleep(1000);
      const wasC = (await rockIn(a.cdp, C))!, blownC = Math.hypot(wasC.x - C0.x, wasC.z - C0.z);
      console.log(`gust: the 1.3 m crate went ${blownC.toFixed(2)} m`);
      // the float
      await stand(wasC.x - cx * 5, wasC.z - cz * 5, Math.atan2(cx, cz));
      await Bun.sleep(700);
      await tap(a.cdp, 'KeyO', 'o', 79);
      const t0 = Date.now();
      await Bun.sleep(2500);
      const upA = (await rockIn(a.cdp, C))!.y - wasC.y, upB = ((await rockIn(b.cdp, C))?.y ?? NaN) - wasC.y;
      await stand(wasC.x - cx * 1.5, wasC.z - cz * 1.5, Math.atan2(cx, cz));
      await Bun.sleep(300);
      await a.cdp.send('Input.dispatchKeyEvent', { type: 'keyDown', code: 'KeyW', key: 'w', windowsVirtualKeyCode: 87 });
      await Bun.sleep(2000);
      await a.cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', code: 'KeyW', key: 'w', windowsVirtualKeyCode: 87 });
      const hung = (await rockIn(a.cdp, C))!, pushed = Math.hypot(hung.x - wasC.x, hung.z - wasC.z);
      await Bun.sleep(Math.max(0, 9500 - (Date.now() - t0)));
      await waitFor(a.cdp, atRest(C), 'the dropped crate at rest', 10_000);
      await Bun.sleep(1000);
      const endC = (await rockIn(a.cdp, C))!, over = endC.y - elevation(endC.x, endC.z, seed, 0) - (wasC.y - elevation(wasC.x, wasC.z, seed, 0)), gapC = await gap(C);
      console.log(`float: the 1.3 m crate rose ${upA.toFixed(2)} m (the other player's ${upB.toFixed(2)} m); walked into for 2 s it went ${pushed.toFixed(2)} m; after 8 s it lay ${over.toFixed(2)} m off its resting height over the land; the other player's ${gapC.toFixed(3)} m from it`);
      const good = blown >= 2.5 && blown <= 3.6 && blownC < 1 && gapA <= 0.5 && upA > 0.7 && upA < 1.3 && upB > 0.7 && upB < 1.3 && pushed > 1 && Math.abs(over) < 0.3 && gapC <= 0.5;
      console.log(`forces: ${good ? 'ok' : 'FAILED'}`);
      if (!good) ok = false;
      stones = [];
    }
    if (REWIND) {
      const r = free.find((f) => Math.abs(f.size - 0.8) < 0.01)!;
      const d = Math.hypot(r.x - camp.x, r.z - camp.z), dx = (r.x - camp.x) / d, dz = (r.z - camp.z) / d, yaw = Math.atan2(dx, dz);
      const stand = (x: number, z: number) => evalIn(a.cdp, `(() => { const c = window.__hyrule.cam, h = c.hero; h.x = ${x}; h.y = ${elevation(x, z, seed, 0) + PLAYER.groundBias}; h.z = ${z}; h.vx = 0; h.vy = 0; h.vz = 0; h.yaw = ${yaw}; c.yaw = ${yaw}; c.pitch = 0.1; })()`);
      const atRest = `window.__hyrule.freeRocks().find((r) => r.tier === ${r.tier} && r.iz === ${r.iz} && r.ix === ${r.ix})?.state === 'loose'`;
      await stand(r.x - dx * 1.5, r.z - dz * 1.5);
      await Bun.sleep(500);
      const was = (await rockIn(a.cdp, r))!;
      await a.cdp.send('Input.dispatchKeyEvent', { type: 'keyDown', code: 'KeyW', key: 'w', windowsVirtualKeyCode: 87 });
      await Bun.sleep(2000);
      await a.cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', code: 'KeyW', key: 'w', windowsVirtualKeyCode: 87 });
      await Bun.sleep(300);
      await waitFor(a.cdp, atRest, 'the pushed crate at rest', 10_000);
      await Bun.sleep(1000);
      const far = (await rockIn(a.cdp, r))!;
      await stand(far.x - dx * 5, far.z - dz * 5);
      await Bun.sleep(700); // (the camera comes round behind the hero)
      await tap(a.cdp, 'KeyY', 'y', 89);
      await Bun.sleep(300);
      const began = (await rockIn(a.cdp, r))?.state !== 'loose';
      await waitFor(a.cdp, atRest, 'the rewound crate at rest', 12_000);
      await Bun.sleep(1000);
      const mine = (await rockIn(a.cdp, r))!, theirs = await rockIn(b.cdp, r);
      const went = Math.hypot(far.x - was.x, far.z - was.z), off = Math.hypot(mine.x - was.x, mine.y - was.y, mine.z - was.z);
      const gap = theirs ? Math.hypot(mine.x - theirs.x, mine.y - theirs.y, mine.z - theirs.z) : Infinity;
      const good = went > 1.0 && off <= 0.2 && gap <= 0.5;
      console.log(`rewind: ${good ? 'ok' : 'FAILED'}: pushed ${went.toFixed(2)} m; Y ${began ? 'set it moving' : 'did not set it moving'}; it came to rest ${off.toFixed(3)} m from where it began; the other player's ${gap.toFixed(3)} m from it`);
      if (!good) ok = false;
      stones = [];
    }
    if (PUSH) {
      for (const size of [0.8, 1.3]) {
        const r = free.find((f) => Math.abs(f.size - size) < 0.01)!;
        // from the fire's side, outwards: nothing of the camp is in the crate's way
        const d = Math.hypot(r.x - camp.x, r.z - camp.z), dx = (r.x - camp.x) / d, dz = (r.z - camp.z) / d, yaw = Math.atan2(dx, dz);
        const x = r.x - dx * 1.5, z = r.z - dz * 1.5;
        await evalIn(a.cdp, `(() => { const c = window.__hyrule.cam, h = c.hero; h.x = ${x}; h.y = ${elevation(x, z, seed, 0) + PLAYER.groundBias}; h.z = ${z}; h.vx = 0; h.vy = 0; h.vz = 0; h.yaw = ${yaw}; c.yaw = ${yaw}; c.pitch = 0.1; })()`);
        await Bun.sleep(500);
        const was = (await rockIn(a.cdp, r))!;
        await a.cdp.send('Input.dispatchKeyEvent', { type: 'keyDown', code: 'KeyW', key: 'w', windowsVirtualKeyCode: 87 });
        await Bun.sleep(2000);
        await a.cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', code: 'KeyW', key: 'w', windowsVirtualKeyCode: 87 });
        await Bun.sleep(2000);
        const mine = (await rockIn(a.cdp, r))!, theirs = await rockIn(b.cdp, r);
        const [px, pz] = await evalIn<[number, number]>(a.cdp, `[window.__hyrule.cam.hero.x, window.__hyrule.cam.hero.z]`);
        const moved = Math.hypot(mine.x - was.x, mine.z - was.z), behind = Math.hypot(px - mine.x, pz - mine.z);
        const gap = theirs ? Math.hypot(mine.x - theirs.x, mine.y - theirs.y, mine.z - theirs.z) : Infinity;
        const good = size < 1 ? moved >= 1 && moved <= 4.5 && behind <= 1.2 && gap <= 0.5 : moved < 0.2;
        console.log(`push ${size} m crate: ${good ? 'ok' : 'FAILED'}: moved ${moved.toFixed(2)} m, the hero ${behind.toFixed(2)} m from it, the other player's ${gap.toFixed(3)} m from the pusher's`);
        if (!good) ok = false;
      }
      stones = [];
    }
  } else {
    // (as tests/stones.test.ts picks them: small stones alone on gentle ground, nearest first)
    const seen = new Map<number, RockBody>(), out: RockBody[] = [];
    for (let dx = -150; dx <= 150; dx += 6) for (let dz = -150; dz <= 150; dz += 6) for (const r of rockBodiesNear(hx + dx, hz + dz, seed, 1, out)) seen.set(r.key, r);
    const all = [...seen.values()];
    stones = all
      .filter((r) => stoneClass(r) === 1 && slope(r.x, r.z, seed) < 0.25 && all.every((o) => o === r || Math.hypot(o.x - r.x, o.z - r.z) > 4 + o.reach))
      .sort((p, q) => Math.hypot(p.x - hx, p.z - hz) - Math.hypot(q.x - hx, q.z - hz))
      .slice(0, 3);
    if (stones.length < 3) throw new Error(`only ${stones.length} stones to throw within 150 m`);
  }

  for (const [i, r] of stones.entries()) {
    const back = r.reach + 0.6;
    let yaw = 0, bm = Infinity;
    for (let k = 0; k < 16; k++) {
      const t = (k / 16) * Math.PI * 2;
      const m = slope(r.x - Math.sin(t) * (back + 3), r.z - Math.cos(t) * (back + 3), seed) + slope(r.x + Math.sin(t) * 9, r.z + Math.cos(t) * 9, seed);
      if (m < bm) { bm = m; yaw = t; }
    }
    const x = r.x - Math.sin(yaw) * back, z = r.z - Math.cos(yaw) * back, y = elevation(x, z, seed, 0) + PLAYER.groundBias;
    await evalIn(a.cdp, `(() => { const c = window.__hyrule.cam, h = c.hero; h.x = ${x}; h.y = ${y}; h.z = ${z}; h.vx = 0; h.vy = 0; h.vz = 0; h.yaw = ${yaw}; c.yaw = ${yaw}; c.pitch = 0.1; })()`);
    await Bun.sleep(500);
    await tap(a.cdp, 'KeyE', 'e', 69);
    await waitFor(a.cdp, `window.__hyrule.combat.act === 'carry'`, `throw ${i + 1}: the stone in hand`, 5000);
    await tap(a.cdp, 'KeyJ', 'j', 74);
    let flew = false, mine: Seen = null;
    const until = Date.now() + 15_000;
    while (Date.now() < until) {
      mine = await rockIn(a.cdp, r);
      if (mine?.state === 'flying' || mine?.state === 'rolling') flew = true;
      if (flew && (!mine || mine.state === 'loose')) break;
      await Bun.sleep(50);
    }
    await Bun.sleep(1000); // (its last message, and nothing after it)
    mine = await rockIn(a.cdp, r);
    const theirs = await rockIn(b.cdp, r);
    const gap = mine && theirs ? Math.hypot(mine.x - theirs.x, mine.y - theirs.y, mine.z - theirs.z) : mine || theirs ? Infinity : 0;
    const flown = mine ? Math.hypot(mine.x - r.x, mine.z - r.z) : NaN;
    const good = flew && gap <= 0.5 && (!mine || mine.state === 'loose');
    console.log(`throw ${i + 1}: ${good ? 'ok' : 'FAILED'}: thrower's ${mine ? `${mine.state}, ${flown.toFixed(2)} m from its cell` : 'sunk'}; the other player's ${theirs ? theirs.state : 'gone'}, ${gap.toFixed(3)} m from the thrower's`);
    if (!good) ok = false;
  }
} finally {
  await a.chrome.close();
  await b.chrome.close();
}
process.exit(ok ? 0 : 1);
