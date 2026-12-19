// Optional browser regression. Run with Playwright available via node_modules or NODE_PATH.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { FOOD_CARD_HTML } from '../src/mcp/cards/food.js';

const { chromium } = createRequire(import.meta.url)('playwright');
const browser = await chromium.launch();
try {
  const page = await browser.newPage();
  const card = { candidate_id: 'demo', revision: 0, label: '식사', app: 'PALATE',
    type: 'meal', status: 'pending', approve: 'ok', payload: { menu_name: '예시', note: '원래 메모' } };
  // Use the real iframe handshake, with a synthetic parent and no network.
  await page.setContent('<iframe></iframe>');
  await page.evaluate(({ html, card }) => {
    const frame = document.querySelector('iframe');
    const result = { structuredContent: { card }, _meta: { 'life-hub/card': { ticket: 'demo' } } };
    const send = data => frame.contentWindow.postMessage({ jsonrpc: '2.0', ...data }, '*');
    window.addEventListener('message', ({ data: m }) => {
      if (m.method === 'ui/initialize') send({ id: m.id, result: {} });
      if (m.method === 'ui/notifications/initialized') send({ method: 'ui/notifications/tool-result', params: result });
      if (m.method === 'tools/call') {
        if (m.params.name === 'card_refresh') window.finishRefresh = () => send({ id: m.id, result });
        else window.action = m.params;
      }
    });
    frame.srcdoc = html;
  }, { html: FOOD_CARD_HTML, card });
  const f = page.frameLocator('iframe');
  const click = act => f.locator('[data-act="' + act + '"]').click();
  await page.waitForFunction(() => !!window.finishRefresh);
  await click('edit');
  await f.locator('#f-menu_name').fill('');
  await f.locator('#f-note').fill('수정한 메모');
  await f.getByText('좋았어요', { exact: true }).click();
  await page.evaluate(() => window.finishRefresh());
  await click('save');
  assert.equal(await f.getByRole('alert').innerText(), '메뉴를 적어 주세요.');
  assert.equal(await f.locator(':focus').getAttribute('name'), 'menu_name');
  assert.equal(await f.locator('#f-note').inputValue(), '수정한 메모');
  assert.equal(await page.evaluate(() => window.action), undefined);
  await f.locator('#f-menu_name').fill('새 메뉴');
  await click('save');
  await page.waitForFunction(() => !!window.action);
  const action = await page.evaluate(() => window.action);
  assert.equal(action.name, 'card_edit');
  assert.deepEqual(action.arguments.payload, { menu_name: '새 메뉴', note: '수정한 메모', verdict: 'LIKE' });
} finally {
  await browser.close();
}
