/**
 * One physics world for the game, kept round the player. It is CombatWorld.rockPhysics: combat's stepStones() calls
 * frame() once, then stepRock() for each flying or rolling rock in place of rocks/field.ts stepRock().
 *
 * The land's window is sampled off the main thread (a full window is ~150 ms of elevation()): `sample` resolves with
 * its heights, and until it has, rocks the window does not hold are still the old stepRock()'s.
 *
 * Crates and barrels (Props) are free rocks lying still: each has a body at rest, so they stack and are knocked about,
 * and their names (tier, cell) go in the messages like a rock's.
 *
 * Multiplayer: the engine is not the same on two machines, so each moving rock has one owner (the player whose game
 * set it moving), who sends its state ten times a second (outgoing); the others' is a puppet corrected by it (receive).
 */
import { PLAYER } from '../constants';
import { elevation, lastFlow, lastLava, slope, surfaceAt, waterLevel } from '../terrainMath';
import { ROCK_MSG, addFree, chainLines, dropRock, freeRocks, looseBody, movedRock, piecesDrawn, rockMeet, rockOfCell, ropeLines, takeRock, walker, type RockBody, type Walker, type WalkerMet } from '../rocks/field';
import { PHYS, PhysicsWorld, groundSurface, loadJolt, sampleWindow, windowOrigin, type JoltModule, type Walked } from './world';
import { Obstacles, RockBodies, rockHull } from './rocks';
import { Joints, pieces, segments, turned, twist, type Cable, type Link, type Pin, type Rail, type Rope } from './joints';
import { railAt, railNear, railTurn } from './rails';
import { CAGE, DRAW, FERRY, HOIST, LIFT, MILL, PLATE, PORT, Props, QUINTAIN, RAIL, SLIDE, SLIDE_BALL, RAFT, ROPE, SAIL, STANDARD, SWING, TRAP, WHEEL, ZIP, isRideAnchor, type Ferry, type Raft, type TrapSite } from './props';
import { Rewinds, viewPick } from './rewind';
import { Forces, WIND, activeWind, resetWeatherWind, setWeatherWind } from './forces';
import { vnoise } from '../noise';
import { Banners, breeze } from './banners';
import { Trebuchets } from './trebuchets';
import { Balls } from './balls';
import { Slimes, type Bite } from './slimes';
import { Hanging } from './hanging';
import { Pots } from './pots';
import { portalPass, type PortalPair } from './portalPass';
import { PROP_TIER, ROCK_PROP_KIND } from '../rocks/tiers';
import { ROCK_KINDS } from '../rocks/models';
import { worldOf } from '../world';
import { ruinSiteAt, toBoxLocal } from '../ruins';
import { CART, CART_PARTS, cartWheel, isCartWheel } from './cart';
import { CLOTH, MATTER, WOOD, groundKind, kindMatter, setWeatherGround } from './ground';
import { Wagons } from './wagons';
import { Splinters } from './splinters';
import { FELL, Felling, isFelledLog } from './felling';
import { LimpBody } from './limp';
import { Capes } from './capes';
import type { Solids } from '../hero/ragdoll';
import type { WindowReply, WindowRequest } from './windowWorker';

/** Plain weather subset accepted by PhysicsSession.setWeather (structurally compatible with WeatherFrame). */
export type WeatherPhysicsInput = {
  rain: number;
  snow?: number;
  sand?: number;
  ash?: number;
  blizzard?: number;
  snowDrop: number;
  wetness: number;
  windX: number;
  windZ: number;
  windStrength: number;
  hazards?: boolean;
};

const STORM_SNOW = (w: WeatherPhysicsInput): number =>
  w.blizzard ?? ((w.snow ?? 0) > 0.4 && w.windStrength > 0.55 ? (w.snow ?? 0) : 0);

/** A pressure plate: the sensor over it (its handle, made for the plate's handle `on`; −1 none) and whether it was weighed last frame. */
type Plate = { b: RockBody; s: number; on: number; felt: boolean };
/** A log trap: its catch rope, its place, its sensor in the gap (−1: none), its log's body as last seen (−1: none), and whether it was let go. */
type Trap = { r: Rope; t: TrapSite; s: number; on: number; sprung: boolean };

/** n × n heights s apart from (x0, z0), each the land's height − oy, heights[z * n + x]. */
export type Sampler = (x0: number, z0: number, n: number, s: number, oy: number, seed: number) => Promise<Float32Array>;

const O: [number, number] = [0, 0];
/** The hero's push on what it walks into (N, eased to nothing over the last `ease` m/s under `speed`), and how far over a top (m) still rides it. */
/** A contact is an impact at over `min` m/s, each rock once in `every` s, at most `max` a frame. */
const IMPACT = { min: 1.5, every: 0.2, max: 8 };
/**
 * An impact: where, how fast the two things closed (m/s), whether it was a fall into water (a splash), and what met
 * (ground.ts MATTER, for its sound): `m` what struck (this game's object that made it), `n` what it met (the ground
 * there, a tree, a ruin's stone, another object); 0 and 0 for a splash.
 */
export type Impact = { x: number; y: number; z: number; speed: number; water: boolean; m: number; n: number };
/**
 * Something going along the land or another thing this frame (rubs): where, how fast (m/s), rolling or sliding, what it
 * is made of and what it goes along (ground.ts MATTER: the ground's kind there, or the other thing's matter).
 */
export type Rub = { x: number; y: number; z: number; speed: number; roll: boolean; m: number; n: number };
/** The rubs a frame names: the nearest `max` to the player. */
const RUBS = { max: 6 };
/** A blow on the hero's or a foe's body (`on`, as passed to frame): what struck them, where, how fast its point there was coming at them (m/s). */
export type Blow = { on: HeroBody; b: RockBody; x: number; y: number; z: number; speed: number };
const PUSH = { force: 9000, speed: 1.6, ease: 0.4, onTop: 0.2 };
/**
 * Hauling the cart (docs/PHYSICS.md, "Hauling"): the engine's distance joint as a rope from the hauler's hands (their
 * capsule's middle) to the board's middle. Taken within `reach` m of it (`ride`: from the saddle, a horse's length off),
 * never shorter than `least` m; let go past `most` N held over about `ease` s (wedged fast, or yanked faster than a
 * walker goes; hitched to a horse, `hitch` N: setting off into a canter pulls 15–16 kN) or `slip` m
 * beyond its length (put somewhere else). A mine cart's rope is never shorter than `mine` m: taken from beside its
 * rails (0.9 m off, its end 0.4 m under the hands) a rope as long as the reach pulled straight across them.
 * This player's cart taken on foot is held by its shafts, not a rope (PhysicsWorld.joinHold: the hands' place on it kept
 * along it, free up and down and SHAFT.aside either way across it, its heading steered toward the way the hauler faces
 * and back under the hands by steerHold): it is pulled, pushed back and held as the hauler walks, pushes and stands (docs/PHYSICS.md, "Hauling").
 */
const HAUL = { reach: 1.3, ride: 3, least: 0.6, most: 6000, hitch: 40000, slip: 1.5, ease: 0.3, snap: 20, mine: 2, across: 0.7 };
/**
 * A cart's seat (docs/PHYSICS.md, "Carts": "The seat"): its rider's feet on the deck's top `z` m from its middle away
 * from its board, facing the board: the way a hauled cart goes (its board first), the one who hauls it ahead of them.
 * The action key sits a hero within `reach` m (level) of the
 * deck's middle and nearer it than the board, their feet at most `up` m under its top or `over` m over it; not again
 * for `again` s after they stood up. The deck tipped till its up is under `tip`, or put `jump` m off in a frame, lets
 * its rider go. Another player told sat on one is the body here that comes within `bind` m of where they sat (as drawn
 * here) within `wait` s of the word. A body sat has its capsule `low` m lower (stand).
 */
const SEAT = { z: 0.3, reach: 1.4, up: 1.2, over: 0.5, again: 0.5, tip: 0.5, jump: 2, bind: 0.5, wait: 3, low: 0.8 } as const;
/** seatAt()'s out: a seat's feet (x, y, z), the way its rider faces (its board), its velocity (x, y, z). */
const SEAT_AT = [0, 0, 0, 0, 0, 0, 0];
/**
 * A cart's shafts: as drawn (m), either side of its board's middle (`apart`), from its back face (`back`), to either side
 * of the hands (`hands`), `thick` square; how far the hauler's body may stand to either side of them (`aside`, m: the arms
 * give); how far ahead of the hauler the cart is aimed to come back under the hands (`look`, m); and the most the hands
 * twist them (`grip`, N·m: the engine puts the hold's push where the body stands, not on the shafts, so a push from aside
 * turns the cart too; 300 held every test on level land, but in the game, pushed up a slope of 0.15 from 0.38 m aside, it
 * turned 0.11 rad in 1.2 s and on).
 */
const SHAFT = { apart: 0.45, back: 0.04, hands: 0.32, thick: 0.05, aside: 0.3, look: 2, grip: 1800 };
/** Where the rope in hand is tied this frame (session.tied). */
const TIED = [0, 0, 0];
/** railAt()'s out for drawing a track. */
const TRACK_AT = new Float64Array(6);
/** The rope in hand's points this frame (its engine rope's, the most pieces a rope is drawn as and one). */
const HELD = new Float64Array(3 * (pieces(Infinity) + 1));
/** The hero's mass (kg): what they weigh on a crate or barrel afloat. */
const HERO_MASS = 70;
/** A landing slower than this (m/s) is a step, not a blow. */
const LAND = 1;
/** The hero moving this far (m) on what they stand on wakes it again under their weight. */
const WAKE = 0.25;
/**
 * The hero on a springy thing (docs/PHYSICS.md, "Springy things"): their weight joined again where they are once they
 * have walked `move` m from where it was; it leaves (they are thrown up) in a step that pulls it down by more than
 * `pull` of gravity's step (it is falling slower than it would alone).
 */
const SPRUNG = { move: 0.05, pull: 1.05 };
/**
 * The hero's body in the engine: an upright kinematic capsule (half its straight part, its radius, its middle over
 * the feet, m), following the hero on their feet. It meets only what comes at it faster than `min` m/s (a crate
 * walked into, or pushed, passes into it and is pushed by force, as before); farther than `jump` m in a frame it is
 * put there, not swept there. Foes walking have the same (their sizes are 0.92-1.04 the hero's), and are harmed by
 * its blows as the hero is.
 */
const BODY = { half: 0.55, r: 0.35, mid: 0.9, min: 2.5, jump: 1 };
/**
 * A horse's body in the engine: a kinematic capsule along its heading, where combat/world.ts strikes it (BEAST_HALF
 * either way of its middle, between BEAST_LOW and BEAST_HIGH over its hooves: half its straight part, its radius, its
 * middle over the ground, m). Unlike the hero's it meets what it walks into at any speed: it shoves a crate aside as an
 * animal of 500 kg does. shortcut: the legs are not solid (a stone under 0.6 m passes under its belly), upgrade if one should trip a horse.
 * shortcut: it pushes with no limit, so one walked into a watchtower's post at 1.5 m/s knocks 5-7 of its 20 lashings
 * loose (tests/physicsTower.test.ts's spawn tower), upgrade if horses should stop at it.
 */
const STEED = { half: 0.85, r: 0.575, mid: 1.175 };
/**
 * The hero among the crates, barrels and whatever else of a camp's has a body: the engine's own character
 * (PhysicsWorld.addWalker, docs/PHYSICS.md "The hero on the engine's character"), made at the hero's first walk among
 * them, the hero's size; it steps up `up` m (the vault's least height, VAULT_MIN in hero/locomotion.ts: lower is walked
 * up, higher vaulted) and keeps to a floor that falls away by up to `down` m between two frames (a deck going down, a
 * slope). It walks the hero on foot, on its shield, in the air and gliding (`walks`); climbing or swimming the hero's
 * own movement holds it, and the rocks' height fields meet it as before.
 */
const WALKER = { up: 0.2, down: 0.5, walks: new Set(['ground', 'surf', 'air', 'glide']) } as const;
/**
 * Players shove each other (docs/PHYSICS.md, "Players shove each other"). The hero's walker meets other players' bodies
 * (their capsules here) and walks the hero whenever one stands within `near` m. Pressing into one (their middles within
 * the two radii and `touch` m, going into them faster than they go away by `least` m/s) tells their game a shove, `share`
 * of that press and at most `most` m/s, every `every` ms; a shove heard moves the hero that way, easing to nothing over
 * `hold` s from the last word: each game moves its own hero. Taken only within `within` m of where it was told, its shover
 * within `reach` m of that.
 */
const SHOVE = { near: 1.6, touch: 0.06, least: 0.3, share: 1, most: 3, every: 50, hold: 0.25, within: 1.5, reach: 2 } as const;
/** Limp bodies the engine moves at once (each ~0.18 ms a step, docs/PHYSICS.md): the hero's and slain foes'; more lie Verlet. */
const LIMP_MAX = 4;
/** surfaceAt()'s out for a cart's wheels. */
const CART_SURF: [number, number] = [0, 0], SURF2: [number, number] = [0, 0];
const isHoistDeck = (b: RockBody): boolean => b.tier === PROP_TIER && b.ix >= HOIST.from && b.ix < HOIST.to && (b.iz & 7) === 0;
const isWheel = (b: RockBody): boolean => b.tier === PROP_TIER && b.ix >= WHEEL.from && b.ix < WHEEL.to;
const isMill = (b: RockBody): boolean => b.tier === PROP_TIER && b.ix >= MILL.from && b.ix < MILL.to;
const isPlank = (b: RockBody): boolean => b.tier === PROP_TIER && b.ix >= ROPE.from && b.ix < ROPE.to;
const B = new Float64Array(13), POSE = new Float64Array(13), W = new Float64Array(13), LEANT = new Float64Array(1);
/**
 * An armed object at rest sticks to the crates and barrels within `gap` m of its shape (the engine's own reach for a
 * contact, its speculative contact distance), at most `most`, the nearest first. Another player's word that two are stuck
 * is taken only if their middles are within `reach` × the mean of the two sizes, + 0.5 m.
 */
/** strength (N, eased: see Joints): ~2 × the most a stuck pair held across the physics tests (147 kN, a thrown pair landing). */
const STICK = { gap: 0.02, reach: 1.25, most: 3, strength: 300000 };
/** A stroke (a blade's, an arrow's step) cuts a rope bridge's rope `rad` m from it or nearer (one walked along, mid-plank, is ~0.7 m off its ropes). */
const CUT = { rad: 0.4 };
/**
 * What the others are told past an object's own state (ROCK_MSG.state's st after 0 to 9; docs/PHYSICS.md, "Others see
 * it"): a stroke that cut or tore what stays so (`stroke`) or only struck or broke (`struck`), a tree felled
 * (`felled`), a thing a lever sets (`set`, which one LEVER says), an impact this game's object made (`impact`), a haul
 * rope in hand (`haul`), a camp's wagon's state (`wagon`), a camp's ball's (`ball`), a crate broken (`broke`), a player
 * sat on a cart's seat or stood up from it (`seat`), a ride as it was left (`left`: told by the game that moves it,
 * every `leave` s as it goes and as it comes to rest, for a player who joins later). A stroke told is at most `reach` m
 * long (a blade's is 1.75 m, an arrow's step under 1); at most `most` things set are kept to (the oldest go); another
 * player's haul rope is drawn till `rope` s after its last word (it is told twenty times a second), at most `ropes` at
 * once, its hauler's end on the body of whoever else stands within `snap` m of where they are told it is (the body as
 * drawn here). A game asks the relay for what the others changed that lasts (`ask`, never taken by a game) when it
 * first sends, and when it sends again after `gap` ms without; a lasting change told that finds nothing here is owed
 * (at most `owed`, the oldest go) and tried again every `retry` s: a stroke only within `near` m of the hero (a banner
 * hangs within 96), at most `tries` strokes a time (each played again costs 0.5 to 1.3 µs, measured:
 * bench/physicsSyncCost.ts).
 */
const SAY = { stroke: 10, felled: 11, set: 12, struck: 13, impact: 14, haul: 15, wagon: 16, ask: 17, ball: 18, broke: 19, seat: 20, left: 21, shove: 22, burn: 23, slime: 24, last: 24, leave: 1, reach: 20, most: 256, rope: 0.5, ropes: 8, snap: 1, owed: 256, retry: 0.5, near: 100, tries: 16, gap: 1000 } as const;
/**
 * The things SAY.set names (each by its key's two numbers, or its part's (ix, iz)), and what its 1 is: down, open, in,
 * up, wound back, let go, on; a raft cast off, a sail raft's sail set (to its 3rd number, the yaw it faces): each raft's
 * by its middle log's name; a zipline's trolley ridden, by its own.
 */
const LEVER = { bridge: 1, sluice: 2, clutch: 3, hoist: 4, trebuchet: 5, slide: 6, brake: 7, cast: 8, sail: 9, zip: 10 } as const;
/** A key "a,b" (a lever's thing's) as its two numbers. */
function pair(key: string): [number, number] {
  const i = key.indexOf(',');
  return [Number(key.slice(0, i)), Number(key.slice(i + 1))];
}
const NEAR: RockBody[] = [];
/**
 * A conjured crate: its names begin at `from` (a camp's ix is in the hundreds), its size, how far before the hero and how
 * high over what is there it appears, how near another object's middle it may not appear, how many other players' are
 * known, how high over the land (its bottom) its place is swept down from.
 */
const CONJURE = { from: 524288, size: 0.8, ahead: 1.6, over: 0.7, clear: 0.9, most: 16, reach: 2 };
/**
 * A crate (of any size) or a barrel (one standing as made: scaled thin, it is a wheel; `breaks`) breaks when it loses
 * speed at a stroke: more than `wall` m/s of its level
 * speed while it loses under `fall` m/s of its fall (thrown into something upright, not landing), or more than `blow`
 * m/s in all (a fall of 2.3 m). Its speed is compared with
 * the most it had lately, which is forgotten at `fade` m/s² (more than gravity or the land's friction take, so a throw
 * upwards and a slide to rest are no blow; a blow spread over a few steps is one).
 * Measured (tests, a crate at the 11 m/s the hero throws one at): into the 1.3 m crate it loses 6.2 m/s of level speed;
 * landing on open land 3.1 level and 8.5 in all; a shove, a drop of 0.5 m, a gust and a toppled stack 0.1 and 3.5.
 * It breaks too: striking a foe's or another player's body at `foe` m/s or more (the speed at which a thrown one harms
 * a foe, combat/stones.ts STONE.flyHarm); met by a blade's level stroke within CUT.rad m of its box, or by an arrow's
 * step within `arrow` m; burnt through (BURN). Each of those breaks it at the game's next stepRock of it (doom).
 */
const BREAK = { wall: 4.5, fall: 3, blow: 10, fade: 25, foe: 3, arrow: 0.05 };
const BARREL = ROCK_KINDS.indexOf('barrel');
/**
 * b breaks (BREAK): a crate or a barrel as made, a cube of its size (the camps' and the conjured crate), not a box or a
 * barrel stretched into a structure's part (a bridge's plank, a lift's deck or drum), nor a conjured cart's part.
 */
const breaks = (b: RockBody): boolean => b.tier === PROP_TIER && (b.kind === ROCK_PROP_KIND || b.kind === BARREL)
  && b.ax === 1 && b.ay === 1 && b.az === 1 && !(b.ix >= CONJURE.from && b.iz > 0);
/**
 * A crate on fire (ignite): it burns through in `time` s (drawn charring: RockBody.burn) and breaks; alight `spread` s,
 * it sets alight each other crate within `reach` m (between their sides, as upright cubes); water puts it out, as far
 * as it burnt. Only what breaks burns (BREAK). A fire stroke (Kindling, cut) breaks one alight `again` s or more: the
 * later frames of the swing that lit it, its blade still passing through it, leave it burning.
 */
export const BURN = { time: 6, spread: 2, reach: 0.3, again: 0.5 };
/** The cages' lanterns as lights (lanternLights): given anew when one has moved `moved` m (the map's texel: 1 m). */
export const LAMP = { moved: 0.25 };
/** This player's conjured crate's name (ix), picked once a page: a session made anew (the seed changed, back from the clouds) keeps it, so the other players' copy is still the one crate. */
let myName = 0;
const NAME_KEY = 'hyrule.conjured';
/** The name, kept for the tab: a reload conjures the same crate, not a second one the others keep. */
function conjuredName(): number {
  if (myName) return myName;
  try { myName = Number(globalThis.sessionStorage?.getItem(NAME_KEY)) || 0; } catch { /* no storage */ }
  if (!Number.isInteger(myName) || myName < CONJURE.from || myName >= 2 * CONJURE.from) myName = CONJURE.from + Math.floor(Math.random() * CONJURE.from);
  try { globalThis.sessionStorage?.setItem(NAME_KEY, String(myName)); } catch { /* no storage */ }
  return myName;
}
/** The object named (ix, iz) of a player's conjured name: iz 0 the crate, 1–6 the cart's parts. */
function conjuredBody(ix: number, iz = 0): RockBody {
  // (the one a session before this one made is in play still: the game's free list outlives a session)
  const old = freeRocks().find((r) => r.tier === PROP_TIER && r.ix === ix && r.iz === iz);
  if (old) return old;
  const p = CART_PARTS[iz - 1], rnd = Math.floor(Math.random() * 2 ** 32);
  return p ? looseBody(PROP_TIER, ix, iz, p.kind, p.size, rnd, p.ax, p.ay, p.az) : looseBody(PROP_TIER, ix, 0, ROCK_PROP_KIND, CONJURE.size, rnd);
}
/** The hero: the object the game passes to collideRocks (its record is kept by object). Hung from a zipline, the session places it (clinging; its own steps stand aside). */
export type HeroBody = { x: number; y: number; z: number; yaw: number; vx?: number; vy?: number; vz?: number; clinging?: boolean; move?: string; riding?: boolean; seated?: boolean };
/** A walker's push: the crate or barrel (b), the way (px, pz), when it last walked into it (at), when last passed (seen). */
type Push = { b: RockBody | null; px: number; pz: number; at: number; seen: number };
const near64 = (v: number) => Math.round(v / 64) * 64;

/** Whether the hero stands on the raft whose middle log is m: over its lashed logs (RAFT's), on them. */
function onRaft(m: RockBody, hero: HeroBody): boolean {
  const R = RAFT, [L, D] = R.log, [ex, , ez] = turned(m, [0, 1, 0]), ax = ex - m.x, az = ez - m.z, dx = hero.x - m.x, dz = hero.z - m.z;
  return Math.abs(dx * ax + dz * az) <= L / 2 + 0.3 && Math.abs(-dx * az + dz * ax) <= R.logs * (D + R.gap) / 2 + 0.3 && hero.y >= m.y - 0.3 && hero.y <= m.y + 1.5;
}

export class PhysicsSession {
  readonly world: PhysicsWorld;
  private rocks: RockBodies;
  private obstacles: Obstacles;
  /** The trees a blade cuts into, and the felling of them (felling.ts). */
  private felling: Felling;
  private props: Props;
  private pending = false;
  private live = true;
  /** Its own clock (s): combat's dt, so a pause holds the puppets too. */
  private clock = 0;
  /** Rocks another player owns, and when each was last heard of. */
  private puppets = new Map<RockBody, number>();
  /** The moving rocks last sent: one that has stopped since is sent once more. */
  private owned = new Set<RockBody>();
  /** When each ride's anchor this game moves was last told as left (SAY.left). */
  private leftAt = new WeakMap<RockBody, number>();
  private sentAt = -Infinity;
  private out: number[][] = [];
  private stuck: Joints;
  private rewinds: Rewinds;
  private forces: Forces;
  private banners: Banners;
  private capes: Capes;
  private trebs: Trebuchets;
  private balls: Balls;
  private slimes: Slimes;
  /** This frame's bites of the hero by the slimes (docs/PHYSICS.md, "Slimes"), for combat to hurt them. */
  get bites(): readonly Bite[] { return this.slimes.bites; }
  private hanging: Hanging;
  private pots: Pots;
  private wagons: Wagons;
  /** The wagons moving this frame (x, z pairs). */
  private rolling: number[] = [];
  /** The linked portals objects pass through (the game sets it each frame; a pair with no `b` is skipped). */
  portals: readonly PortalPair[] = [];
  /** The rock the last stepRock() put through a portal, or null: its path that frame is no line (the game tests no hit along it). */
  passed: RockBody | null = null;
  /** The crate the last stepRock() broke, or null: it is out of the game, and the game may show it breaking where it is. */
  broke: RockBody | null = null;
  /** The broken crates' boards. */
  readonly splinters: Splinters;
  /** Crates to break at the game's next stepRock of each (doom). */
  private readonly doomed = new Set<RockBody>();
  /** Of those, the crates another player's game said broke (SAY.broke). */
  private readonly heardBroke = new Set<RockBody>();
    /** The crates alight, each with the s it has been. */
  private readonly burning = new Map<RockBody, number>();
  private readonly rainSoak = new WeakMap<RockBody, number>();
  private weather: WeatherPhysicsInput | null = null;
  /** The most speed, level speed and downward speed each breakable crate had lately (see BREAK). */
  private peak = new WeakMap<RockBody, [number, number, number, number, number, number]>();
  /** This player's conjured crate, and the other players' conjured objects by name (ix × 8 + iz). */
  private mine: RockBody | null = null;
  private conjuredAt = -Infinity;
  /** This player's cart: its parts in CART_PARTS' order (none until it is first made), and when it was last made. */
  private myCart: RockBody[] = [];
  private cartAt = -Infinity;
  /** This game's hero on a cart's seat: who, its deck, and where the seat was last frame. */
  /** This game's hero's seat: where they were last put (x, y, z); for another player's cart, when its last word came
   * (`told`) and how much further than SEAT.jump the word moved it may (`slack`, holdHero). */
  private seat: { hero: HeroBody; deck: RockBody; x: number; y: number; z: number; told: number; slack: number } | null = null;
  /** When this game's hero last stood up from a seat (the session's clock). */
  private seatLeftAt = -Infinity;
  /**
   * The others told they sit on a cart's seat, by its deck's name: where they sat, when told, their body here once
   * found.
   */
  private sitters = new Map<number, { x: number; y: number; z: number; at: number; body: HeroBody | null }>();
  /** The hero on this player's cart's deck last frame. */
  private onDeck = false;
  /** The rope in hand: its joint, its hauler, the body it is tied to (the cart's board, or a wagon's bed: `wagon`, else −1), its length, its pull, and how far apart its ends were last frame; `shafts`: the cart held by its shafts, no rope. */
  private hauled: { j: number; a: HeroBody; hb: number; len: number; f: number; hx: number; hy: number; hz: number; wagon: number; mine?: { b: RockBody; p: readonly [number, number, number] }; shafts?: boolean } | null = null;
  /** Each mine cart made, and its track (docs/PHYSICS.md, "Mine carts"). */
  private mines = new Map<RockBody, Rail>();
  /** The rope in hand as it is seen: the engine's rope (world.addRope) while it is held, else −1. */
  private heldRope = -1;
  private theirs = new Map<number, RockBody>();
  /** Other players' crates that hang in the air (floated there): weightless here too, or they would sag between two messages. */
  private light = new Set<RockBody>();
  /** The hero's walker (WALKER): its handle (−1 until made), what it found, what collideRocks is told, the last frame's dt. */
  private walker = -1;
  private walked: Walked = { x: 0, y: 0, z: 0, floor: -1, top: 0, gx: 0, gz: 0, ceiling: false, walls: [] };
  private met: WalkerMet = { x: 0, y: 0, z: 0, floor: null, top: 0, gx: 0, gz: 0, ceiling: false, walls: [] };
  private walkDt: number = PHYS.dt;
  private walks: Walker;
  /**
   * The other players (walkers too) this frame; their bodies' handles here, which the walker meets; each one's going
   * (m/s, level, from where it was); the shoves the hero presses into them, to be told (where they stand, the push, where
   * the hero stands, when: press); when shoves were last told; the shove heard (the push, when).
   */
  private players: HeroBody[] = [];
  private playerHandles = new Set<number>();
  private playerGoing = new Map<HeroBody, { x: number; z: number; vx: number; vz: number }>();
  private presses = new Map<HeroBody, number[]>();
  private shoveSentAt = -Infinity;
  private shoved: { vx: number; vz: number; at: number } | null = null;
  private weigh(b: RockBody): void {
    if (!this.light.delete(b)) return;
    const h = this.rocks.handle(b);
    if (h !== undefined) this.world.setGravityFactor(h, 1);
  }
  private skipForce = (b: RockBody): boolean => this.puppets.has(b) || b === this.rewinds.now;
  /** Water holds up another player's crate too (simulated between its messages), not the one being rewound. */
  // (nor a rope plank: hung 0.1–0.2 m over a river, within its reach of the water, the current's easing would drag it)
  // shortcut: a plank never floats, even one fallen in; give it a true submerged test when bridges can break
  private beingRewound = (b: RockBody): boolean => b === this.rewinds.now || isWheel(b) || isPlank(b);
  /** Not floated: as beingRewound, and a mill's parts (its gate slides on its slider, its posts are pinned, its millstone is on land). */
  private unbuoyed = (b: RockBody): boolean => this.beingRewound(b) || isMill(b) || this.props.springy.has(b);
  /** The crates and barrels in play this frame, for the engine step's callback. */
  private propsNow: RockBody[] = [];
  /** This frame's blows (docs/PHYSICS.md, "Impacts"): a crate, barrel or rock of this game meeting the land, a tree,
   * a wall or another of them, and a floater falling into water; how fast it closed (m/s). */
  readonly impacts: Impact[] = [];
  /** What goes along the land this frame, nearest the player first (at most RUBS.max): for its sound and its dust. */
  readonly rubs: Rub[] = [];
  private rubbed: number[] = [];
  /** This frame's blows on the hero's and foes' bodies (docs/PHYSICS.md, "Impacts"): an object of this game meeting a capsule. */
  readonly blows: Blow[] = [];
  /**
   * This frame's blows of a broken crate's boards (or a barrel's staves) on those bodies, `b` the crate they came from
   * (docs/PHYSICS.md, "Breakable crates"): the game judges their harm, as a rock's. One another player broke (their
   * stroke or word played here) is struck 0xffffffff, as their own rocks are: it harms no one here.
   */
  readonly boardBlows: Blow[] = [];
  /** When each quintain's shield was last struck (see strike). */
  private struckAt = new WeakMap<RockBody, number>();
  /** When each rock last made an impact: a rock rattling to rest is one sound, not twenty. */
  private hitAt = new WeakMap<RockBody, number>();
  /** Another player's object, shown here as it is there. */
  isPuppet = (b: RockBody): boolean => this.puppets.has(b);
  /** The object armed in the hero's hands: at its next rest it sticks to what it rests against. */
  private armed: RockBody | null = null;
  /**
   * The drawbridges met (deck and lever), whether each is down, and when its lever was last pulled; `go`: a part still
   * driven. Its pressure plate, the sensor over it (its handle, made for the plate's handle `on`; −1 none) and whether
   * it was weighed last frame.
   */
  private bridges = new Map<string, { parts: Array<{ b: RockBody; p: Pin; j: number; go: boolean }>; down: boolean; at: number; plate?: Plate }>();
  /** The portcullises met, by ruin cell: the portcullis, its plate, whether it is held up, and the joint its motor was last set on. */
  private ports = new Map<string, { b?: RockBody; plate?: Plate; up: boolean; j: number }>();
  /** Each log trap's log, and its trap. */
  private traps = new Map<RockBody, Trap>();
  /** The lifts in play, by their wheel's cell: its clutch (the wheel's gear to the drum), whether it is in, the motor's joint. */
  /** Each zipline's trolley: its cable, and the joint (j) its motor was last set on and how (brake, free or back). */
  private zips = new Map<RockBody, { c: Cable; j: number; mode: string; rider: boolean }>();
  /** Each counterweight lift's deck: its rise, the way it was last sent (up), whether it is on its way, the joint its motor was last set on. */
  private hoists = new Map<RockBody, { rise: number; up: boolean; go: boolean; j: number }>();
  /** The hero hung from a trolley, or null. */
  private ride: { hero: HeroBody; b: RockBody } | null = null;
  private lifts = new Map<string, { wheel: RockBody; drum: RockBody; deck?: RockBody; clutch: Link; j: number; low: boolean; top: boolean; open?: number }>();
  /**
   * The sluices in play, by their wheel's cell (its x from WHEEL.from, its z): the gate, its height (travel), the
   * millstone it is worked beside, whether it is open, the motor's joint.
   */
  private sluices = new Map<string, { gate?: RockBody; h: number; stone?: RockBody; open: boolean; j: number }>();
  /** Another player's stroke is being played here (cut): told to no one, it chops nothing. */
  private replaying = false;
  /** … tried again (payOwed): only what lasts is done (a stroke looses no trebuchet, strikes and breaks nothing). */
  private owing = false;
  /** The lasting changes the others told of that found nothing here (a stroke, a bridge cut, a trap let go: receive), and when they were last tried. */
  private owed: number[][] = [];
  private owedAt = 0;
  /** When outgoing was last called (ms): the relay is asked anew after SAY.gap without. */
  private outAt = -Infinity;
  /** The impacts this frame of this game's own moving objects that the others see as puppets (x, y, z, speed, m, n each): for outgoing. */
  private impactsOut: number[] = [];
  /** When each ball (its handle) was last heard (the session's clock, s): once each IMPACT.every s at most. */
  private ballHeard = new Map<number, number>();
  /** Impacts the others' games told of since the last frame: heard here with this frame's (impacts). */
  private heard: Impact[] = [];
  /** The others' haul ropes as told (SAY.haul), by what each is tied to: the hauler's middle, where it is tied, its length, shafts or a rope, when last told (clock), its engine rope (−1 none). */
  private ropesHeard = new Map<string, { ix: number; iz: number; a: number[]; t: number[]; len: number; shafts: boolean; at: number; rope: number }>();
  /** When the haul rope in hand was last told (outgoing's clock, ms). */
  private ropeSentAt = -Infinity;
  private wagonOut: number[][] = [];
  private ballOut: number[][] = [];
  private slimeOut: number[][] = [];
  /** What each lever's thing is to be (`what:a,b`: LEVER, its name), as set here or told by the others: kept to each frame (keepTold). */
  private told = new Map<string, { what: number; a: number; b: number; v: number; key: string; y: number }>();
  /** The yaw each sail raft's sail was last set to here (trim). */
  private trims = new Map<Raft, number>();
  /** The wheels whose lift's clutch is in: their motors turn them, not the river. */
  private geared = new Set<RockBody>();
  /** Joints made and broken, for the other players: sent once. */
  private notes: number[][] = [];
  /** What the hero is pushing; what each foe is (by its body, while the game passes it). */
  private heroPush: Push = { b: null, px: 0, pz: 0, at: -Infinity, seen: 0 };
  private foePush = new Map<object, Push>();
  /** This frame's foes on their feet on a rock, each with it: carried with it after the engine's step, as the hero is. */
  private riders: [HeroBody, RockBody][] = [];
  /**
   * The hero's and walking foes' capsules (BODY), by their body: where each is to be this frame (x, y, z), where the
   * engine's last step put it (px, py, pz), what it stands on, when last placed.
   */
  private actors = new Map<HeroBody, { h: number; x: number; y: number; z: number; px: number; py: number; pz: number; fx: number; fy: number; fz: number; ride: RockBody | null; seen: number }>();
  /** The horses' capsules (STEED), by the horse: as the actors, turned along its heading. */
  private steeds = new Map<HeroBody, { h: number; x: number; y: number; z: number; px: number; py: number; pz: number; fx: number; fy: number; fz: number; qx: number; qy: number; qz: number; qw: number; seen: number }>();
  /** The hero is pushing something (or was a moment ago): the game walks it, so it stays behind what it pushes and does not slide off its face. */
  get pushing(): boolean { return this.clock - this.heroPush.at < 0.25; }
  /** The loose object the hero stands on this frame (its handle), and where their feet are. */
  private weighed: number | undefined = undefined;
  /** The rocking stones other walkers stand on, as the hero is weighed: each stone's body, and where (x, y, z). */
  private leaning: number[] = [];
  /** The riders on this player's own cart's seat (this hero, another player told): its deck's body and the seat. */
  private seatLeaning: number[] = [];
  /** How many rode it last frame: its deck is woken as that changes. */
  private seatLoad = 0;
  /**
   * The hero on a springy thing: their weight (`g`, a 70 kg body that meets nothing) joined (`j`; −1 once a step let it
   * go) at their feet on it (`b`, its body `hb`); `vy` the weight's speed up after the last step.
   */
  private footing: { b: RockBody; hb: number; g: number; j: number; vy: number } | null = null;
  private wx = 0; private wy = 0; private wz = 0;
  /** What the hero stood on last frame, how fast they were coming down then (m/s, up +), and their landing's blow (N, for one step) on what they now stand on. */
  private stoodOn: RockBody | null = null;
  private heroVy = 0;
  private landing = 0;
  /** Whether the weight wakes what it presses on this frame, and where the hero stood when it last did. */
  private weighWake = false;
  private wakeX = 0; private wakeZ = 0;
  // (a limited force, not a kinematic hero: the big crate and a stack must not move by walking)
  private push = (k: number, n: number, u: number): void => {
    this.rewinds.step(this.propsNow, this.isPuppet);
    // (the banners first: the gust's step counts its time down)
    this.banners.blow(PHYS.dt, this.forces);
    this.capes.step(PHYS.dt);
    this.forces.step(PHYS.dt, this.propsNow, this.skipForce);
    this.rocks.buoy(PHYS.dt, this.propsNow, this.unbuoyed, this.clock);
    this.rocks.rockers(this.clock);
    // (a raft lying still sleeps whole, before the wind or the hero's weight can wake it this step: after them, it would undo their push)
    for (const g of this.props.rafts.values()) this.rocks.rest([...g.logs, g.mast, g.sail, g.mooring?.a ?? null]);
    this.sailWind();
    this.turnWheels();
    this.stuck.spring();
    // (a limp body's muscles hold for a moment, then let go)
    for (const l of this.limps) if (l.body.live) l.body.tense(PHYS.dt);
    // (the hero standing on it, where they stand: it sinks lower and tips toward them; landing on it, a blow there)
    if (this.weighed !== undefined) { this.world.addForceAt(this.weighed, 0, -HERO_MASS * PLAYER.gravity - this.landing, 0, this.wx, this.wy, this.wz, this.weighWake); this.landing = 0; }
    const l = this.leaning;
    for (let k = 0; k < l.length; k += 4) this.world.addForceAt(l[k], 0, -HERO_MASS * PLAYER.gravity, 0, l[k + 1], l[k + 2], l[k + 3]);
    const sl = this.seatLeaning;
    for (let k = 0; k < sl.length; k += 4) this.world.addForceAt(sl[k], 0, -HERO_MASS * PLAYER.gravity, 0, sl[k + 1], sl[k + 2], sl[k + 3], false);
    // (on a springy thing: pulled down faster than it falls, their weight leaves it, thrown up as it was moving)
    const sp = this.footing;
    if (sp && sp.j >= 0) {
      this.world.read(sp.g, W);
      if (W[8] - sp.vy < -SPRUNG.pull * PLAYER.gravity * PHYS.dt) { this.world.unjoin(sp.j); sp.j = -1; } else sp.vy = W[8];
    }
    this.shove(this.heroPush);
    for (const p of this.foePush.values()) this.shove(p);
    // (each capsule goes where its body was at the step's own time, on its way from the last frame's place to this
    // one's: its pace in every step is the body's. Moved all of the frame's way in its first step, a frame of two
    // walked it at twice its pace and stood it still the next; in even parts over the frame's steps, a frame of 0.5
    // to 3 steps walked it up to 2.8 m/s off a steady 2.8 in a step, and a ridden cart held by its shafts was let go)
    for (const a of this.actors.values()) { this.along(a, u); this.world.moveKinematic(a.h, a.px, a.py, a.pz); }
    // shortcut: a horse's capsule turns whole at the frame's first step; spread its turn too if a turning horse is seen
    // to yank what it hauls
    for (const a of this.steeds.values()) { this.along(a, u); this.world.moveKinematic(a.h, a.px, a.py, a.pz, a.qx, a.qy, a.qz, a.qw); }
  };
  /**
   * Capsule a's place for the engine's next step: u of the way from the last frame's place (f) to this one's.
   * shortcut: a frame longer than the engine takes (PHYS.maxSteps with what was left over) is caught up in its steps,
   * the capsule hurried: up to 27% over its pace at 3.55 steps' time, measured; spread that over the next frames if
   * it is seen to yank what it holds
   */
  private along(a: { x: number; y: number; z: number; px: number; py: number; pz: number; fx: number; fy: number; fz: number }, u: number): void {
    a.px = a.fx + (a.x - a.fx) * u; a.py = a.fy + (a.y - a.fy) * u; a.pz = a.fz + (a.z - a.fz) * u;
  }
  /**
   * Before the steps: the hero standing on a springy thing (Props.springy) bears on it as a body would, their 70 kg a
   * body joined at their feet (PhysicsWorld.addWeight): coming onto it, moving as they came (falling, as they fell the
   * frame before), so it gives as under them, landing or standing; walked on it, joined again where they are. A jump
   * from it adds its speed up there to theirs. Whether their weight is on it this frame.
   */
  private bounceOn(hero: HeroBody | undefined, floor: RockBody | null, m: { top: number } | undefined): boolean {
    const w = this.world, s = this.footing, rising = !!hero && hero.move === 'air' && (hero.vy ?? 0) > 0;
    const on = !!hero && !this.limping && !hero.riding && floor !== null && this.props.springy.has(floor) && !this.puppets.has(floor) && hero.y - m!.top <= PUSH.onTop;
    const hb = on ? this.rocks.handle(floor!) : undefined;
    if (s) {
      if (rising) { w.read(s.g, W); hero!.vy = (hero!.vy ?? 0) + Math.max(0, W[8]); this.unbounce(); return false; }
      if (!on || floor !== s.b || hb !== s.hb || !w.joined(s.j)) this.unbounce();
      else {
        w.read(s.g, W);
        if (Math.hypot(hero!.x - W[0], hero!.z - W[2]) > SPRUNG.move) this.joinWeight(s, hero!, m!.top);
        return true;
      }
    }
    if (!on || rising || hb === undefined) return false;
    this.footing = { b: floor!, hb, g: w.addWeight(HERO_MASS, hero!.x, m!.top, hero!.z), j: -1, vy: 0 };
    this.joinWeight(this.footing, hero!, m!.top, this.heroVy);
    return true;
  }

  /** The hero's weight joined at (their x, top, their z) on what gives under them, moving as its point there (or falling at `fall` m/s, if faster). */
  private joinWeight(s: { hb: number; g: number; j: number; vy: number }, hero: HeroBody, top: number, fall = Infinity): void {
    const w = this.world;
    if (s.j >= 0) w.unjoin(s.j);
    w.read(s.hb, B);
    const rx = hero.x - B[0], ry = top - B[1], rz = hero.z - B[2];
    const px = B[7] + B[11] * rz - B[12] * ry, py = B[8] + B[12] * rx - B[10] * rz, pz = B[9] + B[10] * ry - B[11] * rx;
    w.teleport(s.g, hero.x, top, hero.z, 0, 0, 0, 1);
    s.vy = Math.min(py, fall);
    w.setVelocity(s.g, px, s.vy, pz, 0, 0, 0);
    s.j = w.joinPoint(s.hb, s.g, hero.x, top, hero.z);
  }

  /** After the steps: the hero on a springy thing held at their weight's height; let go by a step, thrown up with its speed. */
  private bounce(hero: HeroBody | undefined): void {
    const s = this.footing;
    if (!s || !hero) return;
    this.world.read(s.g, W);
    hero.y = W[1] + PLAYER.groundBias;
    if (s.j >= 0) return;
    hero.vy = W[8]; hero.move = 'air';
    this.unbounce();
  }

  private unbounce(): void {
    const s = this.footing;
    if (!s) return;
    if (s.j >= 0 && this.world.joined(s.j)) this.world.unjoin(s.j);
    this.world.remove(s.g);
    this.footing = null;
  }

  /**
   * The hero `body`'s capsule this frame, made the first time; `ride` the rock it stands on. `sat` on a cart's seat, it is
   * SEAT.low lower (its top 1.1 m over the deck, 0.25 m over the head sat as standing: what flies over it passes; its foot under the
   * deck, which it passes).
   */
  private stand(body: HeroBody, ride: RockBody | null, sat = false): void {
    const y = body.y + BODY.mid - (sat ? SEAT.low : 0);
    let a = this.actors.get(body);
    if (!a) this.actors.set(body, a = { h: this.world.addActor(BODY.half, BODY.r, body.x, y, body.z), x: body.x, y, z: body.z, px: body.x, py: y, pz: body.z, fx: body.x, fy: y, fz: body.z, ride, seen: 0 });
    else if (Math.hypot(body.x - a.x, y - a.y, body.z - a.z) > BODY.jump) { this.world.teleport(a.h, body.x, y, body.z, 0, 0, 0, 1); a.px = a.fx = body.x; a.py = a.fy = y; a.pz = a.fz = body.z; }
    else { a.fx = a.x; a.fy = a.y; a.fz = a.z; }
    a.x = body.x; a.y = y; a.z = body.z; a.ride = ride; a.seen = this.clock;
  }
  /** Horse H's capsule this frame, made the first time: its axis (the capsule's own y) turned level along its heading. */
  private steed(H: HeroBody): void {
    const c = Math.cos(H.yaw / 2) * Math.SQRT1_2, s = Math.sin(H.yaw / 2) * Math.SQRT1_2, y = H.y + STEED.mid;
    let a = this.steeds.get(H);
    if (!a) this.steeds.set(H, a = { h: this.world.addActor(STEED.half, STEED.r, H.x, y, H.z, c, s, -s, c), x: H.x, y, z: H.z, px: H.x, py: y, pz: H.z, fx: H.x, fy: y, fz: H.z, qx: c, qy: s, qz: -s, qw: c, seen: 0 });
    else if (Math.hypot(H.x - a.x, y - a.y, H.z - a.z) > BODY.jump) { this.world.teleport(a.h, H.x, y, H.z, c, s, -s, c); a.px = a.fx = H.x; a.py = a.fy = y; a.pz = a.fz = H.z; }
    else { a.fx = a.x; a.fy = a.y; a.fz = a.z; }
    a.x = H.x; a.y = y; a.z = H.z; a.qx = c; a.qy = s; a.qz = -s; a.qw = c; a.seen = this.clock;
  }
  private shove(p: Push): void {
    const h = p.b ? this.rocks.handle(p.b) : undefined;
    if (h === undefined) return;
    const w = this.world;
    w.read(h, B);
    const k = Math.min(1, (PUSH.speed - (B[7] * p.px + B[9] * p.pz)) / PUSH.ease);
    if (k > 0) w.addForce(h, PUSH.force * k * p.px, 0, PUSH.force * k * p.pz);
  }
  /** Whether `body`, which met `wall` (record m), pushes it on, starts or stops (p). */
  private judge(p: Push, body: HeroBody | undefined, wall: RockBody | null, m: { into: number; nx: number; nz: number } | undefined): void {
    // (the collision moves the walker out of what it walks into, so it touches it only every other frame or so: the push
    // holds for 0.1 s after the last touch, or half the force would not shift a crate)
    // Only a crate or barrel with a body, and only one the walker faces (a boulder brushed in a sprint, a rolling stone, a
    // crate backed into with the shield up are no push).
    // A standing watchtower's part (anchored) is a wall: its lashings, not the walker, decide whether it goes; so is
    // what is pinned with no play (Joints.fixed).
    if (wall && m!.into > 0 && wall.tier === PROP_TIER && this.rocks.handle(wall) !== undefined && !this.puppets.has(wall) && !this.rocks.anchor?.(wall) && !this.stuck.fixed(wall)
      && -(Math.sin(body!.yaw) * m!.nx + Math.cos(body!.yaw) * m!.nz) > 0.5) { p.b = wall; p.at = this.clock; }
    // (touching it and no longer walking into it: the push ends at once)
    else if (wall && wall === p.b) p.b = null;
    // (or the walker stands still: the push does not outlast the walk)
    else if (!body || !p.b || this.clock - p.at > 0.1 || this.puppets.has(p.b) || p.b.state === 'carried' || Math.hypot(body.vx ?? 1, body.vz ?? 0) < 0.1) p.b = null;
    // (the way it faces, which is the way it walks: along the face touched, or away from the walker, a crate
    // touched off its middle slips aside and the walker goes past it)
    if (p.b) { p.px = Math.sin(body!.yaw); p.pz = Math.cos(body!.yaw); }
  }

  /** `stop`: called on dispose (the sampler's worker goes with the session). */
  constructor(J: JoltModule, readonly seed: number, private sample: Sampler, x: number, y: number, z: number, private stop: () => void = () => {}) {
    this.world = new PhysicsWorld(J, PLAYER.gravity, near64(x), Math.round(y), near64(z));
    // (what touches the land grips and drags as the ground there does: docs/PHYSICS.md, "The ground")
    this.world.groundOf = (x, z, sl) => groundKind(x, z, seed, sl, this.weather?.snowDrop ?? 0);
    this.rocks = new RockBodies(this.world, seed);
    this.rocks.ball = (b) => (b.tier === PROP_TIER && b.ix >= SLIDE.from && b.ix < SLIDE.to && (b.iz & 3) > 0 ? SLIDE_BALL : null);
    this.rocks.roll = (b) => (isFelledLog(b) ? FELL.roll : 0);
    this.obstacles = new Obstacles(this.world, seed);
    this.felling = new Felling(this.world, seed, this.obstacles, this.rocks);
    this.props = new Props(seed, (b, p) => {
      this.stuck.pin(b, p);
      if (isHoistDeck(b)) { this.hoists.set(b, { rise: p.hi, up: false, go: false, j: -1 }); return; }
      if (b.ix >= PORT.from && b.ix < STANDARD.from) {
        const key = b.ix - PORT.from + ',' + (b.iz >> 1), g = this.ports.get(key) ?? { up: false, j: -1 };
        if (b.iz & 1) g.plate = { b, s: -1, on: -1, felt: false }; else g.b = b;
        this.ports.set(key, g);
        return;
      }
      if (isMill(b) && (b.iz & 3) >= 2) {
        const key = b.ix - MILL.from + ',' + (b.iz >> 2), g = this.sluices.get(key) ?? { h: 0, open: true, j: -1 };
        if ((b.iz & 3) === 2) { g.gate = b; g.h = -p.lo; } else g.stone = b;
        this.sluices.set(key, g);
        return;
      }
      if (b.ix < DRAW.from || b.ix >= WHEEL.from) return;
      const plate = b.ix >= PLATE.from;
      const key = plate ? b.ix - PLATE.from + DRAW.from + ',' + b.iz : b.ix + ',' + (b.iz >> 1), g = this.bridges.get(key) ?? { parts: [], down: false, at: -Infinity };
      if (plate) g.plate = { b, s: -1, on: -1, felt: false }; else g.parts.push({ b, p, j: -1, go: g.down });
      this.bridges.set(key, g);
    }, (r) => this.stuck.rope(r), (a, b, k, rack) => {
      // (a millstone's gear is always in)
      if (isMill(b)) { this.stuck.link(a, b, k, false, true); return; }
      // (the rope wound on the drum always holds; the clutch is out until the action key throws it)
      const l = this.stuck.link(a, b, k, rack, rack), key = (rack ? a : b).ix - LIFT.from + ',' + ((rack ? a : b).iz >> 1);
      if (!rack) this.lifts.set(key, { wheel: a, drum: b, clutch: l, j: -1, low: true, top: false });
      else { const g = this.lifts.get(key); if (g) g.deck = b; }
    }, (b, c) => { this.stuck.cable(b, c); if (b.ix < FERRY.from || b.ix >= FERRY.to) this.zips.set(b, { c, j: -1, mode: '', rider: false }); }, (r) => this.stuck.pulley(r), (a, b, s, at, fixed) => this.stuck.add(a, b, 'fixed', undefined, s, fixed ? undefined : at), (b, r, t) => this.traps.set(b, { r, t, s: -1, on: -1, sprung: false }), (b, r) => { this.stuck.rail(b, r); this.mines.set(b, r); });
    this.stuck = new Joints(this.world, this.rocks, CART.friction, STICK.strength);
    // (a watchtower's parts that still stand together have bodies together, as a wall's blocks that lie where they were laid)
    this.rocks.anchor = (b) => { const a = this.props.standsAt(b); return a && (this.props.isLaid(b) || this.stuck.tied(b)) ? a : null; };
    this.rewinds = new Rewinds(this.world, this.rocks, (b) => this.stuck.group(b));
    this.forces = new Forces(this.world, this.rocks);
    this.banners = new Banners(this.world, seed);
    this.capes = new Capes(this.world, breeze);
    this.trebs = new Trebuchets(this.world, seed);
    this.balls = new Balls(this.world, seed);
    this.slimes = new Slimes(this.world, seed);
    this.hanging = new Hanging(this.world);
    this.world.beyond = (x, z) => elevation(x, z, seed, 0);
    this.pots = new Pots(this.world, seed);
    this.wagons = new Wagons(this.world, seed);
    this.splinters = new Splinters(this.world, seed);
    // (the hero among the loose objects: collideRocks, which its movement calls, leaves them to the engine's character)
    walker.on = this.walks = {
      body: null,
      takes: (s) => this.walking(s as HeroBody),
      owns: (b) => { const h = this.rocks.handle(b); return b.tier === PROP_TIER && h !== undefined && this.slow(h, b); },
      crowded: (s) => this.crowded(s as HeroBody),
      walk: (s, feetY, r, height, slope) => this.walkHero(s as HeroBody & { vx: number; vz: number }, feetY, r, height, slope),
    };
    // (what the hero stands on, another player's object and a limp body pass)
    this.world.admit = (o, ah, speed) => {
      const b = this.rocks.rock(o);
      // (of the bodies that are not rocks only a camp's pot, a wagon and a crate's board as fast as a rock that
      // strikes: the trebuchet's arm and a limp body pass)
      if (!b) return this.pots.knocks(o) || this.wagons.knocks(o) || (speed >= BODY.min && this.splinters.of(o) !== undefined);
      if (this.puppets.has(b)) return false;
      for (const a of this.steeds.values()) if (a.h === ah) return true;
      if (speed < BODY.min) return false;
      // (nor the rest of a cart they stand or sit on: its board, which moves on under them between their frames' moves)
      for (const a of this.actors.values()) if (a.h === ah) return b !== a.ride && !(a.ride && a.ride.iz > 0 && b.iz > 0 && b.ix === a.ride.ix && a.ride.ix >= CONJURE.from);
      return true;
    };
  }

  /**
   * Whether loose object b (handle h) is the walker's to meet: slower than a blow (its fastest point under BODY.min).
   * A faster one strikes the hero's body (the actor takes it, and the combat world throws or hurts them), and is met as
   * before; the engine's character, pushed by what moves into it, would go with it ahead of the blow (a barrel hurled at
   * 8 m/s hurt where it threw).
   */
  private slow(h: number, b: RockBody): boolean {
    this.world.read(h, B);
    return Math.hypot(B[7], B[8], B[9]) + Math.hypot(B[10], B[11], B[12]) * b.reach < BODY.min;
  }

  /** Walks the hero (s, its feet at feetY less the ground's bias) as the engine's character, for collideRocks. */
  private walkHero(s: HeroBody & { vx: number; vz: number }, feetY: number, r: number, height: number, slope: number): WalkerMet {
    const w = this.world, bias = PLAYER.groundBias, move = s.move ?? 'ground';
    if (this.walker < 0) {
      // (a slow loose object, or another player's body)
      this.walker = w.addWalker(r, height, slope, WALKER.up, WALKER.down, s.x, feetY - bias, s.z, (h) => { const b = this.rocks.rock(h); return b ? b.tier === PROP_TIER && this.slow(h, b) : this.playerHandles.has(h); });
    }
    // (its own movement takes the hero at most its speed for the longest frame, 3 steps, and a shove as far: farther, it
    // was put there)
    const sv = this.shoved, reach = (Math.hypot(s.vx, s.vz) + (sv ? Math.hypot(sv.vx, sv.vz) : 0)) * 3 * PHYS.dt + 0.1;
    const o = w.walk(this.walker, s.x, feetY - bias, s.z, this.walkDt, move !== 'air' && move !== 'glide', this.walked, reach), m = this.met;
    m.x = o.x; m.y = o.y + bias; m.z = o.z;
    m.floor = o.floor >= 0 ? this.rocks.rock(o.floor) ?? null : null;
    m.top = o.top; m.gx = o.gx; m.gz = o.gz; m.ceiling = o.ceiling;
    m.walls.length = 0;
    for (let k = 0; k < o.walls.length; k += 3) {
      const b = this.rocks.rock(o.walls[k]);
      if (b) m.walls.push({ b, nx: o.walls[k + 1], nz: o.walls[k + 2] });
    }
    this.press(s, o.x, o.z, r);
    return m;
  }

  /** Whether hero h walks as the engine's character: not limp, hung, riding, climbing nor swimming (WALKER.walks). */
  private walking(h: HeroBody): boolean {
    return !this.limping && !h.clinging && !h.riding && WALKER.walks.has(h.move ?? 'ground');
  }

  /** Whether another player stands within SHOVE.near of the hero s, or a shove moves them: walked among the bodies then. */
  private crowded(s: HeroBody): boolean {
    if (this.shoved) return true;
    for (const p of this.players) if (Math.hypot(p.x - s.x, p.z - s.z) < SHOVE.near) return true;
    return false;
  }

  /**
   * The hero s, walked to (x, z) (its walker r m round), pressing into another player: their middles within the two radii
   * and SHOVE.touch, and going into them faster than they go away by SHOVE.least. Their game is told a shove (outgoing):
   * each game moves its own hero.
   */
  private press(s: HeroBody & { vx: number; vz: number }, x: number, z: number, r: number): void {
    for (const p of this.players) {
      const dx = p.x - x, dz = p.z - z, d = Math.hypot(dx, dz);
      if (d > r + BODY.r + SHOVE.touch || d < 1e-6 || Math.abs(p.y - s.y) > 2 * BODY.half) continue;
      const nx = dx / d, nz = dz / d, g = this.playerGoing.get(p);
      const into = s.vx * nx + s.vz * nz - (g ? g.vx * nx + g.vz * nz : 0);
      if (into < SHOVE.least) continue;
      const u = Math.min(SHOVE.most, SHOVE.share * into);
      this.presses.set(p, [p.x, p.z, u * nx, u * nz, x, z, this.clock]);
    }
  }

  /** Body s standing on rock b goes with it this step, if it moves: by its velocity there (v + ω × r, level). */
  private carry(s: HeroBody, b: RockBody, dt: number): void {
    const h = this.rocks.handle(b);
    if (h === undefined || !this.world.isActive(h)) return;
    this.world.read(h, B);
    const rx = s.x - B[0], rz = s.z - B[2];
    s.x += (B[7] + B[11] * rz) * dt; s.z += (B[9] - B[11] * rx) * dt;
  }

  /**
   * Once a frame, ahead of the rocks' steps: (x, y, z) the hero; `foes` the foes' bodies that walked this frame (they push
   * too) and other players' standing; `horses` the horses (their hooves' height, heading), each shoving what it walks into;
   * `players` which of `foes` are other players (the hero's walker meets them: "Players shove each other").
   */
  frame(dt: number, x: number, y: number, z: number, hero?: HeroBody, foes?: Iterable<HeroBody>, horses?: Iterable<HeroBody>, players?: Iterable<HeroBody>): void {
    const w = this.world;
    // (the hero walks among the loose objects as the engine's character from the next frame on: collideRocks)
    this.walks.body = hero ?? null;
    this.walkDt = dt;
    // (the record is used once: a frame in which the hero was not stepped pushes and carries nothing)
    // (each names a rock for one step of it only)
    this.passed = null; this.broke = null;
    const m = hero && rockMeet(hero);
    // (sat on a cart's seat the hero stands on nothing and pushes nothing: the seat holds them, driveSeats)
    const sitting = !!hero && this.seat?.hero === hero;
    const wall = m && !sitting ? m.wall : null, floor = m && !sitting ? m.floor : null;
    if (m) { m.wall = null; m.floor = null; }
    if (w.originStale(x, y, z)) w.rebase(near64(x), Math.round(y), near64(z));
    if (!this.pending && w.windowStale(x, z)) {
      this.pending = true;
      const [x0, z0] = windowOrigin(x, z, PHYS.windowN, PHYS.spacing, PHYS.snap, O), oy = w.oy;
      this.sample(x0, z0, PHYS.windowN, PHYS.spacing, oy, this.seed).then((h) => {
        this.pending = false;
        if (!this.live) return;
        // (the origin moved while it was being sampled)
        if (w.oy !== oy) for (let i = 0; i < h.length; i++) h[i] += oy - w.oy;
        w.setWindow(x0, z0, PHYS.windowN, PHYS.spacing, h);
      }, () => { this.pending = false; });
    }
    this.clock += dt;
    // (the other players, and how each goes: from where it was, eased over a tenth of a second; put far, from there anew)
    this.players.length = 0;
    if (players) for (const p of players) this.players.push(p);
    for (const p of this.players) {
      const g = this.playerGoing.get(p), k = Math.min(1, dt / 0.1);
      if (!g || Math.hypot(p.x - g.x, p.z - g.z) > BODY.jump) { this.playerGoing.set(p, { x: p.x, z: p.z, vx: 0, vz: 0 }); continue; }
      g.vx += ((p.x - g.x) / dt - g.vx) * k; g.vz += ((p.z - g.z) / dt - g.vz) * k; g.x = p.x; g.z = p.z;
    }
    for (const p of this.playerGoing.keys()) if (!this.players.includes(p)) { this.playerGoing.delete(p); this.presses.delete(p); }
    // (not heard of for a second, or in this hero's hands: this game's own rock again)
    for (const [b, at] of this.puppets) if (this.clock - at > 1 || b.state === 'carried') { this.puppets.delete(b); this.weigh(b); }
    // (every frame: its body can be a new one)
    for (const b of this.light) { const h = this.rocks.handle(b); if (h !== undefined) w.setGravityFactor(h, 0); }
    this.props.near(x, z);
    this.banners.near(x, z);
    this.trebs.near(x, z);
    this.balls.near(x, z);
    this.slimes.near(x, z);
    this.pots.near(x, z);
    this.wagons.near(x, z);
    for (let k = 0; k < this.wagons.moving(this.rolling).length; k += 2) this.obstacles.near(this.rolling[k], this.rolling[k + 1]);
    // (at rest it has harmed no one yet: rewound, conjured or once another player's, its next knock harms as a camp crate's does)
    for (const b of freeRocks()) if (b.tier === PROP_TIER && b.state === 'loose') { b.struck = 0; this.rocks.ensure(b); }
    this.judge(this.heroPush, hero, wall, m);
    // (a foe's record, like the hero's, is used once; a foe not passed this frame pushes nothing more)
    // (the hero thrown limp is a body of parts: no capsule then)
    if (hero && !this.limping) this.stand(hero, sitting ? this.seat!.deck : floor && hero.y - m!.top <= PUSH.onTop ? floor : null, sitting);
    this.riders.length = 0;
    if (foes) for (const f of foes) {
      // (another player's body, placed by its own game, is walked here only as it is made (createHeroState): its record's
      // floor, cleared below, is never set again, so it is not carried)
      const fm = rockMeet(f), fw = fm ? fm.wall : null, on = fm?.floor && f.y - fm.top <= PUSH.onTop ? fm.floor : null;
      if (fm) { fm.wall = null; fm.floor = null; }
      // (another player told sat on a cart's seat: their body there before the steps, riding it and pushing nothing;
      // else their capsule, where their own game shows them a moment behind, is in its way)
      const sat = this.holdSitter(f);
      if (sat) { this.stand(f, sat, true); continue; }
      let p = this.foePush.get(f);
      if (!p) this.foePush.set(f, p = { b: null, px: 0, pz: 0, at: -Infinity, seen: 0 });
      p.seen = this.clock;
      this.judge(p, f, fw, fm);
      this.stand(f, on);
      if (on) this.riders.push([f, on]);
    }
    for (const [f, p] of this.foePush) if (p.seen !== this.clock) this.foePush.delete(f);
    this.playerHandles.clear();
    for (const p of this.players) { const a = this.actors.get(p); if (a) this.playerHandles.add(a.h); }
    // (each walker on a rocking stone here, another player or a foe, bears on it as the hero does, where they stand: the
    // stone under them, found down from their middle (another player's game places them, so nothing here walks them onto
    // it); kept awake under them, as under the hero)
    // shortcut: their weight only, the hero's, no blow as they land on it; send their landing if a jump onto a stone should rock it
    const l = this.leaning;
    l.length = 0;
    if (foes) for (const f of foes) {
      if (!this.rocks.rockerNear(f.x, f.z, 0.5)) continue;
      const h = w.bodyDown(f.x, f.y + 0.5, f.z, 0.5 + PUSH.onTop, LEANT);
      if (h >= 0 && this.rocks.rocker(h)) l.push(h, f.x, LEANT[0], f.z);
    }
    // (whoever sits on this player's own cart's seat, this hero or another player told, bears on it there: its engine
    // is the one that moves it; another player's cart, moved by its owner's word, is not pressed here. Its deck is
    // woken as a rider comes or goes and may sleep under them, as a crate under the hero: braked on a slope a cart
    // holds only asleep, and kept awake by its rider it crept 18.6 mm in 3 s on 0.15)
    const own = this.myCart[0], oh = own && !this.puppets.has(own) ? this.rocks.handle(own) : undefined;
    const load = oh === undefined ? 0 : (this.seat?.deck === own ? 1 : 0) + (this.sitters.get(own.ix)?.body ? 1 : 0);
    if (oh !== undefined && load !== this.seatLoad) w.wake(oh);
    this.seatLoad = load;
    const sl = this.seatLeaning;
    sl.length = 0;
    if (load && this.seatAt(own, SEAT_AT)) for (let i = 0; i < load; i++) sl.push(oh!, SEAT_AT[0], SEAT_AT[1], SEAT_AT[2]);
    for (const [k, a] of this.actors) if (a.seen !== this.clock) { w.remove(a.h); this.actors.delete(k); }
    // (only where the engine has land: beyond it no object has a body to meet)
    if (horses) for (const H of horses) if (w.windowHolds(H.x, H.z)) this.steed(H);
    for (const [k, a] of this.steeds) if (a.seen !== this.clock) { w.remove(a.h); this.steeds.delete(k); }
    // (whatever loose object of this game's the hero stands on bears their weight, as the engine's character presses on
    // what it stands on; coming onto it at more than LAND m/s, the step before, their landing is a blow on it)
    // (on a springy thing their weight is a body joined at their feet instead: bounceOn)
    const sprung = this.bounceOn(hero, floor, m);
    this.weighed = !sprung && floor && !this.puppets.has(floor) && hero!.y - m!.top <= PUSH.onTop ? this.rocks.handle(floor) : undefined;
    if (this.weighed !== undefined) {
      const came = floor !== this.stoodOn, kept = floor!.afloat || isPlank(floor!) || isHoistDeck(floor!);
      if (came && this.heroVy < -LAND) this.landing = -HERO_MASS * this.heroVy / PHYS.dt;
      // (a floater, a plank, a lift's deck or a rocking stone is kept awake under them; anything else is woken as they
      // come onto it or move WAKE m on it, and may sleep under their weight: a crate on the land is held still by it. A
      // rocking stone tips from rest slower than it may sleep at (ROCKER.calm): woken only so, it slept at 0.16°, where
      // it tips 1.3° and more, as frames as long as the game's woke it)
      this.weighWake = kept || came || this.rocks.isRocker(floor!) || Math.hypot(hero!.x - this.wakeX, hero!.z - this.wakeZ) > WAKE;
      if (this.weighWake) { this.wakeX = hero!.x; this.wakeZ = hero!.z; }
      if (kept) floor!.still = 0;
      this.wx = hero!.x; this.wy = m!.top; this.wz = hero!.z;
    }
    this.stoodOn = this.weighed !== undefined ? floor : null;
    this.heroVy = hero?.vy ?? 0;
    this.propsNow.length = 0;
    for (const b of freeRocks()) if (b.tier === PROP_TIER) this.propsNow.push(b);
    if (hero) this.onDeck = floor !== null && floor === this.myCart[0] && hero.y - m!.top <= PUSH.onTop;
    this.keepHaul(dt);
    // (a mine cart sleeps only at its low end: turning on a gentle grade it stays so near one place that the engine puts
    // it to sleep there, and asleep on the slope it stays, measured)
    for (const [b, r] of this.mines) { const h = this.rocks.handle(b); if (h !== undefined) this.world.allowSleep(h, railNear(r.pts, b.x, b.y, b.z) * RAIL.step < 0.05); }
    const hr = this.hauled, ha = hr && hr.wagon >= 0 ? this.actors.get(hr.a) : undefined;
    this.wagons.pull(ha ? hr!.wagon : -1, ha?.x ?? 0, ha?.z ?? 0, this.clock);
    this.rocks.splashes.length = 0;
    this.capes.frame(x, z);
    // (what burns, whose touch on a banner sets it alight: docs/PHYSICS.md, "What soft bodies touch")
    w.hot.clear();
    for (const b of this.burning.keys()) { const h = this.rocks.handle(b); if (h !== undefined) w.hot.add(h); }
    w.advance(dt, this.push);
    this.capes.after();
    this.impacts.length = 0;
    this.impactsOut.length = 0;
    // (what the others' games told of first: heard as this game's own are)
    for (const i of this.heard) if (this.impacts.length < IMPACT.max) this.impacts.push(i);
    this.heard.length = 0;
    const c = w.contacts, sp = this.rocks.splashes;
    for (let k = 0; k < c.length && this.impacts.length < IMPACT.max; k += 6) {
      if (c[k + 5] < IMPACT.min) continue;
      const r1 = this.rocks.rock(c[k]), r2 = this.rocks.rock(c[k + 1]);
      // (both looked at: two rocks meeting is one blow for each)
      // (a broken crate's boards too, as they land: wood)
      const f1 = this.fresh(r1) || (!r1 && this.splinters.heard(c[k], this.clock, IMPACT.every)), f2 = this.fresh(r2) || (!r2 && this.splinters.heard(c[k + 1], this.clock, IMPACT.every));
      if (!f1 && !f2) continue;
      // (what struck first: the one that made the impact, the other if only it did)
      const one = f1 || !f2, m = this.matter(c[one ? k : k + 1], one ? r1 : r2, c[k + 2], c[k + 4]), n = this.matter(c[one ? k + 1 : k], one ? r2 : r1, c[k + 2], c[k + 4]);
      this.impacts.push({ x: c[k + 2], y: c[k + 3], z: c[k + 4], speed: c[k + 5], water: false, m, n });
      // (the others hear it where they would not on their own: one of this game's moving objects, a puppet there, met
      // the land or another such; one of their own it met makes its own impact there)
      if ((f1 && this.sends(r1) && (!r2 || this.sends(r2))) || (f2 && this.sends(r2) && (!r1 || this.sends(r1)))) this.impactsOut.push(c[k + 2], c[k + 3], c[k + 4], c[k + 5], m, n);
    }
    // (a ball's meetings, as the engine told them: leather on what it met (a body: leather too); told to the others
    // when this game moves it, one another player's game moves being theirs to tell)
    // shortcut: a slime's meetings are not heard (a ball's leather is the wrong sound, at each hop); give jelly a sound
    const bh = w.ballHits;
    for (let k = 0; k < bh.length && this.impacts.length < IMPACT.max; k += 6) {
      const b = bh[k], h = bh[k + 1];
      if (bh[k + 5] < IMPACT.min || this.slimes.has(b) || this.balls.isTheirs(b, this.clock) || this.clock - (this.ballHeard.get(b) ?? -Infinity) < IMPACT.every) continue;
      this.ballHeard.set(b, this.clock);
      const n = w.isActor(h) ? CLOTH : this.matter(h, this.rocks.rock(h), bh[k + 2], bh[k + 4]);
      this.impacts.push({ x: bh[k + 2], y: bh[k + 3], z: bh[k + 4], speed: bh[k + 5], water: false, m: CLOTH, n });
      this.impactsOut.push(bh[k + 2], bh[k + 3], bh[k + 4], bh[k + 5], CLOTH, n);
    }
    // (a banner touching what burns catches there)
    const ct = w.clothTouches;
    for (let k = 0; k < ct.length; k += 3) this.banners.touched(ct[k], ct[k + 1], this.clock);
    this.rubsNear(x, z);
    for (let k = 0; k < sp.length && this.impacts.length < IMPACT.max; k += 4) this.impacts.push({ x: sp[k], y: sp[k + 1], z: sp[k + 2], speed: sp[k + 3], water: true, m: 0, n: 0 });
    // (a body striking a rockslide's wedge log hard lets it go)
    for (let k = 0; k < c.length; k += 6) if (c[k + 5] >= SLIDE.knock) for (const h of [c[k], c[k + 1]]) { const b = this.rocks.rock(h); if (this.isWedge(b)) this.letSlide(b); }
    this.blows.length = 0;
    this.boardBlows.length = 0;
    const bw = w.blows;
    for (let k = 0; k < bw.length; k += 6) {
      const r = this.rocks.rock(bw[k + 1]), b = r ?? this.splinters.of(bw[k + 1])?.from, to = r ? this.blows : this.boardBlows;
      if (b) for (const [on, a] of this.actors) if (a.h === bw[k]) to.push({ on, b, x: bw[k + 2], y: bw[k + 3], z: bw[k + 4], speed: bw[k + 5] });
    }
    // (a crate striking a foe's or another player's body hard enough to harm it breaks there; not the hero's own)
    for (const k of this.blows) if (k.on !== hero && k.speed >= BREAK.foe && this.breakable(k.b)) this.doom(k.b);
    this.burn(dt);
    this.felling.step(dt);
    const ft = this.felling.told;
    for (let k = 0; k < ft.length; k += 4) this.notes.push([ROCK_MSG.state, 0, ft[k], ft[k + 1], SAY.felled, ft[k + 2], ft[k + 3], 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]);
    ft.length = 0;
    this.splinters.frame(dt, x, z);
    // the hero standing on a rock that moves goes with it, and so does a foe
    if (floor && hero!.y - m!.top <= PUSH.onTop) this.carry(hero!, floor, dt);
    for (const [f, b] of this.riders) this.carry(f, b, dt);
    const free = freeRocks();
    this.rocks.sweep(free);
    this.bounce(hero);
    this.rewinds.sweep(this.isPuppet);
    this.forces.sweep(this.skipForce);
    if (this.forces.now && !free.includes(this.forces.now)) this.forces.drop();
    for (const b of this.stuck.sweep((b) => b === this.rewinds.now || this.isPuppet(b))) this.notes.push(note(b, 5, null));
    for (const [a, b] of this.stuck.gave) this.notes.push(note(a, 8, b));
    // (a bridge's rope that snapped takes the bridge apart at the gap nearest its plank, as a cut there does)
    for (const r of this.stuck.snapped) if (r.gaps) this.cutAt(r.b, r.gaps[0] === 0 ? r.gaps[1] : r.gaps[0], true);
    this.keepTold();
    this.payOwed(x, z);
    this.weighPlates();
    this.watchTraps();
    this.driveBridges();
    this.liftPorts();
    this.driveLifts();
    this.driveSluices();
    this.driveZips();
    this.driveSwings();
    this.driveSeats(foes);
    this.driveHoists();
    this.trebs.step();
    // (a banner set alight here is said once too)
    for (const { site: b, p } of this.banners.lit) this.notes.push([ROCK_MSG.state, 0, 0, 0, SAY.burn, b.x, b.y, b.z, p, 0, 0, 0, 0, 0, 0, 0, 0, 0]);
    this.banners.lit.length = 0;
    // (playing alone nothing takes them)
    if (this.notes.length > 64) this.notes.splice(0, this.notes.length - 64);
    if (this.armed && !free.includes(this.armed)) this.armed = null;
    else if (this.armed && this.armed.state === 'loose') this.rest(this.armed);
    for (const b of free) if (this.rocks.has(b) && b.state !== 'loose') { this.obstacles.near(b.x, b.z); this.felling.reach(b); }
    if (this.clock - this.limpAt < 0.5) this.obstacles.near(x, z);
    // (a limp body no longer read is the hero (or a foe) up again, or gone)
    for (const l of this.limps) if (l.body.live && this.clock - l.readAt > 0.1) { l.body.dispose(); l.owner = null; }
    this.obstacles.sweep(dt);
    this.drawRopes(dt);
    this.banners.burn(this.clock);
    this.banners.draw();
    this.balls.draw();
    // (the slimes hop and bite after the steps, the hero's own: none in a portal's void, where combat gives no hero)
    this.slimes.act(dt, hero, this.clock, this.players);
    this.slimes.draw();
    this.trebs.draw();
    this.pots.draw();
    this.wagons.draw();
    this.drawTracks(x, z);
    this.felling.draw(x, z);
    this.drawShafts();
    this.splinters.draw();
    // (its next walk is from where the hero ends this frame, whatever else moved it)
    if (this.walker >= 0 && hero) w.placeWalker(this.walker, hero.x, hero.y - PLAYER.groundBias, hero.z);
    // (a shove heard moves the hero after its walker was put where they stand: its next walk sweeps the way, among what
    // it meets)
    const sv = this.shoved;
    if (sv && hero) {
      const k = 1 - (this.clock - sv.at) / SHOVE.hold;
      if (k <= 0 || !this.walking(hero)) this.shoved = null;
      else { hero.x += sv.vx * k * dt; hero.z += sv.vz * k * dt; }
    }
  }

  /**
   * Once a frame, after the trebuchets (which clear piecesDrawn): each mine cart's track whose middle is within
   * RAIL.drawn m of (x, z) (and half its length): its two rails, iron, into chainLines (a piece a step, their tops the
   * rails' tops, the end pieces run on `run` m past the ends, under the cart's wheels there); its sleepers (RAIL.every m
   * apart along it, turned along it) and a stop across each end, `stop` m past it, into piecesDrawn (wooden beams).
   */
  /** Each frame, held on foot: the cart's two shafts into piecesDrawn, from its board's back face, 0.45 m either side of its middle, to the hands either side of the hauler. */
  private drawShafts(): void {
    const r = this.hauled, a = r?.shafts ? this.actors.get(r.a) : undefined, b = this.myCart[5];
    if (a && b) this.shafts(a, b);
  }
  /** A cart's two shafts into piecesDrawn, from board b's back face to the hands either side of the hauler at a. */
  private shafts(a: { x: number; y: number; z: number }, b: RockBody): void {
    // (the board's right, its own x: the shafts run either side along it)
    const rx = 1 - 2 * (b.qy * b.qy + b.qz * b.qz), ry = 2 * (b.qx * b.qy + b.qw * b.qz), rz = 2 * (b.qx * b.qz - b.qw * b.qy);
    for (const s of [-1, 1]) {
      const p = turned(b, [s * SHAFT.apart, 0, -SHAFT.back]), x = a.x + rx * s * SHAFT.hands, y = a.y + ry * s * SHAFT.hands, z = a.z + rz * s * SHAFT.hands;
      let dx = x - p[0], dy = y - p[1], dz = z - p[2];
      const L = Math.hypot(dx, dy, dz), k = dy < 0 ? -1 / L : 1 / L;
      if (L < 1e-3) continue;
      dx *= k; dy *= k; dz *= k;
      // (its own y along it: +y onto (dx, dy, dz), as a rope's piece is turned)
      const qn = Math.hypot(dz, dx, 1 + dy);
      piecesDrawn.push((p[0] + x) / 2, (p[1] + y) / 2, (p[2] + z) / 2, dz / qn, 0, -dx / qn, (1 + dy) / qn, SHAFT.thick, L, SHAFT.thick, 0);
    }
  }

  private drawTracks(x: number, z: number): void {
    const R = RAIL, half = R.rails / 2, run = 0.6, stop = 0.55, rod = 0.025, [sl, sh, sw] = [0.15, 0.12, 0.9], T = TRACK_AT;
    for (const r of this.mines.values()) {
      const t = r.top, n = t.length / 3, m = n >> 1, len = (n - 1) * R.step;
      if (Math.hypot(t[3 * m] - x, t[3 * m + 2] - z) > R.drawn + len / 2) continue;
      for (let j = 0; j + 1 < n; j++) {
        let ax = t[3 * j], ay = t[3 * j + 1] - rod, az = t[3 * j + 2], bx = t[3 * j + 3], by = t[3 * j + 4] - rod, bz = t[3 * j + 5];
        const h = Math.hypot(bx - ax, bz - az), fx = (bx - ax) / h, fz = (bz - az) / h;
        if (j === 0) { ax -= fx * run; az -= fz * run; }
        if (j === n - 2) { bx += fx * run; bz += fz * run; }
        for (const s of [-half, half]) chainLines.push(ax - fz * s, ay, az + fx * s, bx - fz * s, by, bz + fx * s);
      }
      const k = Math.floor(len / R.every), o = (len - k * R.every) / 2;
      for (let i = 0; i <= k; i++) {
        railAt(t, (o + i * R.every) / R.step, T);
        const q = railTurn(T[3], T[4], T[5]);
        piecesDrawn.push(T[0], T[1] - 2 * rod - sh / 2, T[2], q[0], q[1], q[2], q[3], sl, sh, sw, 0);
      }
      for (const [e, sg] of [[0, -1], [n - 1, 1]]) {
        railAt(t, e, T);
        const h = Math.hypot(T[3], T[5]), q = railTurn(T[3], 0, T[5]), tall = R.bed + R.ride + 0.1;
        piecesDrawn.push(T[0] + (sg * stop * T[3]) / h, T[1] - R.bed + tall / 2, T[2] + (sg * stop * T[5]) / h, q[0], q[1], q[2], q[3], sl, tall, sw, 0);
      }
    }
  }

  /**
   * Each frame, every rope there to be seen into ropeLines (docs/PHYSICS.md, "Ropes drawn"): the joints' (bridges,
   * ziplines, counterweight lifts), the haul rope (the engine's rope from the hauler's middle, where it is tied, to the
   * board's: it hangs, swings and lies on the land; its ends drawn where they are now, and held there for the next
   * steps), each cut rope's hanging halves (Hanging) and each gear lift's, from the top of its drum to its platform's
   * near edge.
   * shortcut: a lift's rope runs straight from the drum to the platform (no sheave over it), add a frame and a sheave if it should read as hoisting.
   */
  private drawRopes(dt: number): void {
    ropeLines.length = 0; chainLines.length = 0;
    this.stuck.strands(ropeLines, chainLines);
    const r = this.hauled, a = r && this.actors.get(r.a), w = this.world;
    if (r && a && !r.shafts && this.tied(r, TIED)) {
      const [x, y, z] = TIED;
      if (this.heldRope < 0) this.heldRope = w.addRope(r.len, pieces(r.len), a.x, a.y, a.z, x, y, z);
      const p = w.readRope(this.heldRope, HELD), n = w.ropePoints(this.heldRope);
      p[0] = a.x; p[1] = a.y; p[2] = a.z; p[3 * n - 3] = x; p[3 * n - 2] = y; p[3 * n - 1] = z;
      for (let i = 0; i < 3 * n - 3; i += 3) ropeLines.push(p[i], p[i + 1], p[i + 2], p[i + 3], p[i + 4], p[i + 5]);
      w.holdRope(this.heldRope, a.x, a.y, a.z, x, y, z, dt);
    }
    // (the others' haul ropes as told: from the body of whoever else stands where the hauler is told to be, as drawn
    // here, to where it is told to be tied; a cart's shafts from its board as it lies here)
    for (const [k, o] of this.ropesHeard) {
      if (this.clock - o.at > SAY.rope) { if (o.rope >= 0) w.removeRope(o.rope); this.ropesHeard.delete(k); continue; }
      const [ax, ay, az] = this.hauler(o.a), [tx, ty, tz] = o.t;
      if (o.shafts) { const b = this.named(o.ix, o.iz, false); if (b) this.shafts({ x: ax, y: ay, z: az }, b); continue; }
      if (o.rope < 0) o.rope = w.addRope(o.len, pieces(o.len), ax, ay, az, tx, ty, tz);
      const p = w.readRope(o.rope, HELD), n = w.ropePoints(o.rope);
      p[0] = ax; p[1] = ay; p[2] = az; p[3 * n - 3] = tx; p[3 * n - 2] = ty; p[3 * n - 1] = tz;
      for (let i = 0; i < 3 * n - 3; i += 3) ropeLines.push(p[i], p[i + 1], p[i + 2], p[i + 3], p[i + 4], p[i + 5]);
      w.holdRope(o.rope, ax, ay, az, tx, ty, tz, dt);
    }
    this.hanging.draw(dt);
    for (const g of this.lifts.values()) {
      const { drum, deck } = g;
      if (!deck) continue;
      const dx = deck.x - drum.x, dz = deck.z - drum.z, d = Math.hypot(dx, dz) || 1, e = LIFT.deck[0] / 2;
      ropeLines.push(drum.x + dx / d * LIFT.r, drum.y + LIFT.r, drum.z + dz / d * LIFT.r, deck.x - dx / d * e, deck.y + LIFT.deck[1] / 2, deck.z - dz / d * e);
    }
  }

  /** Where another player's hauler told to be at p is drawn here: the middle of whoever (not this game's hero) stands within SAY.snap m of p, else p. */
  private hauler(p: number[]): number[] {
    let best = p, d0: number = SAY.snap;
    for (const [s, a] of this.actors) {
      const d = s === this.walks.body ? Infinity : Math.hypot(a.x - p[0], a.y - p[1], a.z - p[2]);
      if (d < d0) { d0 = d; best = [a.x, a.y, a.z]; }
    }
    return best;
  }

  /**
   * What body h (rock r, if it is one) is made of (ground.ts MATTER) where it was met at (x, z): a rock's kind's; the
   * land's ground there; a tree's, a boulder's or a ruin's (Obstacles); else wood (a wagon, a trebuchet, a mill's
   * frame, a cart's parts, splinters: the bodies made of no kind are the camps' woodwork).
   * shortcut: a pot is wood here (its body has no kind), give pots a matter if they should sound as clay.
   */
  private matter(h: number, r: RockBody | undefined, x: number, z: number): number {
    if (r) return kindMatter(r.kind);
    if (h === this.world.land) return this.world.ground(x, z);
    const o = this.obstacles.matterOf(h);
    return o >= 0 ? o : WOOD;
  }

  /**
   * This frame's rubs, nearest (x, z) first: the rocks, props and carts going along the land or along another body, and
   * the camps' wagons (bodies on wheels, of no kind: wood), each made of what its kind is (matter) on what it goes along
   * (matter: the ground's kind where it touched, a rock's kind's, a tree's, a ruin's, the camps' woodwork). Along
   * another rock, the one on top is heard (both are, it the one it goes on); on a limp body none is. Each game hears
   * what its own engine moves (another player's crate slides here as its puppet), so none is told.
   */
  private rubsNear(x: number, z: number): void {
    const r = this.rubbed, out = this.rubs;
    this.world.rubs(r);
    out.length = 0;
    for (let k = 0; k < r.length; k += 7) {
      let h = r[k], o = r[k + 1], b = this.rocks.rock(h);
      // (a rock going along what is no rock of its own moving, a crate shoved under a still one, a limp body: the rock)
      if (!b && !this.world.wheeled(h)) { const c = this.rocks.rock(o); if (!c) continue; [h, o, b] = [o, h, c]; }
      if (this.limps.some((l) => l.body.has(o))) continue;
      const rx = r[k + 2], rz = r[k + 4];
      out.push({ x: rx, y: r[k + 3], z: rz, speed: r[k + 5], roll: r[k + 6] === 1, m: b ? kindMatter(b.kind) : WOOD, n: this.matter(o, this.rocks.rock(o), rx, rz) });
    }
    out.sort((a, b) => Math.hypot(a.x - x, a.z - z) - Math.hypot(b.x - x, b.z - z));
    if (out.length > RUBS.max) out.length = RUBS.max;
  }

  /** b is a rock of this game that has not made an impact lately (and now has). */
  private fresh(b: RockBody | undefined): boolean {
    if (!b || this.puppets.has(b) || this.clock - (this.hitAt.get(b) ?? -Infinity) < IMPACT.every) return false;
    this.hitAt.set(b, this.clock);
    return true;
  }

  /** One flying or rolling rock, after frame(). */
  stepRock = (b: RockBody, dt: number): 'water' | 'ground' | 'rest' | null => {
    const px = b.x, pz = b.z;
    this.passed = null;
    this.broke = null;
    // (marked to break: by a blade, an arrow, a body it struck, fire; or broken in another player's game, as they told)
    const heard = this.heardBroke.delete(b);
    if (this.doomed.delete(b) && (heard || this.breakable(b))) { this.shatter(b, !heard); return 'ground'; }
    // (its velocity is not what this session left it with: the game turned it, off a foe say; that is no blow)
    const p0 = this.peak.get(b);
    if (p0 && (b.vx !== p0[3] || b.vy !== p0[4] || b.vz !== p0[5])) this.peak.delete(b);
    const what = this.rocks.step(b, dt);
    // (a cart's deck: whoever sits on it goes with it, to where it is drawn)
    if (b.iz === 1 && b.ix >= CONJURE.from) {
      if (this.seat?.deck === b) this.holdHero();
      const t = this.sitters.get(b.ix);
      if (t?.body) this.holdSitter(t.body);
    }
    const rw = this.rewinds.now;
    // A blow that breaks it: this game's own crate, with a body, not the one rewinding (whose speeds are the record's).
    if (breaks(b)) {
      if (what === 'water' || what === 'rest' || !this.rocks.has(b) || this.puppets.has(b) || b === rw || (rw && this.stuck.group(rw).includes(b))) this.peak.delete(b);
      else {
        const p = this.peak.get(b) ?? this.peak.set(b, [0, 0, 0, 0, 0, 0]).get(b)!;
        const v = Math.hypot(b.vx, b.vy, b.vz), l = Math.hypot(b.vx, b.vz);
        p[0] = Math.max(v, p[0] - BREAK.fade * dt); p[1] = Math.max(l, p[1] - BREAK.fade * dt); p[2] = Math.max(-b.vy, p[2] - BREAK.fade * dt);
        // (the level rule is for what stands in its way, not for the land it comes down on, where a thrown crate can dig in
        // and stop as dead: so not while it is also losing its fall; and not one stuck to others, which share a shove
        // among them at a stroke)
        if (p[0] - v > BREAK.blow || (p[1] - l > BREAK.wall && p[2] + b.vy < BREAK.fall && !this.stuck.group(b).length)) { this.shatter(b); return 'ground'; }
      }
    }
    // Through a linked portal: the rock and its engine body are put where it comes out. Not another player's, the one rewinding, or one stuck to another.
    if (this.portals.length && what !== 'water' && (b.state === 'flying' || b.state === 'rolling') && !this.puppets.has(b) && b !== this.rewinds.now && !this.stuck.group(b).length) {
      const y = b.y;
      POSE[0] = b.x; POSE[1] = b.y; POSE[2] = b.z; POSE[3] = b.qx; POSE[4] = b.qy; POSE[5] = b.qz; POSE[6] = b.qw;
      POSE[7] = b.vx; POSE[8] = b.vy; POSE[9] = b.vz; POSE[10] = b.wx; POSE[11] = b.wy; POSE[12] = b.wz;
      if (portalPass(this.portals, px, pz, POSE)) {
        b.x = POSE[0]; b.y = POSE[1]; b.z = POSE[2]; b.qx = POSE[3]; b.qy = POSE[4]; b.qz = POSE[5]; b.qw = POSE[6];
        b.vx = POSE[7]; b.vy = POSE[8]; b.vz = POSE[9]; b.wx = POSE[10]; b.wy = POSE[11]; b.wz = POSE[12];
        movedRock(b);
        // (the body at once, not at its next step: the record, read before that step, would begin at the near side)
        this.rocks.put(b);
        this.passed = b;
        // (no record across the gap: a rewind would drag it through the air between the two)
        this.rewinds.forget(b);
        this.forces.moved(b, b.y - y);
        this.rocks.own(b);
      }
    }
    // (the message that it sank says the rest)
    if (what === 'water') this.stuck.forget(b);
    const p1 = this.peak.get(b);
    if (p1) { p1[3] = b.vx; p1[4] = b.vy; p1[5] = b.vz; }
    return what;
  };

  /**
   * b is out of the game: what the session held of it ends. `tell` (it broke here, not as another player's game told):
   * the others are told it is gone (as one that sank), and where and how it broke, so that each breaks its own there
   * (SAY.broke); a stroke's break too, which a game the stroke is played in breaks first, but not one where it was this
   * game's to move (theirs there: a stroke breaks none such).
   */
  private shatter(b: RockBody, tell = true): void {
    this.weigh(b);
    if (this.forces.now === b) this.forces.drop();
    this.rewinds.forget(b);
    this.stuck.forget(b);
    if (this.armed === b) this.armed = null;
    this.rocks.release(b);
    if (b.ix < CONJURE.from) this.props.sunk(b);
    dropRock(b);
    if (tell) this.owned.add(b);
    if (tell && b.key === b.key) this.notes.push([ROCK_MSG.state, b.tier, b.ix, b.iz, SAY.broke, b.x, b.y, b.z, b.qx, b.qy, b.qz, b.qw, b.vx, b.vy, b.vz, b.burn, 0, b.rnd]);
    this.broke = b;
    this.doomed.delete(b);
    this.burning.delete(b);
    this.splinters.burst(b, b.burn >= 0.5);
  }

  /** b is a crate or barrel of this game that breaks (BREAK): with a body, not another player's, not the one rewinding. */
  private breakable(b: RockBody): boolean {
    const rw = this.rewinds.now;
    return breaks(b) && this.rocks.has(b) && !this.puppets.has(b) && b !== rw && !(rw && this.stuck.group(rw).includes(b));
  }

  /**
   * b breaks at the game's next stepRock of it (combat/world.ts stepStones, which shows it breaking: its own line for a
   * crate that broke); one lying still is set rolling, so the game steps it this frame. Not one in the hands.
   */
  private doom(b: RockBody): void {
    if (b.state === 'carried') return;
    this.doomed.add(b);
    if (b.state !== 'flying' && b.state !== 'rolling') { b.state = 'rolling'; b.still = 0; }
  }

  /**
   * The crates a stroke from (x0, y0, z0) to (x1, y1, z1) meets (within r m of their boxes) are to break; a `fire`
   * stroke's are set alight instead (as ignite: not one afloat or burnt through), and only one alight BURN.again s or
   * more breaks. One this game cannot break (another player is moving it, theirs here, or it lies past the land's
   * window, bodiless) is lit as they light it, and breaks as they tell (SAY.broke). True if one is lit or broken.
   */
  private smash(x0: number, y0: number, z0: number, x1: number, y1: number, z1: number, r: number, fire: boolean): boolean {
    let hit = false;
    for (const b of freeRocks()) {
      if (this.doomed.has(b) || b.state === 'carried' || !breaks(b) || !meetsBox(b, x0, y0, z0, x1, y1, z1, r)) continue;
      const t = this.burning.get(b);
      if (fire && t === undefined && !b.afloat && b.burn < 1) this.burning.set(b, 0);
      // (lit a moment ago, by this stroke's frames before: as it was)
      else if (!this.breakable(b) || (fire && t !== undefined && t < BURN.again)) continue;
      else {
        this.doom(b);
        // (another player's stroke played here: its boards are judged in their game)
        if (this.replaying) b.struck = 0xffffffff;
      }
      hit = true;
    }
    return hit;
  }

  /** Update live weather driving wind forces on banners/capes/sails, ground snowline/wetness, and fire quenching. */
  setWeather(w: WeatherPhysicsInput | null): void {
    this.weather = w;
    if (!w) {
      resetWeatherWind();
      setWeatherGround(0);
      return;
    }
    setWeatherWind(w.windX, w.windZ, w.windStrength);
    setWeatherGround(w.snowDrop);
  }

  /** Nearby hanging iron cages (KIND_MATTER.cage = IRON) within `range` m of (x, z), for lightning attraction. */
  ironTargets(x: number, z: number, range: number, out: { x: number; y: number; z: number }[] = []): { x: number; y: number; z: number }[] {
    out.length = 0;
    for (const b of this.lanterns) {
      if (Math.hypot(b.x - x, b.z - z) <= range) out.push({ x: b.x, y: b.y, z: b.z });
    }
    return out;
  }

  /**
   * A fire at (x, y, z) reaching `r` m (a camp's fire, a flame): each crate that breaks (BREAK) whose box it reaches is
   * set alight (BURN); not one afloat. True if one caught.
   */
  ignite(x: number, y: number, z: number, r: number): boolean {
    const w = this.weather;
    if (w && w.hazards !== false && (w.rain > 0.55 || STORM_SNOW(w) > 0.65)) return false;
    let lit = false;
    for (const b of freeRocks()) if (!this.burning.has(b) && !b.afloat && b.burn < 1 && this.breakable(b) && meetsBox(b, x, y, z, x, y, z, r)) { this.burning.set(b, 0); lit = true; }
    // (and the banners it reaches: docs/PHYSICS.md, "What soft bodies touch")
    return this.banners.ignite(x, y, z, r, this.clock) || lit;
  }

  /** b, broken, held something (the game's loot): a camp's crate, not the conjured one, which is conjured again and again. */
  spoils(b: RockBody): boolean { return b.ix < CONJURE.from; }

  /** The crates alight now (for their flames). */
  get alight(): IterableIterator<RockBody> { return this.burning.keys(); }

  /** Where flames are on the banners alight this frame (3 numbers each, world m). */
  get clothFlames(): readonly number[] { return this.banners.flames; }

  /**
   * The ruin cages in play hanging on their chains (CAGE): each has a lantern alight in it, which the game draws
   * (combat/scene.ts), out once its chain is cut. The others see theirs go out as the stroke that cut it is told.
   */
  get lanterns(): readonly RockBody[] {
    const out = this.stuck.chained(this.lit);
    let n = 0;
    for (const b of out) if (b.tier === PROP_TIER && b.ix >= CAGE.from && b.ix < CAGE.to) out[n++] = b;
    out.length = n;
    return out;
  }
  private lit: RockBody[] = [];

  /**
   * The lanterns alight (lanterns) as lights for the land's and the ruins' shaders (gpu/lanterns.ts, the light map):
   * world x, y, z of each (its cage's middle) and its strength (CAGE.light), `n` of them. `version` changes when one
   * comes or goes, or has moved LAMP.moved m from where it was given (the map is made again then).
   */
  lanternLights(): { pts: Float64Array; n: number; version: number } {
    const ls = this.lanterns, o = this.lamps;
    let anew = ls.length !== o.n;
    for (let k = 0; k < ls.length && !anew; k++) {
      const b = ls[k], q = 4 * k;
      anew = Math.hypot(b.x - o.pts[q], b.y - o.pts[q + 1], b.z - o.pts[q + 2]) >= LAMP.moved;
    }
    if (!anew) return o;
    if (o.pts.length < 4 * ls.length) o.pts = new Float64Array(4 * ls.length + 16);
    for (let k = 0; k < ls.length; k++) {
      const b = ls[k], q = 4 * k;
      o.pts[q] = b.x; o.pts[q + 1] = b.y; o.pts[q + 2] = b.z; o.pts[q + 3] = CAGE.light;
    }
    o.n = ls.length;
    o.version++;
    return o;
  }
  private lamps = { pts: new Float64Array(16), n: 0, version: 0 };

  /** Each crate alight, by dt: burning on (afloat or soaked by heavy rain/blizzard: out), setting alight those against it, broken when burnt through. */
  private burn(dt: number): void {
    const w = this.weather;
    const hazards = !w || w.hazards !== false;
    const quench = w && hazards ? Math.max(w.rain > 0.35 ? w.rain : 0, STORM_SNOW(w) > 0.45 ? STORM_SNOW(w) * 0.85 : 0) : 0;
    if (quench > 0.45) this.banners.extinguishAll();
    if (!this.burning.size) return;
    const free = freeRocks();
    for (const [b, t] of this.burning) {
      if (!free.includes(b) || b.afloat) { this.burning.delete(b); this.rainSoak.delete(b); continue; }
      if (quench > 0) {
        const s = (this.rainSoak.get(b) ?? 0) + dt * quench * 1.4;
        if (s >= 1.5) { this.burning.delete(b); this.rainSoak.delete(b); continue; }
        this.rainSoak.set(b, s);
      } else {
        this.rainSoak.delete(b);
      }
      this.burning.set(b, t + dt);
      b.burn = Math.min(1, b.burn + dt / BURN.time);
      // (one this game cannot break, theirs here or bodiless, breaks as they tell, or once it can)
      if (b.burn >= 1 - 1e-9) { b.burn = 1; if (this.breakable(b)) this.doom(b); continue; }
      if (t + dt < BURN.spread || quench > 0.45) continue;
      for (const c of free) {
        if (c === b || this.burning.has(c) || c.afloat || c.burn >= 1 || !this.breakable(c)) continue;
        if (Math.hypot(c.x - b.x, c.y - b.y, c.z - b.z) <= 0.5 * (b.size + c.size) + BURN.reach) this.burning.set(c, 0);
      }
    }
  }

  /** The engine's limp bodies (physics/limp.ts), each with the handle that holds it (null: free) and when it was last read. */
  private readonly limps: { body: LimpBody; owner: object | null; readAt: number }[] = [];

  /** For the hero's limp body (hero/ragdoll.ts): the top of the first solid under a point (from 5 cm over it, so that what hangs over it is not taken for its floor; 1.2 m down; −∞ if none), and the share of a segment free of solids. While it is asked, the trees, boulders and ruins about the hero have their bodies. */
  readonly solids: Solids = {
    // (a ray that starts inside a solid meets it at once: that is no top over the point, and no wall on its way out)
    top: (x: number, y: number, z: number): number => { this.limpAt = this.clock; const t = this.world.rayDown(x, y + 0.05, z, 1.2); return t < y + 0.05 - 1e-6 ? t : -Infinity; },
    reach: (x0: number, y0: number, z0: number, x1: number, y1: number, z1: number): number => this.world.rayTo(x0, y0, z0, x1, y1, z1) || 1,
    limp: this.limpHandle(),
  };
  private limpAt = -Infinity;

  /** Solids for one more limp body (a slain foe's, combat/foeLimp.ts): the same solids, and an engine body of its own while one is free. */
  limpSolids(): Solids {
    return { top: this.solids.top, reach: this.solids.reach, limp: this.limpHandle() };
  }

  /** A limp body's hold on one of the engine's (LIMP_MAX at most: past that it stays Verlet), only where the ground's window holds it. */
  private limpHandle(): NonNullable<Solids['limp']> {
    const mine = () => this.limps.find((l) => l.owner === h);
    const h: NonNullable<Solids['limp']> = {
      begin: (p, v) => {
        this.limpAt = this.clock;
        if (!this.world.windowHolds(p[0], p[2])) return false;
        let l = mine() ?? this.limps.find((k) => !k.body.live);
        if (!l && this.limps.length < LIMP_MAX) this.limps.push(l = { body: new LimpBody(this.world), owner: null, readAt: 0 });
        if (!l) return false;
        l.owner = h; l.readAt = this.clock;
        return l.body.begin(p, v);
      },
      read: (p, v) => {
        this.limpAt = this.clock;
        const l = mine();
        if (!l) return false;
        l.readAt = this.clock;
        return l.body.read(p, v);
      },
    };
    return h;
  }

  /** Whether the hero lies limp as the engine's bodies (physics/limp.ts). */
  get limping(): boolean { return this.limps.some((l) => l.owner === this.solids.limp && l.body.live); }
  /** How many limp bodies (the hero's, slain foes') the engine moves. */
  get limpCount(): number { return this.limps.reduce((n, l) => n + (l.body.live ? 1 : 0), 0); }

  /** Arms b (a crate or barrel in the hero's hands): at its next rest it sticks to what it rests against. */
  stick(b: RockBody): void {
    if (b.tier === PROP_TIER) this.armed = b;
  }

  /** The key: ends the rewind under way, or starts one on the object the view points at. True if a rewind started. */
  rewindAt(ex: number, ey: number, ez: number, dx: number, dy: number, dz: number): boolean {
    if (this.rewinds.now) { this.rewinds.stop(); return false; }
    const props = freeRocks().filter((b) => b.tier === PROP_TIER && b.state !== 'carried' && !this.puppets.has(b));
    const b = this.rewinds.pick(props, ex, ey, ez, dx, dy, dz);
    if (b) this.rewinds.start(b);
    return !!b;
  }
  get rewinding(): boolean { return !!this.rewinds.now; }

  /** The key P: a gust from the hero along its facing. True if one began. */
  gust(hero: HeroBody): boolean { return this.forces.gust(hero.x, hero.z, hero.yaw); }

  /** The key O: ends the float under way, or floats the object the view points at. True if a float began or ended. */
  floatAt(ex: number, ey: number, ez: number, dx: number, dy: number, dz: number): boolean {
    if (this.forces.now) { this.forces.drop(); return true; }
    const props = freeRocks().filter((b) => b.tier === PROP_TIER && b.state !== 'carried' && !this.skipForce(b));
    const b = viewPick(props, ex, ey, ez, dx, dy, dz, 30, 0.95, (b) => this.rocks.handle(b) !== undefined);
    if (b) this.forces.float(b);
    return !!b;
  }
  get floating(): boolean { return !!this.forces.now; }

  /** The key ;: this player's crate appears before the hero (it vanishes from where it was). False if it cannot stand there or is in the hero's hands. */
  conjure(hero: HeroBody): boolean {
    const x = hero.x + Math.sin(hero.yaw) * CONJURE.ahead, z = hero.z + Math.cos(hero.yaw) * CONJURE.ahead, soil = elevation(x, z, this.seed, 0);
    // (on a ruin's stone, where the hero stands on it: the top of the box under the place, if the hero could step onto it)
    let land = soil;
    for (const r of ruinSiteAt(x, z, this.seed)?.boxes ?? []) {
      const [u, v] = toBoxLocal(r, x, z), top = r.y + r.hy;
      if (Math.abs(u) <= r.hx && Math.abs(v) <= r.hz && top > land && top <= hero.y + 0.6) land = top;
    }
    // (nor inside a pillar, a wall or a shrine: stone that stands over the place and begins under the crate's top)
    for (const r of ruinSiteAt(x, z, this.seed)?.boxes ?? []) {
      const [u, v] = toBoxLocal(r, x, z);
      if (Math.abs(u) < r.hx + 0.4 && Math.abs(v) < r.hz + 0.4 && r.y + r.hy > land + 0.05 && r.y - r.hy < land + 1.1) return false;
    }
    // (no rocks on the clouds, and rock messages are sent on the land only)
    if (worldOf(this.seed) !== 'land') return false;
    if (this.mine?.state === 'carried' || land < waterLevel(x, z, this.seed) + 0.3 || (land === soil && slope(x, z, this.seed) > 0.5)) return false;
    const b = this.mine ?? conjuredBody(conjuredName());
    for (const o of freeRocks()) if (o !== b && o.tier === PROP_TIER && Math.hypot(o.x - x, o.y - (land + 0.4), o.z - z) < CONJURE.clear) return false;
    // (its place swept down from `reach` m over the land to just under it: it appears over what is there, a boulder or the
    // cart, and not where it starts in something, a trunk or stone; where it was is no obstacle, it goes)
    this.obstacles.near(x, z);
    const qy = Math.sin(hero.yaw / 2), qw = Math.cos(hero.yaw / 2), half = CONJURE.size / 2, top = land + CONJURE.reach + half, way = CONJURE.reach + 0.1;
    const f = this.world.castHull(rockHull(b), x, top, z, 0, qy, 0, qw, 0, -way, 0, (this.mine && this.rocks.handle(this.mine)) ?? -1);
    if (f === 0) return false;
    this.mine = b;
    this.uproot(b);
    b.x = x; b.y = (f < 1 ? top - f * way : land + half) + CONJURE.over - half; b.z = z;
    b.qx = 0; b.qy = qy; b.qz = 0; b.qw = qw;
    b.vx = 0; b.vy = 0; b.vz = 0; b.wx = 0; b.wy = 0; b.wz = 0;
    b.state = 'flying'; b.still = 0; b.age = 0;
    // (it appears; it is not thrown: it harms no one as it drops)
    b.struck = 0xffffffff;
    movedRock(b);
    addFree(b, this.seed);
    this.rocks.own(b);
    this.conjuredAt = this.clock;
    return true;
  }
  get conjured(): RockBody | null { return this.mine; }

  // What b was to this game where it lay ends there: the float, the body (which wakes what rested on it), the record, the joints.
  private uproot(b: RockBody): void {
    this.puppets.delete(b);
    this.weigh(b);
    if (this.forces.now === b) this.forces.drop();
    this.rocks.release(b);
    // (the record before the joints: a rewind of it stops what it was dragging)
    this.rewinds.forget(b, true);
    this.peak.delete(b);
    if (this.stuck.forget(b)) this.notes.push(note(b, 5, null));
    if (this.armed === b) this.armed = null;
  }

  /** The key ': this player's cart appears before the hero, facing as the hero does (it vanishes from where it was). False if it cannot stand there or a part of it is in the hero's hands. */
  cart(hero: HeroBody): boolean {
    if (this.seat || worldOf(this.seed) !== 'land' || this.myCart.some((b) => b.state === 'carried')) return false;
    const s = Math.sin(hero.yaw), c = Math.cos(hero.yaw), cx = hero.x + s * CART.ahead, cz = hero.z + c * CART.ahead;
    // (the cart's frame to the world: z the way the hero faces, x to its right)
    const wx = (p: { x: number; z: number }) => cx + c * p.x + s * p.z, wz = (p: { x: number; z: number }) => cz - s * p.x + c * p.z;
    // what is under its wheels: never lava; it stands on the highest land, or sits in the water with its axles at the
    // water line, a raft (crates and barrels float, docs/PHYSICS.md "Water")
    let base = -Infinity, wet = false;
    for (const p of CART_PARTS) {
      if (!isCartWheel(p.iz)) continue;
      const [land, water] = groundSurface(wx(p), wz(p), this.seed, CART_SURF);
      if (water > land && lastLava() > 0) return false;
      wet ||= land < water + 0.3;
      base = Math.max(base, land, water - 0.3);
    }
    if (!wet && slope(cx, cz, this.seed) > CART.slope) return false;
    // (not on or against a ruin: the cart stands on the land, which is under the stone there)
    for (const r of ruinSiteAt(cx, cz, this.seed)?.boxes ?? []) {
      const [u, v] = toBoxLocal(r, cx, cz);
      if (Math.abs(u) < r.hx + CART.clear && Math.abs(v) < r.hz + CART.clear) return false;
    }
    // (its own parts are not in its way: those of this session, or of one before it, still in play)
    const ix = conjuredName(), parts = this.myCart.length ? this.myCart : CART_PARTS.map((p) => conjuredBody(ix, p.iz));
    for (const o of freeRocks()) if (o.tier === PROP_TIER && !parts.includes(o) && Math.hypot(o.x - cx, o.z - cz) < CART.clear && Math.abs(o.y - base) < 3) return false;
    this.letHaul();
    this.myCart = parts;
    const hy = Math.sin(hero.yaw / 2), hw = Math.cos(hero.yaw / 2);
    for (let i = 0; i < CART_PARTS.length; i++) {
      const b = this.myCart[i], p = CART_PARTS[i], [qx, qy, qz, qw] = p.q;
      this.uproot(b);
      b.x = wx(p); b.y = base + p.y + 0.03; b.z = wz(p);
      // (the hero's turn about the vertical, then the part's own)
      b.qx = hw * qx + hy * qz; b.qy = hw * qy + hy * qw; b.qz = hw * qz - hy * qx; b.qw = hw * qw - hy * qy;
      b.vx = 0; b.vy = 0; b.vz = 0; b.wx = 0; b.wy = 0; b.wz = 0;
      b.state = 'flying'; b.still = 0; b.age = 0;
      b.struck = 0xffffffff;
      movedRock(b);
      addFree(b, this.seed);
      this.rocks.own(b);
      // (said at once, ahead of the joints: the other players must have the parts to join them)
      this.notes.push(encode(b, 0));
    }
    const deck = this.myCart[0];
    for (const b of this.myCart) {
      if (b === deck) continue;
      const wheel = isCartWheel(b.iz);
      this.stuck.add(deck, b, wheel ? 'wheel' : 'fixed', wheel ? cartWheel(b.iz) : undefined);
      this.notes.push(note(b, wheel ? 6 : 4, deck));
    }
    // (on land it would roll off, its hand brake on: else it runs off before the hero reaches its board)
    this.brakeCart(!wet && slope(cx, cz, this.seed) > CART.hold);
    this.cartAt = this.clock;
    return true;
  }
  /**
   * The cart key by this player's cart's board: take it in hand (a rope from the hands to the board), or (hauling) let
   * go. False if there is nothing to take: no cart, a part of it in the hands, or the board out of reach.
   */
  haul(hero: HeroBody): boolean {
    if (this.seat) return false;
    if (this.hauled) { this.letHaul(); return true; }
    const take = this.haulTarget(hero);
    take?.();
    return !!take;
  }
  /** Whether the cart key would do anything here (haul): let go of what is in hand, or take something in reach. */
  canHaul(hero: HeroBody): boolean {
    return !this.seat && (!!this.hauled || this.haulTarget(hero) !== null);
  }
  /** What the cart key would take in hand (haul), as the taking, done when called; null if nothing is in reach. */
  private haulTarget(hero: HeroBody): (() => void) | null {
    // (the board is the cart's last part, CART_PARTS' iz 6)
    const a = this.actors.get(hero), board = this.myCart[5], reach = hero.riding ? HAUL.ride : HAUL.reach;
    if (!a) return null;
    const hb = board && !this.myCart.some((b) => b.state === 'carried') ? this.rocks.handle(board) : undefined;
    if (board && hb !== undefined && Math.hypot(a.x - board.x, a.y - board.y, a.z - board.z) <= reach) return () => {
      const d = Math.hypot(a.x - board.x, a.y - board.y, a.z - board.z), len = Math.max(HAUL.least, d), shafts = !hero.riding;
      // (on foot by its shafts, held where the hands are; from the saddle by a rope; taken, its hand brake is let off)
      const j = shafts ? this.world.joinHold(a.h, hb, a.x, a.y, a.z, SHAFT.aside) : this.world.joinRope(a.h, hb, a.x, a.y, a.z, board.x, board.y, board.z, len);
      this.hauled = { j, a: hero, hb, len, f: 0, hx: a.x, hy: a.y, hz: a.z, wagon: -1, shafts };
      if (this.braked) this.brakeCart(false);
    };
    // (else a mine cart by its end nearer the hands, half way up: its model's 0.55 along)
    for (const m of this.mines.keys()) {
      const h = this.rocks.handle(m), e = 0.55 * m.size;
      if (h === undefined) continue;
      const f = turned(m, [e, 0, 0]), k = turned(m, [-e, 0, 0]), pf = Math.hypot(a.x - f[0], a.y - f[1], a.z - f[2]) <= Math.hypot(a.x - k[0], a.y - k[1], a.z - k[2]);
      const [x, y, z] = pf ? f : k, d = Math.hypot(a.x - x, a.y - y, a.z - z);
      if (d > reach) continue;
      const len = Math.max(HAUL.mine, d);
      return () => { this.hauled = { j: this.world.joinRope(a.h, h, a.x, a.y, a.z, x, y, z, len), a: hero, hb: h, len, f: 0, hx: a.x, hy: a.y, hz: a.z, wagon: -1, mine: { b: m, p: [pf ? e : -e, 0, 0] } }; };
    }
    // (else a camp's wagon by its pole's end)
    const p = this.wagons.pole(a.x, a.y, a.z, reach);
    if (!p) return null;
    const d = Math.hypot(a.x - p.at[0], a.y - p.at[1], a.z - p.at[2]), len = Math.max(HAUL.least, d);
    return () => { this.hauled = { j: this.world.joinRope(a.h, p.h, a.x, a.y, a.z, p.at[0], p.at[1], p.at[2], len), a: hero, hb: p.h, len, f: 0, hx: a.x, hy: a.y, hz: a.z, wagon: p.h }; };
  }
  get hauling(): boolean { return this.hauled !== null; }
  /** This player's cart's hand brake on or off, and the others told (a lever's thing, by its deck's name). */
  private brakeCart(on: boolean): void {
    const deck = this.myCart[0];
    this.stuck.brake(deck, on);
    this.tell(LEVER.brake, deck.ix, deck.iz, on ? 1 : 0);
  }
  /** This player's cart's hand brake is on (the action key by its board: pull). */
  get braked(): boolean { return !!this.myCart[0] && this.stuck.braked(this.myCart[0]); }
  /** The springy thing the hero stands on, their weight joined to it (docs/PHYSICS.md, "Springy things"); null if none. */
  get bouncing(): RockBody | null { return this.footing?.b ?? null; }
  /** The rope's pull (N, over about HAUL.ease s), 0 if not hauling. */
  get haulForce(): number { return this.hauled?.f ?? 0; }
  private letHaul(): void {
    if (this.hauled) this.world.unjoin(this.hauled.j);
    this.hauled = null;
    if (this.heldRope >= 0) this.world.removeRope(this.heldRope);
    this.heldRope = -1;
  }
  /** Every frame: the rope lets go when its hauler or board is gone or put elsewhere, a part is in the hands, or it pulls past HAUL.most. */
  private keepHaul(dt: number): void {
    const r = this.hauled;
    if (!r) return;
    const a = this.actors.get(r.a), T = TIED;
    // (how far the hand went from the rope's end this frame, that end where the steps since left it: a long frame's
    // walk, which its own steps take up, is no rush the next. Measured against the hand's distance the frame before,
    // frames of 60 to 100 ms let the shafts go so, 0.15 to 0.25 m read in a frame of 7 ms after them)
    const gone = !a || !this.world.joined(r.j) || !this.tied(r, T), d = gone ? 0 : Math.hypot(a.x - T[0], a.y - T[1], a.z - T[2]);
    const opens = gone ? 0 : d - Math.hypot(r.hx - T[0], r.hy - T[1], r.hz - T[2]);
    // (a mine cart's rails take the pull's part across them, as a wall would: only its part along them is judged; hauled
    // from beside it, the engine's rope met it as ~20 times its mass going taut, 100 kN for a step, measured)
    let along = 1;
    if (r.mine && !gone && d > 0) { const { qx, qy, qz, qw } = r.mine.b; along = Math.abs(((a!.x - T[0]) * (1 - 2 * (qy * qy + qz * qz)) + (a!.y - T[1]) * 2 * (qx * qy + qw * qz) + (a!.z - T[2]) * 2 * (qx * qz - qw * qy)) / d); }
    // (the pull judged over HAUL.ease s: setting off jerks the cart to walking pace in one step, tens of kN for a frame;
    // each frame's counted at most twice the most it may be: the step after a long frame, or after one of no step,
    // carries more than a step's walk and yanks the cart, 8 to 44 kN for it after one of 50 ms, measured; counted whole,
    // one of 40 ms let the shafts go of an empty cart and a ridden one alike)
    const most = r.a.riding ? HAUL.hitch : HAUL.most;
    r.f += (Math.min(this.world.force(r.j) * along, 2 * most) - r.f) * Math.min(1, dt / HAUL.ease);
    if (a) { r.hx = a.x; r.hy = a.y; r.hz = a.z; }
    // (the hand going from the rope's end faster than any horse runs lets go before the engine's step: the rope holds
    // its length, and would pass the yank on whole)
    // (a mine cart's rope taut and pulling over 45° off its rails slips from the hand: held its length by a hauler who
    // walks on regardless, it takes the cart along them at the hauler's pace along it over the part along them, which
    // grows without end as the rope comes square to them: 5.3 m/s for a hauler's 1.6 in a test, 8.7 in the game)
    const across = !!r.mine && d > r.len - 0.1 && along < HAUL.across;
    // (the shafts are let go in the saddle, and on a rush toward the cart as on a yank from it: held, they push as they pull)
    const rush = r.shafts ? Math.abs(opens) : opens;
    if (gone || across || (r.shafts && r.a.riding) || r.f > most || d > r.len + HAUL.slip || rush > HAUL.snap * dt) { this.letHaul(); return; }
    // (the shafts keep the cart's length along the way the hauler faces, either end first, twisted at most SHAFT.grip:
    // free to turn about the hands, a cart pushed from behind its wheels turns away from the push and on round, as a
    // trailer backed does; jostled 0.3 m aside it ended 0.61 rad off and turning; held to it with the hands pinned, a
    // grip under 9 kN·m lost and one that held rolled the cart pushed round a bend of 4 m, measured)
    // (and aimed back under the hands: pushed from the hold's stop SHAFT.aside across, the nose turned away, opening it
    // further; in the game 0.38 m aside after turning to push, 0.06 rad in 0.9 s and on, measured)
    const deck = this.myCart[0], board = this.myCart[5];
    if (!r.shafts || !deck || !board || !a) return;
    // (the board across the way the hauler faces, + to their right)
    const { qx, qy, qz, qw } = deck, e = (board.x - a.x) * Math.cos(r.a.yaw) - (board.z - a.z) * Math.sin(r.a.yaw);
    const off = r.a.yaw - Math.atan(e / SHAFT.look) - Math.atan2(2 * (qx * qz + qw * qy), 1 - 2 * (qx * qx + qy * qy));
    this.world.steerHold(r.j, off - Math.PI * Math.round(off / Math.PI), SHAFT.grip);
  }
  /** Where the rope in hand is tied now (the cart's board's middle or a wagon's pole's end), into out; false if that is gone (the board's body, or a part in the hands). */
  private tied(r: NonNullable<PhysicsSession['hauled']>, out: number[]): boolean {
    if (r.wagon >= 0) return this.wagons.end(r.wagon, out);
    if (r.mine) {
      if (this.rocks.handle(r.mine.b) !== r.hb) return false;
      [out[0], out[1], out[2]] = turned(r.mine.b, r.mine.p);
      return true;
    }
    const board = this.myCart[5];
    if (!board || this.rocks.handle(board) !== r.hb || this.myCart.some((b) => b.state === 'carried')) return false;
    out[0] = board.x; out[1] = board.y; out[2] = board.z;
    return true;
  }
  /** b is a part of this player's cart and the hero stands on its deck, or of the cart (any player's) they sit on: riding it. */
  rides(b: RockBody): boolean {
    const d = this.seat?.deck;
    return (this.onDeck && this.myCart.includes(b)) || (!!d && b.tier === PROP_TIER && b.iz > 0 && b.ix === d.ix);
  }

  /** This player's cart's parts (the deck, four wheels, the board), or none yet. */
  get carted(): readonly RockBody[] { return this.myCart; }

  /** The crate or barrel named (ix, iz): a camp's, this player's conjured one, or another player's (`make`: made if it is new and there is room). */
  private named(ix: number, iz: number, make: boolean): RockBody | null {
    if (ix < CONJURE.from) return this.props.ofCell(ix, iz);
    // (a player's name is under twice the first: beyond it, far enough, two names would share a key)
    if (ix >= 2 * CONJURE.from || iz < 0 || iz > CART_PARTS.length || worldOf(this.seed) !== 'land') return null;
    // (this player's own name: only what this game has made under it)
    if (ix === myName) return (iz ? this.myCart[iz - 1] : this.mine) ?? null;
    const key = ix * 8 + iz;
    let b = this.theirs.get(key) ?? null;
    if (!make) return b;
    // (the one heard of longest ago makes way: a player who left, or reloaded under a new name)
    if (!b && this.theirs.size >= CONJURE.most * (CART_PARTS.length + 1)) {
      // (not one in this hero's hands, nor one this game has taken over and still tells of)
      let old = -1;
      for (const [k, o] of this.theirs) if (o.state !== 'carried' && !this.owned.has(o)) { old = k; break; }
      if (old < 0) return null;
      const o = this.theirs.get(old)!;
      this.theirs.delete(old);
      this.light.delete(o); this.puppets.delete(o); this.stuck.forget(o); this.rocks.release(o); dropRock(o);
    }
    this.theirs.delete(key);
    this.theirs.set(key, b ??= conjuredBody(ix, iz));
    addFree(b, this.seed);
    return b;
  }

  /**
   * The action key at (hero): a drawbridge's lever within reach is pulled, its deck lowered (or raised). True if one was.
   * What a lever sets (a drawbridge, a sluice, a clutch, a counterweight lift, a trebuchet) the others are told (tell).
   */
  pull(hero: HeroBody): boolean {
    for (const [key, g] of this.bridges) {
      const l = g.parts.find((k) => k.b.iz & 1)?.b;
      if (!l || !freeRocks().includes(l) || Math.hypot(l.x - hero.x, l.z - hero.z) > 1.6 || Math.abs(l.y - hero.y) > 1.5) continue;
      this.lower(g, !g.down);
      this.tell(LEVER.bridge, ...pair(key), g.down ? 1 : 0);
      return true;
    }
    // (a mill's sluice: from beside its millstone)
    for (const [key, g] of this.sluices) {
      const m = g.stone;
      if (!m || !g.gate || !freeRocks().includes(m) || Math.hypot(m.x - hero.x, m.z - hero.z) > MILL.reach || Math.abs(m.y - hero.y) > 1.5) continue;
      g.open = !g.open; g.j = -1;
      this.tell(LEVER.sluice, ...pair(key), g.open ? 1 : 0);
      return true;
    }
    // (a lift's clutch: from beside its drum, or on its platform)
    for (const [key, g] of this.lifts) {
      const { drum: d, deck: p } = g, live = freeRocks();
      const atDrum = live.includes(d) && Math.hypot(d.x - hero.x, d.z - hero.z) <= 1.6 && Math.abs(d.y - hero.y) <= 1.5;
      const onDeck = !!p && live.includes(p) && Math.abs(p.x - hero.x) <= LIFT.deck[0] / 2 + 0.3 && Math.abs(p.z - hero.z) <= LIFT.deck[2] / 2 + 0.3 && hero.y > p.y - 0.5 && hero.y < p.y + 2;
      if (!atDrum && !onDeck) continue;
      this.clutch(g, !g.clutch.on);
      this.tell(LEVER.clutch, ...pair(key), g.clutch.on ? 1 : 0);
      return true;
    }
    // (a counterweight lift: from its deck, beside its foot or at the gangway's end at the top, its rope whole)
    for (const [d, g] of this.hoists) {
      const dp = this.stuck.pinned(d);
      if (!dp || this.stuck.pulleyed(d) < 0 || Math.hypot(d.x - hero.x, d.z - hero.z) > HOIST.deck[0] / 2 + 1.2) continue;
      const at = this.world.angle(dp.j) + dp.at, foot = d.y - at;
      if (hero.y < foot - 0.5 || hero.y > foot + g.rise + 2) continue;
      g.up = at < g.rise / 2; g.go = true; g.j = -1;
      this.tell(LEVER.hoist, d.ix, d.iz, g.up ? 1 : 0);
      return true;
    }
    // (a zipline's trolley overhead: the hero hangs from it)
    for (const b of this.zips.keys()) {
      if (this.ride || this.stuck.cabled(b) < 0 || Math.hypot(b.x - hero.x, b.z - hero.z) > ZIP.reach[0] || b.y < hero.y || b.y - hero.y > ZIP.reach[1]) continue;
      this.ride = { hero, b };
      this.tell(LEVER.zip, b.ix, b.iz, 1);
      this.hang();
      return true;
    }
    // (a rope swing's bar within reach overhead, its rope whole: the hero hangs from it, the run carried into the swing as the two meet)
    // (the others see it: the bar, swinging, is sent as any moving object is, their game's its puppet; "Rides others see")
    for (const [b, r] of this.props.swings) {
      const h = this.rocks.handle(b), up = b.y - hero.y;
      if (this.ride || h === undefined || !this.stuck.has(r) || Math.hypot(b.x - hero.x, b.z - hero.z) > SWING.reach[0] || up < SWING.reach[1] || up > SWING.reach[2]) continue;
      this.world.read(h, B);
      const k = HERO_MASS / (HERO_MASS + this.world.mass(h));
      this.world.setVelocity(h, B[7] + ((hero.vx ?? 0) - B[7]) * k, B[8] + ((hero.vy ?? 0) - B[8]) * k, B[9] + ((hero.vz ?? 0) - B[9]) * k, B[10], B[11], B[12]);
      this.ride = { hero, b };
      this.hang();
      return true;
    }
    // (a ferry, the hero aboard: pulled along its cable)
    for (const g of this.props.ferries.values()) if (this.ferryPull(g, hero)) return true;
    // (a raft, the hero aboard: cast off from its stake, or poled where the bed is within reach)
    // (its casting off and its sail told to the others: their logs are this player's puppets as it goes, LEVER.cast/sail)
    for (const g of this.props.rafts.values()) if (this.pole(g, hero)) return true;
    // (a trebuchet, from beside its foot: let go, or wound back)
    const tp = this.trebs.pull(hero);
    if (tp) { this.tellTreb(tp.key, tp.loose); return true; }
    // (a cart's seat, from beside its deck nearer its middle than its board)
    if (this.sit(hero)) return true;
    // (this player's cart's hand brake, from beside its board, held or not)
    if (!this.canBrake(hero)) return false;
    this.brakeCart(!this.braked);
    return true;
  }
  /** Whether the action key's last reach (pull) is this player's cart's hand brake: from beside its board. */
  canBrake(hero: HeroBody): boolean {
    const deck = this.myCart[0], board = this.myCart[5];
    return !!deck && !!board && Math.hypot(board.x - hero.x, board.z - hero.z) <= HAUL.reach && Math.abs(board.y - hero.y) <= 1.5;
  }

  /**
   * The action key aboard raft g (over its lashed logs, on them): its rope cast off and the raft pushed off its bank;
   * cast off, poled the way the hero faces where the bed is within reach (RAFT.pole). True if either.
   */
  private pole(g: Raft, hero: HeroBody): boolean {
    const R = RAFT, m = g.logs[2], hm = m && this.rocks.handle(m);
    if (hm === undefined || !onRaft(m, hero)) return false;
    const raft = [m, ...this.stuck.group(m)];
    let fx = 0, fz = 0, dv: number = R.push;
    const r = g.mooring;
    g.mooring = null;
    if (r && this.stuck.cut((q) => q === r).length) { fx = -g.sx; fz = -g.sz; this.tell(LEVER.cast, m.ix, m.iz, 1); }
    else {
      const [land, water] = surfaceAt(hero.x, hero.z, this.seed, SURF2);
      if (water - land > R.pole) return !!g.sail && this.setSail(g, hero.yaw);
      // (up to `top` through the water: the current's own speed not counted)
      const [cx, cz, speed] = lastFlow();
      fx = Math.sin(hero.yaw); fz = Math.cos(hero.yaw);
      this.world.read(hm, B);
      dv = Math.min(R.push, Math.max(0, R.top - ((B[7] - cx * speed) * fx + (B[9] - cz * speed) * fz)));
    }
    for (const b of raft) {
      const h = this.rocks.handle(b);
      if (h === undefined) continue;
      this.world.read(h, B);
      this.world.setVelocity(h, B[7] + fx * dv, B[8], B[9] + fz * dv, B[10], B[11], B[12]);
      this.rocks.own(b);
    }
    this.sayNow();
    // (a sail raft's sail set square to the hero's facing)
    if (g.sail) this.setSail(g, hero.yaw);
    return true;
  }

  /** Sail raft g's sail set to face `yaw` (trim), and the others told: by its middle log's name. */
  private setSail(g: Raft, yaw: number): boolean {
    if (!this.trim(g, yaw)) return false;
    this.trims.set(g, yaw);
    this.tell(LEVER.sail, g.logs[2].ix, g.logs[2].iz, 1, yaw);
    return true;
  }

  /**
   * The action key aboard ferry g (over its lashed logs, on them), its ring on its cable: pulled hand over hand along
   * the cable the way the hero faces (the nearer of its two ways), FERRY.push m/s more, up to FERRY.top m/s; not within
   * FERRY.end m of its cable's end that way, nor where the water just ahead of it is shallower than a log is thick (the
   * press taken, nothing pulled: pushed on, it would be driven up the bank). True if aboard.
   * The others see it: its logs and ring, going, are sent as any moving object is, their game's its puppets on their own
   * cable ("Rides others see").
   * shortcut: where it was left is not kept: a player who joins later finds it at its first bank; keep it if they should not
   */
  private ferryPull(g: Ferry, hero: HeroBody): boolean {
    const F = FERRY, m = g.logs[2], hm = m && this.rocks.handle(m), r = g.ring;
    if (hm === undefined || !r || this.stuck.cabled(r) < 0 || !onRaft(m, hero)) return false;
    const s = Math.sin(hero.yaw) * g.ux + Math.cos(hero.yaw) * g.uz < 0 ? -1 : 1, fx = g.ux * s, fz = g.uz * s, R = RAFT, [, D] = R.log;
    const at = this.world.angle(this.stuck.cabled(r)), left = (s > 0 ? 1 - at : at) * Math.hypot(g.c.x2 - g.c.x1, g.c.z2 - g.c.z1), ahead = R.logs * (D + R.gap) / 2 + 0.3;
    const [land, water] = surfaceAt(m.x + fx * ahead, m.z + fz * ahead, this.seed, SURF2);
    if (left < F.end || water - land < D) return true;
    this.world.read(hm, B);
    const dv = Math.min(F.push, Math.max(0, F.top - (B[7] * fx + B[9] * fz)));
    for (const b of new Set([m, ...this.stuck.group(m), r])) {
      const h = this.rocks.handle(b);
      if (h === undefined) continue;
      this.world.read(h, B);
      this.world.setVelocity(h, B[7] + fx * dv, B[8], B[9] + fz * dv, B[10], B[11], B[12]);
      this.rocks.own(b);
    }
    this.sayNow();
    return true;
  }

  /**
   * A ride pushed by this player (cast off, poled, pulled): what moves is told in the next frame's word, not up to
   * 100 ms on. Its parts the rider's own (rocks.own): woken by the water, a neighbour's waking was told only once it had
   * gone 0.25 m (PASSIVE_MOVE), the others' copy that far behind ("Rides others see").
   */
  private sayNow(): void { this.sentAt = -Infinity; }

  /**
   * A sail raft's sail turned about its mast to face `yaw` (its own z that way, upright), and lashed to it again there.
   * False: its mast or sail is not in play, or the sail is torn off.
   */
  private trim(g: Raft, yaw: number): boolean {
    const m = g.mast, s = g.sail;
    if (!m || !s) return false;
    const hm = this.rocks.handle(m), hs = this.rocks.handle(s);
    if (hm === undefined || hs === undefined || !this.stuck.group(m).includes(s)) return false;
    this.world.read(hs, B);
    const y = B[1];
    this.world.read(hm, B);
    const off = SAIL.mast[0] / 2 + SAIL.cloth[2] / 2 + SAIL.gap, x = B[0] + Math.sin(yaw) * off, z = B[2] + Math.cos(yaw) * off, qy = Math.sin(yaw / 2), qw = Math.cos(yaw / 2);
    this.stuck.unpair(m, s);
    this.world.teleport(hs, x, y, z, 0, qy, 0, qw);
    this.world.setVelocity(hs, B[7], B[8], B[9], 0, 0, 0);
    s.x = x; s.y = y; s.z = z; s.qx = 0; s.qy = qy; s.qz = 0; s.qw = qw;
    this.stuck.add(m, s, 'fixed', undefined, RAFT.lash);
    return true;
  }

  /**
   * Before each engine step: the wind on each sail raft cast off, by its sail: SAIL.pull × the square of the wind's speed
   * across the sail as it meets the moving raft, along the sail's face, put on the raft's middle log (not up on the sail:
   * at its height it would capsize the raft). The wind blows as the grass sways (WIND), its gusts as a banner's.
   * shortcut: this clock is the session's own, out of phase with the grass's and the banners'; share one if they are seen to differ
   */
  private sailWind(): void {
    const W = activeWind(), S = SAIL, wl = Math.hypot(W.x, W.z) || 1;
    const scale = W.strength / WIND.strength;
    for (const g of this.props.rafts.values()) {
      const m = g.logs[2], s = g.sail;
      if (!m || !s) continue;
      const hm = this.rocks.handle(m);
      if (hm === undefined || (g.mooring && this.stuck.has(g.mooring)) || this.rocks.handle(s) === undefined || !this.stuck.group(m).includes(s)) continue;
      this.world.read(hm, B);
      const gust = 0.5 + 0.5 * vnoise(B[0] * W.gust - (W.x / wl) * this.clock * 0.35, B[2] * W.gust - (W.z / wl) * this.clock * 0.35, 991);
      const v = S.wind * scale * (S.calm + (1 - S.calm) * gust), rx = (W.x / wl) * v - B[7], rz = (W.z / wl) * v - B[9];
      const [fx, , fz] = turned(s, [0, 0, 1]), nl = Math.hypot(fx - s.x, fz - s.z), nx = (fx - s.x) / nl, nz = (fz - s.z) / nl;
      const p = rx * nx + rz * nz, f = S.pull * p * Math.abs(p);
      this.world.addForceAt(hm, f * nx, 0, f * nz, B[0], B[1], B[2]);
    }
  }

  /**
   * The hero hung from a trolley lets go (a jump, the action key), falling on as it moved; sat on a cart's seat, they
   * stand up where they sat, as its deck moves. True if either.
   */
  letGo(hero: HeroBody): boolean {
    if (this.seat?.hero === hero) { this.unseat(this.seatAt(this.seat.deck, SEAT_AT)); return true; }
    if (this.ride?.hero !== hero) return false;
    if (this.zips.has(this.ride.b)) this.tell(LEVER.zip, this.ride.b.ix, this.ride.b.iz, 0);
    this.ride = null;
    hero.clinging = false;
    hero.move = 'air';
    return true;
  }

  /** This game's hero sits on a cart's seat. */
  get seated(): boolean { return this.seat !== null; }

  /**
   * The action key beside a cart's deck (this player's or another's), nearer its middle than its board: the hero sits on
   * its seat, held there each frame (driveSeats; their own steps stand aside, as clinging), and the others are told. False
   * if no free seat is within reach, or they stood up from one a moment ago.
   */
  private sit(hero: HeroBody): boolean {
    const best = this.freeSeat(hero);
    if (!best || !this.seatAt(best, SEAT_AT)) return false;
    this.seat = { hero, deck: best, x: 0, y: 0, z: 0, told: this.clock, slack: 0 };
    this.place(hero);
    this.notes.push([ROCK_MSG.state, 0, best.ix, best.iz, SAY.seat, 1, hero.x, hero.y, hero.z, 0, 0, 0, 0, 0, 0, 0, 0, 0]);
    return true;
  }

  /**
   * Whether the action key would sit the hero now (sit's own tests, for the HUD's hint). Not whether something the key
   * tries first (a lever, a trolley, a raft's pole: pull) would take it.
   */
  canSit(hero: HeroBody): boolean { return this.freeSeat(hero) !== undefined; }

  /** The deck whose free seat the hero is beside (sit), nearest first; none if they may not sit now. */
  private freeSeat(hero: HeroBody): RockBody | undefined {
    if (this.seat || this.hauled || hero.riding || hero.clinging || this.clock - this.seatLeftAt < SEAT.again) return undefined;
    const half = 0.5 * (CART_PARTS[5].z - CART_PARTS[0].z), feet = hero.y - PLAYER.groundBias;
    let best: RockBody | undefined, bd: number = SEAT.reach;
    const look = (deck: RockBody | undefined) => {
      if (!deck || this.sitters.has(deck.ix) || !this.seatAt(deck, SEAT_AT)) return;
      // (along the deck from its middle away from its board, level (the rider faces the board, SEAT_AT[3]): the board's
      // end is half its way back)
      const dx = hero.x - deck.x, dz = hero.z - deck.z, d = Math.hypot(dx, dz), along = -(dx * Math.sin(SEAT_AT[3]) + dz * Math.cos(SEAT_AT[3]));
      if (d < bd && along > half && feet > SEAT_AT[1] - SEAT.up && feet < SEAT_AT[1] + SEAT.over) { best = deck; bd = d; }
    };
    look(this.myCart[0]);
    for (const [k, b] of this.theirs) if (k % 8 === 1) look(b);
    return best;
  }

  /**
   * Where a rider on deck sits, into out (SEAT_AT): their feet's place on its top, the way they face (its board) and its
   * velocity, as the deck is (as it is drawn: another player's word moves it there before its engine body, at its step).
   * False if it is not in play, or tipped till its up is under SEAT.tip.
   */
  private seatAt(deck: RockBody, out: number[]): boolean {
    if (deck.state === 'carried' || !freeRocks().includes(deck)) return false;
    if (1 - 2 * (deck.qx * deck.qx + deck.qz * deck.qz) < SEAT.tip) return false;
    const [x, y, z] = turned(deck, [0, 0.5 * deck.size * deck.ay, SEAT.z]);
    out[0] = x; out[1] = y; out[2] = z;
    out[3] = Math.atan2(-2 * (deck.qx * deck.qz + deck.qw * deck.qy), 2 * (deck.qx * deck.qx + deck.qy * deck.qy) - 1);
    out[4] = deck.vx; out[5] = deck.vy; out[6] = deck.vz;
    return true;
  }

  /**
   * This game's hero, sat: held on their seat; its deck gone, tipped, or put SEAT.jump m off lets them go, where they
   * were. Another player's deck may go as much further at once as a word moved it within its going (`slack`: a word
   * come late puts this game's copy where the cart went meanwhile). Let go by the game (put elsewhere: placeHero lets go
   * of what they held; mounted; thrown limp), the seat lets go of them as they are.
   */
  private holdHero(): void {
    const s = this.seat!, h = s.hero;
    if (!h.clinging || h.riding || this.limping) { h.clinging = false; this.unseat(null); return; }
    if (this.seatAt(s.deck, SEAT_AT) && Math.hypot(SEAT_AT[0] - s.x, SEAT_AT[1] - s.y, SEAT_AT[2] - s.z) <= SEAT.jump + s.slack) this.place(h);
    else this.unseat(false);
    s.slack = 0;
  }

  /** Body f, if another player told sat on a cart's seat here: put on it now, and that cart's deck; else null. */
  private holdSitter(f: HeroBody): RockBody | null {
    for (const [ix, t] of this.sitters) {
      if (t.body !== f) continue;
      const deck = this.named(ix, 1, false);
      if (!deck || !this.seatAt(deck, SEAT_AT)) return null;
      f.x = SEAT_AT[0]; f.y = SEAT_AT[1] + PLAYER.groundBias; f.z = SEAT_AT[2]; f.yaw = SEAT_AT[3];
      return deck;
    }
    return null;
  }

  /** The hero sat: put on their seat (as seatAt left SEAT_AT), facing its board, still (they sit, not walk). */
  private place(hero: HeroBody): void {
    const s = this.seat!;
    hero.x = SEAT_AT[0]; hero.y = SEAT_AT[1] + PLAYER.groundBias; hero.z = SEAT_AT[2]; hero.yaw = SEAT_AT[3];
    hero.vx = 0; hero.vy = 0; hero.vz = 0;
    hero.clinging = true;
    hero.seated = true;
    hero.move = 'ground';
    s.x = SEAT_AT[0]; s.y = SEAT_AT[1]; s.z = SEAT_AT[2];
  }

  /**
   * The hero gets up from their seat where they sat, falling on as its deck moved (`carried`: SEAT_AT holds its velocity;
   * false: as they were, still; null: the game has them, left as they are), and the others are told.
   */
  private unseat(carried: boolean | null): void {
    const s = this.seat!, h = s.hero;
    this.seat = null;
    this.seatLeftAt = this.clock;
    h.seated = false;
    if (carried !== null) {
      h.clinging = false;
      h.move = 'air';
      if (carried) { h.vx = SEAT_AT[4]; h.vy = SEAT_AT[5]; h.vz = SEAT_AT[6]; }
    }
    this.notes.push([ROCK_MSG.state, 0, s.deck.ix, s.deck.iz, SAY.seat, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]);
  }

  /**
   * Each frame: this game's hero on a seat is held there (holdHero). Each other player told sat on a cart here is held on
   * this game's seat of it, once their body is found where they sat (as drawn here: their own game puts them on its own
   * copy of the cart, which goes a moment behind this one's, and here they are drawn after); gone from the walkers (they
   * left, or lie limp), they are forgotten. Both again as the deck is stepped (stepRock), where it is then drawn.
   * (The hero sits: HeroState.seated, which the rig poses (hero/rig.ts) and the hero's snapshot carries (net/remoteHeroes.ts).)
   * shortcut: two players who sit on one seat within a word's way of each other both sit there; give the word the rider's name and let the lower keep it if it is seen
   */
  private driveSeats(foes?: Iterable<HeroBody>): void {
    if (this.seat) this.holdHero();
    for (const [ix, t] of this.sitters) {
      const deck = this.named(ix, 1, false);
      if (!t.body) {
        if (this.clock - t.at > SEAT.wait) { this.sitters.delete(ix); continue; }
        if (!deck || !foes) continue;
        let bd: number = SEAT.bind;
        // (or by its seat here: a word the relay kept for a player who joins later is from when they sat, and the cart
        // may have gone since with them on it)
        const on = this.seatAt(deck, SEAT_AT), [sx, sy, sz] = SEAT_AT;
        for (const f of foes) {
          const d = Math.min(Math.hypot(f.x - t.x, f.y - t.y, f.z - t.z), on ? Math.hypot(f.x - sx, f.y - sy - PLAYER.groundBias, f.z - sz) : Infinity);
          if (d < bd && ![...this.sitters.values()].some((o) => o.body === f)) { t.body = f; bd = d; }
        }
        if (!t.body) continue;
      } else if (!foes || ![...foes].includes(t.body)) { this.sitters.delete(ix); continue; }
      this.holdSitter(t.body);
    }
  }

  /** The hero hung under its trolley (or rope swing's bar), moving with it (and facing along a trolley's cable). */
  private hang(): void {
    const { hero, b } = this.ride!, h = this.rocks.handle(b), c = this.zips.get(b)?.c;
    if (h === undefined) return;
    this.world.read(h, B);
    hero.x = B[0]; hero.y = B[1] - (c ? ZIP.hang : SWING.hang); hero.z = B[2];
    hero.vx = B[7]; hero.vy = B[8]; hero.vz = B[9];
    if (c) hero.yaw = Math.atan2(c.x2 - c.x1, c.z2 - c.z1);
    hero.clinging = true;
    hero.move = 'air';
  }

  /**
   * Each frame: a trolley hung from runs down its cable, braked once past ZIP.top m/s, and lets the hero go near its
   * foot (ZIP.end); empty, its motor winds it back up and holds it at the top. A cable gone (cut) lets the hero go.
   * shortcut: the hero's weight does not load the cable and the others are not told of a ride (each player's own trolley); send it if riders should see each other's.
   */
  private driveZips(): void {
    const w = this.world, g0 = Math.abs(PLAYER.gravity);
    for (const [b, z] of this.zips) {
      const j = this.stuck.cabled(b), h = this.rocks.handle(b), rode = this.ride?.b === b;
      if (j < 0 || h === undefined) { if (rode) this.letGo(this.ride!.hero); z.j = -1; continue; }
      w.read(h, B);
      if (rode && w.angle(j) >= ZIP.end) this.letGo(this.ride!.hero);
      // (another player's ride: told ridden and moving by their words; once those stop it is pulled back, as untold)
      const ridden = this.ride?.b === b || (z.rider && this.isPuppet(b));
      const mode = !ridden ? 'back' : Math.hypot(B[7], B[8], B[9]) > ZIP.top ? 'brake' : 'free';
      if (mode !== z.mode || j !== z.j) {
        const f = w.mass(h) * g0 * 2;
        w.motor(j, mode === 'back' ? -ZIP.back : ZIP.top, mode === 'free' ? 0 : f);
        z.mode = mode; z.j = j;
      }
      if (this.ride?.b === b) this.hang();
    }
  }

  /**
   * Each frame: the hero hung from a rope swing's bar swings with it; its rope gone (cut), or where the hero's feet
   * would go under the land (or the water) there, it lets go, as it moved.
   * shortcut: the hero's weight does not load the rope (the bar's own weight swings it: a pendulum's swing is the same whatever it carries); weigh it if the rope should break under a rider
   */
  private driveSwings(): void {
    const ride = this.ride, r = ride && this.props.swings.get(ride.b);
    if (!ride || !r) return;
    const h = this.rocks.handle(ride.b);
    if (!this.stuck.has(r) || h === undefined) { this.letGo(ride.hero); return; }
    this.world.read(h, B);
    const [land, water] = surfaceAt(B[0], B[2], this.seed, SURF2);
    if (B[1] - SWING.hang < Math.max(land, water)) { ride.hero.vx = B[7]; ride.hero.vy = B[8]; ride.hero.vz = B[9]; this.letGo(ride.hero); return; }
    this.hang();
  }

  /**
   * Each frame: a counterweight lift sent on its way has its deck's motor run it at HOIST.speed to the other end of its
   * rise, stopped short of it (as a lift's stop is) and braked there. The counterweight carries the deck and the hero:
   * the motor's force is only half again the hero's weight, so with its rope cut it cannot hold them and the deck sinks.
   * The others are told of the pull (pull: tell), and each game runs its own lift.
   */
  private driveHoists(): void {
    const w = this.world, f = HERO_MASS * Math.abs(PLAYER.gravity) * 1.5;
    for (const [d, g] of this.hoists) {
      const dp = this.stuck.pinned(d);
      if (!dp || this.rocks.handle(d) === undefined) { g.j = -1; continue; }
      const at = w.angle(dp.j) + dp.at;
      if (g.go && (g.up ? at >= g.rise - 0.02 : at <= 0.02)) { g.go = false; g.j = -1; }
      if (g.j === dp.j) continue;
      w.motor(dp.j, g.go ? (g.up ? HOIST.speed : -HOIST.speed) : 0, f);
      g.j = dp.j;
    }
  }

  /**
   * Each frame: a sluice gate's slider motor drives it up (open) or down (shut) at MILL.speed, against its slider's
   * limit, with three times its weight.
   * The others are told of the throw (pull: tell), and each game drives its own gate.
   */
  private driveSluices(): void {
    for (const g of this.sluices.values()) {
      const dp = g.gate && this.stuck.pinned(g.gate), h = g.gate && this.rocks.handle(g.gate);
      if (!dp || h === undefined) { g.j = -1; continue; }
      if (dp.j === g.j) continue;
      this.world.motor(dp.j, g.open ? MILL.speed : -MILL.speed, 3 * this.world.mass(h) * Math.abs(PLAYER.gravity));
      g.j = dp.j;
    }
  }
  /** How far the sluice of wheel w is open, 0 to 1 (1: none, or not in play). */
  private openOf(w: RockBody): number {
    const g = this.sluices.get(w.ix - WHEEL.from + ',' + w.iz), dp = g?.gate && this.stuck.pinned(g.gate);
    return g && dp && g.h > 0 ? Math.min(1, Math.max(0, 1 + (this.world.angle(dp.j) + dp.at) / g.h)) : 1;
  }

  /**
   * Each frame: a lift's clutch in, its wheel's motor turns it at the river's speed (strong enough to wind up its
   * platform and LIFT.load kg), and stops it at the top, holding it there; out, the wheel is the river's again and the
   * platform's slider motor lets it down at LIFT.down m/s, off at the bottom.
   * The others are told of the throw (pull: tell), and each game's wheel winds its own lift.
   */
  private driveLifts(): void {
    const w = this.world, g0 = Math.abs(PLAYER.gravity);
    for (const g of this.lifts.values()) {
      const wp = this.stuck.pinned(g.wheel), dp = g.deck && this.stuck.pinned(g.deck), dh = g.deck && this.rocks.handle(g.deck);
      if (!wp || !dp || dh === undefined) { g.j = -1; continue; }
      const lift = (w.mass(dh) + LIFT.load) * g0;
      if (g.clutch.on) {
        // (stopped short of the slider's limit, as a lift's stop does: a geared chain driven onto a hard limit
        // fights it and is thrown through it, measured 8.8 m up)
        // (and made again as its sluice moves: turned as far as it is open)
        const top = w.angle(dp.j) + dp.at >= LIFT.rise - 0.02, open = this.openOf(g.wheel);
        if (wp.j === g.j && top === g.top && Math.abs(open - (g.open ?? 1)) < 0.02) continue;
        surfaceAt(g.wheel.x, g.wheel.z, this.seed, SURF2);
        w.motor(wp.j, top ? 0 : (lastFlow()[2] * open) / (WHEEL.r - WHEEL.dip / 2), lift * LIFT.r * LIFT.ratio * 1.5);
        g.top = top; g.open = open;
        w.motor(dp.j, 0, 0);
        g.j = wp.j;
        continue;
      }
      if (g.low) continue;
      if (g.j !== dp.j) { w.motor(wp.j, 0, 0); w.motor(dp.j, -LIFT.down, lift * 1.5); g.j = dp.j; }
      if (w.angle(dp.j) + dp.at < 0.02) { w.motor(dp.j, 0, 0); g.low = true; }
    }
  }

  /**
   * Each frame: a sensor kept over each pressure plate in play; weight coming onto one (an actor, or an object of
   * PLATE.weight kg or more) lowers its drawbridge as a pull does. It only lowers: the lever raises it, weight or not.
   * shortcut: not held (raised again as the weight leaves: a deck rising under the hero flings them); hold it if a puzzle wants it.
   */
  private weighPlates(): void {
    for (const [key, g] of this.bridges) {
      const p = g.plate;
      if (!p) continue;
      const felt = this.feel(p);
      if (felt && !p.felt && !g.down) { this.lower(g, true); this.tell(LEVER.bridge, ...pair(key), 1); }
      p.felt = felt;
    }
  }

  /** Drawbridge g sent down (or up): each of its parts driven there (driveBridges). */
  private lower(g: { parts: Array<{ go: boolean; j: number }>; down: boolean; at: number }, down: boolean): void {
    g.down = down; g.at = this.clock;
    for (const k of g.parts) { k.go = true; k.j = -1; }
  }

  /** Lift g's clutch thrown in (or out): its wheel's motor winds the platform up, or lets it down (driveLifts). */
  private clutch(g: { wheel: RockBody; clutch: Link; j: number; low: boolean; top: boolean }, on: boolean): void {
    this.stuck.engage(g.clutch, on);
    g.j = -1; g.low = false; g.top = false;
    if (on) this.geared.add(g.wheel); else this.geared.delete(g.wheel);
  }

  /**
   * Thing `what` (LEVER) named (a, b) set to v (0 or 1) in this game: kept to (keepTold), and the others told
   * (SAY.set), unless it was set by another player's stroke played here.
   */
  private tell(what: number, a: number, b: number, v: number, y = 0): void {
    this.hold(what, a, b, v, y);
    if (!this.replaying) this.notes.push([ROCK_MSG.state, 0, a, b, SAY.set, what, v, y, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]);
  }
  /** Trebuchet `key` let go (or wound back) here: told as a lever's thing, by its camp's name. */
  private tellTreb(key: string, loose: boolean): void {
    this.tell(LEVER.trebuchet, ...pair(key.slice(1)), loose ? 0 : 1);
  }
  /** What thing `what` named (a, b) is to be: v, kept to from now on (the latest last; past SAY.most, the oldest go). */
  private hold(what: number, a: number, b: number, v: number, y = 0): void {
    const k = `${what}:${a},${b}`;
    this.told.delete(k);
    this.told.set(k, { what, a, b, v, key: a + ',' + b, y });
    if (this.told.size > SAY.most) this.told.delete(this.told.keys().next().value!);
  }

  /**
   * Each frame, before the levers' things are driven: each thing in play set as it is to be, where it is not so (told
   * by another player, or told while it was not in play here). What sets it here tells the others nothing.
   */
  private keepTold(): void {
    for (const t of this.told.values()) {
      const key = t.key, on = t.v === 1;
      if (t.what === LEVER.bridge) { const g = this.bridges.get(key); if (g && g.down !== on) this.lower(g, on); }
      else if (t.what === LEVER.sluice) { const g = this.sluices.get(key); if (g && g.open !== on) { g.open = on; g.j = -1; } }
      else if (t.what === LEVER.clutch) { const g = this.lifts.get(key); if (g && g.clutch.on !== on) this.clutch(g, on); }
      else if (t.what === LEVER.hoist) { for (const [d, g] of this.hoists) if (d.ix === t.a && d.iz === t.b && g.up !== on && this.stuck.pinned(d)) { g.up = on; g.go = true; g.j = -1; } }
      else if (t.what === LEVER.trebuchet) this.trebs.set(`t${key}`, !on);
      // (a slide's wedge only once it is made here: made now, out of the land's window, it would lie there unheld)
      else if (t.what === LEVER.slide && on) { const w = this.props.met(t.a, t.b) ?? undefined; if (this.isWedge(w)) this.letSlide(w, false); }
      // (a player's cart's deck, once its parts are heard: this game's own cart's too, so all that sets it tells)
      else if (t.what === LEVER.brake) { const d = this.named(t.a, t.b, false); if (d && this.stuck.braked(d) !== on) this.stuck.brake(d, on); }
      // (a raft, once in play here: its rope cast off, as the rider's was; its sail set as theirs)
      else if (t.what === LEVER.cast || t.what === LEVER.sail) {
        for (const g of this.props.rafts.values()) {
          if (g.logs[2]?.ix !== t.a || g.logs[2]?.iz !== t.b) continue;
          const r = g.mooring;
          if (t.what === LEVER.cast && r) { g.mooring = null; this.stuck.cut((q) => q === r); }
          if (t.what === LEVER.sail && g.sail && this.trims.get(g) !== t.y && this.trim(g, t.y)) this.trims.set(g, t.y);
        }
      }
      else if (t.what === LEVER.zip) { for (const [b, z] of this.zips) if (b.ix === t.a && b.iz === t.b) z.rider = on; }
    }
  }

  /**
   * Each log trap: its log's body (each new one) damped as TRAP.damp says; one not yet let go, let go once an actor, a
   * horse or an object (not its log) is in the gap under it, its sensor kept there while its log is in play.
   */
  private watchTraps(): void {
    const w = this.world;
    for (const [b, k] of this.traps) {
      const h = this.rocks.handle(b) ?? -1;
      if (h !== k.on) {
        if (k.s >= 0) { w.remove(k.s); k.s = -1; }
        k.on = h;
        if (h < 0) continue;
        w.setDamping(h, TRAP.damp, TRAP.damp);
        const { t } = k, [hd, hy] = TRAP.zone;
        if (!k.sprung) k.s = w.addSensor(t.wide / 2 - 0.05, hy, hd, t.x, t.top + hy, t.z, 0, Math.sin(t.yaw / 2), 0, Math.cos(t.yaw / 2));
      }
      if (k.s < 0) continue;
      for (const o of w.touching(k.s)) if (o !== h && (this.rocks.rock(o) || [...this.actors.values(), ...this.steeds.values()].some((a) => a.h === o))) { this.spring(b, true); break; }
    }
  }

  /** Log trap b let go (its catch rope cut), once; `say`: the others are told (st 9). */
  private spring(b: RockBody, say: boolean): void {
    const k = this.traps.get(b);
    if (!k || k.sprung) return;
    k.sprung = true;
    this.stuck.cut((r) => r === k.r);
    if (k.s >= 0) { this.world.remove(k.s); k.s = -1; }
    if (say) this.notes.push([ROCK_MSG.state, b.tier, b.ix, b.iz, 9, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]);
  }

  /** Whether plate p is weighed now (an actor, or an object of PLATE.weight kg or more, on it); its sensor kept over it while it is in play. */
  private feel(p: Plate): boolean {
    const w = this.world, h = this.rocks.handle(p.b);
    if (p.s >= 0 && p.on !== h) { w.remove(p.s); p.s = -1; }
    if (h === undefined) return false;
    if (p.s < 0) {
      const b = p.b, top = b.y + PLATE.thick / 2;
      p.s = w.addSensor(PLATE.wide / 2, 0.15, PLATE.wide / 2, b.x, top + 0.1, b.z, b.qx, b.qy, b.qz, b.qw);
      p.on = h;
    }
    for (const t of w.touching(p.s)) {
      if (t === h) continue;
      const r = this.rocks.rock(t);
      if ((r && w.mass(t) >= PLATE.weight) || (!r && [...this.actors.values()].some((a) => a.h === t))) return true;
    }
    return false;
  }

  /**
   * Each frame: a portcullis is held up (its slider's motor, at twice its weight, drives it onto its top limit) while
   * its plate is weighed; else its motor is off and it drops back down onto its low limit.
   * No word is sent: the others' heroes are walkers here (combat/world.ts), so each game's plates feel them too.
   */
  private liftPorts(): void {
    for (const g of this.ports.values()) {
      const up = g.plate ? this.feel(g.plate) : false, pin = g.b && this.stuck.pinned(g.b), h = g.b && this.rocks.handle(g.b);
      if (!pin || h === undefined) { g.j = -1; continue; }
      if (pin.j === g.j && up === g.up) continue;
      this.world.motorTo(pin.j, PORT.lift - pin.at, up ? 2 * this.world.mass(h) * Math.abs(PLAYER.gravity) : 0);
      g.j = pin.j; g.up = up;
    }
  }

  /**
   * Each frame: a pulled bridge's parts turned by their hinges' motors to up (onto the limit they lean on) or down
   * (the deck onto the land, the lever onto its other limit); a part there, or driven DRAW.drive s, is let go (motor
   * off: friction and the limit or the land hold it, so it sleeps).
   */
  private driveBridges(): void {
    for (const g of this.bridges.values()) for (const k of g.parts) {
      if (!k.go) continue;
      const pin = this.stuck.pinned(k.b), h = this.rocks.handle(k.b);
      if (!pin || h === undefined) continue;
      const lever = k.b.iz & 1, want = (g.down ? (lever ? k.p.hi : k.p.hi - DRAW.past) : k.p.lo) - pin.at;
      if (this.clock - g.at > DRAW.drive || Math.abs(this.world.angle(pin.j) - want) < 0.03) { this.world.motorTo(pin.j, want, 0); k.go = false; continue; }
      // (enough to lift it from lying flat twice over)
      if (pin.j !== k.j) { this.world.motorTo(pin.j, want, this.world.mass(h) * Math.abs(PLAYER.gravity) * k.b.size * k.b.ay); k.j = pin.j; }
    }
  }

  /**
   * Each engine step: each water wheel in play turned by its river, its turning eased toward the river's speed at the
   * middle of its foot under the water, as a floater's motion is eased toward the current.
   * shortcut: not the engine's buoyancy and drag: on a cylinder they rock it about a rest angle like a pendulum (the
   * same at any drag; measured) and never turn it round.
   */
  private turnWheels(): void {
    const k = 1 - Math.exp(-WHEEL.ease * PHYS.dt);
    for (const b of this.propsNow) {
      const h = isWheel(b) && !this.geared.has(b) ? this.rocks.handle(b) : undefined;
      if (h === undefined) continue;
      surfaceAt(b.x, b.z, this.seed, SURF2);
      const [fx, fz, speed] = lastFlow(), S = this.wheelState;
      this.world.read(h, S);
      // (the axle is across the flow, (−fz, 0, fx): turning that way at s rad/s, its foot goes downstream at s·r)
      const s = (speed * this.openOf(b)) / (WHEEL.r - WHEEL.dip / 2);
      this.world.setVelocity(h, 0, 0, 0, S[10] + (-fz * s - S[10]) * k, S[11] * (1 - k), S[12] + (fx * s - S[12]) * k);
    }
  }
  private wheelState = new Float64Array(16);

  /** The pairs of stuck objects. */
  get joints(): number { return this.stuck.count; }

  // The armed object has come to rest: it sticks to the crates and barrels it touches, as the engine has them, and is armed no more.
  private rest(b: RockBody): void {
    // (another player's now: its joints are theirs to make)
    if (this.puppets.has(b)) { this.armed = null; return; }
    const h = this.rocks.handle(b);
    if (h === undefined) return;
    NEAR.length = 0;
    const gaps = this.world.against(h, STICK.gap), gap = (o: RockBody) => gaps.get(this.rocks.handle(o)!)!;
    for (const k of gaps.keys()) {
      const o = this.rocks.rock(k);
      if (!o || o.tier !== PROP_TIER || o.state === 'carried' || this.puppets.has(o)) continue;
      // (nor a cart's wheel: stuck fast it would not turn)
      if (o.ix >= CONJURE.from && isCartWheel(o.iz)) continue;
      // (only what lies still is joined: while one it touches still moves, as what it landed on does for a moment, it waits, armed)
      if (o.state !== 'loose') return;
      NEAR.push(o);
    }
    this.armed = null;
    NEAR.sort((p, q) => gap(p) - gap(q));
    let said = false;
    for (const o of NEAR.slice(0, STICK.most)) if (this.stuck.add(b, o)) {
      // (where it rests first: the other player's copy may still be on its way, and the joint is made as the two lie)
      if (!said) { this.notes.push(encode(b, 2)); said = true; }
      this.notes.push(note(b, 4, o));
    }
  }

  get bodies(): number { return this.world.count; }

  /** For the other players, at most every 100 ms (`now` in ms): each moving rock of this game's, and once more each that stopped or sank. */
  outgoing(now: number): readonly number[][] {
    const out = this.out, free = freeRocks();
    out.length = 0;
    // (in the world anew, or back after a while without: the relay asked for what the others changed that lasts)
    if (now - this.outAt > SAY.gap) out.push([ROCK_MSG.state, 0, 0, 0, SAY.ask, this.seed, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]);
    this.outAt = now;
    // (a joint made or broken is said once, so it does not wait; so is a banner set alight here)
    if (this.notes.length) { out.push(...this.notes); this.notes.length = 0; }
    // (this frame's impacts the others would not hear on their own, and the haul rope in hand twenty times a second)
    const io = this.impactsOut;
    for (let k = 0; k < io.length; k += 6) out.push([ROCK_MSG.state, 0, 0, 0, SAY.impact, io[k], io[k + 1], io[k + 2], io[k + 3], io[k + 4], io[k + 5], 0, 0, 0, 0, 0, 0, 0]);
    io.length = 0;
    const rope = this.hauled && now - this.ropeSentAt >= 50 ? this.haulTold() : null;
    if (rope) { out.push(rope); this.ropeSentAt = now; }
    // (the shoves the hero presses into others, twenty times a second while pressed: "Players shove each other")
    if (this.presses.size && now - this.shoveSentAt >= SHOVE.every) {
      for (const [p, q] of this.presses) {
        if (this.clock - q[6] > 0.1) { this.presses.delete(p); continue; }
        out.push([ROCK_MSG.state, 0, 0, 0, SAY.shove, q[0], q[1], q[2], q[3], q[4], q[5], 0, 0, 0, 0, 0, 0, 0]);
        this.shoveSentAt = now;
      }
    }
    if (now - this.sentAt < 100) return out;
    this.sentAt = now;
    const hw = this.hauled && this.hauled.wagon >= 0 ? this.hauled.wagon : -1;
    for (const s of this.wagons.states(this.wagonOut, this.clock, hw)) out.push([ROCK_MSG.state, 0, s[0], s[1], SAY.wagon, ...s.slice(2)]);
    for (const s of this.balls.states(this.ballOut, this.clock)) out.push([ROCK_MSG.state, 0, s[0], s[1], SAY.ball, ...s.slice(2), 0, 0, 0, 0, 0]);
    for (const s of this.slimes.states(this.slimeOut, this.clock)) out.push([ROCK_MSG.state, 0, s[0], s[1], SAY.slime, ...s.slice(2), 0, 0, 0]);
    for (const b of this.owned) {
      const moving = b.state === 'flying' || b.state === 'rolling', gone = !free.includes(b);
      if (moving && !gone && !this.puppets.has(b)) continue;
      this.owned.delete(b);
      if (b.key === b.key && !this.puppets.has(b) && (gone || b.state === 'loose')) {
        // (taken out of play as this hero went off, not sunk: told at rest where it stays here; told sunk, it would be
        // gone for good there)
        const sank = gone && !(b.tier === PROP_TIER && b.ix < CONJURE.from && this.props.away(b));
        out.push(encode(b, sank ? 3 : 2));
        if (!sank && this.anchors(b)) out.push(encode(b, SAY.left));
      }
    }
    for (const b of free) {
      if (!this.sends(b)) continue;
      this.owned.add(b);
      out.push(encode(b, b.state === 'flying' ? 0 : 1));
      // (after its word as it goes: a game that hears both has it moved by that, and the second changes nothing)
      if (this.anchors(b) && !(this.clock - (this.leftAt.get(b) ?? -Infinity) < SAY.leave)) { out.push(encode(b, SAY.left)); this.leftAt.set(b, this.clock); }
    }
    return out;
  }

  /**
   * Rock b is one of this game's moving that the others are sent (outgoing): it flies or rolls, and is not another
   * player's (a puppet), nor passive; a rock without a cell has no name the others know, and a water wheel none they
   * need (each game turns its own, by the same river), nor a rocking stone (each game rocks its own: the other players
   * bear on it here as they stand on it there), nor another player's cart this hero sits on: its owner moves it, and
   * its copy here, out of their word while it slept there, was woken as the rider sat; told as moving, it took the
   * owner's own cart over in the game, putting it back 0.2 m ten times a second as they hauled it.
   */
  private sends(b: RockBody | undefined): boolean {
    const d = this.seat?.deck;
    if (d && !this.myCart.includes(d) && b && b.tier === PROP_TIER && b.iz > 0 && b.ix === d.ix) return false;
    return !!b && (b.state === 'flying' || b.state === 'rolling') && b.key === b.key && !this.puppets.has(b) && !this.rocks.passive(b) && !isWheel(b) && !this.rocks.isRocker(b);
  }

  /** Whether b is a ride's anchor (SAY.left): a raft's or sail raft's middle log, a ferry's ring, a cart's deck. */
  private anchors(b: RockBody): boolean {
    return b.tier === PROP_TIER && (b.ix >= CONJURE.from ? b.iz === 1 : isRideAnchor(b.ix, b.iz));
  }

  /**
   * The haul rope in hand, for the others (SAY.haul): what it is tied to (a camp's wagon by its camp, else the mine cart
   * or the board of this player's cart by name), the hauler's middle, where it is tied, its length, the shafts or a rope;
   * null if it is tied to nothing now.
   */
  private haulTold(): number[] | null {
    const r = this.hauled!, a = this.actors.get(r.a);
    if (!a || !this.tied(r, TIED)) return null;
    const n = r.wagon >= 0 ? this.wagons.nameOf(r.wagon) : null, b = r.mine ? r.mine.b : this.myCart[5];
    if (r.wagon >= 0 ? !n : !b) return null;
    const [tier, ix, iz] = n ? [0, n[0], n[1]] : [b!.tier, b!.ix, b!.iz];
    return [ROCK_MSG.state, tier, ix, iz, SAY.haul, a.x, a.y, a.z, TIED[0], TIED[1], TIED[2], r.len, r.shafts ? 1 : 0, 0, 0, 0, 0, 0];
  }

  /**
   * A stroke from (x0, y0, z0) to (x1, y1, z1) (a blade's swing, an arrow's step): a banner it meets tears (a level
   * stroke, a blade's, slices it chest high), and a rope bridge's rope it meets is cut, and with it every rope of that
   * bridge across the same gap (each half then hangs from its bank); a blade's cuts into a tree it meets (felling.ts).
   * True if it cut or tore one. The others are told of each stroke that did (said), and play it in their own game.
   * `fire`: a stroke that sets alight (the Emberhide's Kindling): a crate it meets is set burning rather than broken,
   * and broken only if it is alight already (smash).
   */
  cut(x0: number, y0: number, z0: number, x1: number, y1: number, z1: number, fire = false): boolean {
    // (both looked at: a stroke can tear a banner and loose a trebuchet)
    const o = this.owing, fired = o ? null : this.trebs.cut(x0, y0, z0, x1, y1, z1, CUT.rad), dropped = this.pots.cut(x0, y0, z0, x1, y1, z1, CUT.rad), struck = !o && this.strike(x0, y0, z0, x1, y1, z1), slimed = !o && this.slimes.strike(x0, y0, z0, x1, y1, z1, this.clock);
    // (a crate it meets breaks: a blade's stroke is level, an arrow's step is not)
    const smashed = !o && this.smash(x0, y0, z0, x1, y1, z1, y0 === y1 ? CUT.rad : BREAK.arrow, fire);
    // (another player's stroke chops nothing here: their felling is told as it falls, and their strokes come bunched)
    const chopped = !this.replaying && y0 === y1 && this.felling.chop(x0, y0, z0, x1, z1);
    // (a banner a fire stroke tore here catches, told to the others: their replay of the stroke only tears it)
    const tore = this.banners.cut(x0, y0, z0, x1, y1, z1, fire && !this.replaying, this.clock);
    if (fired) this.tellTreb(fired, true);
    // (a slime it meets is struck: told as a stroke that struck, played in the others' games, the same hit in each)
    const torn = tore || !!fired || dropped || struck || smashed || chopped || slimed, passing = !!fired || struck || smashed || slimed;
    const r = this.stuck.ropeAt(x0, y0, z0, x1, y1, z1, CUT.rad);
    // (a log trap's rope: its catch rope lets it go; one it hangs from goes, and that end falls)
    // shortcut: a cut hanging rope is gone whole, not left hanging; hang it if it should be seen
    if (r && !r.gaps) {
      if (this.ride?.b === r.b) this.letGo(this.ride.hero);
      const trap = this.traps.get(r.b)?.r === r;
      if (trap) this.spring(r.b, !this.replaying);
      else this.stuck.cut((q) => q === r);
      this.said(tore || dropped || !trap, passing, x0, y0, z0, x1, y1, z1, fire);
      return true;
    }
    if (!r?.gaps) {
      // (or a zipline's cable: its trolley falls, the hero hung from it with it)
      // shortcut: a cut cable (or lift rope) is whole again in a new session (the seed changed, back from the clouds); keep the cut if it should stay
      // (each half left hanging from its post, a lift rope's from its deck and its weight)
      const u = this.stuck.uncable(x0, y0, z0, x1, y1, z1, CUT.rad);
      if (u) {
        const { c, at: [x, y, z] } = u;
        if (this.ride?.b === u.b) this.letGo(this.ride.hero);
        this.hanging.add(null, [c.x1, c.y1, c.z1], Math.hypot(x - c.x1, y - c.y1, z - c.z1), x, y, z);
        this.hanging.add(null, [c.x2, c.y2, c.z2], Math.hypot(c.x2 - x, c.y2 - y, c.z2 - z), x, y, z);
      }
      // (or a counterweight lift's rope: its deck sinks to its foot, its weight drops to its own)
      const d = u ? null : this.stuck.unpulley(x0, y0, z0, x1, y1, z1, CUT.rad), g = d && this.hoists.get(d.p.a);
      if (g) { g.go = false; g.j = -1; }
      if (d) {
        const { p, at: [x, y, z] } = d;
        this.hanging.add(p.a, p.pa, d.left, x, y, z);
        this.hanging.add(p.b, p.pb, d.right, x, y, z);
      }
      this.said(tore || dropped || u !== null || d !== null, passing, x0, y0, z0, x1, y1, z1, fire);
      return torn || u !== null || d !== null;
    }
    // (a rope bridge's cut is told by its plank: st 7)
    this.cutAt(r.b, r.gaps[0], !this.replaying);
    this.said(tore || dropped, passing, x0, y0, z0, x1, y1, z1, fire);
    return true;
  }

  /**
   * A stroke from (x0, y0, z0) to (x1, y1, z1) that cut or tore what stays so (`lasting`: SAY.stroke, which the relay
   * keeps for a player who joins later), or only struck or broke (`passing`: SAY.struck): the others told, to play it
   * in their own game (receive), unless it is theirs being played here.
   */
  private said(lasting: boolean, passing: boolean, x0: number, y0: number, z0: number, x1: number, y1: number, z1: number, fire = false): void {
    if (this.replaying || !(lasting || passing)) return;
    this.notes.push([ROCK_MSG.state, 0, 0, 0, lasting ? SAY.stroke : SAY.struck, x0, y0, z0, x1, y1, z1, fire ? 1 : 0, 0, 0, 0, 0, 0, 0]);
  }

  /**
   * A stroke from (x0, y0, z0) to (x1, y1, z1) through a quintain's shield (see QUINTAIN): its arm turns `kick` rad/s
   * more (an arrow's step `arrow`), as square as the stroke is to the arm, the shield with it; each shield once in
   * `again` s (combat hands a blow on each frame of it); or through a hanging cage (CAGE): it is pushed `push` m/s along
   * the stroke (an arrow's step `arrow`), once in `again` s. True if one turned or was pushed.
   * shortcut: a blow sets the arm's turning, not an impulse from the blade's weight and speed; give strokes a momentum if blows should differ.
   * The others are told of the stroke (said), and their quintain or cage takes it as this one does.
   */
  private strike(x0: number, y0: number, z0: number, x1: number, y1: number, z1: number): boolean {
    const Q = QUINTAIN, w = this.world, up = y0 === y1 ? Q.up : 0, dx = x1 - x0, dz = z1 - z0, len = Math.hypot(dx, dz);
    let hit = false;
    if (len < 1e-6) return hit;
    for (const s of freeRocks()) {
      if (s.tier !== PROP_TIER || s.ix < Q.from || s.ix >= Q.to || (s.iz & 3) !== 2) continue;
      const arm = freeRocks().find((a) => a.tier === PROP_TIER && a.ix === s.ix && a.iz === s.iz - 1), hs = this.rocks.handle(s), ha = arm && this.rocks.handle(arm);
      if (hs === undefined || ha === undefined) continue;
      // (the shield's middle line, along the arm out from the post)
      const rx = s.x - arm!.x, rz = s.z - arm!.z, r = Math.hypot(rx, rz) || 1, ex = (rx / r) * Q.shield[0] / 2, ez = (rz / r) * Q.shield[0] / 2;
      if (segments(x0, y0 + up, z0, x1, y1 + up, z1, s.x - ex, s.y, s.z - ez, s.x + ex, s.y, s.z + ez) > Q.hit) continue;
      if (this.clock - (this.struckAt.get(s) ?? -Infinity) < Q.again) continue;
      this.struckAt.set(s, this.clock);
      w.read(ha, B);
      const om = Math.max(-Q.spin, Math.min(Q.spin, B[11] + (up ? Q.kick : Q.arrow) * (rz * dx - rx * dz) / (r * len)));
      w.setVelocity(ha, 0, 0, 0, 0, om, 0);
      w.setVelocity(hs, om * rz, 0, -om * rx, 0, om, 0);
      hit = true;
    }
    // (a rockslide's wedge log, struck along its line (it lies on the land: the stroke as it runs): let go)
    for (const b of freeRocks()) {
      if (!this.isWedge(b)) continue;
      const [ex, ey, ez] = turned(b, [0, SLIDE.log[0] / 2, 0]), [fx, fy, fz] = turned(b, [0, -SLIDE.log[0] / 2, 0]);
      if (segments(x0, y0, z0, x1, y1, z1, ex, ey, ez, fx, fy, fz) > SLIDE.hit) continue;
      this.letSlide(b);
      hit = true;
    }
    // (a hanging cage, struck along its upright middle line: pushed along the stroke)
    for (const b of freeRocks()) {
      const hb = b.tier === PROP_TIER && b.ix >= CAGE.from && b.ix < CAGE.to ? this.rocks.handle(b) : undefined, e = CAGE.size[1] / 2;
      if (hb === undefined || segments(x0, y0 + up, z0, x1, y1 + up, z1, b.x, b.y - e, b.z, b.x, b.y + e, b.z) > CAGE.hit) continue;
      if (this.clock - (this.struckAt.get(b) ?? -Infinity) < CAGE.again) continue;
      this.struckAt.set(b, this.clock);
      w.read(hb, B);
      const k = (up ? CAGE.push : CAGE.arrow) / len;
      w.setVelocity(hb, B[7] + dx * k, B[8], B[9] + dz * k, B[10], B[11], B[12]);
      hit = true;
    }
    return hit;
  }

  /** b is a rockslide's wedge log still pinned. */
  private isWedge(b: RockBody | undefined): b is RockBody {
    return !!b && b.tier === PROP_TIER && b.ix >= SLIDE.from && b.ix < SLIDE.to && (b.iz & 3) === 0 && this.stuck.pinned(b) !== null;
  }

  /**
   * Wedge log b let go: unpinned, and it and what rests against it woken, to roll down; `say`: the others are told (as
   * a lever's thing: LEVER.slide).
   * shortcut: a new session holds the stones back again; keep a slide let go if it should stay so.
   */
  private letSlide(b: RockBody, say = true): void {
    const r = SLIDE.log[0];
    this.stuck.unpin(b);
    this.world.wakeBox(b.x - r, b.y - r, b.z - r, b.x + r, b.y + r, b.z + r);
    if (say) this.tell(LEVER.slide, b.ix, b.iz, 1);
  }

  /**
   * Plank b's bridge cut at gap g: every rope of it that spans g goes. `say`: the others are told. The number cut. The
   * cut lasts the session: its ropes are tied as its planks are made, once a session (docs/PHYSICS.md, "Kept as left").
   */
  private cutAt(b: RockBody, g: number, say: boolean): number {
    const cz = Math.floor(b.iz / 64);
    const n = this.stuck.cut((r) => !!r.gaps && r.b.tier === b.tier && r.b.ix === b.ix && Math.floor(r.b.iz / 64) === cz && r.gaps[0] <= g && g <= r.gaps[1]).length;
    if (n && say) this.notes.push([ROCK_MSG.state, b.tier, b.ix, b.iz, 7, g, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]);
    return n;
  }

  /** Another player's stroke d (receive) played here: true if it met what it cut, tore, struck or broke. */
  private replay(d: readonly number[]): boolean {
    this.replaying = true;
    try { return this.cut(d[5], d[6], d[7], d[8], d[9], d[10], d[11] === 1); } finally { this.replaying = false; }
  }

  /** A lasting change another player told of (d, receive) that found nothing here: owed, to be tried again (payOwed). */
  private owe(d: readonly number[]): void {
    this.owed.push(d.slice());
    if (this.owed.length > SAY.owed) this.owed.shift();
  }

  /**
   * Every SAY.retry s, each owed change tried again (what it names, or where it was, may have come into play since), the
   * hero at (x, z): a stroke whose middle is within SAY.near m and the land's window holds played again, only what lasts
   * done (owing), at most SAY.tries strokes (those tried and missed go last, for the others to be tried first next
   * time); a bridge cut or a trap let go whose object is made now done. Each done is no longer owed.
   */
  private payOwed(x: number, z: number): void {
    if (!this.owed.length || this.clock - this.owedAt < SAY.retry) return;
    this.owedAt = this.clock;
    const all = this.owed, missed: number[][] = [];
    this.owed = [];
    let tries = 0;
    for (const d of all) {
      if (d[4] === SAY.stroke) {
        const mx = (d[5] + d[8]) / 2, mz = (d[7] + d[10]) / 2;
        if (tries >= SAY.tries || Math.hypot(mx - x, mz - z) > SAY.near || !this.world.windowHolds(mx, mz)) { this.owed.push(d); continue; }
        tries++;
        this.owing = true;
        let met = false;
        try { met = this.replay(d); } finally { this.owing = false; }
        if (!met) missed.push(d);
        continue;
      }
      const a = this.props.met(d[2], d[3]);
      if (!a) { this.owed.push(d); continue; }
      if (d[4] === 7) this.cutAt(a, d[5], false); else this.spring(a, false);
    }
    this.owed.push(...missed);
  }

  /** Another player's rock (ROCK_MSG.state): this game's rock of that cell follows it. Anything malformed is dropped. */
  receive(d: readonly number[]): void {
    if (d.length !== 18 || d[0] !== ROCK_MSG.state) return;
    for (let i = 1; i < 18; i++) if (!Number.isFinite(d[i])) return;
    const [, tier, ix, iz, st] = d;
    if (!Number.isInteger(tier) || !Number.isInteger(ix) || !Number.isInteger(iz) || !Number.isInteger(st) || st < 0 || st > SAY.last || st === SAY.ask) return;
    if (st === SAY.stroke || st === SAY.struck) {
      // a stroke that cut, tore, struck or broke there: d[5..10] its ends, d[11] 1 if it set alight (Kindling); the
      // rest is 0
      if (tier || ix || iz || (d[11] !== 0 && d[11] !== 1)) return;
      for (let i = 12; i < 18; i++) if (d[i] !== 0) return;
      if (Math.hypot(d[8] - d[5], d[9] - d[6], d[10] - d[7]) > SAY.reach) return;
      if (!this.replay(d) && st === SAY.stroke) this.owe(d);
      return;
    }
    if (st === SAY.shove) {
      // another player pressing into this one: d[5..6] where the shover sees them stand, d[7..8] the push (m/s, level),
      // d[9..10] where the shover stands; the rest is 0. The hero takes it standing within SHOVE.within of where it was
      // told and no other player but the shover (the one nearest where it stands) nearer that
      if (tier || ix || iz || !(Math.hypot(d[7], d[8]) <= SHOVE.most) || Math.hypot(d[9] - d[5], d[10] - d[6]) > SHOVE.reach) return;
      for (let i = 11; i < 18; i++) if (d[i] !== 0) return;
      const h = this.walks.body as HeroBody | null;
      if (!h || !this.walking(h)) return;
      const mine = Math.hypot(h.x - d[5], h.z - d[6]);
      if (mine > SHOVE.within) return;
      let by: HeroBody | null = null, far = Infinity;
      for (const p of this.players) { const e = Math.hypot(p.x - d[9], p.z - d[10]); if (e < far) { far = e; by = p; } }
      for (const p of this.players) if (p !== by && Math.hypot(p.x - d[5], p.z - d[6]) < mine) return;
      this.shoved = { vx: d[7], vz: d[8], at: this.clock };
      return;
    }
    if (st === SAY.burn) {
      // a banner set alight in their game: d[5..7] where its top row starts, d[8] the point it caught at, d[16] 1 if told
      // long ago (kept for a later joiner: burnt through); the rest is 0
      if (tier || ix || iz || !Number.isInteger(d[8]) || d[8] < 0 || (d[16] !== 0 && d[16] !== 1) || d[17] !== 0) return;
      for (let i = 9; i < 16; i++) if (d[i] !== 0) return;
      this.banners.told(d[5], d[6], d[7], d[8], d[16] === 1, this.clock);
      return;
    }
    if (st === SAY.felled) {
      // a tree felled: (ix, iz) its cell, d[5..6] where its stroke came from; the rest is 0
      if (tier) return;
      for (let i = 7; i < 18; i++) if (d[i] !== 0) return;
      this.felling.fellNamed(ix, iz, d[5], d[6]);
      return;
    }
    if (st === SAY.set) {
      // a lever's thing set: (ix, iz) its name, d[5] which (LEVER), d[6] 0 or 1, d[7] a sail's yaw; the rest is 0
      const what = d[5], v = d[6], y = d[7];
      if (tier || !Number.isInteger(what) || what < LEVER.bridge || what > LEVER.zip || (v !== 0 && v !== 1)) return;
      // (a hand brake is a cart's deck's: a player's name, its part 1)
      if (what === LEVER.brake && (ix < CONJURE.from || iz !== 1)) return;
      if (what === LEVER.sail ? !(Math.abs(y) <= 2 * Math.PI) : y !== 0) return;
      for (let i = 8; i < 18; i++) if (d[i] !== 0) return;
      this.hold(what, ix, iz, v, y);
      // (a trolley taken is theirs from the word, moving by their words: its first comes once it rolls there, ~0.3 s on)
      if (what === LEVER.zip && v === 1) { const t = this.named(ix, iz, false); if (t && this.zips.has(t)) this.puppets.set(t, this.clock); }
      return;
    }
    if (st === SAY.impact) {
      // an impact one of their objects made, as their game heard it: d[5..7] where, d[8] how hard (m/s), d[9..10] what
      // met (MATTER); the rest is 0
      const isMatter = (v: number) => Number.isInteger(v) && v >= 0 && v < MATTER.length;
      if (tier || ix || iz || !(d[8] >= IMPACT.min && d[8] < 100) || !isMatter(d[9]) || !isMatter(d[10])) return;
      for (let i = 11; i < 18; i++) if (d[i] !== 0) return;
      if (this.heard.length < IMPACT.max) this.heard.push({ x: d[5], y: d[6], z: d[7], speed: d[8], water: false, m: d[9], n: d[10] });
      return;
    }
    if (st === SAY.haul) {
      // a haul rope in hand: (tier, ix, iz) what it is tied to, d[5..7] the hauler's middle, d[8..10] where it is tied, d[11] its length, d[12] 1 the shafts; the rest is 0
      const len = d[11], shafts = d[12];
      if (!(len > 0 && len <= 10) || (shafts !== 0 && shafts !== 1) || Math.hypot(d[8] - d[5], d[9] - d[6], d[10] - d[7]) > len + HAUL.slip + 1) return;
      for (let i = 13; i < 18; i++) if (d[i] !== 0) return;
      const k = `${tier},${ix},${iz}`, o = this.ropesHeard.get(k);
      if (o && o.len !== len && o.rope >= 0) { this.world.removeRope(o.rope); o.rope = -1; }
      if (o) { o.a = [d[5], d[6], d[7]]; o.t = [d[8], d[9], d[10]]; o.len = len; o.shafts = shafts === 1; o.at = this.clock; }
      else if (this.ropesHeard.size < SAY.ropes) this.ropesHeard.set(k, { ix, iz, a: [d[5], d[6], d[7]], t: [d[8], d[9], d[10]], len, shafts: shafts === 1, at: this.clock, rope: -1 });
      return;
    }
    if (st === SAY.broke) {
      // a crate broken in their game: (tier, ix, iz) its name, d[5..7] where, d[8..11] its turn, d[12..14] its velocity,
      // d[15] how burnt (0 to 1), d[16] 1 if it broke long ago (as the relay keeps it: here it goes quietly), d[17] its
      // turning hash (rnd: its boards turn as theirs did)
      if (tier !== PROP_TIER || !(d[15] >= 0 && d[15] <= 1) || (d[16] !== 0 && d[16] !== 1) || !Number.isInteger(d[17]) || d[17] < 0 || d[17] >= 2 ** 32) return;
      if (Math.abs(Math.hypot(d[8], d[9], d[10], d[11]) - 1) > 0.01 || Math.hypot(d[12], d[13], d[14]) > 100) return;
      // (a camp's crate this game has not met is made gone, never put in play; another player's conjured one, if heard of)
      const b = ix < CONJURE.from ? this.props.byName(ix, iz) : this.named(ix, iz, false);
      if (!b || !breaks(b) || b.state === 'carried') return;
      if (d[16] === 1 || !freeRocks().includes(b)) { this.vanish(b); return; }
      b.x = d[5]; b.y = d[6]; b.z = d[7]; b.qx = d[8]; b.qy = d[9]; b.qz = d[10]; b.qw = d[11];
      b.vx = d[12]; b.vy = d[13]; b.vz = d[14]; b.burn = d[15]; b.rnd = d[17];
      movedRock(b);
      this.puppets.delete(b);
      this.heardBroke.add(b);
      // (its boards harm no one here: theirs are judged in their game)
      b.struck = 0xffffffff;
      this.doom(b);
      return;
    }
    if (st === SAY.seat) {
      // a player sat on a cart's seat (d[5] 1; d[6..8] where they sat, their body's place as their game has it) or stood
      // up from it (0): (ix, iz) its deck's name; the rest is 0
      const on = d[5];
      if (tier || ix < CONJURE.from || ix >= 2 * CONJURE.from || iz !== 1 || (on !== 0 && on !== 1)) return;
      for (let i = on ? 9 : 6; i < 18; i++) if (d[i] !== 0) return;
      if (!on) this.sitters.delete(ix);
      else if (this.sitters.has(ix) || this.sitters.size < CONJURE.most) this.sitters.set(ix, { x: d[6], y: d[7], z: d[8], at: this.clock, body: null });
      return;
    }
    if (st === SAY.ball) {
      // a camp's ball their game moves: (ix, iz) its camp's x and z rounded, d[5..7] its middle, d[8..10] its points'
      // mean velocity, d[11] how far their player is from it, d[12] 1 at rest; the rest is 0
      if (tier) return;
      for (let i = 13; i < 18; i++) if (d[i] !== 0) return;
      this.balls.follow(ix, iz, d.slice(5, 13), this.clock);
      return;
    }
    if (st === SAY.slime) {
      // a slime their game moves or burst: (ix, iz) its spot's cell, d[5] its number there, d[6..8] its middle, d[9..11]
      // its points' mean velocity, d[12] how far their player is from it, d[13] 1 at rest, d[14] its health left; the
      // rest is 0
      if (tier || !Number.isInteger(d[5]) || d[5] < 0 || d[5] >= 8) return;
      for (let i = 15; i < 18; i++) if (d[i] !== 0) return;
      this.slimes.follow(ix, iz, d[5], d.slice(6, 15), this.clock);
      return;
    }
    if (st === SAY.wagon) {
      // a camp's wagon their game moves: (ix, iz) its camp's x and z rounded, d[5..17] its place, quaternion, velocity, turning
      if (!tier) this.wagons.follow(ix, iz, d.slice(5), this.clock);
      return;
    }
    if (st === 9) {
      // a log trap let go: (tier, ix, iz) its log; the rest is 0
      for (let i = 5; i < 18; i++) if (d[i] !== 0) return;
      if (tier !== PROP_TIER || ix < TRAP.from || ix >= TRAP.to) return;
      // (one not made here yet is let go once it is: made now, out of the land's window, it would lie there unheld)
      const a = this.props.met(ix, iz);
      if (a) this.spring(a, false);
      else this.owe(d);
      return;
    }
    if (st === 7) {
      // a rope bridge cut: (tier, ix, iz) one of its planks, d[5] the gap; the rest is 0
      for (let i = 6; i < 18; i++) if (d[i] !== 0) return;
      if (tier !== PROP_TIER || !isPlank({ tier, ix } as RockBody) || !Number.isInteger(d[5]) || d[5] < 0) return;
      // (one not made here yet is cut once it is: made now, a plank and those before it, out of the land's window, fell)
      const a = this.props.met(ix, iz);
      if (a) this.cutAt(a, d[5], false);
      else this.owe(d);
      return;
    }
    if (st === SAY.left) {
      // a ride as it was left (the relay keeps each one's latest for a player who joins later): (tier, ix, iz) its
      // anchor, d[5..17] as a moving object's
      if (tier === PROP_TIER && Math.abs(Math.hypot(d[8], d[9], d[10], d[11]) - 1) <= 0.01) this.leave(ix, iz, d);
      return;
    }
    if (st >= 4) {
      // stuck to (4) or a wheel on the wheels of (6), or a lashing to it gave (8): d[5..7] the other object's name; unstuck from everything (5); the rest is 0
      const joins = st !== 5;
      for (let i = joins ? 8 : 5; i < 18; i++) if (d[i] !== 0) return;
      if (tier !== PROP_TIER) return;
      if (joins && (d[5] !== PROP_TIER || !Number.isInteger(d[6]) || !Number.isInteger(d[7]))) return;
      // (a wheel is a cart's on its own deck, nothing else)
      if (st === 6 && (ix < CONJURE.from || !isCartWheel(iz) || d[6] !== ix || d[7] !== 1)) return;
      const a = this.named(ix, iz, false), o = joins ? this.named(d[6], d[7], false) : null;
      if (!a || (joins && !o)) return;
      if (st === 8) { this.stuck.unpair(a, o!); return; }
      // (only objects that lie together here too: a peer cannot weld crates metres apart, nor grow the list without end)
      if (o && Math.hypot(o.x - a.x, o.y - a.y, o.z - a.z) > STICK.reach * 0.5 * (o.size + a.size) + 0.5) return;
      if (!o) this.stuck.forget(a);
      else if (st === 6) this.stuck.add(o, a, 'wheel', cartWheel(iz));
      else this.stuck.add(a, o);
      return;
    }
    if (Math.abs(Math.hypot(d[8], d[9], d[10], d[11]) - 1) > 0.01) return;
    const b = tier === PROP_TIER ? this.named(ix, iz, st !== 3) : rockOfCell(tier, ix, iz, this.seed);
    // (one told broken breaks as told at its next step: that it is gone, sent after, is no more news)
    if (!b || this.heardBroke.has(b)) return;
    // (just conjured: another player who was moving it where it lay has not heard yet, and would take it back there)
    if ((b === this.mine && this.clock - this.conjuredAt < 1) || (this.clock - this.cartAt < 1 && this.myCart.includes(b))) return;
    if (b.state === 'ground') takeRock(b);
    if (b.state === 'carried') return;
    if (st === 3) { this.vanish(b); return; }
    // (the wake box goes where this game's body is, before it is moved to the sender's)
    if (st === 2) { this.light.delete(b); this.rocks.release(b); }
    // (rolling with no rise or fall in two messages running: it hangs, or lies on something; with a fall it has its weight)
    // (and clear of the land: one sliding on it keeps its weight)
    else if (st === 1 && tier === PROP_TIER && this.puppets.has(b) && Math.abs(d[13]) < 0.5 && Math.abs(b.vy) < 0.5 && d[6] - elevation(d[5], d[7], this.seed, 0) > 0.5 * b.size + 0.3) this.light.add(b);
    else this.weigh(b);
    // (this game's hero sat on it: their seat may go at once as far as the cart could have gone since its word before,
    // at the faster of its speed here and as told (holdHero); a cart at rest told far off is put there)
    const seat = this.seat;
    if (seat?.deck === b) {
      const v = Math.max(Math.hypot(b.vx, b.vy, b.vz), Math.hypot(d[12], d[13], d[14]));
      seat.slack = Math.max(seat.slack, v * (this.clock - seat.told));
      seat.told = this.clock;
    }
    b.x = d[5]; b.y = d[6]; b.z = d[7];
    b.qx = d[8]; b.qy = d[9]; b.qz = d[10]; b.qw = d[11];
    if (st === 2) {
      b.state = 'loose';
      b.vx = 0; b.vy = 0; b.vz = 0; b.wx = 0; b.wy = 0; b.wz = 0;
      // shortcut: a puppet at rest gives its body back (it lies exactly where its owner's does, but is solid to other
      // rocks only once it moves again; a prop gets a body again in ensure() the next frame), upgrade when piles should agree between players.
    } else {
      b.state = st === 0 ? 'flying' : 'rolling';
      b.vx = d[12]; b.vy = d[13]; b.vz = d[14]; b.wx = d[15]; b.wy = d[16]; b.wz = d[17];
      b.still = 0;
    }
    // (a rock another player owns harms no foe here)
    b.struck = 0xffffffff;
    movedRock(b);
    this.puppets.set(b, this.clock);
  }

  /**
   * The ride anchored by (ix, iz) put where it was left (SAY.left), at rest, all of it at once (lashed or joined parts
   * put there apart would yank each other together): a raft turned and moved with its middle log, a ferry moved with
   * its ring, a cart's parts as they sit on its deck at rest (CART_PARTS), joined if new here. Not while a word here
   * moves any of it (it is a puppet), nor this game (it tells of it, or its hero rides it), nor one in hand.
   * shortcut: a cart told left is whole here (a wheel it lost there is on it here again); tell its joints if one is
   * seen lost
   */
  private leave(ix: number, iz: number, d: readonly number[]): void {
    const cart = ix >= CONJURE.from && iz === 1;
    if (cart && ix === myName) return;
    const parts = cart ? CART_PARTS.map((p) => this.named(ix, p.iz, true)) : this.props.ride(ix, iz);
    if (!parts?.length || parts.some((b) => !b || b.state === 'carried' || this.puppets.has(b) || this.owned.has(b) || this.heardBroke.has(b) || b === this.ride?.b || b === this.seat?.deck)) return;
    const a = parts[0]!, ferry = !cart && ix >= FERRY.from && ix < FERRY.to;
    // (each part's place and turn in the anchor's frame, or a ferry's offset from its ring; then from where it is told)
    const [qx, qy, qz, qw] = [d[8], d[9], d[10], d[11]], at = { x: d[5], y: d[6], z: d[7], qx, qy, qz, qw }, q = [0, 0, 0, 0];
    const put = parts.map((b, k): number[] => {
      if (cart) { const p = CART_PARTS[k]; twist(qx, qy, qz, qw, ...p.q, q, 0); return [...turned(at, [p.x, p.y - CART_PARTS[0].y, p.z]), ...q]; }
      if (ferry) return k ? [b!.x + d[5] - a.x, b!.y + d[6] - a.y, b!.z + d[7] - a.z, b!.qx, b!.qy, b!.qz, b!.qw] : [d[5], d[6], d[7], qx, qy, qz, qw];
      const rel = turned({ x: 0, y: 0, z: 0, qx: -a.qx, qy: -a.qy, qz: -a.qz, qw: a.qw }, [b!.x - a.x, b!.y - a.y, b!.z - a.z]);
      twist(qx, qy, qz, qw, -a.qx, -a.qy, -a.qz, a.qw, q, 0); twist(q[0], q[1], q[2], q[3], b!.qx, b!.qy, b!.qz, b!.qw, q, 0);
      return [...turned(at, rel), ...q];
    });
    parts.forEach((b, k) => {
      if (b!.state === 'ground') takeRock(b!);
      this.light.delete(b!); this.rocks.release(b!);
      [b!.x, b!.y, b!.z, b!.qx, b!.qy, b!.qz, b!.qw] = put[k];
      b!.vx = 0; b!.vy = 0; b!.vz = 0; b!.wx = 0; b!.wy = 0; b!.wz = 0;
      b!.state = 'loose';
      movedRock(b!);
    });
    if (cart) for (const b of parts.slice(1)) this.stuck.add(a, b!, isCartWheel(b!.iz) ? 'wheel' : 'fixed', isCartWheel(b!.iz) ? cartWheel(b!.iz) : undefined);
    // (its sail set again as told, about the mast where it is now)
    else for (const g of this.props.rafts.values()) if (g.logs[2] === a) this.trims.delete(g);
  }

  /** b is gone for good, as another player's game says (it sank, or broke long ago): taken out quietly. */
  private vanish(b: RockBody): void {
    this.light.delete(b); this.puppets.delete(b); this.stuck.forget(b);
    if (b.tier === PROP_TIER && b.ix < CONJURE.from) this.props.sunk(b);
    this.rocks.release(b); dropRock(b);
  }

  dispose(): void {
    this.live = false;
    this.stop();
    if (walker.on === this.walks) walker.on = null;
    ropeLines.length = 0;
    for (const l of this.limps) l.body.dispose();
    this.banners.dispose();
    this.splinters.dispose();
    this.capes.dispose();
    this.trebs.dispose();
    this.balls.dispose();
    this.slimes.dispose();
    this.pots.dispose();
    this.wagons.dispose();
    this.world.dispose();
  }
}

/** Rock b's state for the other players: st 0 flying, 1 rolling, 2 at rest, 3 sunk. shortcut: corrections snap (no smoothing), upgrade if rocks visibly jump at 100 ms steps. */
function encode(b: RockBody, st: number): number[] {
  return [ROCK_MSG.state, b.tier, b.ix, b.iz, st, b.x, b.y, b.z, b.qx, b.qy, b.qz, b.qw, b.vx, b.vy, b.vz, b.wx, b.wy, b.wz];
}

/** A sampler on a worker (windowWorker.ts); where no worker can be had, on the main thread (a long frame each window). */
function workerSampler(): { sample: Sampler; stop(): void } {
  let worker: Worker | null = null, next = 1;
  const waiting = new Map<number, { ok: (h: Float32Array) => void; no: (e: unknown) => void }>();
  try {
    worker = new Worker(new URL('./windowWorker.ts', import.meta.url), { type: 'module' });
    worker.onmessage = (e: MessageEvent<WindowReply>) => {
      const w = waiting.get(e.data.id);
      waiting.delete(e.data.id);
      if (w) w.ok(new Float32Array(e.data.h));
    };
    worker.onerror = () => {
      for (const w of waiting.values()) w.no(new Error('window worker failed'));
      waiting.clear();
      worker = null;
    };
  } catch {
    worker = null;
  }
  return {
    sample: (x0, z0, n, s, oy, seed) => {
      const w = worker;
      if (!w) return Promise.resolve(sampleWindow((x, z) => elevation(x, z, seed, 0), x0, z0, n, s, oy));
      return new Promise<Float32Array>((ok, no) => {
        const req: WindowRequest = { id: next++, x0, z0, n, s, oy, seed };
        waiting.set(req.id, { ok, no });
        w.postMessage(req);
      });
    },
    stop: () => { if (worker) worker.terminate(); },
  };
}

/** Loads the engine and starts a session round (x, y, z): the engine's entry (its own chunk; nothing of it loads before). */
export async function startPhysics(seed: number, x: number, y: number, z: number): Promise<PhysicsSession> {
  const J = await loadJolt(), ws = workerSampler();
  return new PhysicsSession(J, seed, ws.sample, x, y, z, ws.stop);
}

/** A joint for the other players: st 4, a is stuck to o; st 6, a (a cart's wheel) is hinged to o (its deck); st 5, a is stuck to nothing any more. */
function note(a: RockBody, st: 4 | 5 | 6 | 8, o: RockBody | null): number[] {
  return [ROCK_MSG.state, a.tier, a.ix, a.iz, st, o ? o.tier : 0, o ? o.ix : 0, o ? o.iz : 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0];
}

/**
 * The segment from (px, py, pz) to (qx, qy, qz) meets b's box grown by r m along each of its own axes (a little more
 * than r at its edges and corners); a point when the two ends are one.
 */
function meetsBox(b: RockBody, px: number, py: number, pz: number, qx: number, qy: number, qz: number, r: number): boolean {
  // (far off — its middle past the segment's bounds grown by its half-diagonal — at no cost: most are)
  const R = 0.87 * b.size * Math.max(b.ax, b.ay, b.az) + r;
  if (b.x < Math.min(px, qx) - R || b.x > Math.max(px, qx) + R || b.y < Math.min(py, qy) - R || b.y > Math.max(py, qy) + R
    || b.z < Math.min(pz, qz) - R || b.z > Math.max(pz, qz) + R) return false;
  const [ax, ay, az] = unturned(b, px, py, pz), [bx, by, bz] = unturned(b, qx, qy, qz);
  let t0 = 0, t1 = 1;
  for (const [a, d, e] of [[ax, bx - ax, 0.5 * b.size * b.ax + r], [ay, by - ay, 0.5 * b.size * b.ay + r], [az, bz - az, 0.5 * b.size * b.az + r]]) {
    if (Math.abs(d) < 1e-12) { if (Math.abs(a) > e) return false; continue; }
    const u = (-e - a) / d, v = (e - a) / d;
    t0 = Math.max(t0, Math.min(u, v)); t1 = Math.min(t1, Math.max(u, v));
    if (t0 > t1) return false;
  }
  return true;
}

/** (x, y, z) in b's own axes about its middle: turned back by its turn. */
function unturned(b: RockBody, x: number, y: number, z: number): [number, number, number] {
  const qx = -b.qx, qy = -b.qy, qz = -b.qz, qw = b.qw, vx = x - b.x, vy = y - b.y, vz = z - b.z;
  // (v + 2w (q × v) + 2 q × (q × v), with q the conjugate)
  const cx = qy * vz - qz * vy, cy = qz * vx - qx * vz, cz = qx * vy - qy * vx;
  return [vx + 2 * (qw * cx + qy * cz - qz * cy), vy + 2 * (qw * cy + qz * cx - qx * cz), vz + 2 * (qw * cz + qx * cy - qy * cx)];
}
