/**
 * Life Hub → Decision candidate contract v1: `forecast` and `forecast_revision`.
 *
 * Decision (개인 판단력 연구소) keeps probability forecasts and checks them against what happened. Once saved, a
 * forecast's statement, deadline and criteria are locked by a hash, and every probability change is appended to a
 * hash chain, so a proposal must carry exactly what the user said:
 * - `forecast`: a new forecast. `statement` (the claim), `resolve_by` (YYYY-MM-DD), `resolution_criteria` (how it
 *   will be judged), `probability` (the user's own percentage, 0–100, at most one decimal), `domain` (one of the
 *   app's eleven), optional `resolution_source`, `rationale`, `counter_arguments`, `tags` and `note`.
 * - `forecast_revision`: a new probability for an existing forecast. `forecast` names it by its statement as the
 *   user said it (no IDs from the assistant; Decision matches it against its open forecasts), `probability`,
 *   `reason` (required by the app for every change) and `date` (the day the user said it).
 */
import { isObject, hasOnly, validDate, requiredText, optionalText, validateHubEnvelope } from '../core/candidates.js';

const SOURCES = new Set(['chatgpt', 'claude', 'codex', 'manual']);
export const DECISION_DOMAINS = Object.freeze(['politics', 'economy', 'society', 'science_tech', 'sports', 'stocks', 'career', 'culture', 'health', 'personal', 'other']);
/** Removed domains. Not offered any more, but older pending candidates may still carry them; the app maps climate to other and real_estate to economy. */
export const DECISION_LEGACY_DOMAINS = Object.freeze(['climate', 'real_estate']);
/** The app's names for its domains, in its order. */
export const DECISION_DOMAIN_LABELS = Object.freeze({ politics: '정치', economy: '경제', society: '사회', science_tech: '과학기술', sports: '스포츠', stocks: '주식', career: '진로', culture: '문화', health: '건강', personal: '개인', other: '기타' });
/** What the app turns a removed domain into. */
export const DECISION_LEGACY_MAP = Object.freeze({ climate: 'other', real_estate: 'economy' });
/** A percentage the user said: 0–100 with at most one decimal (the app stores 0–1). */
export const validPercent = (v) => typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= 100 && Math.round(v * 10) === v * 10;

function validTags(tags) {
  return tags === undefined || (Array.isArray(tags) && tags.length >= 1 && tags.length <= 5 &&
    tags.every((t) => requiredText(t, 30)) && new Set(tags).size === tags.length);
}

function validForecast(p) {
  return hasOnly(p, ['statement', 'resolve_by', 'resolution_criteria', 'probability', 'domain', 'resolution_source',
    'rationale', 'counter_arguments', 'tags', 'note']) &&
    requiredText(p.statement, 300) && validDate(p.resolve_by) && requiredText(p.resolution_criteria, 500) &&
    validPercent(p.probability) && (DECISION_DOMAINS.includes(p.domain) || DECISION_LEGACY_DOMAINS.includes(p.domain)) && optionalText(p.resolution_source, 300) &&
    optionalText(p.rationale, 1000) && optionalText(p.counter_arguments, 1000) && validTags(p.tags) && optionalText(p.note, 300);
}

function validRevision(p) {
  return hasOnly(p, ['forecast', 'probability', 'reason', 'date', 'note']) && requiredText(p.forecast, 300) &&
    validPercent(p.probability) && requiredText(p.reason, 500) && validDate(p.date) && optionalText(p.note, 300);
}

export function validateDecisionCandidate(candidate) {
  if (!isObject(candidate) || !hasOnly(candidate, [
    'schema_version', 'source', 'source_ref', 'idempotency_key', 'created_at', 'candidate_type', 'payload',
  ]) || candidate.schema_version !== 1 || !SOURCES.has(candidate.source) || !isObject(candidate.payload))
    throw new Error('Invalid decision candidate');
  if (candidate.candidate_type === 'forecast') {
    if (!validForecast(candidate.payload)) throw new Error('Invalid decision forecast candidate');
  } else if (candidate.candidate_type === 'forecast_revision') {
    if (!validRevision(candidate.payload)) throw new Error('Invalid decision forecast_revision candidate');
  } else throw new Error('Unsupported decision candidate type');
  return structuredClone(candidate);
}

export function toDecisionCandidate(untrusted) {
  const hub = validateHubEnvelope(untrusted);
  if (hub.destination !== 'decision') throw new Error('Wrong destination');
  return validateDecisionCandidate({
    schema_version: 1, source: hub.source, source_ref: hub.source_ref, idempotency_key: hub.idempotency_key,
    created_at: hub.created_at, candidate_type: hub.candidate_type, payload: hub.payload,
  });
}
