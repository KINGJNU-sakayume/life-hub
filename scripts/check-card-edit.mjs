// Optional browser regression of the cards' forms, buttons and focus. Run with Playwright available via node_modules or
// NODE_PATH. `SHOTS=<folder>` also writes a picture of each step. Synthetic data only.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { FOOD_CARD_HTML } from '../src/mcp/cards/food.js';
import { BATCH_CARD_HTML } from '../src/mcp/cards/batch.js';
import { WORKOUT_CARD_HTML } from '../src/mcp/cards/workout.js';
import { RECAP_CARD_HTML } from '../src/mcp/cards/recap.js';
import { STICKERBOOK_CARD_HTML } from '../src/mcp/cards/stickerbook.js';

const { chromium } = createRequire(import.meta.url)('playwright');
const browser = await chromium.launch();
/** A card in the real iframe handshake, with a synthetic parent and no network. `answer(params)` plays the Hub; undefined leaves it waiting. */
async function open(html, result, answer, { dark = false, width = 390 } = {}) {
  const page = await browser.newPage({ viewport: { width, height: 2600 }, colorScheme: dark ? 'dark' : 'light', deviceScaleFactor: 2 });
  const calls = [], errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.exposeFunction('hub', (params) => { calls.push(params); return answer(params, calls); });
  await page.setContent(`<body style="margin:0;background:${dark ? '#111' : '#fff'}"><iframe style="border:0;width:100%;height:2580px"></iframe>`);
  await page.evaluate(({ html, result }) => {
    const frame = document.querySelector('iframe');
    const send = (data) => frame.contentWindow.postMessage({ jsonrpc: '2.0', ...data }, '*');
    window.addEventListener('message', async ({ data: m }) => {
      if (m.method === 'ui/initialize') send({ id: m.id, result: {} });
      if (m.method === 'ui/notifications/initialized') send({ method: 'ui/notifications/tool-result', params: result });
      if (m.method === 'tools/call') { const r = await window.hub(m.params); if (r) send({ id: m.id, result: r }); }
    });
    frame.srcdoc = html;
  }, { html, result });
  const f = page.frameLocator('iframe');
  await f.locator('.head').waitFor();
  return {
    f, calls, errors, click: (act, k) => f.locator(`[data-act="${act}"]${k === undefined ? '' : `[data-k="${k}"]`}`).click(),
    focus: () => f.locator(':focus').evaluate((e) => e.name || e.dataset.act || e.id),
    shot: async (name) => {
      const wide = await f.locator('html').evaluate((e) => e.scrollWidth > e.clientWidth);
      assert.equal(wide, false, name + ': no sideways scrolling');
      if (process.env.SHOTS) await f.locator('.card').screenshot({ path: `${process.env.SHOTS}/${name}.png` });
    },
    close: async () => { assert.deepEqual(errors, []); await page.close(); },
  };
}
const single = (card) => ({ structuredContent: { card: { candidate_id: 'demo', revision: 0, status: 'pending', approve: 'ok', ...card } }, _meta: { 'life-hub/card': { ticket: 'demo' } } });
const until = async (test) => { for (let i = 0; i < 100 && !test(); i++) await new Promise((r) => setTimeout(r, 20)); assert.ok(test()); };

try {
  { // PALATE: an error keeps the form and points at the field, also while a refresh comes in.
    const result = single({ label: '식사', app: 'PALATE', type: 'meal', payload: { menu_name: '예시', note: '원래 메모' } });
    let refresh;
    const c = await open(FOOD_CARD_HTML, result, ({ name }) => (name === 'card_refresh' ? new Promise((ok) => { refresh = () => ok(result); }) : undefined));
    await until(() => refresh);
    await c.click('edit');
    await c.f.locator('#f-menu_name').fill('');
    await c.f.locator('#f-note').fill('수정한 메모');
    await c.f.getByText('좋았어요', { exact: true }).click();
    refresh();
    await c.click('save');
    assert.equal(await c.f.getByRole('alert').innerText(), '메뉴를 적어 주세요.');
    assert.equal(await c.focus(), 'menu_name');
    assert.equal(await c.f.locator('#f-note').inputValue(), '수정한 메모');
    await c.f.locator('#f-menu_name').fill('새 메뉴');
    // Only part of a date typed: said, not dropped.
    await c.f.locator('#f-eaten_at').focus();
    await c.f.locator('#f-eaten_at').press('1');
    await c.click('save');
    assert.equal(await c.f.getByRole('alert').innerText(), '날짜를 확인해 주세요.');
    assert.equal(await c.focus(), 'eaten_at');
    assert.equal(await c.f.locator('#f-menu_name').getAttribute('aria-invalid'), null, 'only the field at fault is marked');
    assert.equal(c.calls.length, 1);
    await c.f.locator('#f-eaten_at').fill('');
    await c.f.locator('#f-eaten_at').fill('2026-11-02');
    await c.click('save');
    await until(() => c.calls.length === 2);
    assert.equal(c.calls[1].name, 'card_edit');
    assert.deepEqual(c.calls[1].arguments.payload, { menu_name: '새 메뉴', note: '수정한 메모', verdict: 'LIKE', eaten_at: '2026-11-02' });
    await c.close();
  }
  for (const dark of [false, true]) { // The batch card: edit in place, take out, a partial failure, and the end.
    const tone = dark ? 'dark' : 'light';
    const cards = [...[1, 2, 3].map((volume) => ({ type: 'reading_record', destination: 'letterbookxd', app: '책장', payload: { title: '가상의 아주 긴 연작 소설', author: '가상 작가', volume, state: 'completed', date: '2026-12-19' } })),
      { type: 'media_progress', destination: 'animan', app: 'AniMan', payload: { title: '가상 애니', kind: 'episode', up_to: 12 } }]
      .map((c, i) => ({ v: 1, candidate_id: 'id' + i, revision: 0, status: 'pending', approve: 'ok', app_url: 'https://app.example/', label: '', ...c }));
    const now = structuredClone(cards);
    let fail = true, refuse = true;
    const answer = ({ name, arguments: a }) => {
      if (name === 'card_batch_refresh') return { structuredContent: { items: now.map((card) => ({ candidate_id: card.candidate_id, card })), refs: { letterbookxd: { works: [{ id: 'w', label: '가상의 아주 긴 연작 소설', group: '가상 작가' }], editions: [1, 2, 3].map((n) => ({ id: 'e' + n, label: '가상출판', group: 'w/' + n })) }, animan: { series: [] } } } };
      const card = now.find((x) => x.candidate_id === a.candidate_id);
      if (name === 'card_edit') { if (refuse) { refuse = false; return { isError: true, content: [{ type: 'text', text: 'x' }] }; } Object.assign(card, { payload: a.payload, revision: card.revision + 1 }); }
      if (name === 'card_approve') { if (fail && a.candidate_id === 'id2') return { isError: true, content: [{ type: 'text', text: 'x' }] }; Object.assign(card, { status: 'approved', needs_app_review: card.destination === 'animan' }); }
      if (name === 'card_reject') card.status = 'rejected';
      return { structuredContent: { card: structuredClone(card) } };
    };
    const c = await open(BATCH_CARD_HTML, { structuredContent: { batch: { v: 1, items: cards.map((card) => ({ candidate_id: card.candidate_id, card })) } }, _meta: { 'life-hub/card': { tickets: Object.fromEntries(cards.map((x) => [x.candidate_id, 't'])) } } }, answer, { dark });
    await c.f.getByText('카탈로그에 없어요').waitFor();
    await c.shot(`batch-1-${tone}`);
    await c.click('fix', 1);
    assert.equal(await c.focus(), 'title');
    await c.f.locator('#f-title').fill('');
    await c.click('save');
    assert.equal(await c.f.getByRole('alert').innerText(), '제목을 적어 주세요.');
    await c.f.locator('#f-title').fill('가상의 아주 긴 연작 소설');
    await c.f.getByText('★5', { exact: true }).click();
    await c.click('save');
    await c.f.getByText('저장하지 못했어요').waitFor();
    assert.equal(await c.f.locator('#f-title').inputValue(), '가상의 아주 긴 연작 소설', 'the form stays as typed when storing fails');
    await c.shot(`batch-2-edit-${tone}`);
    await c.click('save');
    await c.f.getByText('★★★★★').waitFor();
    assert.equal(await c.focus(), 'fix', 'focus returns to the entry');
    await c.click('out', 0);
    assert.equal(await c.focus(), 'back');
    await c.f.getByText('3건 승인 · 1건 거절').waitFor();
    await c.shot(`batch-3-out-${tone}`);
    await c.click('approve');
    await c.f.getByText('남은 1건 다시 승인').waitFor();
    await c.shot(`batch-4-failed-${tone}`);
    fail = false;
    await c.click('approve');
    await c.f.getByText('3건 승인, 1건 거절').waitFor();
    await c.shot(`batch-5-done-${tone}`);
    assert.deepEqual(now.map((x) => x.status), ['rejected', 'approved', 'approved', 'approved']);
    await c.close();
  }
  { // workout: a rule that no longer helps is pointed at, and can be turned off; one change is taken out.
    const sets = (weight, reps, n = 3) => Array.from({ length: n }, () => ({ weight, reps }));
    const before = [{ exercise_id: 'press', name: '가상 프레스', load: 'weight', sets: sets(40, 12), rest: 90 }, { exercise_id: 'gone', name: '가상 컬', load: 'weight', sets: sets(10, 12), rest: 60 }];
    const payload = { routine_id: 'r', routine_name: '가상 하체', before, exercises: [{ ...before[0], sets: sets(45, 12), rule: { set: 1, below: 10, weight: 40, reps: 12 }, note: '올렸어요.' }] };
    let card = single({ label: '운동 계획', app: 'workout', type: 'workout_plan', payload }).structuredContent.card;
    const c = await open(WORKOUT_CARD_HTML, single(card), ({ name, arguments: a }) => {
      if (name === 'card_edit') card = { ...card, payload: a.payload, proposed: payload, revision: card.revision + 1 };
      return { structuredContent: { card } };
    });
    await c.shot('workout-1');
    await c.click('edit');
    await c.f.locator('#f-0-0-weight').fill('35');
    await c.click('save');
    assert.match(await c.f.getByRole('alert').innerText(), /규칙을 꺼 주세요/);
    await c.shot('workout-2-edit');
    await c.f.getByText('남은 세트 줄이기').click();
    await c.click('save');
    await c.f.getByText('35 kg 12회 3세트').waitFor();
    assert.equal(card.payload.exercises[0].rule, undefined);
    await c.f.locator('[data-act="out"]').first().click();
    await c.f.getByText('변경 다시 넣기').waitFor();
    await c.f.locator('[data-act="out"]').first().click();
    await c.f.getByText('남은 변경이 없어요.').waitFor();
    await c.shot('workout-3-none');
    await c.close();
  }
  for (const dark of [false, true]) { // recap: a count per app, a long timeline, and the other period.
    const item = (app, kind, title, detail) => ({ app, kind, title, detail });
    const recap = (days) => ({ v: 1, period: { from: days === 7 ? '2026-12-20' : '2026-11-27', to: '2026-12-26', days }, generated_at: '2026-12-26T03:00:00Z',
      apps: [['letterbookxd', '책장', 13, 'sync', '2026-12-26T02:30:00Z'], ['animan', 'AniMan', 24, 'sync', '2026-12-25T12:30:00Z'], ['decision', 'Decision', 0, 'sync', null], ['food', 'PALATE', days === 7 ? 2 : 9, 'inbox'], ['kyeokyeoi', '켜켜이', 1, 'inbox'], ['diaryroulette', '일기 룰렛', 1, 'inbox'], ['music', 'music', 0, 'inbox']]
        .map(([id, app, count, source, sent_at]) => ({ id, app, count, source, ...(source === 'sync' && { sent_at }) })),
      days: [{ date: '2026-12-26', items: [item('food', 'meal', '가상 국수', '가상 식당'), item('animan', 'progress_checked', '제목이 아주 길어서 두 줄로 넘어가는 가상 애니메이션 시리즈', '12개 체크'), item('diaryroulette', 'mission_confirmed', '가상 미션')] },
        { date: '2026-12-24', items: Array.from({ length: 35 }, (_, i) => item('letterbookxd', 'volume_completed', '가상 전집', i + 1 + '권')) }],
      unavailable: [{ id: 'workout', app: 'workout', reason: 'scope' }], truncated: false });
    const result = (days) => ({ structuredContent: { recap: recap(days) } });
    const c = await open(RECAP_CARD_HTML, result(7), ({ arguments: a }) => result(a.days), { dark });
    await c.shot('recap-' + (dark ? 'dark' : 'light'));
    await c.click('more');
    await c.f.getByText('35권').waitFor();
    await c.click('days', 30);
    await c.f.getByText('9건', { exact: true }).waitFor();
    assert.equal(await c.focus(), 'days');
    assert.deepEqual(c.calls.map((x) => [x.name, x.arguments]), [['read_recap', { days: 30 }]]);
    await c.close();
  }
  { // 스티커북: reject everything, after asking.
    let card = single({ label: '스티커 설명', app: '스티커북', type: 'sticker_notes', payload: { items: [1, 2].map((n) => ({ id: 's' + n, request: 'r', name: '가상 스티커 ' + n, note: '설명이에요.' })) } }).structuredContent.card;
    const c = await open(STICKERBOOK_CARD_HTML, single(card), ({ name }) => { if (name === 'card_reject') card = { ...card, status: 'rejected' }; return { structuredContent: { card } }; });
    await c.shot('stickerbook-1');
    await c.click('ask');
    await c.f.getByText('모두 거절할까요?').waitFor();
    await c.click('reject');
    await c.f.getByText('거절했어요. 스티커는').waitFor();
    await c.close();
  }
} finally {
  await browser.close();
}
