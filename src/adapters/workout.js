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
const ID = /^[A-Za-z0-9_-]{1,64}$/;
export const validWorkoutId = (v) => typeof v === 'string' && ID.test(v);
const within = (v, min, max) => typeof v === 'number' && Number.isFinite(v) && v >= min && v <= max;
const whole = (v, min, max) => Number.isInteger(v) && v >= min && v <= max;
const weightless = (load) => load === 'bodyweight' || load === 'time' || load === 'cardio';

function validSet(s, load) {
  return isObject(s) && hasOnly(s, ['weight', 'reps', 'incline', 'speed']) && whole(s.reps, 1, 7200) &&
    (s.weight === null || (!weightless(load) && within(s.weight, 0.1, 1000))) &&
    (s.incline === undefined || (load === 'cardio' && within(s.incline, 0, 40))) &&
    (s.speed === undefined || (load === 'cardio' && within(s.speed, 0.1, 40)));
}
const validItem = (e) => validWorkoutId(e.exercise_id) && requiredText(e.name, 60) && WORKOUT_LOADS.includes(e.load) &&
  whole(e.rest, 0, 900) && Array.isArray(e.sets) && e.sets.length >= 1 && e.sets.length <= 20 && e.sets.every((s) => validSet(s, e.load)) &&
  (e.load !== 'cardio' || e.sets.length === 1);
const validRule = (r, load) => r === undefined || (load !== 'cardio' && isObject(r) && hasOnly(r, ['set', 'below', 'weight', 'reps']) &&
  whole(r.set, 1, 20) && whole(r.below, 1, 7200) && whole(r.reps, 1, 7200) && (weightless(load) ? r.weight === 0 : within(r.weight, 0.1, 1000)));
/** A new exercise: the app creates it with this body part and weight step. */
const validNew = (n, load) => n === undefined || (load !== 'cardio' && isObject(n) && hasOnly(n, ['part', 'step']) &&
  WORKOUT_PARTS.includes(n.part) && within(n.step, 0.5, 50));
const unique = (list) => new Set(list.map((e) => e.exercise_id)).size === list.length;

function validPlan(p) {
  return hasOnly(p, ['routine_id', 'routine_name', 'before', 'exercises']) && validWorkoutId(p.routine_id) && requiredText(p.routine_name, 40) &&
    Array.isArray(p.before) && p.before.length <= 30 && p.before.every((e) => isObject(e) &&
      hasOnly(e, ['exercise_id', 'name', 'load', 'sets', 'rest']) && validItem(e)) && unique(p.before) &&
    Array.isArray(p.exercises) && p.exercises.length >= 1 && p.exercises.length <= 20 && p.exercises.every((e) => isObject(e) &&
      hasOnly(e, ['exercise_id', 'name', 'load', 'sets', 'rest', 'rule', 'note', 'new']) && validItem(e) &&
      validRule(e.rule, e.load) && optionalText(e.note, 200) && validNew(e.new, e.load)) && unique(p.exercises);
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
