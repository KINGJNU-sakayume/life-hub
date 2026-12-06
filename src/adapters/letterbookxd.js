/**
 * Life Hub → 책장 (letterbookxd) candidate contract v2 (docs/P3_LETTERBOOKXD.md, docs/P3_LETTERBOOKXD_BOOK_ENTRY.md).
 *
 * `reading_record` (v1, unchanged): 책장 keeps reading state per volume of a catalogued edition (publisher) of a
 * work: reading with the current page, or completed with an optional 1–5 star rating and the 인생책 mark. A
 * candidate is one book the user said they are reading or finished:
 * - `title` (and `author`, `publisher`, `volume` when the user said them) identify the book; 책장 finds
 *   it in its own catalogue and the owner picks the edition and volume when it is not unique.
 * - `date` is the day it was finished (or the reading update), resolved by the assistant.
 *
 * `book_entry` (v2): one work, its editions (publisher + volume label), an optional series and author info, that
 * the user asked to register in 책장's catalogue. Claude only (approved in Claude cards or in the app). 책장 fills
 * ISBN, pages and cover itself after approval.
 *
 * Neither type takes catalogue IDs, ISBNs, cover images, page counts or excerpts from the assistant.
 */
import { isObject, hasOnly, validDate, requiredText, optionalText, validateHubEnvelope } from '../core/candidates.js';

const SOURCES = new Set(['chatgpt', 'claude', 'codex', 'manual']);
const intIn = (v, lo, hi) => v === undefined || (Number.isInteger(v) && v >= lo && v <= hi);

/** 책장's book-name normalisation (findWorks, bookMatch): NFKC, lower case, letters and digits only. */
export const normBook = (s) => String(s ?? '').normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '');

// book_entry text: one-line fields take no line breaks or control characters; multi-line ones take only \n.
// No field may carry an address (a cover or photo URL slipped into a description).
const URLISH = /https?:\/\/|www\./i;
const ONE_LINE = /[\u0000-\u001f\u007f]/;
const MULTI_LINE = /[\u0000-\u0009\u000b-\u001f\u007f]/;
const line = (v, max) => requiredText(v, max) && !ONE_LINE.test(v) && !URLISH.test(v);
const lines = (v, max) => requiredText(v, max) && !MULTI_LINE.test(v) && !URLISH.test(v);
const opt = (check) => (v, max) => v === undefined || check(v, max);
const optLine = opt(line);
const optLines = opt(lines);

function validWork(w) {
  return isObject(w) && hasOnly(w, ['title', 'author', 'genre', 'description', 'published_year']) &&
    line(w.title, 200) && line(w.author, 100) && optLine(w.genre, 40) && optLines(w.description, 400) &&
    intIn(w.published_year, 1, 2100);
}

function validEditions(list) {
  if (!Array.isArray(list) || list.length < 1 || list.length > 30) return false;
  const seen = new Set();
  const numbered = new Map(); // publisher → whether its editions carry a volume
  for (const e of list) {
    if (!isObject(e) || !hasOnly(e, ['publisher', 'volume']) || !line(e.publisher, 100) || !optLine(e.volume, 20)) return false;
    const publisher = normBook(e.publisher);
    if (!publisher || (e.volume !== undefined && !normBook(e.volume))) return false;
    const key = publisher + '/' + normBook(e.volume);
    if (seen.has(key)) return false; // the same edition twice
    seen.add(key);
    const hasVolume = e.volume !== undefined;
    if (numbered.has(publisher) && numbered.get(publisher) !== hasVolume) return false; // "가상출판" and "가상출판 1권"
    numbered.set(publisher, hasVolume);
  }
  return true;
}

function validSeries(s) {
  return s === undefined || (isObject(s) && hasOnly(s, ['title', 'description', 'genre', 'order']) &&
    line(s.title, 200) && optLines(s.description, 400) && optLine(s.genre, 40) && intIn(s.order, 1, 200));
}

function validAuthorInfo(a, author) {
  if (a === undefined) return true;
  if (!isObject(a) || !hasOnly(a, ['name', 'birth_death', 'country', 'bio']) || !line(a.name, 100) ||
    !optLine(a.birth_death, 40) || !optLine(a.country, 40) || !optLines(a.bio, 400)) return false;
  // Info about the work's author only, and more than the name.
  return normBook(a.name) === normBook(author) && Object.keys(a).length > 1;
}

function validBookEntry(p) {
  return hasOnly(p, ['work', 'editions', 'series', 'author_info', 'note']) && validWork(p.work) &&
    validEditions(p.editions) && validSeries(p.series) && validAuthorInfo(p.author_info, p.work.author) && optLines(p.note, 500);
}

/**
 * The parts of a book_entry that make it "the same book" for idempotency: normalised title, author and the set of
 * (publisher, volume) pairs. Descriptions, series, author info and the note are left out on purpose.
 */
export function bookEntryIdentity(p) {
  return {
    t: normBook(p.work?.title), a: normBook(p.work?.author),
    e: [...new Set((p.editions ?? []).map((e) => normBook(e.publisher) + '/' + normBook(e.volume)))].sort(),
  };
}

function validReading(p) {
  if (!hasOnly(p, ['title', 'author', 'publisher', 'volume', 'state', 'current_page', 'rating', 'liked', 'date', 'note']) ||
    !requiredText(p.title, 200) || !optionalText(p.author, 100) || !optionalText(p.publisher, 100) || !optionalText(p.note, 500) ||
    !['reading', 'completed'].includes(p.state) || !intIn(p.volume, 1, 200) || !intIn(p.current_page, 1, 20000) ||
    !intIn(p.rating, 1, 5) || (p.liked !== undefined && p.liked !== true) || (p.date !== undefined && !validDate(p.date)))
    return false;
  // A page belongs to a book in progress; a rating and the 인생책 mark to a finished one.
  if (p.state === 'completed' && p.current_page !== undefined) return false;
  if (p.state === 'reading' && (p.rating !== undefined || p.liked !== undefined)) return false;
  return true;
}

const VALIDATORS = Object.freeze({ reading_record: validReading, book_entry: validBookEntry });

export function validateLetterbookxdCandidate(candidate) {
  if (!isObject(candidate) || !hasOnly(candidate, [
    'schema_version', 'source', 'source_ref', 'idempotency_key', 'created_at', 'candidate_type', 'payload',
  ]) || candidate.schema_version !== 1 || !SOURCES.has(candidate.source) || !isObject(candidate.payload))
    throw new Error('Invalid letterbookxd candidate');
  const check = Object.hasOwn(VALIDATORS, candidate.candidate_type) ? VALIDATORS[candidate.candidate_type] : null;
  if (!check) throw new Error('Unsupported letterbookxd candidate type');
  // Book entries come from Claude only (reviewed in its card); the source is the Hub's, from the OAuth role.
  if (candidate.candidate_type === 'book_entry' && candidate.source !== 'claude') throw new Error('Invalid letterbookxd book_entry candidate');
  if (!check(candidate.payload)) throw new Error(`Invalid letterbookxd ${candidate.candidate_type} candidate`);
  return structuredClone(candidate);
}

export function toLetterbookxdCandidate(untrusted) {
  const hub = validateHubEnvelope(untrusted);
  if (hub.destination !== 'letterbookxd') throw new Error('Wrong destination');
  return validateLetterbookxdCandidate({
    schema_version: 1, source: hub.source, source_ref: hub.source_ref, idempotency_key: hub.idempotency_key,
    created_at: hub.created_at, candidate_type: hub.candidate_type, payload: hub.payload,
  });
}
