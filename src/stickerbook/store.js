/** The waiting table of 스티커북 (migration 0014) and the approval of a card with many stickers. */
import { StoreFailure, cardTicketFor, useCardTicket, ownRecord, finalEnvelope } from '../server/store.js';

export const STICKER_LIMIT = 200;
const KEEP_DAYS = 90;

export async function putSticker(db, ownerId, id, s) {
  const result = await db.prepare(`INSERT INTO sticker_waiting
    (owner_id,sticker_id,request,stamp,kind,name,words,taken_on,place,title,artist,picture,thumb,made_at,picture_size)
    SELECT ?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11,?12,?13,?14,?15
    WHERE (SELECT COUNT(*) FROM sticker_waiting WHERE owner_id=?1) < ${STICKER_LIMIT}
      OR EXISTS (SELECT 1 FROM sticker_waiting WHERE owner_id=?1 AND sticker_id=?2)
    ON CONFLICT(owner_id,sticker_id) DO UPDATE SET
      approved_by=CASE WHEN request=excluded.request THEN approved_by ELSE NULL END,
      request=excluded.request,stamp=excluded.stamp,kind=excluded.kind,name=excluded.name,words=excluded.words,taken_on=excluded.taken_on,
      place=excluded.place,title=excluded.title,artist=excluded.artist,picture=excluded.picture,thumb=excluded.thumb,made_at=excluded.made_at,picture_size=excluded.picture_size`)
    .bind(ownerId, id, s.request, s.stamp, s.kind, s.name, s.words, s.taken_on, s.place, s.title, s.artist, s.picture, s.thumb, s.made_at, s.picture?.length ?? 0).run();
  if (result.meta.changes !== 1) throw new StoreFailure(409, 'full');
}

/** What the app compares with its own book. Looking counts as being alive (cleanStickers). */
export async function listForApp(db, ownerId, at) {
  await db.prepare('INSERT INTO sticker_app (owner_id,seen_at) VALUES (?,?) ON CONFLICT(owner_id) DO UPDATE SET seen_at=excluded.seen_at').bind(ownerId, at).run();
  const { results } = await db.prepare('SELECT sticker_id,request,stamp,approved_by FROM sticker_waiting WHERE owner_id=?').bind(ownerId).all();
  return results.map((r) => ({ id: r.sticker_id, request: r.request, stamp: r.stamp, approved: r.approved_by !== null }));
}

export async function dropSticker(db, ownerId, id) {
  await db.prepare('DELETE FROM sticker_waiting WHERE owner_id=? AND sticker_id=?').bind(ownerId, id).run();
}
export async function dropAllStickers(db, ownerId) {
  await db.prepare('DELETE FROM sticker_waiting WHERE owner_id=?').bind(ownerId).run();
}

/** Stickers still to be described, newest first, without pictures. */
export async function listWaiting(db, ownerId) {
  return (await db.prepare(`SELECT sticker_id,kind,made_at,picture_size AS size FROM sticker_waiting
    WHERE owner_id=? AND approved_by IS NULL ORDER BY made_at DESC,sticker_id DESC`).bind(ownerId).all()).results;
}
const marks = (list) => list.map(() => '?').join(',');
/** Whole rows by id (at most 12). */
export async function getStickers(db, ownerId, ids) {
  if (!ids.length) return new Map();
  const { results } = await db.prepare(`SELECT * FROM sticker_waiting WHERE owner_id=? AND sticker_id IN (${marks(ids)})`).bind(ownerId, ...ids).all();
  return new Map(results.map((r) => [r.sticker_id, r]));
}
/** The small pictures of a card's stickers, for the card UI only. */
export async function thumbsFor(db, ownerId, payload) {
  const ids = payload.items.map((i) => i.id);
  const { results } = await db.prepare(`SELECT sticker_id,thumb FROM sticker_waiting WHERE owner_id=? AND thumb IS NOT NULL AND sticker_id IN (${marks(ids)})`)
    .bind(ownerId, ...ids).all();
  return Object.fromEntries(results.map((r) => [r.sticker_id, r.thumb]));
}

const kept = (rec) => finalEnvelope(rec).payload.items.filter((i) => !i.removed);
/** How many stickers of an approved card did not go with it (deleted, no longer sent, asked again, or taken by another card). */
export async function leftOut(db, ownerId, rec) {
  if (rec.status !== 'approved') return 0;
  const { n } = await db.prepare('SELECT COUNT(*) AS n FROM sticker_waiting WHERE owner_id=? AND approved_by=?').bind(ownerId, rec.id).first();
  return kept(rec).length - n;
}

/**
 * The owner approved the card. It takes every sticker still waiting for exactly the request the card describes; the first
 * approval wins. One transaction: the stickers are taken only if this card did become approved at this revision.
 */
export async function approveStickers(db, ownerId, id, ticket, revision, at) {
  const t = await cardTicketFor(db, ownerId, id, ticket, at);
  const answer = async () => { const record = await ownRecord(db, ownerId, id); return { record, leftOut: await leftOut(db, ownerId, record) }; };
  let rec = await ownRecord(db, ownerId, id);
  if (t.used_at) {
    if (t.used_for === 'approve' && rec.status !== 'pending') return answer();
    throw new StoreFailure(409, 'This card was already used');
  }
  if (rec.status === 'pending' && rec.revision === revision) {
    const items = kept(rec);
    const rows = await getStickers(db, ownerId, items.map((i) => i.id));
    if (!items.some((i) => { const r = rows.get(i.id); return r && r.request === i.request && r.approved_by === null; }))
      throw new StoreFailure(422, 'No sticker on this card is waiting any more');
    await db.batch([
      db.prepare(`UPDATE inbox SET status='approved',approved_at=? WHERE owner_id=? AND id=? AND status='pending' AND revision=?`).bind(at, ownerId, id, revision),
      db.prepare(`UPDATE sticker_waiting SET approved_by=? WHERE owner_id=? AND approved_by IS NULL
        AND EXISTS (SELECT 1 FROM inbox WHERE owner_id=? AND id=? AND status='approved' AND revision=?)
        AND (sticker_id,request) IN (VALUES ${items.map(() => '(?,?)').join(',')})`)
        .bind(id, ownerId, ownerId, id, revision, ...items.flatMap((i) => [i.id, i.request])),
    ]);
    rec = await ownRecord(db, ownerId, id);
  }
  if (rec.status !== 'approved' || rec.revision !== revision)
    throw new StoreFailure(409, rec.status === 'pending' ? 'Candidate changed elsewhere; reload the card' : `Candidate is already ${rec.status}`);
  await useCardTicket(db, t, 'approve', at);
  return answer();
}

/** Approved cards the app has not saved yet, each with only the stickers it took. */
export async function approvedCards(db, ownerId) {
  const taken = (await db.prepare('SELECT sticker_id,approved_by FROM sticker_waiting WHERE owner_id=? AND approved_by IS NOT NULL').bind(ownerId).all()).results;
  const own = new Set(taken.map((r) => r.approved_by + ' ' + r.sticker_id));
  const { results } = await db.prepare(`SELECT id FROM inbox WHERE owner_id=? AND destination='stickerbook' AND status='approved' ORDER BY approved_at,id LIMIT 50`).bind(ownerId).all();
  const cards = [];
  for (const { id } of results) {
    const items = kept(await ownRecord(db, ownerId, id)).filter((i) => own.has(id + ' ' + i.id));
    cards.push({ card: id, items: items.map((i) => ({ id: i.id, request: i.request, name: i.name, note: i.note })) });
  }
  return cards;
}

/** The app has written the descriptions to the phone: their pictures leave, and the card is confirmed. */
export async function savedCard(db, ownerId, id, at) {
  const rec = await ownRecord(db, ownerId, id);
  if (rec.destination !== 'stickerbook') throw new StoreFailure(404, 'Candidate not found');
  if (rec.status !== 'approved' && rec.status !== 'confirmed') throw new StoreFailure(409, `Candidate is ${rec.status}`);
  await db.batch([
    db.prepare('DELETE FROM sticker_waiting WHERE owner_id=? AND approved_by=?').bind(ownerId, id),
    db.prepare(`UPDATE inbox SET status='confirmed',confirmed_entity_id=?,reviewed_at=? WHERE owner_id=? AND id=? AND status='approved'`).bind(id, at, ownerId, id),
  ]);
}

/** Hourly: an app that has not looked for 90 days was probably deleted. Waiting stickers go; approved text stays, without its picture. */
export async function cleanStickers(db, at) {
  const before = new Date(Date.parse(at) - KEEP_DAYS * 86400_000).toISOString();
  const gone = 'owner_id IN (SELECT owner_id FROM sticker_app WHERE seen_at<?)';
  await db.batch([
    db.prepare(`DELETE FROM sticker_waiting WHERE approved_by IS NULL AND ${gone}`).bind(before),
    db.prepare(`UPDATE sticker_waiting SET picture=NULL,thumb=NULL WHERE picture IS NOT NULL AND ${gone}`).bind(before),
  ]);
}
