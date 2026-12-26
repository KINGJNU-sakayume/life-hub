/**
 * propose_batch (docs/P8_BATCH.md), Claude only: many proposals of one conversation in one call, reviewed in one card
 * (cards/batch.js). Each entry becomes an ordinary candidate with the same payload, checks and idempotency key as its own
 * propose tool, so the apps, their receipts and a retry see no difference. An entry that is refused does not stop the others.
 */
import { insertCandidates, issueCardTickets } from '../server/store.js';

export const BATCH_MAX = 20;
/** The lists a batch may carry, in the order the card shows them. */
export const BATCH_KINDS = Object.freeze([
  { key: 'reading_records', destination: 'letterbookxd', type: 'reading_record', tool: 'propose_reading_record', title: (p) => p?.title },
  { key: 'book_entries', destination: 'letterbookxd', type: 'book_entry', tool: 'propose_book_entry', title: (p) => p?.work?.title },
  { key: 'media_progress', destination: 'animan', type: 'media_progress', tool: 'propose_media_progress', title: (p) => p?.title },
]);

/** The tool definition; `schemas` are the item schemas by candidate type (the single tools' own). */
export const batchTool = (schemas) => ({
  name: 'propose_batch',
  title: 'Propose several records at once',
  description: `Propose 2–${BATCH_MAX} records in one call, so the user reviews them in ONE card instead of one card each. Use it when the user reports several at once, e.g. every volume of a series they finished, a list of books to register, or progress in several shows. ` +
    'Each item follows exactly the rules of its own tool: ' + BATCH_KINDS.map((k) => `${k.key} → ${k.tool}`).join(', ') + '. Only what the user explicitly said happened: never fill in volumes, dates or ratings they did not mention, and never turn a plan into a record. ' +
    `For a single record use its own tool; for more than ${BATCH_MAX}, call this again with the rest. ` +
    'Every item becomes its own PENDING proposal; the owner approves, edits, takes out or rejects them in the card. An item that is refused is listed in the result with its reason and does not stop the others: fix and send only that one. Identical proposals are de-duplicated.',
  inputSchema: {
    type: 'object', additionalProperties: false, required: [],
    properties: Object.fromEntries(BATCH_KINDS.map((k) => [k.key, { type: 'array', minItems: 1, maxItems: BATCH_MAX, description: `Items of ${k.tool}.`, items: schemas[k.type] }])),
  },
});

/** Stores the checked envelopes and issues a ticket for each that waits. Three D1 calls, however many entries. */
export async function storeBatch(context, envelopes, ticketed) {
  const records = await insertCandidates(context.db, context.ownerId, envelopes, new Date(context.now()).toISOString());
  const waiting = ticketed ? [...new Set(records.filter((r) => r.status === 'pending' && !refused(r)).map((r) => r.id))] : [];
  const issued = await issueCardTickets(context.db, context.ownerId, waiting, context.now());
  return { records, tickets: Object.fromEntries(waiting.map((id, i) => [id, issued[i].ticket])) };
}
/** A key taken by a proposal that says something else. A book is the same book whatever its description says (propose in tools.js). */
export const refused = (rec) => rec.conflict && rec.candidate.candidate_type !== 'book_entry';
