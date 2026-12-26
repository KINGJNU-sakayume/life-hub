/**
 * propose_batch and its card: many proposals of one conversation, each an ordinary candidate with its own ticket; approving,
 * rejecting, taking out, and failures of only some of them. Synthetic data only.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { TestD1 } from '../scripts/node-test/d1.mjs';
import { cardPage } from '../scripts/node-test/card.mjs';
import { callTool, toolsFor } from '../src/mcp/tools.js';
import { BATCH_CARD_HTML, BATCH_CARD_URI } from '../src/mcp/cards/batch.js';
import { handleInboxRequest } from '../src/inbox/api.js';
import { putDestinationRefs } from '../src/server/store.js';

const NOW = Date.parse('2026-12-20T03:00:00Z');
const ctx = (db, extra = {}) => ({ db, ownerId: 'demo-owner', now: () => NOW, scopes: ['hub:propose', 'hub:approve'], source: 'claude', appUrls: { letterbookxd: 'https://books.example/', animan: 'https://anime.example/' }, ...extra });
const volumes = (n, from = 1) => Array.from({ length: n }, (_, i) => ({ title: '가상의 긴 소설', author: '가상 작가', volume: from + i, state: 'completed', date: '2026-12-19' }));
const MIXED = {
  reading_records: volumes(2),
  book_entries: [{ work: { title: '가상의 새 책', author: '다른 작가' }, editions: [{ publisher: '가상출판' }] }],
  media_progress: [{ title: '가상 애니', kind: 'episode', up_to: 12 }],
};
const statuses = async (db) => Object.values((await db.prepare('SELECT status,COUNT(*) AS n FROM inbox GROUP BY status ORDER BY status').bind().all()).results).map((r) => [r.status, r.n]);
async function withDb(fn) {
  const db = new TestD1();
  try {
    await putDestinationRefs(db, 'demo-owner', 'letterbookxd', 'works', 1, [{ id: 'w1', label: '가상의 긴 소설', group: '가상 작가' }], new Date(NOW).toISOString());
    await putDestinationRefs(db, 'demo-owner', 'letterbookxd', 'editions', 1, Array.from({ length: 20 }, (_, i) => ({ id: 'e' + i, label: '가상출판', group: 'w1/' + (i + 1) })), new Date(NOW).toISOString());
    await putDestinationRefs(db, 'demo-owner', 'animan', 'series', 1, [{ id: 's1', label: '가상 애니' }], new Date(NOW).toISOString());
    await fn(db);
  } finally { db.close(); }
}
/** The card opened on a proposal result, with the real card tools behind it. `intercept` may answer instead of the Hub. */
async function open(db, args, { intercept, context = ctx(db) } = {}) {
  const result = await callTool('propose_batch', args, context);
  const page = await cardPage(BATCH_CARD_HTML, async (name, a) => await intercept?.(name, a) ?? callTool(name, a, context));
  await page.result(result);
  return { page, result };
}
const rows = (page) => page.html().match(/<li class="it.*?<\/li>/g);

test('propose_batch is for Claude only, and points at the batch card', async () => {
  await withDb(async (db) => {
    const tool = toolsFor(ctx(db)).find((t) => t.name === 'propose_batch');
    assert.equal(tool._meta.ui.resourceUri, BATCH_CARD_URI);
    for (const source of ['chatgpt', 'codex']) {
      assert.ok(!toolsFor(ctx(db, { source })).some((t) => /batch/.test(t.name)), source);
      assert.equal(await callTool('propose_batch', MIXED, ctx(db, { source })), null);
      assert.equal(await callTool('card_batch_refresh', { items: [] }, ctx(db, { source })), null);
    }
    assert.equal(await callTool('card_batch_refresh', { items: [] }, ctx(db, { scopes: ['hub:propose'] })), null, 'no card tools without hub:approve');
  });
});

test('every item becomes the same candidate its own tool would make; tickets reach the card only', async () => {
  await withDb(async (db) => {
    const single = await callTool('propose_reading_record', volumes(1)[0], ctx(db));
    const r = await callTool('propose_batch', MIXED, ctx(db));
    const { items } = r.structuredContent.batch;
    assert.deepEqual(items.map((i) => [i.list, i.index, i.status, i.duplicate]), [
      ['reading_records', 0, 'pending', true], ['reading_records', 1, 'pending', false], ['book_entries', 0, 'pending', false], ['media_progress', 0, 'pending', false]]);
    assert.equal(items[0].candidate_id, single.structuredContent.candidate_id, 'the same idempotency key');
    assert.deepEqual(items.map((i) => i.card.type), ['reading_record', 'reading_record', 'book_entry', 'media_progress']);
    const { tickets } = r._meta['life-hub/card'];
    assert.deepEqual(Object.keys(tickets).sort(), items.map((i) => i.candidate_id).sort());
    const seen = JSON.stringify([r.content, r.structuredContent]);
    for (const t of Object.values(tickets)) { assert.match(t, /^[A-Za-z0-9_-]{43}$/); assert.ok(!seen.includes(t)); }
    assert.doesNotMatch(r.content[0].text, /saved for review|has been saved/);

    const again = await callTool('propose_batch', MIXED, ctx(db));
    assert.deepEqual(again.structuredContent.batch.items.map((i) => i.candidate_id), items.map((i) => i.candidate_id));
    assert.ok(again.structuredContent.batch.items.every((i) => i.duplicate));
    assert.deepEqual(await statuses(db), [['pending', 4]]);

    const plain = await callTool('propose_batch', MIXED, ctx(db, { scopes: ['hub:propose'] }));
    assert.equal(plain._meta, undefined, 'no ticket without hub:approve');
    assert.equal(plain.structuredContent.batch.items[0].card.approve, 'scope');
  });
});

test('an item that is refused does not stop the others, and says which one and why', async () => {
  await withDb(async (db) => {
    const [good] = volumes(1);
    const r = await callTool('propose_batch', { reading_records: [good, { ...good, volume: 2, date: '어제' }, { ...good, volume: 3, extra: 1 }, good], media_progress: [{ title: '가상 애니', kind: 'episode' }] }, ctx(db));
    const { items } = r.structuredContent.batch;
    assert.deepEqual(items.map((i) => Boolean(i.error)), [false, true, true, true, true]);
    assert.equal(items[1].title, good.title);
    assert.match(items[3].reason, /두 번/);
    assert.match(r.content[0].text, /reading_records\[1\].*reading_records\[2\].*media_progress\[0\]/s);
    assert.deepEqual(await statuses(db), [['pending', 1]]);
    for (const bad of [{}, { reading_records: [] }, { reading_records: good }, { meals: [good] }, { reading_records: volumes(21) }, { reading_records: volumes(11), media_progress: Array(10).fill(MIXED.media_progress[0]) }, []])
      assert.equal((await callTool('propose_batch', bad, ctx(db))).isError, true, JSON.stringify(bad).slice(0, 60));
    assert.deepEqual(await statuses(db), [['pending', 1]]);
  });
});

test('twenty proposals and the card refresh stay far below 50 D1 queries', async () => {
  await withDb(async (db) => {
    let queries = 0;
    // A statement run alone is one query; a batch is one query.
    const counted = { prepare: (sql) => ({ bind: (...a) => { const s = db.prepare(sql).bind(...a); return { run: () => s.run(), first: () => { queries++; return s.first(); }, all: () => { queries++; return s.all(); } }; } }),
      batch: (list) => { queries++; return db.batch(list); } };
    const r = await callTool('propose_batch', { reading_records: volumes(20) }, ctx(counted));
    assert.equal(r.structuredContent.batch.items.filter((i) => i.status === 'pending').length, 20);
    assert.ok(queries <= 5, `propose: ${queries}`);
    queries = 0;
    const items = Object.entries(r._meta['life-hub/card'].tickets).map(([candidate_id, ticket]) => ({ candidate_id, ticket }));
    const now = await callTool('card_batch_refresh', { items }, ctx(counted));
    assert.equal(now.structuredContent.items.filter((i) => i.card).length, 20);
    assert.equal(now.structuredContent.refs.letterbookxd.works.length, 1);
    assert.ok(queries <= 5, `refresh: ${queries}`);
  });
});

test('card_batch_refresh answers only for the ticket of exactly that candidate', async () => {
  await withDb(async (db) => {
    const r = await callTool('propose_batch', { reading_records: volumes(2) }, ctx(db));
    const [[a, ta], [b]] = Object.entries(r._meta['life-hub/card'].tickets);
    const ask = async (items, context = ctx(db)) => (await callTool('card_batch_refresh', { items }, context)).structuredContent?.items.map((i) => i.error ?? i.card.status);
    assert.deepEqual(await ask([{ candidate_id: a, ticket: ta }, { candidate_id: b, ticket: ta }, { candidate_id: b, ticket: 'x' }]), ['pending', 'expired', 'expired']);
    assert.deepEqual(await ask([{ candidate_id: a, ticket: ta }], ctx(db, { ownerId: 'someone-else' })), ['expired']);
    assert.deepEqual(await ask([{ candidate_id: a, ticket: ta }], ctx(db, { now: () => NOW + 8 * 86400_000 })), ['expired']);
    for (const items of [undefined, [], [{ candidate_id: a }], [{ candidate_id: 'x', ticket: ta }]])
      assert.equal((await callTool('card_batch_refresh', { items }, ctx(db))).isError, true);
  });
});

test('approve all: one call per entry, and the apps then find ordinary approved candidates', async () => {
  await withDb(async (db) => {
    const { page } = await open(db, MIXED);
    assert.deepEqual(page.calls.map((c) => c.name), ['card_batch_refresh']);
    assert.match(page.html(), /책장 3건 · AniMan 1건/);
    assert.match(page.html(), />4건 승인</);
    await page.press('approve');
    assert.deepEqual(page.calls.slice(1).map((c) => c.name), Array(4).fill('card_approve'));
    assert.deepEqual(await statuses(db), [['approved', 4]]);
    assert.match(page.html(), /4건 승인\. 승인한 기록은 다음에 앱을 열면 저장을 시도해요/);
    assert.doesNotMatch(page.html(), /저장했어요|저장됨|data-act="(approve|ask|fix|out)"/);
    const response = await handleInboxRequest(new Request('https://hub.example/letterbookxd/v1/candidates?status=approved&types=reading_record,book_entry'), { db, ownerId: 'demo-owner', now: () => NOW, destination: 'letterbookxd', prefix: '/letterbookxd/v1' });
    assert.equal((await response.json()).candidates.length, 3);
    await page.press('open', 'animan');
    assert.deepEqual(page.links, ['https://anime.example/']);
  });
});

test('taking some out: they are rejected with the approval, as the button says', async () => {
  await withDb(async (db) => {
    const { page } = await open(db, { reading_records: volumes(3) });
    await page.press('out', 1);
    assert.match(rows(page)[1], /뺐어요.*data-act="back"/);
    assert.equal(page.calls.length, 1, 'nothing is sent yet');
    assert.match(page.html(), />2건 승인 · 1건 거절</);
    await page.press('back', 1);
    assert.match(page.html(), />3건 승인</);
    await page.press('out', 0);
    await page.press('approve');
    assert.deepEqual(await statuses(db), [['approved', 2], ['rejected', 1]]);
    assert.match(rows(page)[0], /거절됨/);
  });
});

test('everything taken out leaves only rejecting; rejecting asks once more', async () => {
  await withDb(async (db) => {
    const { page } = await open(db, { reading_records: volumes(2) });
    await page.press('out', 0); await page.press('out', 1);
    assert.doesNotMatch(page.html(), /data-act="approve"/);
    assert.match(page.html(), /모두 뺐어요.*전체 거절/);
    await page.press('ask');
    assert.match(page.html(), /2건을 모두 거절할까요/);
    await page.press('cancel');
    assert.equal(page.calls.length, 1);
    await page.press('ask'); await page.press('reject');
    assert.deepEqual(await statuses(db), [['rejected', 2]]);
    assert.match(page.html(), /2건 거절/);
  });
});

test('a partial failure: the rest goes through, the failed ones say so and only they are sent again', async () => {
  await withDb(async (db) => {
    let broken = true;
    const ids = [];
    const { page, result } = await open(db, { reading_records: volumes(4) }, { intercept: async (name, args) => {
      if (name !== 'card_approve' || !broken) return undefined;
      if (args.candidate_id === ids[1]) throw new Error('network');
      if (args.candidate_id === ids[2]) return { isError: true, content: [{ type: 'text', text: 'x' }], structuredContent: {} };
      return undefined;
    } });
    ids.push(...result.structuredContent.batch.items.map((i) => i.candidate_id));
    await page.press('approve');
    assert.deepEqual(await statuses(db), [['approved', 2], ['pending', 2]]);
    assert.match(page.html(), /2건 실패/);
    assert.match(rows(page)[0], /승인됨/); assert.doesNotMatch(rows(page)[0], /data-act/);
    assert.match(rows(page)[1], /실패.*연결을 확인.*data-act="fix".*data-act="out"/);
    assert.match(rows(page)[2], /실패.*다시 시도/);
    assert.match(page.html(), />남은 2건 다시 승인</);
    broken = false;
    const before = page.calls.length;
    await page.press('approve');
    assert.deepEqual(page.calls.slice(before).map((c) => c.args.candidate_id), [ids[1], ids[2]]);
    assert.deepEqual(await statuses(db), [['approved', 4]]);
  });
});

test('a 409: the entry is loaded again; what changed is shown and never approved by itself', async () => {
  await withDb(async (db) => {
    const { page, result } = await open(db, { reading_records: volumes(3) });
    const [a, b] = result.structuredContent.batch.items;
    const { tickets } = result._meta['life-hub/card'];
    // Meanwhile another copy of the card edited the first entry and rejected the second.
    await callTool('card_edit', { candidate_id: a.candidate_id, ticket: tickets[a.candidate_id], revision: 0, payload: { ...a.card.payload, rating: 5 } }, ctx(db));
    await callTool('card_reject', { candidate_id: b.candidate_id, ticket: tickets[b.candidate_id] }, ctx(db));
    await page.press('approve');
    assert.deepEqual(await statuses(db), [['approved', 1], ['pending', 1], ['rejected', 1]]);
    assert.match(rows(page)[0], /실패.*★★★★★.*다른 곳에서 먼저 바뀌었어요/);
    assert.match(rows(page)[1], /거절됨/);
    await page.press('approve');
    assert.deepEqual(await statuses(db), [['approved', 2], ['rejected', 1]], 'approved once the owner saw it and pressed again');
  });
});

test('rejecting everything that partly fails never turns into an approval', async () => {
  await withDb(async (db) => {
    let broken = true;
    const { page, result } = await open(db, { reading_records: volumes(2) }, { intercept: async (name, args) => {
      if (broken && name === 'card_reject' && args.candidate_id === result2.id) throw new Error('network');
      return undefined;
    } });
    var result2 = { id: result.structuredContent.batch.items[1].candidate_id };
    await page.press('ask'); await page.press('reject');
    assert.deepEqual(await statuses(db), [['pending', 1], ['rejected', 1]]);
    assert.doesNotMatch(page.html(), /data-act="approve"/);
    broken = false;
    await page.press('ask'); await page.press('reject');
    assert.deepEqual(await statuses(db), [['rejected', 2]]);
  });
});

test('redrawn from history: decided entries are shown as they are now, and an expired ticket decides nothing', async () => {
  await withDb(async (db) => {
    const { page, result } = await open(db, { reading_records: volumes(2) });
    await page.press('approve');
    const later = await cardPage(BATCH_CARD_HTML, (name, a) => callTool(name, a, ctx(db)));
    await later.result(result);
    assert.match(later.html(), /2건 승인\./);
    assert.doesNotMatch(later.html(), /data-act="approve"/);

    const { page: old } = await open(db, { reading_records: volumes(2, 5) }, { intercept: (name, a) => callTool(name, a, ctx(db, { now: () => NOW + 8 * 86400_000 })) });
    assert.doesNotMatch(old.html(), /data-act="(approve|ask|fix)"/);
    assert.match(old.html(), /앱에서 검토할 수 있어요/);
  });
});

test('what the app must still ask is marked, needs the app after approval, and text is never markup', async () => {
  await withDb(async (db) => {
    const { page } = await open(db, { reading_records: [...volumes(1), { title: '<img src=x>', state: 'completed' }] });
    assert.doesNotMatch(rows(page)[0], /앱에서 확인/);
    assert.match(rows(page)[1], /카탈로그에 없어요 · 승인하면 앱에서 확인해요/);
    assert.doesNotMatch(page.html(), /<img/);
    await page.press('approve');
    assert.match(rows(page)[1], /승인됨 · 앱에서 확인/);
    assert.deepEqual((await db.prepare('SELECT needs_app_review AS n FROM inbox ORDER BY needs_app_review').bind().all()).results.map((r) => r.n), [0, 1]);
  });
});
