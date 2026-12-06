/**
 * 책장 book entries (docs/P3_LETTERBOOKXD_BOOK_ENTRY.md, stage H1): contract, idempotency, tool exposure, card,
 * opt-in listing and receipts. Synthetic data only.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { TestD1 } from '../scripts/node-test/d1.mjs';
import { toLetterbookxdCandidate } from '../src/adapters/letterbookxd.js';
import { callTool, toolsFor, needsAppReview, sameWorks } from '../src/mcp/tools.js';
import { ADAPTER_ERROR } from '../src/destinations.js';
import { handleInboxRequest } from '../src/inbox/api.js';
import { putDestinationRefs, insertCandidate } from '../src/server/store.js';
import { LETTERBOOKXD_CARD_HTML } from '../src/mcp/cards/letterbookxd.js';

const NOW = Date.parse('2026-12-06T03:00:00Z');
const AT = new Date(NOW).toISOString();
const BOOK = Object.freeze({
  work: { title: '예시 책(가상)', author: '가상 작가', genre: '한국 소설', description: '가상의 도시에서 벌어지는 가상의 이야기.', published_year: 2001 },
  editions: [{ publisher: '가상출판사', volume: '1' }, { publisher: '가상출판사', volume: '2' }],
  series: { title: '가상 시리즈', order: 1 },
  author_info: { name: '가상 작가', birth_death: '1970 —', country: '한국' },
  note: '1, 2권을 함께 등록',
});
const book = (change = {}) => ({ ...structuredClone(BOOK), ...change });
const hub = (payload, extra = {}) => ({
  hub_version: 1, destination: 'letterbookxd', source: 'claude', source_ref: 'claude-mcp:2026-12-06',
  idempotency_key: 'mcp-' + 'c'.repeat(40), created_at: AT, candidate_type: 'book_entry', payload, ...extra,
});
const claude = (db, scopes = ['hub:propose', 'hub:approve']) => ({ db, ownerId: 'demo-owner', now: () => NOW, scopes, source: 'claude', appUrls: {} });
const rejects = (payload, extra) => assert.throws(() => toLetterbookxdCandidate(hub(payload, extra)), (e) => ADAPTER_ERROR.test(e.message), JSON.stringify(payload));

/* ---------- Contract ---------- */

test('book_entry: the smallest and the largest valid entries pass', () => {
  assert.ok(toLetterbookxdCandidate(hub({ work: { title: '가상의 책', author: '가상 작가' }, editions: [{ publisher: '가상출판' }] })));
  assert.ok(toLetterbookxdCandidate(hub(book())));
  const max = {
    work: { title: 'ㄱ'.repeat(200), author: 'ㄴ'.repeat(100), genre: 'ㄷ'.repeat(40), description: 'ㄹ'.repeat(399) + '\n', published_year: 2100 },
    editions: Array.from({ length: 30 }, (_, i) => ({ publisher: 'ㅁ'.repeat(100), volume: String(i + 1).padStart(20, 'ㅂ') })),
    series: { title: 'ㅅ'.repeat(200), description: 'ㅇ'.repeat(400), genre: 'ㅈ'.repeat(40), order: 200 },
    author_info: { name: 'ㄴ'.repeat(100), birth_death: 'ㅊ'.repeat(40), country: 'ㅋ'.repeat(40), bio: 'ㅌ'.repeat(400) },
    note: 'ㅍ'.repeat(500),
  };
  assert.ok(toLetterbookxdCandidate(hub(max)));
});

test('book_entry: lengths, ranges and required fields are enforced', () => {
  const w = BOOK.work;
  for (const payload of [
    {},
    { editions: BOOK.editions },
    { work: w },
    book({ editions: [] }),
    book({ editions: Array.from({ length: 31 }, (_, i) => ({ publisher: '가상출판', volume: String(i + 1) })) }),
    book({ work: { author: '가상 작가' } }),
    book({ work: { title: '가상의 책' } }),
    book({ work: { ...w, title: 'ㄱ'.repeat(201) } }),
    book({ work: { ...w, author: 'ㄴ'.repeat(101) } }),
    book({ work: { ...w, genre: 'ㄷ'.repeat(41) } }),
    book({ work: { ...w, description: 'ㄹ'.repeat(401) } }),
    book({ work: { ...w, published_year: 0 } }),
    book({ work: { ...w, published_year: 2101 } }),
    book({ work: { ...w, published_year: 2001.5 } }),
    book({ work: { ...w, published_year: '2001' } }),
    book({ work: { ...w, title: '   ' } }),
    book({ editions: [{ volume: '1' }] }),
    book({ editions: [{ publisher: 'ㅁ'.repeat(101) }] }),
    book({ editions: [{ publisher: '가상출판', volume: 'ㅂ'.repeat(21) }] }),
    book({ editions: [{ publisher: '가상출판', volume: 1 }] }),
    book({ editions: [{ publisher: '가상출판', volume: '-' }] }),
    book({ editions: [{ publisher: '---' }] }),
    book({ series: { order: 1 } }),
    book({ series: {} }),
    book({ series: { title: '가상 시리즈', order: 0 } }),
    book({ series: { title: '가상 시리즈', order: 201 } }),
    book({ series: { title: '가상 시리즈', description: 'ㅇ'.repeat(401) } }),
    book({ series: { title: '가상 시리즈', genre: 'ㅈ'.repeat(41) } }),
    book({ author_info: {} }),
    book({ author_info: { name: '가상 작가' } }),
    book({ author_info: { birth_death: '1970 — ' } }),
    book({ author_info: { name: '가상 작가', bio: 'ㅌ'.repeat(401) } }),
    book({ note: 'ㅍ'.repeat(501) }),
    book({ note: '' }),
  ]) rejects(payload);
});

test('book_entry: fields the assistant never fills are refused at every level', () => {
  const forbidden = ['id', 'isbn', 'ISBN', 'cover', 'image', 'photo', 'pages', 'page_count', 'excerpt', 'original_excerpt',
    'ai_translation', 'lists', 'representative_work'];
  for (const key of forbidden) {
    rejects(book({ [key]: 'x' }));
    rejects(book({ work: { ...BOOK.work, [key]: 'x' } }));
    rejects(book({ editions: [{ publisher: '가상출판사', [key]: 'x' }] }));
    rejects(book({ series: { ...BOOK.series, [key]: 'x' } }));
    rejects(book({ author_info: { ...BOOK.author_info, [key]: 'x' } }));
  }
});

test('book_entry: no addresses, no line breaks in one-line fields, no contradicting combinations', () => {
  for (const url of ['https://example.invalid/cover.jpg', 'http://example.invalid', 'WWW.example.invalid'])
    for (const payload of [
      book({ work: { ...BOOK.work, description: '소개 ' + url } }), book({ work: { ...BOOK.work, title: url } }),
      book({ author_info: { ...BOOK.author_info, bio: url } }), book({ series: { title: '가상 시리즈', description: url } }),
      book({ note: url }), book({ editions: [{ publisher: url }] }),
    ]) rejects(payload);
  rejects(book({ work: { ...BOOK.work, title: '가상\n책' } }));
  rejects(book({ editions: [{ publisher: '가상\t출판' }] }));
  assert.ok(toLetterbookxdCandidate(hub(book({ work: { ...BOOK.work, description: '첫 줄\n둘째 줄' } }))), 'descriptions may have lines');
  rejects(book({ work: { ...BOOK.work, description: '첫 줄\r\n둘째 줄' } }));
  // The same edition twice (after normalisation), and a publisher with and without volumes.
  rejects(book({ editions: [{ publisher: '가상출판사', volume: '1' }, { publisher: '가상 출판사', volume: '1' }] }));
  rejects(book({ editions: [{ publisher: '가상출판사' }, { publisher: '가상출판사' }] }));
  rejects(book({ editions: [{ publisher: '가상출판사' }, { publisher: '가상출판사', volume: '1' }] }));
  assert.ok(toLetterbookxdCandidate(hub(book({ editions: [{ publisher: '가상출판사' }, { publisher: '다른출판사', volume: '상' }, { publisher: '다른출판사', volume: '하' }] }))));
  // author_info is about the work's author: the same name after normalisation, or nothing.
  assert.ok(toLetterbookxdCandidate(hub(book({ author_info: { ...BOOK.author_info, name: '가상작가' } }))));
  rejects(book({ author_info: { ...BOOK.author_info, name: '다른 작가' } }));
});

test('book_entry: Claude only, and reading_record and unknown types behave as before', () => {
  for (const source of ['chatgpt', 'codex', 'manual']) rejects(book(), { source });
  assert.throws(() => toLetterbookxdCandidate(hub(book(), { candidate_type: 'wish' })), /Unsupported letterbookxd candidate type/);
  assert.ok(toLetterbookxdCandidate(hub({ title: '가상의 책', state: 'completed' }, { candidate_type: 'reading_record', source: 'codex' })));
  rejects({ title: '가상의 책', state: 'completed' }); // a reading record's fields are not a book entry
  assert.throws(() => toLetterbookxdCandidate(hub(book(), { candidate_type: 'reading_record' })), (e) => ADAPTER_ERROR.test(e.message));
});

/* ---------- Tool exposure ---------- */

test('propose_book_entry is offered to Claude only, with the 책장 card', async () => {
  const names = (source) => toolsFor({ source, scopes: ['hub:propose'] }).map((t) => t.name);
  assert.ok(names('claude').includes('propose_book_entry'));
  const tool = toolsFor({ source: 'claude', scopes: ['hub:propose'] }).find((t) => t.name === 'propose_book_entry');
  assert.equal(tool._meta.ui.resourceUri, 'ui://life-hub/card-letterbookxd.html');
  for (const phrase of [/only when the user asks to register/, /Never for wishlists, recommendations/, /web search/, /leave it out/,
    /Never include IDs, ISBNs, cover or photo URLs, page counts, excerpts/, /propose_reading_record next/, /merges duplicates/, /PENDING/])
    assert.match(tool.description, phrase);
  const db = new TestD1();
  try {
    for (const source of ['codex', 'chatgpt']) {
      assert.ok(!names(source).includes('propose_book_entry'), `${source} does not see it`);
      assert.equal(await callTool('propose_book_entry', book(), { ...claude(db, ['hub:propose']), source }), null, `${source} cannot call it`);
    }
    assert.equal((await db.prepare('SELECT COUNT(*) AS n FROM inbox').bind().first()).n, 0);
    const old = await callTool('propose_book_entry', book(), claude(db, ['food:propose']));
    assert.equal(old.isError, true, 'a connection without hub:propose is asked to reconnect');
    for (const bad of [{ ...book(), work: '예시 책' }, { ...book(), work: { ...BOOK.work, isbn: '9780000000000' } }, { ...book(), editions: [{ publisher: 1 }] }]) {
      const r = await callTool('propose_book_entry', bad, claude(db));
      assert.equal(r.isError, true, JSON.stringify(bad));
    }
  } finally { db.close(); }
});

/* ---------- Idempotency ---------- */

test('the same book proposed again returns the proposal already there, whatever its description says', async () => {
  const db = new TestD1();
  try {
    const first = await callTool('propose_book_entry', book(), claude(db));
    assert.equal(first.isError, undefined, JSON.stringify(first));
    assert.equal(first.structuredContent.duplicate, false);
    const id = first.structuredContent.candidate_id;
    const row = await db.prepare('SELECT destination, envelope_json FROM inbox').bind().first();
    assert.equal(row.destination, 'letterbookxd');
    assert.equal(JSON.parse(row.envelope_json).candidate_type, 'book_entry');
    assert.deepEqual(JSON.parse(row.envelope_json).payload, book());

    for (const again of [
      book({ work: { ...BOOK.work, description: '다른 소개.' }, note: '다른 메모' }),
      book({ work: { ...BOOK.work, title: '예시책 (가상)', author: '가상작가' }, series: undefined, author_info: undefined }),
      book({ work: { ...BOOK.work, title: '예시 책（가상）' } }), // full-width brackets (NFKC)
      book({ editions: [...BOOK.editions].reverse() }),
    ]) {
      const r = await callTool('propose_book_entry', JSON.parse(JSON.stringify(again)), claude(db));
      assert.equal(r.isError, undefined, JSON.stringify(r));
      assert.equal(r.structuredContent.candidate_id, id);
      assert.equal(r.structuredContent.duplicate, true);
      assert.match(r.content[0].text, /already waiting for review/);
      assert.doesNotMatch(r.content[0].text, /saved for review/);
    }
    const more = await callTool('propose_book_entry', book({ editions: [...BOOK.editions, { publisher: '가상출판사', volume: '3' }] }), claude(db));
    assert.notEqual(more.structuredContent.candidate_id, id, 'another edition is another proposal');
    assert.equal((await db.prepare('SELECT COUNT(*) AS n FROM inbox').bind().first()).n, 2);

    // Decided proposals say what happened, issue no ticket, and are not proposed anew.
    await db.prepare("UPDATE inbox SET status='rejected', reviewed_at=? WHERE id=?").bind(AT, id).run();
    const rejected = await callTool('propose_book_entry', book(), claude(db));
    assert.equal(rejected.structuredContent.status, 'rejected');
    assert.match(rejected.content[0].text, /rejected this proposal. Do not propose it again/);
    assert.equal(rejected._meta, undefined);
    await db.prepare("UPDATE inbox SET status='confirmed' WHERE id=?").bind(id).run();
    const confirmed = await callTool('propose_book_entry', book(), claude(db));
    assert.match(confirmed.content[0].text, /already added this book/);
    assert.equal(confirmed._meta, undefined);
  } finally { db.close(); }
});

/* ---------- Card ---------- */

const WORK_ID = '00000000-0000-4000-8000-000000000001';
const REFS = {
  works: [{ id: WORK_ID, label: '예시 책(가상)', group: '가상 작가' }],
  editions: [{ id: 'e1', label: '가상출판사', group: WORK_ID + '/1' }],
};

test('sameWorks and needsAppReview: only a book 책장 may already have is forced to a check in the app', () => {
  assert.equal(sameWorks(BOOK.work, REFS).length, 1);
  assert.equal(sameWorks({ title: '예시책(가상)', author: '가상작가' }, REFS).length, 1);
  assert.equal(sameWorks({ title: '예시 책(가상)', author: '다른 작가' }, REFS).length, 0);
  assert.equal(sameWorks({ title: '예시', author: '가상 작가' }, REFS).length, 0, 'no guessing from a part of a title');
  assert.equal(needsAppReview('letterbookxd', 'book_entry', book(), REFS), true);
  assert.equal(needsAppReview('letterbookxd', 'book_entry', book({ work: { title: '새 가상 책', author: '가상 작가' } }), REFS), false);
  assert.equal(needsAppReview('letterbookxd', 'book_entry', book(), undefined), false, 'without refs 책장 decides itself');
});

test('the book card: ticket only in _meta, refs only in card results, edits validated, approval is not a record', async () => {
  const db = new TestD1();
  try {
    const r = await callTool('propose_book_entry', book(), claude(db));
    const card = r.structuredContent.card;
    assert.equal(card.label, '책 등록');
    assert.equal(card.type, 'book_entry');
    assert.equal(card.refs, undefined);
    assert.doesNotMatch(JSON.stringify(r.content) + JSON.stringify(r.structuredContent), /ticket/);
    const ticket = r._meta['life-hub/card'].ticket;
    const id = r.structuredContent.candidate_id;

    // Without hub:approve the model's connection has no card tools and gets no ticket.
    const plain = claude(db, ['hub:propose']);
    assert.ok(!toolsFor(plain).some((t) => t.name.startsWith('card_')));
    assert.equal(await callTool('card_approve', { candidate_id: id, ticket, revision: 0 }, plain), null);
    const noTicket = await callTool('propose_book_entry', book({ work: { title: '다른 가상 책', author: '가상 작가' } }), plain);
    assert.equal(noTicket._meta, undefined);

    await putDestinationRefs(db, 'demo-owner', 'letterbookxd', 'works', 1, REFS.works, AT);
    await putDestinationRefs(db, 'demo-owner', 'letterbookxd', 'editions', 1, REFS.editions, AT);
    assert.deepEqual((await callTool('card_refresh', { candidate_id: id, ticket }, claude(db))).structuredContent.card.refs, REFS);

    // An edit must pass the contract; a bad one changes nothing.
    for (const bad of [{ ...book(), isbn: '9780000000000' }, { ...book(), editions: [] }, { ...book(), work: { ...BOOK.work, description: 'https://example.invalid' } }]) {
      const e = await callTool('card_edit', { candidate_id: id, ticket, revision: 0, payload: bad }, claude(db));
      assert.equal(e.isError, true, JSON.stringify(bad));
    }
    assert.equal((await callTool('card_refresh', { candidate_id: id, ticket }, claude(db))).structuredContent.card.revision, 0);
    // A book entry's edit may be larger than other cards' (30 editions); it is still bounded.
    // Quotes and backslashes double in JSON, so a valid entry can pass the 8,192 characters other cards allow.
    const q = (n) => '"\\'.repeat(n);
    const big = book({ work: { ...BOOK.work, description: q(200) }, series: { title: '가상 시리즈', description: q(200) }, note: '"'.repeat(500),
      editions: Array.from({ length: 30 }, (_, i) => ({ publisher: 'a"\\'.repeat(33), volume: String(i + 1) })) });
    assert.ok(JSON.stringify(big).length > 8192 && JSON.stringify(big).length <= 16384, String(JSON.stringify(big).length));
    const edited = await callTool('card_edit', { candidate_id: id, ticket, revision: 0, payload: big }, claude(db));
    assert.equal(edited.isError, undefined, JSON.stringify(edited));
    assert.equal(edited.structuredContent.card.payload.editions.length, 30);
    const tooBig = await callTool('card_edit', { candidate_id: id, ticket, revision: 1, payload: { ...big, note: '"'.repeat(8000) } }, claude(db));
    assert.equal(tooBig.isError, true);
    assert.match(tooBig.content[0].text, /small object/);
    const back = await callTool('card_edit', { candidate_id: id, ticket, revision: 1, payload: book() }, claude(db));
    assert.equal(back.structuredContent.card.revision, 2);

    // Approved with the work already in 책장: the app must check, whatever the card sent; nothing is saved yet.
    const approved = await callTool('card_approve', { candidate_id: id, ticket, revision: 2 }, claude(db));
    assert.equal(approved.structuredContent.card.status, 'approved');
    assert.equal(approved.structuredContent.card.needs_app_review, true);
    assert.match(approved.content[0].text, /it is not saved yet/);

    const fresh = await callTool('propose_book_entry', book({ work: { title: '새 가상 책', author: '가상 작가' }, author_info: undefined }), claude(db));
    const a2 = await callTool('card_approve', { candidate_id: fresh.structuredContent.candidate_id, ticket: fresh._meta['life-hub/card'].ticket, revision: 0 }, claude(db));
    assert.equal(a2.structuredContent.card.needs_app_review, false, 'a new book: 책장 decides from its own lookup');
  } finally { db.close(); }
});

/** The card body as the iframe runs it (compacted), with a minimal stand-in for the shared helpers. */
function cardBody() {
  const script = /<script>([\s\S]*?)<\/script>/.exec(LETTERBOOKXD_CARD_HTML)[1];
  const sandbox = { window: {} };
  vm.runInNewContext(script, sandbox);
  const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const h = {
    esc, date: (d) => d ?? '', note: (t) => (t ? `<p class="note">${esc(t)}</p>` : ''),
    facts: (rows) => rows.filter((r) => r[1]).map((r) => `<dt>${esc(r[0])}</dt><dd>${esc(r[1])}</dd>`).join(''),
    input: (name, label, value) => `<input name="${name}" value="${esc(value)}">`, chips: () => '',
  };
  return { B: sandbox.window.LH_BODY, h };
}

test('the book card renders text as text, warns about books 책장 has, and builds a valid edit', () => {
  const { B, h } = cardBody();
  const c = (payload, refs) => ({ type: 'book_entry', status: 'pending', payload, ...(refs ? { refs } : {}) });
  const html = B.view(c(book({ work: { ...BOOK.work, description: '<script>alert(1)</script>' } })), h);
  assert.doesNotMatch(html, /<script>/);
  assert.match(html, /&lt;script&gt;/);
  assert.match(html, /가상출판사 1권, 가상출판사 2권/);
  assert.match(html, /국립중앙도서관/);
  assert.doesNotMatch(html, /같은 책이 책장에 있어요/);
  assert.match(B.view(c(book(), REFS), h), /같은 책이 책장에 있어요 · 같은 판본 1개/);
  assert.equal(B.preApprove(c(book()), h), null, 'a new book approves directly');
  assert.match(B.preApprove(c(book(), REFS), h).message, /이미 책장에 같은 책이 있을 수 있어요/);
  // The reading card is unchanged.
  assert.match(B.view({ type: 'reading_record', status: 'pending', payload: { title: '가상의 책', state: 'completed' } }, h), /카탈로그에 없어요/);

  // The edit form (existing editions + one empty row) read back into a payload the adapter accepts.
  const form = B.edit(c(book()), h);
  const values = Object.fromEntries([...form.matchAll(/name="([^"]+)" value="([^"]*)"/g)].map((m) => [m[1], m[2].replace(/&#39;/g, "'").replace(/&quot;/g, '"').replace(/&amp;/g, '&')]));
  assert.deepEqual(Object.keys(values).filter((k) => /^[pv][0-9]+$/.test(k)).sort(), ['p0', 'p1', 'p2', 'v0', 'v1', 'v2']);
  const plain = (v) => (typeof v === 'string' ? v : JSON.parse(JSON.stringify(v))); // out of the card's realm
  const same = plain(B.read(values, c(book())));
  assert.deepEqual(same, book());
  const changed = plain(B.read({ ...values, p0: '', v0: '', p2: '다른출판사', bd: '', co: '', bi: '', st: '', so: '' }, c(book())));
  assert.deepEqual(changed.editions, [{ publisher: '가상출판사', volume: '2' }, { publisher: '다른출판사' }]);
  assert.equal(changed.series, undefined);
  assert.equal(changed.author_info, undefined);
  assert.ok(toLetterbookxdCandidate(hub(changed)));
  assert.match(B.read({ ...values, p0: '', v0: '', p1: '', v1: '', p2: '' }, c(book())), /출판사를 하나 이상/);
  assert.match(B.read({ ...values, p2: '', v2: '3' }, c(book())), /권에는 출판사도/);
  assert.match(B.read({ ...values, so: '0' }, c(book())), /시리즈 순서/);
});

/* ---------- Inbox: opt-in listing and receipts ---------- */

async function inbox(db, method, path, body) {
  const response = await handleInboxRequest(new Request('https://hub.example/letterbookxd/v1' + path, {
    method, headers: body === undefined ? {} : { 'Content-Type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body),
  }), { db, ownerId: 'demo-owner', now: () => NOW, destination: 'letterbookxd', prefix: '/letterbookxd/v1' });
  return { status: response.status, body: await response.json() };
}

test('a 책장 that does not ask for book entries never receives one; one that asks gets them and confirms them', async () => {
  const db = new TestD1();
  try {
    const reading = await insertCandidate(db, 'demo-owner', hub({ title: '가상의 책', state: 'completed' },
      { candidate_type: 'reading_record', idempotency_key: 'mcp-' + 'd'.repeat(40) }), AT);
    const entry = await insertCandidate(db, 'demo-owner', hub(book()), AT);
    const ids = (r) => r.body.candidates.map((c) => c.hub_id).sort();

    for (const query of ['', '?status=open', '?status=all&limit=100'])
      assert.deepEqual(ids(await inbox(db, 'GET', '/candidates' + query)), [reading.id], `default ${query} hides book entries`);
    assert.deepEqual(ids(await inbox(db, 'GET', '/candidates?types=reading_record,book_entry')), [reading.id, entry.id].sort());
    const only = await inbox(db, 'GET', '/candidates?status=open&types=book_entry');
    assert.deepEqual(ids(only), [entry.id]);
    assert.equal(only.body.candidates[0].candidate.candidate_type, 'book_entry');
    assert.deepEqual(only.body.candidates[0].candidate.payload, book());
    for (const bad of ['', 'memo', 'book_entry,book_entry', 'reading_record,', 'BOOK_ENTRY'])
      assert.equal((await inbox(db, 'GET', '/candidates?types=' + bad)).status, 400, bad);

    const key = 'claude:' + 'mcp-' + 'c'.repeat(40);
    assert.equal((await inbox(db, 'POST', '/receipts', { key, entity_type: 'book_entry', entity_id: 'w-synthetic-01' })).body.candidate.status, 'confirmed');
    assert.equal((await inbox(db, 'POST', '/receipts', { key: 'claude:' + 'mcp-' + 'd'.repeat(40), entity_type: 'memo', entity_id: 'x' })).status, 400);
  } finally { db.close(); }
});

/* ---------- Stage H2: refs as long as a book entry ---------- */

test('책장 work titles and authors may be as long as a book entry; other lists keep their limits', async () => {
  const db = new TestD1();
  try {
    const put = (kind, items, revision = 1) => inbox(db, 'PUT', '/refs/' + kind, { revision, items });
    assert.equal((await put('works', [{ id: 'w1', label: 'ㄱ'.repeat(200), group: 'ㄴ'.repeat(100) }])).status, 200);
    assert.equal((await put('works', [{ id: 'w1', label: 'ㄱ'.repeat(201) }], 2)).status, 400);
    assert.equal((await put('works', [{ id: 'w1', label: '가상의 책', group: 'ㄴ'.repeat(101) }], 3)).status, 400);
    assert.equal((await put('editions', [{ id: 'e1', label: 'ㅁ'.repeat(81), group: 'w1/1' }])).status, 400, 'editions keep 80');
    assert.equal((await put('editions', [{ id: 'e1', label: 'ㅁ'.repeat(80), group: 'w1/1' }])).status, 200);
    const other = await handleInboxRequest(new Request('https://hub.example/kyeokyeoi/v1/refs/regions', {
      method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ revision: 1, items: [{ id: 'r1', label: 'ㄱ'.repeat(81) }] }),
    }), { db, ownerId: 'demo-owner', now: () => NOW, destination: 'kyeokyeoi', prefix: '/kyeokyeoi/v1' });
    assert.equal(other.status, 400, 'other destinations keep 80');
  } finally { db.close(); }
});
