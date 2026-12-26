/**
 * Claude conversation cards (MCP Apps): resources, tool visibility and the approval guarantees.
 * The model must never be able to approve: card_* tools are app-only, need hub:approve on a Claude grant,
 * and need the single-use ticket that only travels in the proposal result's _meta. Synthetic data only.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { TestD1 } from '../scripts/node-test/d1.mjs';
import { handleMcpRequest } from '../src/mcp/protocol.js';
import { destinationById } from '../src/destinations.js';
import { putDestinationRefs } from '../src/server/store.js';

const ORIGIN = 'https://hub.example';
const NOW = Date.parse('2026-11-02T00:00:00Z');
const APPROVE = ['hub:propose', 'hub:approve'];
const ctx = (db, { source = 'claude', scopes = APPROVE, now = NOW } = {}) => ({
  db, ownerId: 'demo-owner', now: () => now, allowedOrigins: [ORIGIN], scopes, source,
  appUrls: { food: 'https://apps.example/food/' },
});
let seq = 0;
async function rpc(db, method, params, options) {
  const response = await handleMcpRequest(new Request(ORIGIN + '/mcp', {
    method: 'POST', headers: { 'Content-Type': 'application/json', 'MCP-Protocol-Version': '2025-06-18' },
    body: JSON.stringify({ jsonrpc: '2.0', id: ++seq, method, params }),
  }), ctx(db, options));
  return (await response.json());
}
const call = async (db, name, args, options) => (await rpc(db, 'tools/call', { name, arguments: args }, options)).result;
const statusOf = async (db, id) => (await db.prepare('SELECT status FROM inbox WHERE id=?').bind(id).first()).status;
const MEAL = { menu_name: 'Synthetic ramen', place_name: 'Fictional shop', eaten_on: '2026-11-02', verdict: 'LIKE' };

async function withApproval(fn, on = true, destination = 'food') {
  const card = destinationById(destination).card;
  const before = card.approve;
  card.approve = on;
  try { await fn(); } finally { card.approve = before; }
}
async function proposed(db, args = MEAL, options) {
  const result = await call(db, 'propose_food_meal', args, options);
  return { result, id: result.structuredContent.candidate_id, ticket: result._meta?.['life-hub/card']?.ticket };
}

test('tools/list: card tools are app-only and only for a Claude grant with hub:approve', async () => {
  const db = new TestD1();
  try {
    const names = (r) => r.result.tools.map((t) => t.name);
    const plain = await rpc(db, 'tools/list', {}, { scopes: ['hub:propose'] });
    assert.ok(!names(plain).some((n) => n.startsWith('card_')));
    const meal = plain.result.tools.find((t) => t.name === 'propose_food_meal');
    assert.equal(meal._meta.ui.resourceUri, 'ui://life-hub/card-food.html');
    assert.equal(meal._meta['ui/resourceUri'], 'ui://life-hub/card-food.html');
    assert.ok(plain.result.ttlMs <= 300000, 'a deploy must reach open chats within minutes');
    // 켜켜이 has a card too; destinations without a card keep a plain tool.
    assert.equal(plain.result.tools.find((t) => t.name === 'propose_memory')._meta.ui.resourceUri, 'ui://life-hub/card-kyeokyeoi.html');
    assert.equal(plain.result.tools.find((t) => t.name === 'propose_region_visit')._meta.ui.resourceUri, 'ui://life-hub/card-kyeokyeoi.html');
    assert.equal(plain.result.tools.find((t) => t.name === 'propose_reading_record')._meta.ui.resourceUri, 'ui://life-hub/card-letterbookxd.html');

    const full = await rpc(db, 'tools/list', {});
    const cards = full.result.tools.filter((t) => t.name.startsWith('card_'));
    assert.deepEqual(cards.map((t) => t.name), ['card_refresh', 'card_edit', 'card_approve', 'card_reject', 'card_batch_refresh']);
    for (const t of cards) assert.deepEqual(t._meta.ui.visibility, ['app']);
    // Every model-visible tool stays model-visible (no visibility restriction).
    for (const t of full.result.tools.filter((x) => !x.name.startsWith('card_'))) assert.equal(t._meta?.ui?.visibility, undefined);

    for (const source of ['codex', 'chatgpt']) {
      const other = await rpc(db, 'tools/list', {}, { source, scopes: APPROVE });
      assert.ok(!names(other).some((n) => n.startsWith('card_')), source);
      assert.equal(other.result.tools.find((t) => t.name === 'propose_food_meal')._meta, undefined, source);
    }
  } finally { db.close(); }
});

test('resources: every card is a small self-contained mcp-app page with no external domains', async () => {
  const db = new TestD1();
  try {
    const list = await rpc(db, 'resources/list', {});
    assert.deepEqual(list.result.resources.map((r) => [r.uri, r.mimeType]), [
      ['ui://life-hub/card-food.html', 'text/html;profile=mcp-app'], ['ui://life-hub/card-kyeokyeoi.html', 'text/html;profile=mcp-app'],
      ['ui://life-hub/card-diaryroulette.html', 'text/html;profile=mcp-app'], ['ui://life-hub/card-achievement.html', 'text/html;profile=mcp-app'],
      ['ui://life-hub/card-sub.html', 'text/html;profile=mcp-app'],
      ['ui://life-hub/card-animan.html', 'text/html;profile=mcp-app'],
      ['ui://life-hub/card-music.html', 'text/html;profile=mcp-app'],
      ['ui://life-hub/card-letterbookxd.html', 'text/html;profile=mcp-app'],
      ['ui://life-hub/card-decision.html', 'text/html;profile=mcp-app'],
      ['ui://life-hub/card-workout.html', 'text/html;profile=mcp-app'],
      ['ui://life-hub/card-stickerbook.html', 'text/html;profile=mcp-app'],
      ['ui://life-hub/card-batch.html', 'text/html;profile=mcp-app'],
      ['ui://life-hub/card-recap.html', 'text/html;profile=mcp-app']]);
    for (const gone of ['ui://life-hub/card-board.html', 'ui://life-hub/reading-preview.html'])
      assert.equal((await rpc(db, 'resources/read', { uri: gone })).error.code, -32002, gone);
    for (const { uri } of list.result.resources) {
    const read = await rpc(db, 'resources/read', { uri });
    const [content] = read.result.contents;
    assert.equal(content.mimeType, 'text/html;profile=mcp-app');
    assert.deepEqual(content._meta.ui.csp, { connectDomains: [], resourceDomains: [] });
    // Size budget per card (shared runtime + one destination). Raised from 25000 when the card runtime learned to settle a
    // 409 by itself, and from 27000 when it learned to mark the field an error is about; the largest card is ~28 kB.
    // The batch page holds the bodies of two apps.
    assert.ok(Buffer.byteLength(content.text) < (uri.includes('batch') ? 40000 : 30000), `card is ${Buffer.byteLength(content.text)} bytes`);
    assert.match(content.text, /^<!doctype html>/);
    // No remote code, styles, images or network calls. A picture may only be a JPEG that came with the tool result.
    assert.doesNotMatch(content.text, /<script[^>]+src=|<link[^>]+href=|<img(?! src="data:image\/jpeg;base64,)|url\(|@import|fetch\(|XMLHttpRequest|WebSocket|EventSource/);
    assert.match(content.text, /ui\/initialize/);
    // The card answers host requests (liveness ping) and talks only after the handshake, like the SDK's App.
    assert.match(content.text, /m\.method==='ping'/);
    assert.match(content.text, /-32601/);
    assert.ok(content.text.indexOf("method:'ui/notifications/initialized'") < content.text.indexOf('size();if(window.ResizeObserver)'));
    }
    assert.equal((await rpc(db, 'resources/list', {}, { source: 'codex' })).error.code, -32601);
  } finally { db.close(); }
});

test('propose: the ticket is only in _meta, never in model-visible content or structuredContent', async () => {
  const db = new TestD1();
  try {
    const { result, ticket, id } = await proposed(db);
    assert.match(ticket, /^[A-Za-z0-9_-]{43}$/);
    const visible = JSON.stringify(result.content) + JSON.stringify(result.structuredContent);
    assert.ok(!visible.includes(ticket));
    assert.equal(result._meta['io.modelcontextprotocol/serverInfo'].name, 'life-hub');
    assert.deepEqual(result.structuredContent.card.payload, { menu_name: 'Synthetic ramen', place_name: 'Fictional shop', verdict: 'LIKE', eaten_at: '2026-11-02' });
    assert.equal(result.structuredContent.card.approve, 'ok', 'PALATE accepts card approval since stage 2');
    assert.equal(result.structuredContent.card.app_url, 'https://apps.example/food/');
    // Only a hash is stored.
    const row = await db.prepare('SELECT * FROM card_tickets WHERE candidate_id=?').bind(id).first();
    assert.equal(row.ticket_hash.length, 64);
    assert.notEqual(row.ticket_hash, ticket);

    // Without hub:approve (or for Codex/ChatGPT) no ticket is issued at all.
    for (const options of [{ scopes: ['hub:propose'] }, { source: 'codex' }, { source: 'chatgpt' }]) {
      const other = await call(db, 'propose_food_wish', { wish_kind: 'try_menu', name: 'Synthetic tart ' + options.source }, options);
      assert.equal(other._meta?.['life-hub/card'], undefined);
    }
    assert.equal((await db.prepare('SELECT COUNT(*) AS n FROM card_tickets').bind().first()).n, 1);
  } finally { db.close(); }
});

test('card approval is refused while the destination does not sync approved candidates', () => withApproval(async () => {
  const db = new TestD1();
  try {
    const { id, ticket } = await proposed(db);
    const r = await call(db, 'card_approve', { candidate_id: id, ticket, revision: 0 });
    assert.equal(r.isError, true);
    assert.match(r.content[0].text, /review it in the app/);
    assert.equal(await statusOf(db, id), 'pending');
    // Edit and reject still work there.
    const rejected = await call(db, 'card_reject', { candidate_id: id, ticket });
    assert.equal(rejected.structuredContent.card.status, 'rejected');
  } finally { db.close(); }
}, false));

test('no approval without the right connection, scope and ticket', async () => {
  const db = new TestD1();
  try {
    await withApproval(async () => {
      const { id, ticket } = await proposed(db);
      const other = await proposed(db, { ...MEAL, menu_name: 'Another synthetic dish' });
      const attempts = [
        [{ candidate_id: id, revision: 0 }, {}],                                   // no ticket (what a model could try)
        [{ candidate_id: id, ticket: 'A'.repeat(43), revision: 0 }, {}],           // guessed ticket
        [{ candidate_id: id, ticket: other.ticket, revision: 0 }, {}],             // another candidate's ticket
        [{ candidate_id: id, ticket, revision: 0 }, { scopes: ['hub:propose'] }],  // grant without hub:approve
        [{ candidate_id: id, ticket, revision: 0 }, { source: 'codex' }],          // Codex, even with the ticket
        [{ candidate_id: id, ticket, revision: 0 }, { source: 'chatgpt' }],
        [{ candidate_id: id, ticket, revision: 0 }, { now: NOW + 8 * 86400000 }],  // expired
      ];
      for (const [args, options] of attempts) {
        const response = await rpc(db, 'tools/call', { name: 'card_approve', arguments: args }, options);
        assert.ok(response.error || response.result.isError, JSON.stringify(args) + JSON.stringify(options));
        assert.equal(await statusOf(db, id), 'pending');
      }
      // A different owner's context cannot use it either.
      const foreign = await handleMcpRequest(new Request(ORIGIN + '/mcp', {
        method: 'POST', headers: { 'Content-Type': 'application/json', 'MCP-Protocol-Version': '2025-06-18' },
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'card_approve', arguments: { candidate_id: id, ticket, revision: 0 } } }),
      }), { ...ctx(db), ownerId: 'someone-else' });
      assert.equal((await foreign.json()).result.isError, true);
      assert.equal(await statusOf(db, id), 'pending');

      const ok = await call(db, 'card_approve', { candidate_id: id, ticket, revision: 0 });
      assert.equal(ok.isError, undefined);
      assert.equal(ok.structuredContent.card.status, 'approved');
      assert.match(ok.content[0].text, /not saved yet/);
      // Double click: same result, still one approval event.
      const again = await call(db, 'card_approve', { candidate_id: id, ticket, revision: 0 });
      assert.equal(again.structuredContent.card.status, 'approved');
      const events = (await db.prepare(`SELECT COUNT(*) AS n FROM inbox_changes WHERE candidate_id=? AND status='approved'`).bind(id).first()).n;
      assert.equal(events, 1);
      // The used ticket cannot reject.
      const reject = await call(db, 'card_reject', { candidate_id: id, ticket });
      assert.equal(reject.isError, true);
      assert.equal(reject.structuredContent.error, 'conflict');
      assert.equal(await statusOf(db, id), 'approved');
    });
  } finally { db.close(); }
});

test('a 책장 book entry is approved, edited or rejected only by the owner in the card, never by the model', async () => {
  const db = new TestD1();
  try {
    const BOOK = { work: { title: '가상의 책', author: '가상 작가' }, editions: [{ publisher: '가상출판' }] };
    const result = await call(db, 'propose_book_entry', BOOK);
    const id = result.structuredContent.candidate_id;
    const ticket = result._meta['life-hub/card'].ticket;
    assert.doesNotMatch(JSON.stringify(result.content) + JSON.stringify(result.structuredContent), new RegExp(ticket));
    // The model's view: no card tools without hub:approve, and Codex/ChatGPT cannot even propose a book.
    const modelTools = (await rpc(db, 'tools/list', {}, { scopes: ['hub:propose'] })).result.tools.map((t) => t.name);
    assert.ok(modelTools.includes('propose_book_entry') && !modelTools.some((n) => n.startsWith('card_')));
    for (const source of ['codex', 'chatgpt'])
      assert.ok(!(await rpc(db, 'tools/list', {}, { source, scopes: APPROVE })).result.tools.some((t) => t.name === 'propose_book_entry'));
    for (const [name, args] of [['card_approve', { revision: 0 }], ['card_edit', { revision: 0, payload: BOOK }], ['card_reject', {}]]) {
      for (const [extra, options] of [[{}, {}], [{ ticket }, { scopes: ['hub:propose'] }], [{ ticket }, { source: 'codex' }], [{ ticket: 'A'.repeat(43) }, {}]]) {
        const response = await rpc(db, 'tools/call', { name, arguments: { candidate_id: id, ...args, ...extra } }, options);
        assert.ok(response.error || response.result.isError, name + JSON.stringify(options));
        assert.equal(await statusOf(db, id), 'pending');
      }
    }
    const ok = await call(db, 'card_approve', { candidate_id: id, ticket, revision: 0 });
    assert.equal(ok.structuredContent.card.status, 'approved');
    assert.match(ok.content[0].text, /not saved yet/);
  } finally { db.close(); }
});

/** A D1 stand-in where every statement takes a little time, so overlapping requests really interleave. */
class SlowD1 extends TestD1 {
  #n = 0;
  prepare(sql) {
    const base = super.prepare(sql);
    const lag = () => new Promise((resolve) => setTimeout(resolve, 1 + (this.#n++ % 3)));
    return { bind: (...args) => {
      const bound = base.bind(...args);
      return { run: async () => { await lag(); return bound.run(); }, first: async () => { await lag(); return bound.first(); }, all: async () => { await lag(); return bound.all(); } };
    } };
  }
}
const resetTicket = (db, id) => db.prepare('UPDATE card_tickets SET used_at=NULL, used_for=NULL WHERE candidate_id=?').bind(id).run();
const eventsOf = async (db, id, status) => (await db.prepare('SELECT COUNT(*) AS n FROM inbox_changes WHERE candidate_id=? AND status=?').bind(id, status).first()).n;

test('the same approval repeated or overlapping is not a conflict; a different outcome or revision still is', async () => {
  const db = new TestD1();
  try {
    await withApproval(async () => {
      const { id, ticket } = await proposed(db);
      const first = await call(db, 'card_approve', { candidate_id: id, ticket, revision: 0 });
      assert.equal(first.structuredContent.card.status, 'approved');
      // The gap between "status changed" and "ticket marked used" (a crash, a retried request): the repeat is the same decision.
      await resetTicket(db, id);
      const repeat = await call(db, 'card_approve', { candidate_id: id, ticket, revision: 0 });
      assert.equal(repeat.isError, undefined);
      assert.equal(repeat.structuredContent.card.status, 'approved');
      assert.equal(await eventsOf(db, id, 'approved'), 1, 'still exactly one approval event');
      assert.ok((await db.prepare('SELECT used_for FROM card_tickets WHERE candidate_id=?').bind(id).first()).used_for === 'approve');
      // Another revision (edited elsewhere in between) or the opposite decision is still refused.
      await resetTicket(db, id);
      const otherRevision = await call(db, 'card_approve', { candidate_id: id, ticket, revision: 7 });
      assert.equal(otherRevision.structuredContent.error, 'conflict');
      const opposite = await call(db, 'card_reject', { candidate_id: id, ticket });
      assert.equal(opposite.structuredContent.error, 'conflict');
      assert.equal(await statusOf(db, id), 'approved');
    });
  } finally { db.close(); }
});

test('the same rejection repeated is not a conflict, but approving a rejected candidate is', async () => {
  const db = new TestD1();
  try {
    await withApproval(async () => {
      const { id, ticket } = await proposed(db);
      assert.equal((await call(db, 'card_reject', { candidate_id: id, ticket })).structuredContent.card.status, 'rejected');
      await resetTicket(db, id);
      const repeat = await call(db, 'card_reject', { candidate_id: id, ticket });
      assert.equal(repeat.isError, undefined);
      assert.equal(repeat.structuredContent.card.status, 'rejected');
      assert.equal(await eventsOf(db, id, 'rejected'), 1);
      await resetTicket(db, id);
      const approve = await call(db, 'card_approve', { candidate_id: id, ticket, revision: 0 });
      assert.equal(approve.structuredContent.error, 'conflict');
      assert.equal(await statusOf(db, id), 'rejected');
    });
  } finally { db.close(); }
});

test('two approvals of one card that overlap in time both succeed and approve exactly once', async () => {
  await withApproval(async () => {
    for (let round = 0; round < 8; round += 1) {
      const db = new SlowD1();
      try {
        const { id, ticket } = await proposed(db, { ...MEAL, menu_name: `Synthetic ramen ${round}` });
        const args = { candidate_id: id, ticket, revision: 0 };
        const one = call(db, 'card_approve', args);
        await new Promise((resolve) => setTimeout(resolve, round)); // the second request lands at a different point of the first
        const [a, b] = await Promise.all([one, call(db, 'card_approve', args)]);
        assert.equal(a.isError, undefined, `round ${round}: first ${JSON.stringify(a.structuredContent)}`);
        assert.equal(b.isError, undefined, `round ${round}: second ${JSON.stringify(b.structuredContent)}`);
        assert.equal(await statusOf(db, id), 'approved');
        assert.equal(await eventsOf(db, id, 'approved'), 1);
      } finally { db.close(); }
    }
  });
});

test('edits are validated, keep the original proposal, and lock by revision', async () => {
  const db = new TestD1();
  try {
    await withApproval(async () => {
      const { id, ticket } = await proposed(db);
      const bad = await call(db, 'card_edit', { candidate_id: id, ticket, revision: 0, payload: { menu_name: 'X', verdict: 'GREAT' } });
      assert.equal(bad.isError, true);
      const unknownField = await call(db, 'card_edit', { candidate_id: id, ticket, revision: 0, payload: { menu_name: 'X', secret: 'y' } });
      assert.equal(unknownField.isError, true);
      const edited = await call(db, 'card_edit', { candidate_id: id, ticket, revision: 0, payload: { menu_name: 'Synthetic ramen with egg', reorder_intent: 'YES' } });
      assert.equal(edited.structuredContent.card.revision, 1);
      assert.deepEqual(edited.structuredContent.card.payload, { menu_name: 'Synthetic ramen with egg', reorder_intent: 'YES' });
      const row = await db.prepare('SELECT * FROM inbox WHERE id=?').bind(id).first();
      assert.equal(JSON.parse(row.envelope_json).payload.menu_name, 'Synthetic ramen');

      const stale = await call(db, 'card_approve', { candidate_id: id, ticket, revision: 0 });
      assert.equal(stale.structuredContent.error, 'conflict');
      assert.equal(await statusOf(db, id), 'pending');
      const refreshed = await call(db, 'card_refresh', { candidate_id: id, ticket });
      assert.equal(refreshed.structuredContent.card.revision, 1);
      const ok = await call(db, 'card_approve', { candidate_id: id, ticket, revision: 1, app_review: true });
      assert.equal(ok.structuredContent.card.status, 'approved');
      assert.equal(ok.structuredContent.card.needs_app_review, true);
      const changes = (await db.prepare('SELECT change_type, status FROM inbox_changes WHERE candidate_id=? ORDER BY seq').bind(id).all()).results;
      assert.deepEqual(changes.map((c) => c.change_type + ':' + c.status), ['created:pending', 'edited:pending', 'status:approved']);
      // Once approved, no more edits.
      const late = await call(db, 'card_edit', { candidate_id: id, ticket, revision: 1, payload: { menu_name: 'Z' } });
      assert.equal(late.isError, true);
    });
  } finally { db.close(); }
});

test('a duplicate proposal of an approved candidate issues no new ticket', async () => {
  const db = new TestD1();
  try {
    await withApproval(async () => {
      const first = await proposed(db);
      await call(db, 'card_approve', { candidate_id: first.id, ticket: first.ticket, revision: 0 });
      const again = await proposed(db);
      assert.equal(again.id, first.id);
      assert.equal(again.ticket, undefined);
      assert.equal(again.result.structuredContent.card.status, 'approved');
    });
  } finally { db.close(); }
});

test('every cacheable result carries the 2026-07-28 caching hints', async () => {
  const db = new TestD1();
  try {
    const modern = async (method, params = {}) => {
      const response = await handleMcpRequest(new Request(ORIGIN + '/mcp', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'MCP-Protocol-Version': '2026-07-28', 'Mcp-Method': method },
        body: JSON.stringify({ jsonrpc: '2.0', id: 'x', method, params: { ...params, _meta: { 'io.modelcontextprotocol/protocolVersion': '2026-07-28' } } }),
      }), ctx(db));
      return (await response.json()).result;
    };
    for (const [method, params] of [['server/discover'], ['tools/list'], ['resources/list'], ['resources/read', { uri: 'ui://life-hub/card-food.html' }]]) {
      const result = await modern(method, params);
      assert.equal(result.resultType, 'complete', method);
      assert.ok(Number.isInteger(result.ttlMs) && result.ttlMs >= 0, method + ' ttlMs');
      assert.equal(result.cacheScope, 'private', method + ' cacheScope');
    }
  } finally { db.close(); }
});

/* ---------- Stage 2: 켜켜이 card, refs for the picker, last checks the app still needs ---------- */

const REGIONS = { revision: 1, items: [
  { id: '31103', label: '경기 고양시 일산서구', group: '경기' }, { id: '11010', label: '서울 종로구', group: '서울' }] };
async function shareRegions(db) {
  await putDestinationRefs(db, 'demo-owner', 'kyeokyeoi', 'regions', REGIONS.revision, REGIONS.items, '2026-11-02T00:00:00.000Z');
}
async function proposeTo(db, tool, args) {
  const result = await call(db, tool, args);
  return { result, id: result.structuredContent.candidate_id, ticket: result._meta?.['life-hub/card']?.ticket };
}

test('켜켜이 card: the 시군구 list goes only to the card (card_* results), never into the proposal the model sees', async () => {
  const db = new TestD1();
  try {
    await shareRegions(db);
    const { result, id, ticket } = await proposeTo(db, 'propose_region_visit', { place_text: 'Synthetic park', region_hint: '고양시' });
    assert.equal(result.structuredContent.card.label, '방문');
    assert.equal(result.structuredContent.card.approve, 'ok');
    assert.equal(result.structuredContent.card.refs, undefined);
    assert.ok(!JSON.stringify(result).includes('종로구'));
    const refreshed = await call(db, 'card_refresh', { candidate_id: id, ticket });
    assert.deepEqual(refreshed.structuredContent.card.refs, { regions: REGIONS.items });
    // Food has no reference kinds.
    const meal = await proposed(db);
    const foodRefresh = await call(db, 'card_refresh', { candidate_id: meal.id, ticket: meal.ticket });
    assert.equal(foodRefresh.structuredContent.card.refs, undefined);
  } finally { db.close(); }
});

test('a visit approved with an exact 시군구 is saved by 켜켜이 as is; without one the app is asked to check', async () => {
  const db = new TestD1();
  try {
    await shareRegions(db);
    const a = await proposeTo(db, 'propose_region_visit', { place_text: 'Synthetic park', region_hint: '고양시' });
    const edited = await call(db, 'card_edit', { candidate_id: a.id, ticket: a.ticket, revision: 0, payload: { place_text: 'Synthetic park', region_hint: '경기 고양시 일산서구' } });
    assert.equal(edited.structuredContent.card.payload.region_hint, '경기 고양시 일산서구');
    const ok = await call(db, 'card_approve', { candidate_id: a.id, ticket: a.ticket, revision: 1 });
    assert.equal(ok.structuredContent.card.status, 'approved');
    assert.equal(ok.structuredContent.card.needs_app_review, false);

    // The card did not send app_review, but no exact 시군구: forced last check.
    const b = await proposeTo(db, 'propose_region_visit', { place_text: 'Synthetic beach' });
    const forced = await call(db, 'card_approve', { candidate_id: b.id, ticket: b.ticket, revision: 0 });
    assert.equal(forced.structuredContent.card.needs_app_review, true);
    // 「켜켜이에서 정할게요」 sends app_review explicitly.
    const c = await proposeTo(db, 'propose_region_visit', { place_text: 'Synthetic lake', region_hint: '서울 종로구' });
    const later = await call(db, 'card_approve', { candidate_id: c.id, ticket: c.ticket, revision: 0, app_review: true });
    assert.equal(later.structuredContent.card.needs_app_review, true);
  } finally { db.close(); }
});

test('needsAppReview: memories need no place or an exact one; PALATE meals need date, verdict and reorder intent', async () => {
  const { needsAppReview } = await import('../src/mcp/tools.js');
  const refs = { regions: REGIONS.items };
  assert.equal(needsAppReview('kyeokyeoi', 'memory', { title: 't' }, refs), false);
  assert.equal(needsAppReview('kyeokyeoi', 'memory', { title: 't', region_hint: '서울 종로구' }, refs), false);
  assert.equal(needsAppReview('kyeokyeoi', 'memory', { title: 't', region_hint: '종로' }, refs), true);
  assert.equal(needsAppReview('kyeokyeoi', 'memory', { title: 't', place_text: 'Synthetic cafe' }, refs), true);
  assert.equal(needsAppReview('kyeokyeoi', 'visit', { place_text: 'x', region_hint: '서울 종로구' }, undefined), true, 'no shared list yet');
  assert.equal(needsAppReview('food', 'meal', { menu_name: 'm', eaten_at: '2026-11-02', verdict: 'LIKE' }), true);
  assert.equal(needsAppReview('food', 'meal', { menu_name: 'm', eaten_at: '2026-11-02', verdict: 'LIKE', reorder_intent: 'YES' }), false);
  assert.equal(needsAppReview('food', 'wish', { wish_kind: 'try_menu', name: 'n' }), false);

  const db = new TestD1();
  try {
    const { id, ticket } = await proposed(db); // no reorder intent
    const r = await call(db, 'card_approve', { candidate_id: id, ticket, revision: 0 });
    assert.equal(r.structuredContent.card.status, 'approved');
    assert.equal(r.structuredContent.card.needs_app_review, true);
  } finally { db.close(); }
});

test('켜켜이 card edits pass the 켜켜이 contract (dates, emotions) or are refused with no change', async () => {
  const db = new TestD1();
  try {
    const { id, ticket } = await proposeTo(db, 'propose_memory', { title: 'Synthetic concert', place_text: 'Synthetic hall' });
    const good = await call(db, 'card_edit', { candidate_id: id, ticket, revision: 0,
      payload: { title: 'Synthetic concert', place_text: 'Synthetic hall', year: 2026, month: 10, day: 8, emotions: ['설렘', '행복'] } });
    assert.equal(good.structuredContent.card.revision, 1);
    const bad = await rpc(db, 'tools/call', { name: 'card_edit', arguments: { candidate_id: id, ticket, revision: 1, payload: { title: 'x', emotions: ['not-an-emotion'] } } });
    assert.ok(bad.error || bad.result.isError);
    const again = await call(db, 'card_refresh', { candidate_id: id, ticket });
    assert.deepEqual(again.structuredContent.card.payload.emotions, ['설렘', '행복']);
  } finally { db.close(); }
});
