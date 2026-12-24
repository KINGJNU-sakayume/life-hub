/**
 * Life Hub → 스티커북 (iPhone app) candidate contract v1: `sticker_notes`, descriptions of 1–12 stickers in one card.
 *
 * The Hub fills `request`, `named` (the owner already named it, so the name stays) and `artist` (a song) from the waiting
 * table; the model supplies ids, names and notes. `removed` is the owner's, set in the card: that sticker keeps waiting.
 */
import { isObject, hasOnly, requiredText, validateHubEnvelope } from '../core/candidates.js';

export const MAX_STICKERS = 12;
export const NAME_MAX = 60;
export const NOTE_MAX = 600;
export const validStickerId = (v) => typeof v === 'string' && /^[A-Za-z0-9-]{8,64}$/.test(v);
export const validRequest = (v) => typeof v === 'string' && /^[A-Za-z0-9-]{1,64}$/.test(v);
const flag = (v) => v === undefined || v === true;

const validItem = (i) => isObject(i) && hasOnly(i, ['id', 'request', 'name', 'note', 'named', 'artist', 'removed']) &&
  validStickerId(i.id) && validRequest(i.request) && typeof i.name === 'string' && i.name.length <= (i.named ? 300 : NAME_MAX) &&
  requiredText(i.note, NOTE_MAX) && flag(i.named) && flag(i.removed) && (i.artist === undefined || (typeof i.artist === 'string' && i.artist.length <= 300));
const validNotes = (p) => hasOnly(p, ['items']) && Array.isArray(p.items) && p.items.length >= 1 && p.items.length <= MAX_STICKERS &&
  p.items.every(validItem) && new Set(p.items.map((i) => i.id)).size === p.items.length;

export function toStickerbookCandidate(untrusted) {
  const hub = validateHubEnvelope(untrusted);
  if (hub.destination !== 'stickerbook') throw new Error('Wrong destination');
  if (hub.candidate_type !== 'sticker_notes') throw new Error('Unsupported stickerbook candidate type');
  // Only Claude sees the pictures, and only its cards approve a description.
  if (hub.source !== 'claude' || !validNotes(hub.payload)) throw new Error('Invalid stickerbook notes candidate');
  return {
    schema_version: 1, source: hub.source, source_ref: hub.source_ref, idempotency_key: hub.idempotency_key,
    created_at: hub.created_at, candidate_type: hub.candidate_type, payload: hub.payload,
  };
}

/** An edit in the card keeps the same stickers in the same order; a name the owner gave in the app is not changed here. */
export function checkStickerEdit(before, after) {
  const same = Array.isArray(after?.items) && after.items.length === before.items.length && after.items.every((a, k) => {
    const b = before.items[k];
    return isObject(a) && ['id', 'request', 'named', 'artist'].every((key) => a[key] === b[key]) && (!b.named || a.name === b.name);
  });
  if (!same) throw new Error('Invalid stickerbook edit');
}
