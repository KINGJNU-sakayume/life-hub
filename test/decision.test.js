/**
 * Decision (개인 판단력 연구소): forecast / forecast_revision contract, the two proposal tools, the forecast card
 * (open forecasts shared by the app, exactly one match for a revision), the inbox API and the sync shape check.
 * Synthetic data only.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { TestD1 } from '../scripts/node-test/d1.mjs';
import { DECISION_DOMAINS, DECISION_LEGACY_DOMAINS, toDecisionCandidate, validPercent } from '../src/adapters/decision.js';
import { callTool, forecastMatches, needsAppReview, TOOLS } from '../src/mcp/tools.js';
import { handleInboxRequest } from '../src/inbox/api.js';
import { putDestinationRefs } from '../src/server/store.js';
import { checkSyncDocument } from '../src/sync/checks.js';
import { ADAPTER_ERROR, destinationById } from '../src/destinations.js';
import { readCardResource } from '../src/mcp/cards/index.js';

const NOW = Date.parse('2026-11-02T03:00:00Z');
const hub = (payload, type = 'forecast') => ({
  hub_version: 1, destination: 'decision', source: 'claude', source_ref: 'claude-mcp:2026-11-02',
  idempotency_key: 'mcp-' + 'f'.repeat(40), created_at: '2026-11-02T01:00:00.000Z', candidate_type: type, payload,
});
const ctx = (db, extra = {}) => ({ db, ownerId: 'demo-owner', now: () => NOW, scopes: ['hub:propose'], ...extra });
const FORECAST = {
  statement: '가상 도시의 2027년 1분기 평균 기온이 평년보다 높다', resolve_by: '2027-04-30',
  resolution_criteria: '가상 기상청 발표 1분기 평균이 평년값보다 높으면 yes', probability: 70, domain: 'other',
};
const REVISION = { forecast: '가상 도시 기온', probability: 55.5, reason: '가상 장기 예보가 바뀌어서', date: '2026-11-02' };
const OPEN = [
  { id: 'f-1', label: '가상 도시의 2027년 1분기 평균 기온이 평년보다 높다', group: 'other' },
  { id: 'f-2', label: '가상 리그에서 가상 팀이 우승한다', group: 'other' },
  { id: 'f-3', label: '가상 팀이 가상 컵에서 우승한다', group: 'other' },
];

test('forecast contract: what the user stated, a checkable claim, a percentage with one decimal', () => {
  assert.ok(toDecisionCandidate(hub(FORECAST)));
  assert.ok(toDecisionCandidate(hub({ ...FORECAST, probability: 0, rationale: '가상 근거', counter_arguments: '가상 반대', resolution_source: '가상 기상청', tags: ['가상'], note: '가상' })));
  assert.ok(toDecisionCandidate(hub({ ...FORECAST, probability: 100 })));
  assert.equal(validPercent(33.3), true);
  assert.equal(validPercent(33.33), false);
  for (const payload of [
    { ...FORECAST, statement: '' }, { ...FORECAST, statement: undefined }, { ...FORECAST, resolve_by: '2027-02-30' },
    { ...FORECAST, resolution_criteria: ' ' }, { ...FORECAST, probability: 101 }, { ...FORECAST, probability: -1 },
    { ...FORECAST, probability: '70' }, { ...FORECAST, probability: 12.34 }, { ...FORECAST, domain: 'astrology' },
    { ...FORECAST, id: 'abc' }, { ...FORECAST, tags: [] }, { ...FORECAST, tags: ['a', 'a'] }, { ...FORECAST, tags: ['1', '2', '3', '4', '5', '6'] },
  ]) assert.throws(() => toDecisionCandidate(hub(payload)), (e) => ADAPTER_ERROR.test(e.message), JSON.stringify(payload));
});

test('domains: the eleven current ones are offered; removed ones are still read on older candidates', () => {
  assert.equal(DECISION_DOMAINS.length, 11);
  for (const domain of DECISION_DOMAINS) assert.ok(toDecisionCandidate(hub({ ...FORECAST, domain })), domain);
  for (const domain of ['sports', 'career', 'culture', 'health']) assert.ok(DECISION_DOMAINS.includes(domain), domain);
  for (const domain of DECISION_LEGACY_DOMAINS) {
    assert.equal(DECISION_DOMAINS.includes(domain), false, domain);
    assert.ok(toDecisionCandidate(hub({ ...FORECAST, domain })), domain);
  }
  // what the model may pick is exactly the current list: no removed domain, no missing one
  const tool = TOOLS.find((t) => t.name === 'propose_forecast');
  assert.deepEqual([...tool.inputSchema.properties.domain.enum], [...DECISION_DOMAINS]);
});

test('forecast_revision contract: a statement as said, never an id, a reason and a day', () => {
  assert.ok(toDecisionCandidate(hub(REVISION, 'forecast_revision')));
  for (const payload of [
    { ...REVISION, reason: undefined }, { ...REVISION, date: undefined }, { ...REVISION, forecast: '' },
    { ...REVISION, probability: 100.5 }, { ...REVISION, forecast_id: 'f-1' },
  ]) assert.throws(() => toDecisionCandidate(hub(payload, 'forecast_revision')), (e) => ADAPTER_ERROR.test(e.message), JSON.stringify(payload));
  assert.throws(() => toDecisionCandidate(hub(FORECAST, 'resolution')), (e) => ADAPTER_ERROR.test(e.message));
});

test('propose_forecast stores a pending Decision candidate and refuses a deadline that has passed', async () => {
  const db = new TestD1();
  try {
    const ok = await callTool('propose_forecast', FORECAST, ctx(db));
    assert.equal(ok.isError, undefined, JSON.stringify(ok));
    assert.match(ok.content[0].text, /PENDING proposal only.*Decision/);
    const row = await db.prepare('SELECT destination, envelope_json FROM inbox').bind().first();
    assert.equal(row.destination, 'decision');
    assert.deepEqual(JSON.parse(row.envelope_json).payload, FORECAST);
    const again = await callTool('propose_forecast', FORECAST, ctx(db));
    assert.equal(again.structuredContent.duplicate, true);
    for (const resolve_by of ['2026-11-02', '2026-01-01']) {
      const late = await callTool('propose_forecast', { ...FORECAST, resolve_by }, ctx(db));
      assert.equal(late.isError, true);
      assert.match(late.content[0].text, /after today/);
    }
    const bad = await callTool('propose_forecast', { ...FORECAST, probability: 12.34 }, ctx(db));
    assert.equal(bad.isError, true);
    assert.match(bad.content[0].text, /Decision validation/);
    const revision = await callTool('propose_forecast_revision', REVISION, ctx(db));
    assert.equal(revision.isError, undefined, JSON.stringify(revision));
    assert.equal((await callTool('propose_forecast_revision', { ...REVISION, reason: undefined }, ctx(db))).isError, true);
  } finally { db.close(); }
});

test('a revision names one open forecast: exact first, a phrase inside, or a long statement cut at 80', () => {
  assert.deepEqual(forecastMatches('가상 도시의 2027년 1분기 평균 기온이 평년보다 높다', OPEN).map((f) => f.id), ['f-1']);
  assert.deepEqual(forecastMatches('가상도시 기온', OPEN), [], 'words must be in order as one phrase');
  assert.deepEqual(forecastMatches('1분기 평균 기온', OPEN).map((f) => f.id), ['f-1']);
  assert.deepEqual(forecastMatches('우승', OPEN), [], 'shorter than 4 letters does not guess');
  assert.deepEqual(forecastMatches('우승한다', OPEN).map((f) => f.id), ['f-2', 'f-3'], 'ambiguous');
  assert.deepEqual(forecastMatches(OPEN[0].label + ' 그리고 더 긴 원래 명제', OPEN).map((f) => f.id), ['f-1'], 'refs label is a prefix');
  const refs = { forecasts: OPEN };
  assert.equal(needsAppReview('decision', 'forecast_revision', { ...REVISION, forecast: '1분기 평균 기온' }, refs), false);
  assert.equal(needsAppReview('decision', 'forecast_revision', { ...REVISION, forecast: '우승한다' }, refs), true);
  assert.equal(needsAppReview('decision', 'forecast_revision', { ...REVISION, forecast: '1분기 평균 기온' }, undefined), true);
  assert.equal(needsAppReview('decision', 'forecast', FORECAST, undefined), false);
});

test('the Decision card: shared open forecasts reach the card only, and approval asks the app when unsure', async () => {
  const db = new TestD1();
  try {
    const claude = ctx(db, { scopes: ['hub:propose', 'hub:approve'], source: 'claude', appUrls: {} });
    const r = await callTool('propose_forecast_revision', { ...REVISION, forecast: '1분기 평균 기온' }, claude);
    assert.equal(r.structuredContent.card.label, '확률 수정');
    assert.equal(r.structuredContent.card.approve, 'ok');
    assert.equal(r.structuredContent.card.refs, undefined, 'the model never sees the forecast list');
    const ticket = r._meta['life-hub/card'].ticket;
    const id = r.structuredContent.candidate_id;
    await putDestinationRefs(db, 'demo-owner', 'decision', 'forecasts', 1, OPEN, new Date(NOW).toISOString());
    const refreshed = await callTool('card_refresh', { candidate_id: id, ticket }, claude);
    assert.deepEqual(refreshed.structuredContent.card.refs.forecasts, OPEN);
    const approved = await callTool('card_approve', { candidate_id: id, ticket, revision: 0 }, claude);
    assert.equal(approved.structuredContent.card.needs_app_review, false);

    const unsure = await callTool('propose_forecast_revision', { ...REVISION, forecast: '우승한다' }, claude);
    const t2 = unsure._meta['life-hub/card'].ticket;
    const a2 = await callTool('card_approve', { candidate_id: unsure.structuredContent.candidate_id, ticket: t2, revision: 0 }, claude);
    assert.equal(a2.structuredContent.card.needs_app_review, true);

    const created = await callTool('propose_forecast', FORECAST, claude);
    assert.equal(created.structuredContent.card.label, '새 예측');
    const html = readCardResource('ui://life-hub/card-decision.html').text;
    assert.ok(html.includes('window.LH_BODY') && html.length < 30000);
  } finally { db.close(); }
});

test('inbox API: open proposals, the forecasts list, receipts by type', async () => {
  const db = new TestD1();
  const api = async (method, path, body) => {
    const response = await handleInboxRequest(new Request('https://hub.example' + path, {
      method, headers: body === undefined ? {} : { 'Content-Type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body),
    }), { db, ownerId: 'demo-owner', now: () => NOW, destination: 'decision', prefix: '/decision/v1' });
    return { status: response.status, body: await response.json() };
  };
  try {
    assert.equal((await api('PUT', '/decision/v1/refs/forecasts', { revision: 1, items: OPEN })).status, 200);
    assert.equal((await api('PUT', '/decision/v1/refs/decisions', { revision: 1, items: [] })).status, 404, 'only declared kinds');
    await callTool('propose_forecast', FORECAST, ctx(db));
    await callTool('propose_forecast_revision', REVISION, ctx(db));
    const open = await api('GET', '/decision/v1/candidates?status=open');
    assert.equal(open.body.candidates.length, 2);
    const byType = Object.fromEntries(open.body.candidates.map((c) => [c.candidate.candidate_type, c]));
    const wrong = await api('POST', '/decision/v1/receipts', { key: byType.forecast.key, entity_type: 'forecast_revision', entity_id: 'lh_x' });
    assert.equal(wrong.status, 409);
    const receipt = await api('POST', '/decision/v1/receipts', { key: byType.forecast.key, entity_type: 'forecast', entity_id: 'lh_Y2xhdWRl' });
    assert.equal(receipt.status, 200);
    assert.equal(receipt.body.candidate.status, 'confirmed');
    const rejected = await api('POST', '/decision/v1/rejections', { key: byType.forecast_revision.key });
    assert.equal(rejected.status, 200);
  } finally { db.close(); }
});

test('registry and sync: the journal syncs as one document with deletion markers', () => {
  const d = destinationById('decision');
  assert.deepEqual(d.types, ['forecast', 'forecast_revision']);
  assert.equal(d.sync.scope, 'decision:sync');
  assert.equal(checkSyncDocument('decision', { app: 'decision', version: 1, exportedAt: '2026-11-02T00:00:00Z', db: { forecasts: [] }, tombstones: [] }), true);
  assert.equal(checkSyncDocument('decision', { app: 'decision', version: 1, db: {} }), true);
  assert.equal(checkSyncDocument('decision', { app: 'decision', version: 2, db: {} }), false);
  assert.equal(checkSyncDocument('decision', { app: 'decision', version: 1, db: [] }), false);
  assert.equal(checkSyncDocument('decision', { app: 'animan', version: 1, db: {} }), false);
  assert.equal(checkSyncDocument('decision', { app: 'decision', version: 1, db: {}, tombstones: {} }), false);
});

test('the Decision card offers each of the eleven domains once, and reads a removed one as the app does', async () => {
  const { cardBody, cardHelpers: h, plain } = await import('../scripts/node-test/card.mjs');
  const body = cardBody(readCardResource('ui://life-hub/card-decision.html').text);
  const chips = (domain) => [...body.edit({ type: 'forecast', payload: { ...FORECAST, domain } }, h).split('data-chips="domain"')[1].matchAll(/data-value="(\w+)" aria-pressed="(\w+)">([^<]+)/g)];
  assert.deepEqual(chips('sports').map((m) => m[1]), [...DECISION_DOMAINS]);
  assert.equal(new Set(chips('sports').map((m) => m[3])).size, 11, 'no label twice');
  assert.ok(chips('sports').some((m) => m[3] === '과학기술'));
  for (const [old, now, label] of [['climate', 'other', '기타'], ['real_estate', 'economy', '경제']]) {
    assert.deepEqual(chips(old).filter((m) => m[2] === 'true').map((m) => m[1]), [now]);
    const c = { type: 'forecast', payload: { ...FORECAST, domain: old } };
    assert.match(body.view(c, h), new RegExp(label));
    const saved = plain(body.read({ ...FORECAST, probability: '50', domain: now }, c, h));
    assert.equal(toDecisionCandidate(hub(saved)).payload.domain, now);
  }
});
