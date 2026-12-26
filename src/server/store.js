/** D1 persistence. All queries are parameterized and owner-scoped. SQLite triggers append changes atomically. */
import { candidateMeaning } from '../core/candidates.js';
import { toDestinationCandidate } from '../adapters/index.js';
import { destinationById, canonicalDestinationId, destinationIds } from '../destinations.js';
export class StoreFailure extends Error {
  constructor(status, message) { super(message); this.status = status; }
}
/**
 * Destination names a query must match: the current id and its legacy ids (rows written before a rename, e.g.
 * none today; music's `potcast` rows were rewritten by migrations 0012 and 0013).
 */
const storedNames = (destination) => { const d = destinationById(destination); return d ? destinationIds(d) : [destination]; };
const placeholders = (list) => list.map(() => '?').join(',');
/** A legacy destination id in an envelope becomes the current one. */
const withCurrentDestination = (envelope) =>
  envelope && typeof envelope === 'object' && typeof envelope.destination === 'string'
    ? { ...envelope, destination: canonicalDestinationId(envelope.destination) } : envelope;

export function record(row) {
  return {
    id: row.id, destination: canonicalDestinationId(row.destination), source: row.source,
    status: row.status, received_at: row.received_at, reviewed_at: row.reviewed_at,
    confirmed_entity_id: row.confirmed_entity_id ?? null,
    candidate: withCurrentDestination(JSON.parse(row.envelope_json)),
    // Card edits/approval (0008). final_payload is the owner's version; candidate keeps the original proposal.
    revision: row.revision ?? 0,
    final_payload: row.final_payload_json ? JSON.parse(row.final_payload_json) : null,
    approved_at: row.approved_at ?? null,
    needs_app_review: row.needs_app_review === 1,
  };
}

/** The envelope the destination should save: the original proposal with the owner's edits, if any. */
export function finalEnvelope(rec) {
  return rec.final_payload ? { ...rec.candidate, payload: rec.final_payload } : rec.candidate;
}
const insertRow = (db, ownerId, id, candidate, meaning, at) => db.prepare(`INSERT INTO inbox
      (id,owner_id,destination,source,idempotency_key,meaning,envelope_json,status,received_at)
      VALUES (?,?,?,?,?,?,?,'pending',?)
      ON CONFLICT(owner_id,destination,source,idempotency_key) DO NOTHING`)
  .bind(id, ownerId, candidate.destination, candidate.source, candidate.idempotency_key, meaning, JSON.stringify(candidate), at);
/** A legacy row's meaning names its stored destination; compare like with like. */
const sameMeaning = (row, candidate) => row.meaning === candidateMeaning({ ...candidate, destination: row.destination });

/**
 * insertCandidate for many envelopes with two D1 calls whatever their number (the free plan allows 50 queries per request, and a
 * batch counts once). Answers in order: `{ ...record, duplicate, conflict }`, `conflict` when the key is taken by a proposal that
 * says something else. Every envelope must have passed its adapter (`checkCandidate`): one bad row would undo all of them.
 */
export async function insertCandidates(db, ownerId, envelopes, at) {
  if (!envelopes.length) return [];
  const candidates = envelopes.map(withCurrentDestination);
  const select = (c) => selectByKey(db, ownerId, c.destination, c.source, c.idempotency_key);
  const before = await db.batch(candidates.map(select));
  const ids = candidates.map(() => crypto.randomUUID());
  const fresh = candidates.map((c, i) => [c, ids[i]]).filter((_, i) => !before[i].results.length);
  const after = await db.batch([
    ...fresh.map(([c, id]) => insertRow(db, ownerId, id, c, candidateMeaning(c), at)), ...candidates.map(select),
  ]);
  return candidates.map((c, i) => {
    const row = after[fresh.length + i].results[0];
    if (!row) throw new Error('Inbox read after insert failed');
    return { ...record(row), duplicate: row.id !== ids[i], conflict: !sameMeaning(row, c) };
  });
}
/** Throws when the destination would not take this envelope. */
export function checkCandidate(untrusted) {
  const candidate = withCurrentDestination(untrusted);
  candidateMeaning(candidate);
  toDestinationCandidate(candidate);
}

export async function insertCandidate(db, ownerId, untrusted, at) {
  const candidate = withCurrentDestination(untrusted);
  const meaning = candidateMeaning(candidate);
  // Validating the exact destination shape here prevents invalid records from entering persistent storage.
  toDestinationCandidate(candidate);
  // The same proposal may already be stored under a legacy destination id; it is the same record.
  const existing = await rowByKey(db, ownerId, candidate.destination, candidate.source, candidate.idempotency_key);
  let changes = 0;
  if (!existing) {
    const id = crypto.randomUUID();
    changes = (await insertRow(db, ownerId, id, candidate, meaning, at).run()).meta.changes;
  }
  const row = existing ?? await rowByKey(db, ownerId, candidate.destination, candidate.source, candidate.idempotency_key);
  if (!row) throw new Error('Inbox read after insert failed');
  if (!sameMeaning(row, candidate)) throw new StoreFailure(409, 'Conflicting idempotency key');
  return { ...record(row), duplicate: changes === 0 };
}
export async function listCandidates(db, ownerId, status, limit) {
  const query = status ?
    'SELECT * FROM inbox WHERE owner_id=? AND status=? ORDER BY received_at DESC,id DESC LIMIT ?' :
    'SELECT * FROM inbox WHERE owner_id=? ORDER BY received_at DESC,id DESC LIMIT ?';
  const params = status ? [ownerId, status, limit] : [ownerId, limit];
  const rows = (await db.prepare(query).bind(...params).all()).results;
  return rows.map(record);
}
export async function readChanges(db, ownerId, cursor, limit) {
  const rows = (await db.prepare(`SELECT ch.seq,ch.change_type,ch.changed_at,
    ch.status AS event_status,i.id,i.destination,i.source,i.status,i.received_at,i.reviewed_at,i.envelope_json
    FROM inbox_changes ch JOIN inbox i ON i.id=ch.candidate_id AND i.owner_id=ch.owner_id
    WHERE ch.owner_id=? AND ch.seq>? ORDER BY ch.seq ASC LIMIT ?`)
    .bind(ownerId, cursor, limit).all()).results;
  return {
    changes: rows.map(row => ({
      sequence: row.seq, event: row.change_type, event_status: row.event_status,
      changed_at: row.changed_at, record: record(row),
    })),
    next_cursor: rows.length ? rows[rows.length - 1].seq : cursor,
  };
}
export async function rejectCandidate(db, ownerId, id, at) {
  // An app may still reject an approved candidate (its last check); a confirmed record stays.
  await db.prepare(`UPDATE inbox SET status='rejected',reviewed_at=?
    WHERE owner_id=? AND id=? AND status IN ('pending','approved')`).bind(at, ownerId, id).run();
  const row = await db.prepare('SELECT * FROM inbox WHERE owner_id=? AND id=?').bind(ownerId, id).first();
  if (!row) throw new StoreFailure(404, 'Candidate not found');
  if (row.status === 'confirmed') throw new StoreFailure(409, 'Confirmed record cannot be rejected');
  return record(row);
}
/** Single candidate lookup, owner-scoped and optionally restricted to one source (e.g. what an MCP client may see). */
export async function getCandidate(db, ownerId, id, source) {
  const row = source ?
    await db.prepare('SELECT * FROM inbox WHERE owner_id=? AND id=? AND source=?').bind(ownerId, id, source).first() :
    await db.prepare('SELECT * FROM inbox WHERE owner_id=? AND id=?').bind(ownerId, id).first();
  return row ? record(row) : null;
}

/** A candidate by its destination, source and idempotency key (owner-scoped), or null. */
export async function findCandidateByKey(db, ownerId, destination, source, key) {
  const row = await rowByKey(db, ownerId, destination, source, key);
  return row ? record(row) : null;
}

/** Look up by the destination-visible key (source + idempotency key), owner-scoped. */
const rowByKey = (db, ownerId, destination, source, key) => selectByKey(db, ownerId, destination, source, key).first();
function selectByKey(db, ownerId, destination, source, key) {
  const names = storedNames(destination);
  // The current name wins if a row exists under both (a legacy row written after the rename migration).
  return db.prepare(`SELECT * FROM inbox WHERE owner_id=? AND destination IN (${placeholders(names)}) AND source=? AND idempotency_key=?
    ORDER BY destination=? DESC LIMIT 1`)
    .bind(ownerId, ...names, source, key, names[0]);
}

/**
 * Record the destination's receipt: the owner approved this candidate there and it was saved as
 * `entityId`. Idempotent for the same entity; any other transition is a conflict.
 */
export async function confirmCandidateByKey(db, ownerId, destination, source, key, entityType, entityId, at) {
  const before = await rowByKey(db, ownerId, destination, source, key);
  if (!before) throw new StoreFailure(404, 'Candidate not found');
  if (JSON.parse(before.envelope_json).candidate_type !== entityType)
    throw new StoreFailure(409, 'Receipt type does not match the candidate');
  await db.prepare(`UPDATE inbox SET status='confirmed',confirmed_entity_id=?,reviewed_at=?
    WHERE id=? AND owner_id=? AND status IN ('pending','approved')`).bind(entityId, at, before.id, ownerId).run();
  const row = await rowByKey(db, ownerId, destination, source, key);
  if (row.status === 'rejected') throw new StoreFailure(409, 'Candidate was rejected');
  if (row.status !== 'confirmed' || row.confirmed_entity_id !== entityId)
    throw new StoreFailure(409, 'Candidate is confirmed as a different record');
  return record(row);
}

/** Owner rejected the candidate at the destination. Idempotent; a confirmed candidate cannot be rejected. */
export async function rejectCandidateByKey(db, ownerId, destination, source, key, at) {
  const before = await rowByKey(db, ownerId, destination, source, key);
  if (!before) throw new StoreFailure(404, 'Candidate not found');
  return rejectCandidate(db, ownerId, before.id, at);
}

/** One destination's candidates, newest first. `status` is one status, a list of statuses, or null for all. */
/** `types` (optional): only these candidate types (read from the stored envelope; no column, no migration). */
export async function listDestinationCandidates(db, ownerId, destination, status, limit, types) {
  const statuses = status === null ? [] : Array.isArray(status) ? status : [status];
  const filter = statuses.length ? ` AND status IN (${statuses.map(() => '?').join(',')})` : '';
  const typeFilter = types ? ` AND json_extract(envelope_json,'$.candidate_type') IN (${placeholders(types)})` : '';
  const names = storedNames(destination);
  return (await db.prepare(`SELECT * FROM inbox WHERE owner_id=? AND destination IN (${placeholders(names)})${filter}${typeFilter} ORDER BY received_at DESC,id DESC LIMIT ?`)
    .bind(ownerId, ...names, ...statuses, ...(types ?? []), limit).all()).results.map(record);
}

/* ---------- Claude card approval (0008) ---------- */

const TICKET_DAYS = 7;
const hex = (bytes) => [...new Uint8Array(bytes)].map((b) => b.toString(16).padStart(2, '0')).join('');
const sha256 = async (text) => hex(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text)));
const toBase64Url = (bytes) => btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
export const TICKET_PATTERN = /^[A-Za-z0-9_-]{43}$/;

/**
 * A single-use ticket for one candidate's card. Only its SHA-256 is stored; the ticket itself goes to the
 * card UI (tool result _meta), never into model-visible content.
 */
export async function issueCardTicket(db, ownerId, candidateId, now) {
  return (await issueCardTickets(db, ownerId, [candidateId], now))[0];
}
/** One ticket per candidate, in one D1 call. */
export async function issueCardTickets(db, ownerId, candidateIds, now) {
  if (!candidateIds.length) return [];
  const made = await Promise.all(candidateIds.map((id) => newTicket(db, ownerId, id, now)));
  await db.batch(made.map((m) => m.insert));
  return made.map(({ ticket, expires_at }) => ({ ticket, expires_at }));
}
async function newTicket(db, ownerId, candidateId, now) {
  const ticket = toBase64Url(crypto.getRandomValues(new Uint8Array(32)));
  const created = new Date(now);
  const expires = new Date(now + TICKET_DAYS * 86400000);
  const insert = db.prepare(`INSERT INTO card_tickets (ticket_hash,owner_id,candidate_id,created_at,expires_at) VALUES (?,?,?,?,?)`)
    .bind(await sha256(ticket), ownerId, candidateId, created.toISOString(), expires.toISOString());
  return { ticket, expires_at: expires.toISOString(), insert };
}

/** The ticket row for this owner + candidate, or a 403. Expired tickets never match. */
const selectTicket = async (db, ownerId, candidateId, ticket, at) => db.prepare(`SELECT * FROM card_tickets WHERE ticket_hash=? AND owner_id=? AND candidate_id=? AND expires_at>?`)
  .bind(await sha256(ticket), ownerId, candidateId, at);
export async function cardTicketFor(db, ownerId, candidateId, ticket, at) {
  if (typeof ticket !== 'string' || !TICKET_PATTERN.test(ticket)) throw new StoreFailure(403, 'Card ticket is invalid or expired');
  const row = await (await selectTicket(db, ownerId, candidateId, ticket, at)).first();
  if (!row) throw new StoreFailure(403, 'Card ticket is invalid or expired');
  return row;
}

export async function useCardTicket(db, row, purpose, at) {
  const result = await db.prepare(`UPDATE card_tickets SET used_at=?,used_for=? WHERE ticket_hash=? AND used_at IS NULL`)
    .bind(at, purpose, row.ticket_hash).run();
  return result.meta.changes === 1;
}

export async function ownRecord(db, ownerId, id) {
  const row = await db.prepare('SELECT * FROM inbox WHERE owner_id=? AND id=?').bind(ownerId, id).first();
  if (!row) throw new StoreFailure(404, 'Candidate not found');
  return record(row);
}

/** Validates an edited payload with the destination's own adapter; returns its canonical JSON. */
function checkedPayload(rec, payload) {
  destinationById(rec.destination)?.checkEdit?.(rec.candidate.payload, payload);
  toDestinationCandidate({ ...rec.candidate, payload });
  return JSON.stringify(payload);
}

/** Read a card's candidate with its ticket (no state change). */
export async function readCardCandidate(db, ownerId, id, ticket, at) {
  await cardTicketFor(db, ownerId, id, ticket, at);
  return ownRecord(db, ownerId, id);
}

/** readCardCandidate for many `{ candidate_id, ticket }`, in one D1 call: in order, the record, or null without a valid ticket for exactly it. */
export async function readCardCandidates(db, ownerId, items, at) {
  const ok = items.map((i) => typeof i.ticket === 'string' && TICKET_PATTERN.test(i.ticket));
  const asked = items.filter((_, i) => ok[i]);
  if (!asked.length) return items.map(() => null);
  const found = await db.batch([
    ...await Promise.all(asked.map((i) => selectTicket(db, ownerId, i.candidate_id, i.ticket, at))),
    ...asked.map((i) => db.prepare('SELECT * FROM inbox WHERE owner_id=? AND id=?').bind(ownerId, i.candidate_id)),
  ]);
  const records = asked.map((_, i) => (found[i].results.length && found[asked.length + i].results.length ? record(found[asked.length + i].results[0]) : null));
  return items.map((_, i) => (ok[i] ? records.shift() : null));
}

/** Save the owner's edit of a pending candidate. `revision` must be current (optimistic lock). */
export async function editCardCandidate(db, ownerId, id, ticket, revision, payload, at) {
  const t = await cardTicketFor(db, ownerId, id, ticket, at);
  if (t.used_at) throw new StoreFailure(409, 'This card was already used');
  const rec = await ownRecord(db, ownerId, id);
  if (rec.status !== 'pending') throw new StoreFailure(409, 'Candidate is no longer pending');
  const json = checkedPayload(rec, payload);
  const result = await db.prepare(`UPDATE inbox SET final_payload_json=?,revision=revision+1,edited_at=?
    WHERE owner_id=? AND id=? AND status='pending' AND revision=?`).bind(json, at, ownerId, id, revision).run();
  if (result.meta.changes !== 1) throw new StoreFailure(409, 'Candidate changed elsewhere; reload the card');
  return ownRecord(db, ownerId, id);
}

/**
 * The owner approved the candidate in the card: pending → approved (not confirmed; the app saves it).
 * Exactly once per candidate: a repeat with the ticket that approved it returns the same record.
 */
export async function approveCardCandidate(db, ownerId, id, ticket, revision, { appReview = false } = {}, at) {
  const t = await cardTicketFor(db, ownerId, id, ticket, at);
  let rec = await ownRecord(db, ownerId, id);
  if (t.used_at) {
    if (t.used_for === 'approve' && rec.status !== 'pending') return rec;
    throw new StoreFailure(409, 'This card was already used');
  }
  if (rec.status === 'pending') {
    const result = await db.prepare(`UPDATE inbox SET status='approved',approved_at=?,needs_app_review=?
      WHERE owner_id=? AND id=? AND status='pending' AND revision=?`).bind(at, appReview ? 1 : 0, ownerId, id, revision).run();
    if (result.meta.changes === 1) {
      await useCardTicket(db, t, 'approve', at);
      return ownRecord(db, ownerId, id);
    }
    // Zero rows: someone else got there first. Look again before calling it a conflict.
    rec = await ownRecord(db, ownerId, id);
  }
  // The same decision on the same revision already went through (a repeated or overlapping request from this card,
  // or a second open copy of it): the owner's intent is met, so answer with the current record instead of a conflict.
  // A different revision (edited elsewhere) or another outcome (rejected, saved by the app) stays a conflict.
  if (rec.status === 'approved' && rec.revision === revision) {
    await useCardTicket(db, t, 'approve', at);
    return rec;
  }
  throw new StoreFailure(409, rec.status === 'pending' ? 'Candidate changed elsewhere; reload the card' : `Candidate is already ${rec.status}`);
}

/** The owner rejected the pending candidate in the card. Repeats with the same ticket are idempotent. */
export async function rejectCardCandidate(db, ownerId, id, ticket, at) {
  const t = await cardTicketFor(db, ownerId, id, ticket, at);
  let rec = await ownRecord(db, ownerId, id);
  if (t.used_at) {
    if (t.used_for === 'reject' && rec.status === 'rejected') return rec;
    throw new StoreFailure(409, 'This card was already used');
  }
  if (rec.status === 'pending') {
    const result = await db.prepare(`UPDATE inbox SET status='rejected',reviewed_at=? WHERE owner_id=? AND id=? AND status='pending'`)
      .bind(at, ownerId, id).run();
    if (result.meta.changes === 1) {
      await useCardTicket(db, t, 'reject', at);
      return ownRecord(db, ownerId, id);
    }
    rec = await ownRecord(db, ownerId, id);
  }
  // Already rejected (a repeated or overlapping request): same outcome the owner asked for, not a conflict.
  if (rec.status === 'rejected') {
    await useCardTicket(db, t, 'reject', at);
    return rec;
  }
  throw new StoreFailure(409, rec.status === 'pending' ? 'Candidate changed elsewhere; reload the card' : `Candidate is already ${rec.status}`);
}

/** Housekeeping for the hourly cron: drop expired tickets. */
export async function deleteExpiredTickets(db, at) {
  return (await db.prepare('DELETE FROM card_tickets WHERE expires_at<=?').bind(at).run()).meta.changes;
}

/* ---------- Destination reference lists (0008) ---------- */

/**
 * Store an app's reference list (e.g. its region list) for card pickers. Only a higher revision replaces
 * the stored one; re-sending the same revision with the same body is a no-op, anything else is a conflict.
 */
export async function putDestinationRefs(db, ownerId, destination, kind, revision, body, at) {
  const json = JSON.stringify(body);
  await db.prepare(`INSERT INTO destination_refs (owner_id,destination,kind,revision,body_json,updated_at) VALUES (?,?,?,?,?,?)
    ON CONFLICT(owner_id,destination,kind) DO UPDATE SET revision=excluded.revision,body_json=excluded.body_json,updated_at=excluded.updated_at
    WHERE excluded.revision > destination_refs.revision`).bind(ownerId, destination, kind, revision, json, at).run();
  const row = await db.prepare('SELECT * FROM destination_refs WHERE owner_id=? AND destination=? AND kind=?')
    .bind(ownerId, destination, kind).first();
  if (row.revision !== revision || row.body_json !== json) throw new StoreFailure(409, 'A newer reference list is already stored');
  return { kind, revision: row.revision, updated_at: row.updated_at };
}

/** Every reference list one destination published, keyed by kind. */
export async function getDestinationRefs(db, ownerId, destination) {
  const rows = (await db.prepare('SELECT kind,revision,body_json,updated_at FROM destination_refs WHERE owner_id=? AND destination=?')
    .bind(ownerId, destination).all()).results;
  return Object.fromEntries(rows.map((r) => [r.kind, { revision: r.revision, updated_at: r.updated_at, items: JSON.parse(r.body_json) }]));
}
