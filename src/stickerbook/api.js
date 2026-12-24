/**
 * What the 스티커북 app may do (docs/P3_STICKERBOOK.md), all with `stickerbook:inbox`:
 *   GET    /stickerbook/v1/waiting        what is here, to compare with the phone
 *   PUT    /stickerbook/v1/waiting/<id>   one sticker (add or replace); 409 {error:"full"} at 200
 *   DELETE /stickerbook/v1/waiting[/<id>] one sticker, or all of them (disconnect)
 *   GET    /stickerbook/v1/approved       approved descriptions the app has not saved yet
 *   POST   /stickerbook/v1/saved {card}   the app has them on the phone
 * Every write may be repeated.
 */
import { isObject, hasOnly, validDate } from '../core/candidates.js';
import { StoreFailure } from '../server/store.js';
import { validStickerId, validRequest } from '../adapters/stickerbook.js';
import { putSticker, listForApp, dropSticker, dropAllStickers, approvedCards, savedCard, STICKER_LIMIT } from './store.js';

const HEADERS = { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' };
const json = (status, value) => new Response(JSON.stringify(value), { status, headers: HEADERS });
class InputError extends Error {}

const text = (v, max) => typeof v === 'string' && v.length <= max;
const orNull = (v, test) => v === null || test(v);
/** A JPEG in base64 (FF D8 FF … is "/9j/") of at most `kb` KB. */
const jpeg = (v, kb) => typeof v === 'string' && v.length <= Math.ceil(kb * 1024 / 3) * 4 && v.startsWith('/9j/') && /^[A-Za-z0-9+/]+={0,2}$/.test(v);
const FIELDS = ['request', 'stamp', 'kind', 'name', 'words', 'taken_on', 'place', 'title', 'artist', 'picture', 'thumb', 'made_at'];

function sticker(s) {
  const song = s.kind === 'song';
  if (!hasOnly(s, FIELDS) || !validRequest(s.request) || !text(s.stamp, 64) || !s.stamp || (!song && s.kind !== 'photo') ||
      !text(s.name, 300) || !text(s.words, 400) || !text(s.place, 100) || !orNull(s.taken_on, validDate) || !Number.isSafeInteger(s.made_at) ||
      !(song ? text(s.title, 300) && s.title && text(s.artist, 300) && s.picture === null && s.thumb === null :
        s.title === null && s.artist === null && jpeg(s.picture, 40) && jpeg(s.thumb, 5)))
    throw new InputError('Invalid sticker');
  return s;
}

async function body(request, max) {
  if (!/^application\/json(\s*;|\s*$)/i.test(request.headers.get('Content-Type') ?? '')) throw new InputError('application/json required');
  const raw = await request.text();
  if (raw.length > max) throw new InputError('Body too large');
  let value;
  try { value = JSON.parse(raw); } catch { throw new InputError('Invalid JSON'); }
  if (!isObject(value)) throw new InputError('Expected an object');
  return value;
}

/** @param {{ db: any, ownerId: string, now: () => number, prefix: string }} context */
export async function handleStickerbookRequest(request, { db, ownerId, now, prefix }) {
  const path = new URL(request.url).pathname.slice(prefix.length), { method } = request;
  const at = new Date(now()).toISOString();
  try {
    if (path === '/waiting' && method === 'GET') return json(200, { stickers: await listForApp(db, ownerId, at), limit: STICKER_LIMIT });
    if (path === '/waiting' && method === 'DELETE') { await dropAllStickers(db, ownerId); return json(200, {}); }
    if (path === '/approved' && method === 'GET') return json(200, { cards: await approvedCards(db, ownerId) });
    if (path === '/saved' && method === 'POST') {
      const { card } = await body(request, 200);
      if (!/^[0-9a-f-]{36}$/.test(card ?? '')) throw new InputError('Invalid card');
      await savedCard(db, ownerId, card, at);
      return json(200, {});
    }
    const id = /^\/waiting\/([^/]+)$/.exec(path)?.[1];
    if (validStickerId(id) && method === 'PUT') { await putSticker(db, ownerId, id, sticker(await body(request, 80 * 1024))); return json(200, {}); }
    if (validStickerId(id) && method === 'DELETE') { await dropSticker(db, ownerId, id); return json(200, {}); }
    return json(404, { error: 'Not found' });
  } catch (error) {
    if (error instanceof InputError) return json(400, { error: error.message });
    if (error instanceof StoreFailure) return json(error.status, { error: error.message });
    return json(500, { error: 'Internal error' });
  }
}
