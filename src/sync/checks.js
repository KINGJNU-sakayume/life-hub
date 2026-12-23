/**
 * Minimal shape checks for sync documents (docs/P6_SYNC.md, section 5), keyed by the stored destination value: the app
 * id for its main document, `<id>:<name>` for a named one (`sync.docs` in src/destinations.js).
 *
 * The Hub stores each app's document as opaque JSON and never interprets it, so these checks only keep
 * the wrong app's file, or a broken one, from replacing a good document. They live here and not in the
 * destination adapters on purpose: adapters validate candidates, this is a separate contract.
 * Unknown extra fields are allowed because the app owns its format. A destination without an entry
 * fails closed.
 */
const isObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);

const CHECKS = Object.freeze({
  animan: (d) => d.app === 'animan' && d.version === 2 && isObject(d.progress),
  letterbookxd: (d) => d.app === 'letterbookxd' && d.version === 2 && Array.isArray(d.logs) &&
    (d.tombstones === undefined || Array.isArray(d.tombstones)),
  // 책장's catalogue additions, a named document (docs/P3_LETTERBOOKXD_BOOK_ENTRY.md section 5.2). Its inside belongs to
  // the app; this only keeps the reading-log document out of its place (no `logs`) and vice versa (no `logs` array).
  'letterbookxd:catalog': (d) => d.app === 'letterbookxd' && d.doc === 'catalog' && d.version === 1 && !Object.hasOwn(d, 'logs'),
  // Decision's journal (docs/P3_DECISION.md): the app's own DecisionDB plus deletion markers.
  decision: (d) => d.app === 'decision' && d.version === 1 && isObject(d.db) &&
    (d.tombstones === undefined || Array.isArray(d.tombstones)),
  // The workout app's 8-week summary (docs/P3_WORKOUT.md), read by Claude's read_workouts.
  workout: (d) => d.app === 'workout' && d.version === 1 && Array.isArray(d.exercises) && Array.isArray(d.routines) && Array.isArray(d.records),
  elosorter: (d) => d.version === 2 && Array.isArray(d.tracks),
  // Life Board's layout (docs/P7_BOARD.md section 6.3). Not a destination; served by the board handler.
  board: (d) => d.app === 'board' && d.version === 1 && isObject(d.layout) && (d.memos === undefined || Array.isArray(d.memos)),
});

/** True when `doc` has the shape this destination's sync document must have. */
export function checkSyncDocument(destination, doc) {
  const check = Object.hasOwn(CHECKS, destination) ? CHECKS[destination] : null;
  return Boolean(check && isObject(doc) && check(doc));
}

export const syncCheckedDestinations = () => Object.keys(CHECKS);
