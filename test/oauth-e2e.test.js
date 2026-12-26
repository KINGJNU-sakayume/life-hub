/**
 * End-to-end OAuth + MCP flow through the real @cloudflare/workers-oauth-provider, the way the Claude app
 * connects: discovery → dynamic registration → owner password consent → PKCE code exchange → MCP → refresh.
 * Synthetic data only.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { TestD1, TestKV } from '../scripts/node-test/d1.mjs';
import worker from '../src/server/index.js';

const ORIGIN = 'https://hub.example';
const RESOURCE = ORIGIN + '/mcp';
const CALLBACK = 'https://claude.ai/api/mcp/auth_callback';
const PASSWORD = 'synthetic-owner-password-' + 'p'.repeat(24);
const OWNER_TOKEN = 'owner_' + 'A'.repeat(48);

function makeEnv() {
  return {
    DB: new TestD1(), OAUTH_KV: new TestKV(), HUB_PUBLIC_ORIGIN: ORIGIN,
    HUB_OWNER_ID: 'demo-owner', HUB_OWNER_PASSWORD: PASSWORD, HUB_OWNER_TOKEN: OWNER_TOKEN,
  };
}
const ctx = () => ({ waitUntil() {}, passThroughOnException() {}, props: {} });
const call = (env, path, init = {}) => worker.fetch(new Request(ORIGIN + path, init), env, ctx());
const b64url = (bytes) => Buffer.from(bytes).toString('base64url');

async function pkce() {
  const verifier = b64url(crypto.getRandomValues(new Uint8Array(32)));
  const challenge = b64url(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier))));
  return { verifier, challenge };
}
async function register(env, redirectUris = [CALLBACK], clientName = 'Claude') {
  return call(env, '/oauth/register', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ client_name: clientName, redirect_uris: redirectUris, token_endpoint_auth_method: 'none',
      grant_types: ['authorization_code', 'refresh_token'], response_types: ['code'] }),
  });
}
function cookiesFrom(response) {
  return response.headers.getSetCookie().map((c) => c.split(';')[0]).join('; ');
}
async function openConsent(env, clientId, challenge, state = 'state-123', redirectUri = CALLBACK) {
  const query = new URLSearchParams({ response_type: 'code', client_id: clientId, redirect_uri: redirectUri,
    code_challenge: challenge, code_challenge_method: 'S256', state, scope: 'hub:propose', resource: RESOURCE });
  const response = await call(env, '/authorize?' + query);
  const html = await response.text();
  const handle = /name="handle" value="([^"]+)"/.exec(html)?.[1];
  const returnTo = /name="return_to" value="([^"]+)"/.exec(html)?.[1];
  return { response, html, handle, returnTo, cookie: cookiesFrom(response) };
}
function submit(env, page, fields) {
  return call(env, '/authorize', {
    method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded', Cookie: page.cookie },
    body: new URLSearchParams({ handle: page.handle, return_to: page.returnTo ?? '', ...fields }), redirect: 'manual',
  });
}
async function token(env, params) {
  const response = await call(env, '/oauth/token', {
    method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams(params),
  });
  return { status: response.status, body: await response.json() };
}
function mcp(env, accessToken, body) {
  return call(env, '/mcp', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream',
      'MCP-Protocol-Version': '2025-06-18', ...(accessToken ? { Authorization: 'Bearer ' + accessToken } : {}) },
    body: JSON.stringify(body),
  });
}

test('discovery: 401 challenge points to metadata naming this resource and issuer', async () => {
  const env = makeEnv();
  try {
    const challenge = await mcp(env, null, { jsonrpc: '2.0', id: 1, method: 'tools/list' });
    assert.equal(challenge.status, 401);
    assert.match(challenge.headers.get('WWW-Authenticate'), /resource_metadata="https:\/\/hub\.example\/\.well-known\/oauth-protected-resource\/mcp"/);

    const prm = await (await call(env, '/.well-known/oauth-protected-resource/mcp')).json();
    assert.equal(prm.resource, RESOURCE);
    assert.deepEqual(prm.authorization_servers, [ORIGIN]);
    assert.deepEqual(prm.scopes_supported, ['hub:propose']);

    const asm = await (await call(env, '/.well-known/oauth-authorization-server')).json();
    assert.equal(asm.issuer, ORIGIN);
    assert.equal(asm.registration_endpoint, ORIGIN + '/oauth/register');
    assert.ok(asm.code_challenge_methods_supported.includes('S256'));
    assert.ok(asm.token_endpoint_auth_methods_supported.includes('none'));
  } finally { env.DB.close(); }
});

test('registration refuses clients that cannot use the Claude callback', async () => {
  const env = makeEnv();
  try {
    const bad = await register(env, ['https://evil.example/callback']);
    assert.equal(bad.status, 400);
    const good = await register(env);
    assert.equal(good.status, 201);
    assert.ok((await good.json()).client_id);
  } finally { env.DB.close(); }
});

test('full connect: wrong password, then approve, exchange, call a tool, refresh', async () => {
  const env = makeEnv();
  try {
    const { client_id: clientId } = await (await register(env)).json();
    const { verifier, challenge } = await pkce();

    const page = await openConsent(env, clientId, challenge);
    assert.equal(page.response.status, 200);
    assert.match(page.response.headers.get('Content-Security-Policy'), /frame-ancestors 'none'/);
    // Browsers enforce form-action on the redirect after the POST: Claude's origin must be allowed.
    assert.match(page.response.headers.get('Content-Security-Policy'), /form-action 'self' https:\/\/claude\.ai(;|$)/);
    assert.match(page.html, /claude\.ai/);
    assert.ok(page.handle && page.cookie);

    const wrong = await submit(env, page, { decision: 'approve', password: 'not-the-password' });
    assert.equal(wrong.status, 401);
    assert.match(await wrong.text(), /href="\/authorize\?/);

    // The handle was not consumed by the failed attempt.
    const approved = await submit(env, page, { decision: 'approve', password: PASSWORD });
    assert.equal(approved.status, 302);
    const location = new URL(approved.headers.get('Location'));
    assert.equal(location.origin + location.pathname, CALLBACK);
    assert.equal(location.searchParams.get('state'), 'state-123');
    assert.equal(location.searchParams.get('iss'), ORIGIN);
    const code = location.searchParams.get('code');
    assert.ok(code);

    const badVerifier = await token(env, { grant_type: 'authorization_code', code, redirect_uri: CALLBACK,
      client_id: clientId, code_verifier: 'x'.repeat(50), resource: RESOURCE });
    assert.equal(badVerifier.status, 400);

    // A fresh authorization, since a failed exchange may invalidate the code.
    const page2 = await openConsent(env, clientId, challenge, 'state-456');
    const approved2 = await submit(env, page2, { decision: 'approve', password: PASSWORD });
    const code2 = new URL(approved2.headers.get('Location')).searchParams.get('code');
    const exchanged = await token(env, { grant_type: 'authorization_code', code: code2, redirect_uri: CALLBACK,
      client_id: clientId, code_verifier: verifier, resource: RESOURCE });
    assert.equal(exchanged.status, 200, JSON.stringify(exchanged.body));
    assert.equal(exchanged.body.scope, 'hub:propose');
    assert.ok(exchanged.body.access_token && exchanged.body.refresh_token);

    const listed = await (await mcp(env, exchanged.body.access_token, { jsonrpc: '2.0', id: 1, method: 'tools/list' })).json();
    assert.equal(listed.result.tools.length, 24);

    const proposed = await (await mcp(env, exchanged.body.access_token, { jsonrpc: '2.0', id: 2, method: 'tools/call',
      params: { name: 'propose_food_meal', arguments: { menu_name: 'Synthetic soup', eaten_on: '2026-11-01' } } })).json();
    assert.equal(proposed.result.structuredContent.status, 'pending');
    const row = await env.DB.prepare('SELECT source, owner_id, status FROM inbox').bind().first();
    assert.deepEqual({ ...row }, { source: 'claude', owner_id: 'demo-owner', status: 'pending' });

    // The P1 owner API sees the proposal; the MCP token is not accepted there.
    const v1 = await call(env, '/v1/candidates?status=pending', { headers: { Authorization: 'Bearer ' + OWNER_TOKEN } });
    assert.equal(v1.status, 200);
    assert.equal((await v1.json()).candidates.length, 1);
    const crossUse = await call(env, '/v1/candidates', { headers: { Authorization: 'Bearer ' + exchanged.body.access_token } });
    assert.equal(crossUse.status, 401);

    const refreshed = await token(env, { grant_type: 'refresh_token', refresh_token: exchanged.body.refresh_token, client_id: clientId });
    assert.equal(refreshed.status, 200, JSON.stringify(refreshed.body));
    assert.notEqual(refreshed.body.refresh_token, exchanged.body.refresh_token);
    const afterRefresh = await mcp(env, refreshed.body.access_token, { jsonrpc: '2.0', id: 3, method: 'tools/list' });
    assert.equal(afterRefresh.status, 200);

    // Rotating the owner ID invalidates previously issued connector tokens.
    const rotated = await mcp({ ...env, HUB_OWNER_ID: 'other-owner' }, refreshed.body.access_token, { jsonrpc: '2.0', id: 4, method: 'tools/list' });
    assert.equal(rotated.status, 403);
  } finally { env.DB.close(); }
});


const CODEX_CALLBACK = 'http://127.0.0.1:53147/callback/AbC_def123';

test('Codex DCR callback allowlist rejects foreign hosts, mixed registrations and spoofed loopback', async () => {
  const env = makeEnv();
  try {
    const ok = await register(env, [CODEX_CALLBACK], 'Codex CLI');
    assert.equal(ok.status, 201, await ok.text());
    for (const uri of [
      'http://localhost:53147/callback/AbC_def123',
      'http://127.0.0.2:53147/callback/AbC_def123',
      'http://127.0.0.1:53147/elsewhere',
      'http://127.0.0.1:53147/callback?return=https://evil.example',
      'https://127.0.0.1:53147/callback',
      'http://127.0.0.1.evil.example:53147/callback',
      'http://127.0.0.1:53147/callback/../other',
    ]) {
      const rejected = await register(env, [uri], 'Impersonator');
      assert.equal(rejected.status, 400, uri);
    }
    assert.equal((await register(env, [CALLBACK, CODEX_CALLBACK])).status, 400);
    assert.equal((await register(env, [CODEX_CALLBACK, CODEX_CALLBACK])).status, 400);
  } finally { env.DB.close(); }
});

test('Codex OAuth + PKCE submits independently attributed pending proposals and cannot read Claude status', async () => {
  const env = makeEnv();
  try {
    const { client_id: codexClient } = await (await register(env, [CODEX_CALLBACK], 'Codex CLI')).json();
    const { client_id: claudeClient } = await (await register(env)).json();
    const { verifier, challenge } = await pkce();
    const page = await openConsent(env, codexClient, challenge, 'codex-state', CODEX_CALLBACK);
    assert.equal(page.response.status, 200, page.html);
    assert.match(page.html, /127\.0\.0\.1/);
    assert.match(page.html, /Codex/);
    assert.match(page.response.headers.get('Content-Security-Policy'), /form-action 'self' http:\/\/127\.0\.0\.1:53147/);
    const approved = await submit(env, page, { decision: 'approve', password: PASSWORD });
    assert.equal(approved.status, 302);
    const redirected = new URL(approved.headers.get('Location'));
    assert.equal(redirected.origin + redirected.pathname, CODEX_CALLBACK);
    assert.equal(redirected.searchParams.get('iss'), ORIGIN);
    const tokens = await token(env, { grant_type: 'authorization_code', code: redirected.searchParams.get('code'),
      redirect_uri: CODEX_CALLBACK, client_id: codexClient, code_verifier: verifier, resource: RESOURCE });
    assert.equal(tokens.status, 200, JSON.stringify(tokens.body));
    assert.equal(tokens.body.scope, 'hub:propose');

    const arguments_ = { wish_kind: 'try_menu', name: 'Fictional codex pasta' };
    const submitted = await (await mcp(env, tokens.body.access_token, { jsonrpc: '2.0', id: 10, method: 'tools/call',
      params: { name: 'propose_food_wish', arguments: arguments_ } })).json();
    assert.ok(submitted.result?.structuredContent, JSON.stringify(submitted));
    assert.equal(submitted.result.structuredContent.status, 'pending');
    const id = submitted.result.structuredContent.candidate_id;
    const row = await env.DB.prepare('SELECT source, status, envelope_json FROM inbox WHERE id=?').bind(id).first();
    assert.equal(row.source, 'codex');
    assert.equal(row.status, 'pending');
    assert.match(JSON.parse(row.envelope_json).source_ref, /^codex-mcp:/);

    const { verifier: cVerifier, challenge: cChallenge } = await pkce();
    const cPage = await openConsent(env, claudeClient, cChallenge);
    const cApproved = await submit(env, cPage, { decision: 'approve', password: PASSWORD });
    const cCode = new URL(cApproved.headers.get('Location')).searchParams.get('code');
    const cTokens = await token(env, { grant_type: 'authorization_code', code: cCode,
      redirect_uri: CALLBACK, client_id: claudeClient, code_verifier: cVerifier, resource: RESOURCE });
    assert.equal(cTokens.status, 200);
    const hidden = await (await mcp(env, cTokens.body.access_token, { jsonrpc: '2.0', id: 12, method: 'tools/call',
      params: { name: 'get_proposal_status', arguments: { candidate_id: id } } })).json();
    assert.equal(hidden.result.isError, true);

    // Distinct connector sources get distinct deduplication keys for identical meanings.
    const claudeSubmitted = await (await mcp(env, cTokens.body.access_token, { jsonrpc: '2.0', id: 13, method: 'tools/call',
      params: { name: 'propose_food_wish', arguments: arguments_ } })).json();
    assert.equal(claudeSubmitted.result.structuredContent.duplicate, false);
    assert.notEqual(claudeSubmitted.result.structuredContent.candidate_id, id);
    assert.equal((await env.DB.prepare('SELECT COUNT(*) AS n FROM inbox').bind().first()).n, 2);

    const crossUse = await call(env, '/v1/candidates', { headers: { Authorization: 'Bearer ' + tokens.body.access_token } });
    assert.equal(crossUse.status, 401);
    const rotated = await mcp({ ...env, HUB_OWNER_ID: 'other-owner' }, tokens.body.access_token, {
      jsonrpc: '2.0', id: 14, method: 'tools/list' });
    assert.equal(rotated.status, 403);
  } finally { env.DB.close(); }
});


const CHATGPT_CALLBACK = 'https://chatgpt.com/connector_platform_oauth_redirect';
test('ChatGPT MCP OAuth has strict callbacks , no UI, and can propose a reading record', async () => {
  const env = makeEnv();
  try {
    const blocked = [
      'https://evil.example/callback',
      'https://chatgpt.com/connector_platform_oauth_redirect/evil',
      'https://chatgpt.com/connector_platform_oauth_redirect?target=evil',
      'https://chatgpt.com/connector/oauth/bad',
      'https://chatgpt.com.evil.example/connector_platform_oauth_redirect',
    ];
    for (const uri of blocked) assert.equal((await register(env, [uri], 'spoofed')).status, 400, uri);
    assert.equal((await register(env, [CHATGPT_CALLBACK, CALLBACK])).status, 400);
    assert.equal((await register(env, ['https://chatgpt.com/connector/oauth/valid_Callback_0123'])).status, 201);

    const registered = await register(env, [CHATGPT_CALLBACK], 'ChatGPT Life Hub');
    assert.equal(registered.status, 201, await registered.text());
    const { client_id: clientId } = await (await register(env, [CHATGPT_CALLBACK], 'ChatGPT Life Hub')).json();
    const { verifier, challenge } = await pkce();
    const page = await openConsent(env, clientId, challenge, 'gpt-state', CHATGPT_CALLBACK);
    assert.equal(page.response.status, 200, page.html);
    assert.match(page.html, /ChatGPT/);
    assert.ok(page.response.headers.get('Content-Security-Policy').includes('https://chatgpt.com'))
    const approved = await submit(env, page, { decision: 'approve', password: PASSWORD });
    assert.equal(approved.status, 302);
    const target = new URL(approved.headers.get('Location'));
    assert.equal(target.origin + target.pathname, CHATGPT_CALLBACK);
    assert.equal(target.searchParams.get('state'), 'gpt-state');
    const tokens = await token(env, {
      grant_type: 'authorization_code', code: target.searchParams.get('code'), redirect_uri: CHATGPT_CALLBACK,
      client_id: clientId, code_verifier: verifier, resource: RESOURCE,
    });
    assert.equal(tokens.status, 200, JSON.stringify(tokens.body));
    assert.equal(tokens.body.scope, 'hub:propose');

    const invoke = async (method, params, id=1) =>
      (await (await mcp(env, tokens.body.access_token, { jsonrpc:'2.0', id, method, params })).json()).result;
    const tools = await invoke('tools/list');
    assert.ok(!tools.tools.some((t) => t.name === 'preview_reading_record'), 'the preview was removed');
    assert.ok(tools.tools.some((t) => t.name === 'propose_reading_record'));
    assert.equal(await invoke('resources/list'), undefined, 'ChatGPT gets no UI resources');
    const init = await invoke('initialize', { protocolVersion: '2025-06-18' });
    assert.deepEqual(init.capabilities, { tools: { listChanged: false } });

    const draft = { title:'가상의 책 A', state:'reading', current_page:119, date:'2026-11-02' };
    const proposal = await invoke('tools/call', { name:'propose_reading_record', arguments:draft }, 3);
    assert.equal(proposal.structuredContent.status, 'pending', JSON.stringify(proposal));
    const row = await env.DB.prepare('SELECT source, destination, status, envelope_json FROM inbox').bind().first();
    assert.equal(row.source, 'chatgpt');
    assert.equal(row.destination, 'letterbookxd');
    assert.equal(row.status, 'pending');
    assert.equal(JSON.parse(row.envelope_json).payload.current_page, 119);
    const id = proposal.structuredContent.candidate_id;
    const status = await invoke('tools/call', { name:'get_proposal_status', arguments:{candidate_id:id} }, 4);
    assert.equal(status.structuredContent.status, 'pending');
    const crossUse = await call(env, '/v1/candidates', { headers: { Authorization:'Bearer ' + tokens.body.access_token } });
    assert.equal(crossUse.status, 401);
  } finally { env.DB.close(); }
});

test('deny returns access_denied to Claude without issuing a code', async () => {
  const env = makeEnv();
  try {
    const { client_id: clientId } = await (await register(env)).json();
    const page = await openConsent(env, clientId, (await pkce()).challenge);
    const denied = await submit(env, page, { decision: 'deny' });
    assert.equal(denied.status, 302);
    const location = new URL(denied.headers.get('Location'));
    assert.equal(location.searchParams.get('error'), 'access_denied');
    assert.equal(location.searchParams.get('code'), null);
  } finally { env.DB.close(); }
});

test('without OAuth configuration, OAuth routes fail closed and the P1 API still works', async () => {
  const env = makeEnv();
  try {
    for (const patch of [{ HUB_PUBLIC_ORIGIN: undefined }, { OAUTH_KV: undefined }, { HUB_PUBLIC_ORIGIN: 'http://hub.example' }]) {
      const e = { ...env, ...patch };
      assert.equal((await call(e, '/mcp', { method: 'POST' })).status, 503);
      assert.equal((await call(e, '/authorize')).status, 503);
      assert.equal((await call(e, '/health')).status, 200);
    }
    // Configured, but no owner password: the authorize page refuses to run.
    const page = await call({ ...env, HUB_OWNER_PASSWORD: undefined }, '/authorize?client_id=x');
    assert.equal(page.status, 503);
  } finally { env.DB.close(); }
});

test('hub:approve is granted only to Claude, only when the owner ticks it with the password', async () => {
  const env = makeEnv();
  try {
    async function connect(clientId, redirectUri, fields) {
      const { verifier, challenge } = await pkce();
      const page = await openConsent(env, clientId, challenge, 'state-approve', redirectUri);
      const approved = await submit(env, page, { decision: 'approve', password: PASSWORD, ...fields });
      assert.equal(approved.status, 302);
      const code = new URL(approved.headers.get('Location')).searchParams.get('code');
      const tokens = await token(env, { grant_type: 'authorization_code', code, redirect_uri: redirectUri,
        client_id: clientId, code_verifier: verifier, resource: RESOURCE });
      assert.equal(tokens.status, 200, JSON.stringify(tokens.body));
      return { page, tokens: tokens.body };
    }
    const { client_id: claude } = await (await register(env)).json();
    const plain = await connect(claude, CALLBACK, {});
    assert.match(plain.page.html, /name="optional_scope" value="hub:approve"/);
    assert.match(plain.page.html, /Claude 대화 카드에서 승인도 허용/);
    assert.equal(plain.tokens.scope, 'hub:propose', 'unticked: proposal-only');

    // Forged extra scopes are ignored; only hub:approve and workout:read can be added, and only for Claude.
    // (A new grant for the same client replaces the earlier one, so the full grant comes last.)
    const forged = await connect(claude, CALLBACK, { optional_scope: 'food:inbox' });
    assert.equal(forged.tokens.scope, 'hub:propose');
    const full = await connect(claude, CALLBACK, { optional_scope: 'hub:approve' });
    assert.deepEqual(full.tokens.scope.split(' ').sort(), ['hub:approve', 'hub:propose']);

    const listed = await (await mcp(env, full.tokens.access_token, { jsonrpc: '2.0', id: 1, method: 'tools/list' })).json();
    assert.ok(listed.result.tools.some((t) => t.name === 'card_approve' && t._meta.ui.visibility[0] === 'app'));
    const proposed = await (await mcp(env, full.tokens.access_token, { jsonrpc: '2.0', id: 2, method: 'tools/call',
      params: { name: 'propose_food_wish', arguments: { wish_kind: 'try_menu', name: 'Synthetic card tart' } } })).json();
    assert.match(proposed.result._meta['life-hub/card'].ticket, /^[A-Za-z0-9_-]{43}$/);

    // Reading workouts is its own tick: approving in cards never brings it along.
    assert.match(plain.page.html, /name="optional_scope" value="workout:read"/);
    assert.match(plain.page.html, /운동 기록 읽기/);
    const refused = await (await mcp(env, full.tokens.access_token, { jsonrpc: '2.0', id: 4, method: 'tools/call', params: { name: 'read_workouts', arguments: {} } })).json();
    assert.equal(refused.result.isError, true);
    const reader = await connect(claude, CALLBACK, { optional_scope: 'workout:read' });
    assert.deepEqual(reader.tokens.scope.split(' ').sort(), ['hub:propose', 'workout:read']);
    const nothing = await (await mcp(env, reader.tokens.access_token, { jsonrpc: '2.0', id: 5, method: 'tools/call', params: { name: 'read_workouts', arguments: {} } })).json();
    assert.match(nothing.result.content[0].text, /has not sent anything yet/);

    // So is seeing stickers.
    assert.match(plain.page.html, /name="optional_scope" value="stickerbook:read"/);
    assert.match(plain.page.html, /스티커 보기/);
    const look = { jsonrpc: '2.0', id: 6, method: 'tools/call', params: { name: 'read_stickers', arguments: {} } };
    assert.equal((await (await mcp(env, reader.tokens.access_token, look)).json()).result.isError, true);
    const viewer = await connect(claude, CALLBACK, { optional_scope: 'stickerbook:read' });
    assert.match((await (await mcp(env, viewer.tokens.access_token, look)).json()).result.content[0].text, /No sticker is waiting/);

    // And reading the recent records of every app.
    assert.match(plain.page.html, /name="optional_scope" value="recap:read"/);
    assert.match(plain.page.html, /최근 기록 모아 보기/);
    const recap = { jsonrpc: '2.0', id: 7, method: 'tools/call', params: { name: 'read_recap', arguments: {} } };
    assert.equal((await (await mcp(env, viewer.tokens.access_token, recap)).json()).result.isError, true);
    const recapper = await connect(claude, CALLBACK, { optional_scope: 'recap:read' });
    assert.equal(recapper.tokens.scope, 'hub:propose recap:read');
    assert.equal((await (await mcp(env, recapper.tokens.access_token, recap)).json()).result.structuredContent.recap.period.days, 7);

    const { client_id: codex } = await (await register(env, [CODEX_CALLBACK], 'Codex CLI')).json();
    const codexGrant = await connect(codex, CODEX_CALLBACK, { optional_scope: 'hub:approve' });
    assert.doesNotMatch(codexGrant.page.html, /optional_scope/);
    assert.equal(codexGrant.tokens.scope, 'hub:propose');
    const codexList = await (await mcp(env, codexGrant.tokens.access_token, { jsonrpc: '2.0', id: 3, method: 'tools/list' })).json();
    assert.ok(!codexList.result.tools.some((t) => t.name.startsWith('card_')));
  } finally { env.DB.close(); }
});
