/**
 * Life Hub → workout (iPhone app) candidate contract v1: `workout_plan` and `run_plan`.
 *
 * `workout_plan`: one routine as it will be after approval. `exercises` is the whole routine in order; `before` is the routine with the
 * numbers the app would have shown when the plan was made. The Hub attaches `before`, every name and every load from the
 * summary the app uploaded (src/mcp/workout.js); the model supplies only ids and numbers.
 * Times (`time`, `cardio`) keep seconds in `reps`; `weight` is null when the exercise has none or it is not decided yet.
 *
 * `run_plan`: the goal of the next run, section by section, in whole minutes. `before` is the last run, attached by the Hub.
 */
import { isObject, hasOnly, requiredText, optionalText, validateHubEnvelope } from '../core/candidates.js';

export const WORKOUT_LOADS = Object.freeze(['weight', 'assist', 'bodyweight', 'time', 'cardio']);
export const WORKOUT_PARTS = Object.freeze(['가슴', '등', '어깨', '팔', '하체', '복근']);
/** Limits of a running goal: sections, minutes of one section, and letters of its name. */
export const RUN_SECTIONS = 20;
export const RUN_MINUTES = 99;
export const RUN_NAME = 20;
/** Limits of a plan: exercises in a routine, sets of one exercise in total, seconds of rest between sets, letters of a note. */
export const PLAN_EXERCISES = 20;
export const PLAN_SETS = 20;
export const REST_MIN = 10;
export const REST_MAX = 900;
export const PLAN_NOTE = 200;
export const WEIGHT_MIN = 0.1;
export const WEIGHT_MAX = 1000;
const ID = /^[A-Za-z0-9_-]{1,64}$/;
export const validWorkoutId = (v) => typeof v === 'string' && ID.test(v);
const within = (v, min, max) => typeof v === 'number' && Number.isFinite(v) && v >= min && v <= max;
const whole = (v, min, max) => Number.isInteger(v) && v >= min && v <= max;
const weightless = (load) => load === 'bodyweight' || load === 'time' || load === 'cardio';

function validSet(s, load) {
  return isObject(s) && hasOnly(s, ['weight', 'reps', 'incline', 'speed']) && whole(s.reps, 1, 7200) &&
    (s.weight === null || (!weightless(load) && within(s.weight, WEIGHT_MIN, WEIGHT_MAX))) &&
    (s.incline === undefined || (load === 'cardio' && within(s.incline, 0, 40))) &&
    (s.speed === undefined || (load === 'cardio' && within(s.speed, 0.1, 40)));
}
const validItem = (e) => validWorkoutId(e.exercise_id) && requiredText(e.name, 60) && WORKOUT_LOADS.includes(e.load) &&
  whole(e.rest, 0, REST_MAX) && Array.isArray(e.sets) && e.sets.length >= 1 && e.sets.length <= PLAN_SETS && e.sets.every((s) => validSet(s, e.load)) &&
  (e.load !== 'cardio' || e.sets.length === 1);
const validRule = (r, load) => r === undefined || (load !== 'cardio' && isObject(r) && hasOnly(r, ['set', 'below', 'weight', 'reps']) &&
  whole(r.set, 1, PLAN_SETS) && whole(r.below, 1, 7200) && whole(r.reps, 1, 7200) && (weightless(load) ? r.weight === 0 : within(r.weight, WEIGHT_MIN, WEIGHT_MAX)));
/** A new exercise: the app creates it with this body part and weight step. */
const validNew = (n, load) => n === undefined || (load !== 'cardio' && isObject(n) && hasOnly(n, ['part', 'step']) &&
  WORKOUT_PARTS.includes(n.part) && within(n.step, 0.5, 50));
const unique = (list) => new Set(list.map((e) => e.exercise_id)).size === list.length;

function validPlan(p) {
  return hasOnly(p, ['routine_id', 'routine_name', 'before', 'exercises']) && validWorkoutId(p.routine_id) && requiredText(p.routine_name, 40) &&
    Array.isArray(p.before) && p.before.length <= 30 && p.before.every((e) => isObject(e) &&
      hasOnly(e, ['exercise_id', 'name', 'load', 'sets', 'rest']) && validItem(e)) && unique(p.before) &&
    Array.isArray(p.exercises) && p.exercises.length >= 1 && p.exercises.length <= PLAN_EXERCISES && p.exercises.every((e) => isObject(e) &&
      hasOnly(e, ['exercise_id', 'name', 'load', 'sets', 'rest', 'rule', 'note', 'new']) && validItem(e) &&
      validRule(e.rule, e.load) && optionalText(e.note, PLAN_NOTE) && validNew(e.new, e.load)) && unique(p.exercises);
}

const validSection = (s) => isObject(s) && hasOnly(s, ['name', 'seconds', 'speed', 'incline']) && requiredText(s.name, RUN_NAME) &&
  whole(s.seconds, 60, RUN_MINUTES * 60) && s.seconds % 60 === 0 && within(s.speed, 0.1, 40) && (s.incline === undefined || within(s.incline, 0, 40));
/** A section of the last run. An old run may have no name or speed. */
const validPast = (s) => isObject(s) && hasOnly(s, ['name', 'seconds', 'speed', 'incline']) && optionalText(s.name, 40) && whole(s.seconds, 1, 86400) &&
  (s.speed === undefined || within(s.speed, 0, 100)) && (s.incline === undefined || within(s.incline, 0, 100));
function validRun(p) {
  return hasOnly(p, ['sections', 'before', 'note']) && optionalText(p.note, 200) &&
    Array.isArray(p.sections) && p.sections.length >= 1 && p.sections.length <= RUN_SECTIONS && p.sections.every(validSection) &&
    (p.before === undefined || (Array.isArray(p.before) && p.before.length <= 40 && p.before.every(validPast)));
}

/**
 * Whether the numbers `to` are easier than the set `from`, as the app decides it (isEasier): it applies a rule only when
 * it is easier than every set left, and otherwise ignores it without a word. The card has its own copy.
 */
export const easier = (load, to, from) => (load === 'weight' || load === 'assist') && to.weight != null && from.weight != null && to.weight !== from.weight
  ? (load === 'assist' ? to.weight > from.weight : to.weight < from.weight) : to.reps < from.reps;
/** A rule that leaves at least one set after it, and makes all of those easier. */
export const ruleWorks = (e) => !e.rule || (e.rule.set < e.sets.length && e.sets.slice(e.rule.set).every((s) => easier(e.load, e.rule, s)));

const alike = (a, b) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
/**
 * What the owner may change in the card: numbers, rest, note, and whether an exercise is part of the plan. What the Hub
 * attached (the present routine, names, loads, new exercises) stays as proposed. Throws like the adapter.
 */
export function checkWorkoutEdit(proposed, edited) {
  const fail = () => { throw new Error('Invalid workout plan edit'); };
  if (!isObject(edited) || !alike(edited.before, proposed.before)) fail();
  if (Array.isArray(proposed.sections)) {
    if (!Array.isArray(edited.sections) || !alike(edited.sections.map((s) => s?.name), proposed.sections.map((s) => s.name))) fail();
    return;
  }
  if (edited.routine_id !== proposed.routine_id || edited.routine_name !== proposed.routine_name || !Array.isArray(edited.exercises)) fail();
  for (const e of edited.exercises) {
    if (!isObject(e) || !Array.isArray(e.sets) || !e.sets.every(isObject) || (e.rule !== undefined && !isObject(e.rule))) fail();
    const byId = (list) => list.find((x) => x.exercise_id === e.exercise_id);
    const plan = byId(proposed.exercises), now = byId(proposed.before), is = plan ?? now;
    if (!is || e.name !== is.name || e.load !== is.load || !alike(e.new, plan?.new)) fail();
    if (e.load !== 'cardio' && e.rest < REST_MIN && e.rest !== now?.rest) fail();
    if (!ruleWorks(e)) fail();
  }
}

export function toWorkoutCandidate(untrusted) {
  const hub = validateHubEnvelope(untrusted);
  if (hub.destination !== 'workout') throw new Error('Wrong destination');
  const valid = { workout_plan: validPlan, run_plan: validRun }[hub.candidate_type];
  if (!valid) throw new Error('Unsupported workout candidate type');
  // Only Claude reads the routines a plan is based on, and only its cards approve one.
  if (hub.source !== 'claude' || !valid(hub.payload)) throw new Error('Invalid workout plan candidate');
  return {
    schema_version: 1, source: hub.source, source_ref: hub.source_ref, idempotency_key: hub.idempotency_key,
    created_at: hub.created_at, candidate_type: hub.candidate_type, payload: hub.payload,
  };
}
