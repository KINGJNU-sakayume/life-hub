/**
 * Worker entry point.
 *
 * One OAuth authorization server, one protected resource per client, plus the P1 API:
 * - /mcp/*                    Claude/Codex/ChatGPT connectors (MCP), scope hub:propose
 * - /<app path>/*             each destination app's inbox API (src/destinations.js), e.g.
 *                             /palate (food:inbox), /kyeokyeoi, /music, /achievement; plus <path>/v1/sync
 *                             (P6) and <path>/v1/board (P7, scope <id>:board). A renamed app also answers on its
 *                             old path (when a destination has `legacy` aliases), with its old scopes and token role.
 * - /board/*                  Life Board (docs/P7_BOARD.md): /board/v1/tiles (board:read), /board/v1/sync (board:sync)
 * - /authorize                owner password + consent page (ours)
 * - /oauth/token, /oauth/register, /.well-known/oauth-authorization-server   the library's
 * - /.well-known/oauth-protected-resource/<path>                               each resource's
 * - /health, /v1/*            P1 server-to-server API with static role tokens (unchanged)
 *
 * The servers need the public origin to name the issuer and resources, so they are built lazily
 * from HUB_PUBLIC_ORIGIN. Without it (or without OAUTH_KV) the OAuth routes fail closed with 503
 * and the P1 API keeps working.
 */
import {
  OAuthAuthorizationServer, OAuthResourceServer, AuthorizationError, CimdFetchError, insufficientScope,
} from '@cloudflare/workers-oauth-provider';
import { handleRequest } from './worker.js';
import { handleAuthorize } from '../auth/owner-login.js';
import { isAllowedMcpCallback, isAllowedRegistrationCallback, isConfiguredLocalCallback, SCOPES, RESOURCE_PATHS, ALL_SCOPES } from '../auth/clients.js';
import {
  DESTINATIONS, redirectUriFor, localRedirectUriFor, appUrlFor, boardScope, destinationPaths, scopeAliases, syncDocs,
} from '../destinations.js';
import { handleManifestRequest, handleBoardRequest } from '../board/api.js';
import { handleBoardProposal } from '../board/proposals.js';
import { handleMcpRequest } from '../mcp/protocol.js';
import { handleInboxRequest } from '../inbox/api.js';
import { handleSyncRequest } from '../sync/api.js';
import { handleStickerbookRequest } from '../stickerbook/api.js';
import { cleanStickers } from '../stickerbook/store.js';
import { handleSpotify } from '../spotify/routes.js';
import { pollSpotify } from '../spotify/sync.js';
import { deleteExpiredTickets } from './store.js';

const ORIGIN = /^https:\/\/[a-z0-9.-]+(?::\d{1,5})?$/;
const OAUTH_PATHS = new RegExp(`^/(?:mcp|${DESTINATIONS.flatMap(destinationPaths).map((p) => p.slice(1)).join('|')}|authorize|oauth/|\\.well-known/oauth-)`);
const JSON_HEADERS = { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' };
const notConfigured = () => new Response(JSON.stringify({ error: 'OAuth is not configured' }), { status: 503, headers: JSON_HEADERS });
const forbidden = () => new Response(JSON.stringify({ error: 'Token is not valid for this Life Hub' }), { status: 403, headers: JSON_HEADERS });

/**
 * Shared checks: the token's owner must be the current owner, its role must match (one of `role` when it is a
 * list: a renamed app's current and old role), and it must carry one of the accepted scopes (the first is the one
 * asked for on step-up).
 */
function guard(env, ctx, role, scopes) {
  const props = ctx.props ?? {};
  const roles = Array.isArray(role) ? role : [role];
  // A token minted for a different owner (e.g. before HUB_OWNER_ID was rotated) is not valid here.
  if (!roles.includes(props.role) || !env.HUB_OWNER_ID || props.ownerId !== env.HUB_OWNER_ID) return forbidden();
  const accepted = Array.isArray(scopes) ? scopes : [scopes];
  if (!accepted.some((s) => ctx.auth?.scope?.includes(s))) return insufficientScope(ctx.auth, [accepted[0]]);
  if (!env.DB || typeof env.DB.prepare !== 'function') return notConfigured();
  return null;
}

export const mcpHandler = {
  async fetch(request, env, ctx) {
    // Grants from before hub:propose carry the per-destination scopes; tools check the specific one.
    const role = ctx.props?.role;
    if (!['claude', 'codex', 'chatgpt'].includes(role)) return forbidden();
    return guard(env, ctx, role, [SCOPES.HUB_PROPOSE, SCOPES.PROPOSE, SCOPES.KYEOKYEOI_PROPOSE]) ?? handleMcpRequest(request, {
      db: env.DB, ownerId: env.HUB_OWNER_ID, now: () => Date.now(), source: role,
      allowedOrigins: [env.HUB_PUBLIC_ORIGIN, role === 'claude' ? 'https://claude.ai' : 'https://chatgpt.com'],
      // Per-destination tools check these; grants made before a destination existed lack its scope.
      scopes: [...(ctx.auth?.scope ?? [])],
      // Card links open the destination app (only apps configured with a redirect URI).
      appUrls: Object.fromEntries(DESTINATIONS.filter((d) => !d.cardOnly).map((d) => [d.id, appUrlFor(env, d)]).filter(([, u]) => u)),
    });
  },
};

/**
 * One handler per destination app: `<path>/v1/sync*` is the device sync API and needs the app's sync scope
 * (an inbox-only token gets a step-up error); everything else under `<path>/v1` is the inbox API and needs
 * the inbox scope. A sync-only app has no inbox, so its other paths are 404.
 * Life Board (`boardClient`) also serves `/board/v1/tiles` (board:read) and uploads no tiles of its own.
 */
const APP_NAMES = Object.freeze(Object.fromEntries(DESTINATIONS.map((d) => [d.id, d.app])));
function destinationHandler(d) {
  // A renamed app keeps its old token role and scope spellings (`legacy.ids`).
  const roles = [d.role, ...(d.legacy?.ids ?? [])];
  const accepted = (scope) => scopeAliases(d, scope);
  return {
    async fetch(request, env, ctx) {
      const path = new URL(request.url).pathname;
      // The same handler serves the app's current path and its old alias paths.
      const base = destinationPaths(d).find((p) => path === p || path.startsWith(p + '/')) ?? d.path;
      const prefix = base + '/v1';
      const syncPrefix = prefix + '/sync';
      const boardPath = prefix + '/board';
      const tilesPath = prefix + '/tiles';
      const proposalsPath = prefix + '/proposals';
      if (d.boardClient && path === tilesPath) {
        return guard(env, ctx, roles, SCOPES.BOARD_READ) ?? handleBoardRequest(request, {
          db: env.DB, ownerId: env.HUB_OWNER_ID, now: () => Date.now(), appNames: APP_NAMES,
        });
      }
      if (d.boardClient && path === proposalsPath) {
        // Roulette proposals (P7_BOARD.md section 8): a board grant from before B5 lacks the scope → step-up, reconnect.
        return guard(env, ctx, roles, SCOPES.BOARD_PROPOSE) ?? handleBoardProposal(request, {
          db: env.DB, ownerId: env.HUB_OWNER_ID, now: () => Date.now(),
        });
      }
      if (boardScope(d) && (path === boardPath || path.startsWith(boardPath + '/'))) {
        // Board tiles (docs/P7_BOARD.md section 5): a grant from before P7 lacks the scope → step-up, the app reconnects.
        return guard(env, ctx, roles, accepted(boardScope(d))) ?? handleManifestRequest(request, {
          db: env.DB, ownerId: env.HUB_OWNER_ID, now: () => Date.now(), app: d.id, path: boardPath, legacyApps: d.legacy?.ids ?? [],
        });
      }
      // A named document (`sync.docs`) has its own versions under <path>/v1/sync/<name>, with the same scope.
      const doc = syncDocs(d).find((x) => path === syncPrefix + '/' + x.name || path.startsWith(syncPrefix + '/' + x.name + '/'));
      if (doc) {
        return guard(env, ctx, roles, accepted(d.sync.scope)) ?? handleSyncRequest(request, {
          db: env.DB, ownerId: env.HUB_OWNER_ID, now: () => Date.now(), destination: doc.key, prefix: syncPrefix + '/' + doc.name,
          limits: { maxBytes: doc.maxBytes, keep: doc.keep },
        });
      }
      if (d.sync && (path === syncPrefix || path.startsWith(syncPrefix + '/'))) {
        return guard(env, ctx, roles, accepted(d.sync.scope)) ?? handleSyncRequest(request, {
          db: env.DB, ownerId: env.HUB_OWNER_ID, now: () => Date.now(), destination: d.id, prefix: syncPrefix,
          limits: { maxBytes: d.sync.maxBytes, keep: d.sync.keep },
        });
      }
      if (!d.scope) return new Response(JSON.stringify({ error: 'Not found' }), { status: 404, headers: JSON_HEADERS });
      if (d.ownApi) return guard(env, ctx, roles, accepted(d.scope)) ?? handleStickerbookRequest(request, {
        db: env.DB, ownerId: env.HUB_OWNER_ID, now: () => Date.now(), prefix,
      });
      return guard(env, ctx, roles, accepted(d.scope)) ?? handleInboxRequest(request, {
        db: env.DB, ownerId: env.HUB_OWNER_ID, now: () => Date.now(), destination: d.id, prefix,
      });
    },
  };
}
/** One handler per destination app, keyed by destination id (the inbox handlers' historical name). */
export const inboxHandlers = Object.freeze(Object.fromEntries(DESTINATIONS.map((d) => [d.id, destinationHandler(d)])));
export const palateHandler = inboxHandlers.food;

export function createServers(origin) {
  const mcpResource = origin + RESOURCE_PATHS.MCP;
  const authorizationServer = new OAuthAuthorizationServer({
    issuer: origin,
    // A renamed app's old path stays a resource, so its existing grants and refreshes keep their audience.
    resources: [mcpResource, ...DESTINATIONS.flatMap(destinationPaths).map((p) => origin + p)],
    // Older MCP clients may omit `resource`; they mean the MCP endpoint.
    defaultResource: mcpResource,
    authorizeEndpoint: origin + '/authorize',
    tokenEndpoint: origin + '/oauth/token',
    clientRegistrationEndpoint: origin + '/oauth/register',
    // CIMD (Claude may use it; the destination apps do) needs the global_fetch_strictly_public flag. DCR is the fallback.
    clientIdMetadataDocumentEnabled: true,
    scopesSupported: [...ALL_SCOPES],
    // Grant lifetime: no practical expiry (docs/P6_SYNC.md section 7, "Grant lifetime"). The key must be present:
    // omitting it keeps the library's 30-day absolute default. The idle lifetime restarts at every refresh, which
    // also lifts grants issued under the old 30-day default on their next refresh. Revoking a grant and rotating
    // HUB_OWNER_ID still end access. Access tokens keep the library default (3,600 s).
    refreshTokenTTL: undefined,
    refreshTokenIdleTTL: 315360000, // 10 years, in seconds
    // DCR registrations never expire either (same section, "Client registration"); omitting the key keeps the
    // library's 90-day default. Records written under that default keep their stored KV expiry.
    clientRegistrationTTL: undefined,
    // DCR accepts one approved callback per client. Never permit mixed client callbacks.
    // Destination apps use their own CIMD documents, not DCR, except a local copy on a loopback callback.
    clientRegistrationCallback: ({ clientMetadata }) => {
      const uris = Array.isArray(clientMetadata.redirect_uris) ? clientMetadata.redirect_uris : [];
      if (uris.length !== 1 || !isAllowedRegistrationCallback(uris[0]))
        return { code: 'invalid_redirect_uri', description: 'Only approved Claude, Codex, ChatGPT or local app callbacks may register', status: 400 };
    },
    onError: ({ status, code }) => { if (status >= 500) console.warn('oauth error', status, code); },
  });
  const validateToken = (env) => (resource, token) => authorizationServer.validateToken(resource, token, env);
  const mcp = new OAuthResourceServer({
    resourceMetadata: { resource: mcpResource, authorization_servers: [origin] },
    requiredScopes: [SCOPES.HUB_PROPOSE], validateToken, handler: mcpHandler,
  });
  // One resource server per path of an app: its current path and, for a renamed app, its old one. A token issued
  // for either path of the same app is accepted on both, reported with the audience of the path it is used on, so
  // an app that switched paths keeps working with the grant it already holds.
  const resourceServer = (d, path) => {
    const own = origin + path;
    const siblings = destinationPaths(d).map((p) => origin + p);
    return new OAuthResourceServer({
      resourceMetadata: { resource: own, authorization_servers: [origin] },
      // The resource's base scope: the inbox scope, or the sync scope for a sync-only app. Sync routes of an app
      // with an inbox check their own scope again in destinationHandler. Life Board's base scope is board:read, so its
      // grants from before it had an inbox keep reading tiles. The library only checks the token's audience; scopes
      // (including a renamed app's old spellings) are checked in destinationHandler.
      requiredScopes: [d.boardClient ? SCOPES.BOARD_READ : (d.scope ?? d.sync.scope)],
      validateToken: siblings.length === 1 ? validateToken : (env) => async (_resource, token) => {
        for (const resource of siblings) {
          const validation = await authorizationServer.validateToken(resource, token, env);
          if (validation) return { ...validation, audience: own };
        }
        return null;
      },
      handler: inboxHandlers[d.id],
    });
  };
  const inboxes = new Map(DESTINATIONS.flatMap((d) => destinationPaths(d).map((p) => [p, resourceServer(d, p)])));
  return { authorizationServer, mcp, inboxes };
}

const under = (path, base) => path === base || path.startsWith(base + '/');

/**
 * DCR for a non-MCP callback: only a destination app's local-copy callback configured on this deployment. The OAuth
 * library's registration callback has no env, so the deployment-specific part is checked here first. Anything that
 * is not a well-formed single-callback registration is left to the library, which refuses it on its own.
 */
async function refuseUnconfiguredLocalRegistration(request, env) {
  if (request.method !== 'POST') return null;
  let uris;
  try { uris = (await request.clone().json())?.redirect_uris; } catch { return null; }
  if (!Array.isArray(uris) || uris.length !== 1 || isAllowedMcpCallback(uris[0]) || isConfiguredLocalCallback(env, uris[0])) return null;
  return new Response(JSON.stringify({ error: 'invalid_redirect_uri', error_description: 'Only approved Claude, Codex, ChatGPT or configured local app callbacks may register' }),
    { status: 400, headers: JSON_HEADERS });
}
const servers = new Map();

export default {
  async fetch(request, env, ctx) {
    const path = new URL(request.url).pathname;
    // Exact origin, no trailing slash: the deploy renderer validates it, and it must match the connector URL.
    const origin = typeof env.HUB_PUBLIC_ORIGIN === 'string' ? env.HUB_PUBLIC_ORIGIN : '';
    if (!ORIGIN.test(origin) || !env.OAUTH_KV) return OAUTH_PATHS.test(path) ? notConfigured() : handleRequest(request, env);

    let s = servers.get(origin);
    if (!s) { s = createServers(origin); servers.set(origin, s); }

    if (under(path, RESOURCE_PATHS.MCP) || under(path, '/.well-known/oauth-protected-resource' + RESOURCE_PATHS.MCP))
      return s.mcp.fetch(request, env, ctx);
    for (const d of DESTINATIONS) {
      for (const p of destinationPaths(d)) {
        if (under(path, p) || under(path, '/.well-known/oauth-protected-resource' + p)) {
          if (!redirectUriFor(env, d) && !localRedirectUriFor(env, d)) return notConfigured();
          return s.inboxes.get(p).fetch(request, env, ctx);
        }
      }
    }
    if (path === '/spotify' || path.startsWith('/spotify/')) return handleSpotify(request, env);
    if (path === '/authorize')
      return handleAuthorize(request, env, s.authorizationServer.getOAuthApi(env), { AuthorizationError, CimdFetchError });
    if (path === '/oauth/register') {
      const refused = await refuseUnconfiguredLocalRegistration(request, env);
      if (refused) return refused;
    }
    if (path.startsWith('/oauth/') || path.startsWith('/.well-known/'))
      return s.authorizationServer.fetch(request, env, ctx);
    return handleRequest(request, env);
  },
  /** Cron trigger (wrangler `triggers.crons`): hourly Spotify collection for music. Off unless configured. */
  async scheduled(_controller, env, ctx) {
    ctx.waitUntil(pollSpotify(env).catch((error) => console.warn('spotify poll failed', error?.message)));
    // Card tickets expire after 7 days; drop them so D1 stays small.
    if (env.DB) ctx.waitUntil(deleteExpiredTickets(env.DB, new Date().toISOString()).catch(() => {}));
    // 스티커북 pictures of an app that has not looked for 90 days.
    if (env.DB) ctx.waitUntil(cleanStickers(env.DB, new Date().toISOString()).catch(() => console.warn('sticker cleanup failed')));
  },
};
