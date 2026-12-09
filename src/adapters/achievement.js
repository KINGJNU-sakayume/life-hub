/**
 * Life Hub → 업적 라이브러리 (achievement) candidate contract v1: `activity_record`.
 *
 * The app keeps one record per activity (category, date, optional value + unit, tags, memo) and derives
 * achievements from all records. A candidate is one activity the user said they actually did:
 * - `category` is the category name as the user would call it ("러닝", "독서", "벤치 프레스"); the app
 *   matches it against the owner's own category tree, and the owner picks when it is not exact.
 * - `value`/`unit` only when the user gave an amount ("5km", "30분", "1만원"); the app converts units.
 * - No photos, no achievement IDs, no category IDs from the assistant.
 * - Workouts (optional, the app's recordParts): `sets` (2–999) repeats `value` ("10회 × 3"); `metrics` are other
 *   amounts of the same record, each with a unit ("40분", "190bpm"); `entries` are exercise rows of one session
 *   (`category` name, optional `label` for the variation, `tags`, `metrics`). A gym session is one record of
 *   피트니스 with its exercises as entries, not one record per exercise.
 *
 * `achievement_definition` (cards stage 4): a custom achievement the user asked for ("러닝 누적 100km 업적 만들어줘").
 * Flat fields so a card can edit them: `title`, optional `description`, optional `category` (name, matched like
 * records; none = every record counts), `tier`, and one condition: `count` (records, `target`), `total`
 * (cumulative `target` in `unit`), `streak` (consecutive days, `target`), `tag` (one record tagged `tag`) or
 * `tag_count` (`target` records tagged `tag`). The app maps them onto its own condition types.
 */
import { isObject, hasOnly, validDate, requiredText, optionalText, validateHubEnvelope } from '../core/candidates.js';

const SOURCES = new Set(['chatgpt', 'claude', 'codex', 'manual']);
export const MAX_TAGS = 10;

export const MAX_METRICS = 10;
export const MAX_ENTRIES = 20;

const amount = (v) => typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= 1e9;
const setCount = (v) => v === undefined || (Number.isInteger(v) && v >= 2 && v <= 999);
function tagList(v) {
  if (v === undefined) return true;
  if (!Array.isArray(v) || v.length === 0 || v.length > MAX_TAGS || !v.every((t) => requiredText(t, 30))) return false;
  return new Set(v.map((t) => t.trim())).size === v.length;
}
const metric = (m) => isObject(m) && hasOnly(m, ['value', 'unit', 'sets']) && amount(m.value) && requiredText(m.unit, 20) && setCount(m.sets);
const metricList = (v, max) => v === undefined || (Array.isArray(v) && v.length > 0 && v.length <= max && v.every(metric));
const entry = (e) => isObject(e) && hasOnly(e, ['category', 'label', 'tags', 'metrics']) && requiredText(e.category, 60) &&
  optionalText(e.label, 40) && tagList(e.tags) && metricList(e.metrics, MAX_METRICS);

function validRecord(p) {
  if (!hasOnly(p, ['category', 'date', 'value', 'unit', 'sets', 'tags', 'memo', 'metrics', 'entries']) ||
    !requiredText(p.category, 60) || !validDate(p.date) || !optionalText(p.unit, 20) || !optionalText(p.memo, 500))
    return false;
  if (p.value !== undefined && !amount(p.value)) return false;
  // A unit or a set count without a value means nothing.
  if ((p.unit !== undefined || p.sets !== undefined) && p.value === undefined) return false;
  if (!setCount(p.sets) || !tagList(p.tags) || !metricList(p.metrics, MAX_METRICS)) return false;
  if (p.entries !== undefined && (!Array.isArray(p.entries) || p.entries.length === 0 || p.entries.length > MAX_ENTRIES || !p.entries.every(entry)))
    return false;
  return true;
}

export const TIERS = Object.freeze(['bronze', 'silver', 'gold', 'platinum', 'diamond']);
export const CONDITION_TYPES = Object.freeze(['count', 'total', 'streak', 'tag', 'tag_count']);
const whole = (v) => Number.isInteger(v) && v >= 1 && v <= 100000;

function validDefinition(p) {
  if (!hasOnly(p, ['title', 'description', 'category', 'tier', 'condition_type', 'target', 'unit', 'tag']) ||
    !requiredText(p.title, 40) || !optionalText(p.description, 200) || !optionalText(p.category, 60) ||
    !TIERS.includes(p.tier) || !CONDITION_TYPES.includes(p.condition_type) || !optionalText(p.unit, 20) || !optionalText(p.tag, 30))
    return false;
  const t = p.condition_type;
  if (t === 'total') return typeof p.target === 'number' && Number.isFinite(p.target) && p.target > 0 && p.target <= 1e9 && p.unit !== undefined && p.tag === undefined;
  if (p.unit !== undefined) return false;
  if (t === 'tag') return p.tag !== undefined && p.target === undefined;
  if (t === 'tag_count') return p.tag !== undefined && whole(p.target);
  return p.tag === undefined && whole(p.target); // count, streak
}

export function validateAchievementCandidate(candidate) {
  if (!isObject(candidate) || !hasOnly(candidate, [
    'schema_version', 'source', 'source_ref', 'idempotency_key', 'created_at', 'candidate_type', 'payload',
  ]) || candidate.schema_version !== 1 || !SOURCES.has(candidate.source) || !isObject(candidate.payload))
    throw new Error('Invalid achievement candidate');
  if (candidate.candidate_type === 'activity_record') {
    if (!validRecord(candidate.payload)) throw new Error('Invalid achievement activity_record candidate');
  } else if (candidate.candidate_type === 'achievement_definition') {
    if (!validDefinition(candidate.payload)) throw new Error('Invalid achievement achievement_definition candidate');
  } else throw new Error('Unsupported achievement candidate type');
  return structuredClone(candidate);
}

export function toAchievementCandidate(untrusted) {
  const hub = validateHubEnvelope(untrusted);
  if (hub.destination !== 'achievement') throw new Error('Wrong destination');
  return validateAchievementCandidate({
    schema_version: 1, source: hub.source, source_ref: hub.source_ref, idempotency_key: hub.idempotency_key,
    created_at: hub.created_at, candidate_type: hub.candidate_type, payload: hub.payload,
  });
}
