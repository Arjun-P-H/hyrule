/**
 * What the multiplayer relay (server.mjs) keeps of the world for a player who joins it later (docs/PHYSICS.md, "Others
 * see it"): the lasting changes the games tell each other as object messages (src/lib/physics/session.ts:
 * ROCK_MSG.state, 18 numbers, its kind in d[4]): a rope bridge cut (7), a log trap let go (9), a stroke that cut or
 * tore (10), a tree felled (11) and a crate broken (19, kept marked as told long ago: d[16] 1), each kept as it came; a
 * thing a lever sets (12, named by d[2], d[3] and d[5]), a camp's wagon (16, by d[2], d[3]), a camp's ball (18, by
 * d[2], d[3]), a player sat on a cart's seat or got up (20, by its deck's player, d[2]) and a ride as it was left
 * (21, by d[1], d[2], d[3]), each kept by name, its latest only; a banner set alight (23, by where its top row starts,
 * d[5..7]: it burns once, so its first word only, kept marked as told long ago: d[16] 1, burnt through for a later
 * joiner); a slime burst (24, its word with no health left, d[14] 0: by d[2], d[3], d[5]). At most `most` (the oldest
 * go): under the 512
 * combat messages a joiner's game holds till its next frame (src/lib/net/session.ts INBOX_MAX). A game asks for them
 * (17, its seed in d[5]) when it first sends, so it has them once it can take them, after its world is made anew for
 * the seed it joined.
 * Plain JavaScript: server.mjs runs on plain Node.
 */
const KEPT = { state: 30, ask: 17, most: 384 };

/**
 * A combat message is a game asking for what is kept (to be answered, not passed on).
 * @param {readonly number[]} d
 */
export const isAsk = (d) => d.length === 18 && d[0] === KEPT.state && d[4] === KEPT.ask;

export class WorldKept {
  /** @param {number} most */
  constructor(most = KEPT.most) {
    this.most = most;
    /** @type {Map<string, number[]>} */
    this.list = new Map();
  }

  /**
   * A combat message passing through the relay: kept if it is a lasting change. True if it was.
   * @param {readonly number[]} d
   */
  take(d) {
    if (d.length !== 18 || d[0] !== KEPT.state) return false;
    const st = d[4];
    const key = st === 7 || st === 9 || st === 10 || st === 11 || st === 19 ? d.join(',')
      : st === 12 ? `12,${d[2]},${d[3]},${d[5]}`
        : st === 16 || st === 18 ? `${st},${d[2]},${d[3]}`
          : st === 20 ? `20,${d[2]}` : st === 21 ? `21,${d[1]},${d[2]},${d[3]}` : st === 23 ? `23,${d[5]},${d[6]},${d[7]}`
            // (a slime's burst only: one moving is where its game puts it, and its game tells it again as it moves)
            : st === 24 && d[14] === 0 ? `24,${d[2]},${d[3]},${d[5]}` : null;
    if (key === null) return false;
    if (st === 23 && this.list.has(key)) return true;
    const kept = d.slice();
    // (a crate broken, a banner burnt, is told to a later joiner as long ago: gone where it lay, not broken again before them)
    if (st === 19 || st === 23) kept[16] = 1;
    this.list.delete(key);
    this.list.set(key, kept);
    if (this.list.size > this.most) this.list.delete(/** @type {string} */ (this.list.keys().next().value));
    return true;
  }

  /** Each kept, the oldest first. */
  all() {
    return this.list.values();
  }

  get size() {
    return this.list.size;
  }

  clear() {
    this.list.clear();
  }
}
