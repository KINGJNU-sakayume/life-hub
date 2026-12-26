/**
 * Which OAuth clients may connect, and what each one gets.
 *
 * A profile is chosen ONLY by the exact redirect URI the OAuth library already validated for the
 * client, so a client cannot ask for another profile's scope or resource. Every profile receives
 * exactly its own scopes, for exactly its own resource.
 */
import {
  DESTINATIONS, redirectUrisFor, boardScope, BOARD_READ_SCOPE, isLoopbackAppUrl, localRedirectUrisFor, scopeAliases,
} from '../destinations.js';

export const CLAUDE_CALLBACK = 'https://claude.ai/api/mcp/auth_callback';
/** ChatGPT uses this stable callback when OAuth issuer identification is supported. */
export const CHATGPT_CALLBACK = 'https://chatgpt.com/connector_platform_oauth_redirect';
/** Legacy/no-issuer client registrations may use a unique, bounded callback suffix. */
export function isChatgptCallback(uri) {
  return uri === CHATGPT_CALLBACK ||
    (typeof uri === 'string' && /^https:\/\/chatgpt\.com\/connector\/oauth\/[A-Za-z0-9_-]{8,128}$/.test(uri));
}

/**
 * Codex CLI/IDE OAuth uses an RFC 8252 loopback callback. The port changes at each login;
 * without issuer identification its callback has a server-specific suffix.
 * Only the numeric IPv4 loopback host and Codex callback paths are permitted.
 */
export function isCodexCallback(value) {
  if (typeof value !== 'string') return false;
  try {
    const url = new URL(value);
    return url.protocol === 'http:' && url.hostname === '127.0.0.1' &&
      !url.username && !url.password && !url.search && !url.hash &&
      /^\/callback(?:\/[A-Za-z0-9_-]{8,80})?$/.test(url.pathname) &&
      (!url.port || (Number(url.port) >= 1 && Number(url.port) <= 65535)) &&
      url.href === value;
  } catch { return false; }
}

export const isAllowedMcpCallback = (uri) => uri === CLAUDE_CALLBACK || isCodexCallback(uri) || isChatgptCallback(uri);
/** A destination app's local-copy callback configured on this deployment (`localRedirectVar`). */
export const isConfiguredLocalCallback = (env, uri) => DESTINATIONS.some((d) => localRedirectUrisFor(env, d).includes(uri));
/**
 * What DCR may register, judged without env by the OAuth library's callback: an MCP callback, or a loopback app
 * callback. The worker's fetch handler first narrows the loopback case to exactly a configured local callback
 * (isConfiguredLocalCallback), and only that exact callback ever gets a profile (clientProfiles).
 */
export const isAllowedRegistrationCallback = (uri) => isAllowedMcpCallback(uri) || isLoopbackAppUrl(uri);

export const SCOPES = Object.freeze({
  /** One scope for every conversational proposal tool, so new destinations need no reconnect. */
  HUB_PROPOSE: 'hub:propose',
  /** Owner approval from a Claude conversation card (app-only tools + single-use ticket). Opt-in at consent. */
  HUB_APPROVE: 'hub:approve',
  /** Claude reads the workout summary the phone app uploaded (docs/P3_WORKOUT.md). Claude only, opt-in at consent. */
  WORKOUT_READ: 'workout:read',
  /** Claude sees the stickers waiting for a description, with their pictures (docs/P3_STICKERBOOK.md). Claude only, opt-in at consent. */
  STICKERBOOK_READ: 'stickerbook:read',
  /** Claude reads the recent records of every app together (docs/P9_RECAP.md); workouts only with `workout:read` too. Claude only, opt-in at consent. */
  RECAP_READ: 'recap:read',
  // Per-destination proposal scopes from earlier grants; still honored.
  PROPOSE: 'food:propose', KYEOKYEOI_PROPOSE: 'kyeokyeoi:propose',
  INBOX: 'food:inbox', KYEOKYEOI_INBOX: 'kyeokyeoi:inbox', MUSIC_INBOX: 'music:inbox',
  /** Life Board reads every app's board tiles (docs/P7_BOARD.md section 6). */
  BOARD_READ: BOARD_READ_SCOPE,
  /** Life Board's roulette sends a station draw to 역 도장깨기 as a proposal (P7_BOARD.md section 8). */
  BOARD_PROPOSE: 'board:propose',
});
export const RESOURCE_PATHS = Object.freeze({ MCP: '/mcp', PALATE: '/palate', KYEOKYEOI: '/kyeokyeoi', MUSIC: '/music', BOARD: '/board' });

/**
 * Every scope the authorization server knows: MCP proposals, legacy scopes, destination inboxes and sync, and the
 * old spellings of a renamed app's scopes, which older grants still carry.
 */
export const ALL_SCOPES = Object.freeze([
  SCOPES.HUB_PROPOSE, SCOPES.HUB_APPROVE, SCOPES.WORKOUT_READ, SCOPES.STICKERBOOK_READ, SCOPES.RECAP_READ,
  ...DESTINATIONS.flatMap((d) => scopeAliases(d, d.scope)),
  ...DESTINATIONS.filter((d) => d.sync).flatMap((d) => scopeAliases(d, d.sync.scope)),
  ...DESTINATIONS.filter((d) => d.legacyProposeScope).map((d) => d.legacyProposeScope),
  ...DESTINATIONS.flatMap((d) => scopeAliases(d, boardScope(d))), SCOPES.BOARD_READ, SCOPES.BOARD_PROPOSE,
]);

/** Shown under the grant text on the consent page of an app that syncs (P6_SYNC.md section 7). */
const SYNC_NOTE = '이 앱의 기록을 Life Hub의 비공개 저장소에 보관하고 다른 기기에서 불러올 수 있어요. 내용은 공개 저장소에 올라가지 않아요.';
/** Life Board's consent page (P7_BOARD.md sections 6–7). */
const BOARD_CLIENT_NOTE = '보드 배치(어떤 타일을 어디에 어떤 크기로)와 승인한 Claude 메모를 Life Hub의 비공개 저장소에 보관해 다른 기기에서도 같게 보여요.';
/** Shown on every app's consent page (P7_BOARD.md section 5): the board-tile upload scope comes with the app. */
const BOARD_NOTE = 'Life Board에 보여줄 이 앱의 최근 흐름(타일 목록)을 올릴 수 있어요. 목록은 Life Hub에 앱마다 최신 하나만 보관돼요.';

/**
 * The OAuth profile of one destination app. An app with an inbox and sync gets both scopes as required scopes
 * (since 2026-11-04; sync was an opt-in checkbox before, and those grants are left as they are); an app with an
 * inbox only gets its inbox scope; a sync-only app (no inbox) gets the sync scope as its one required scope.
 */
function destinationProfile(d, redirectUri) {
  const profile = {
    id: d.role, role: d.role, redirectUri, resourcePath: d.path,
    // A renamed app also answers on its old resource paths (`legacy.paths`); see profileFor.
    ...(d.legacy?.paths?.length ? { legacyResourcePaths: d.legacy.paths, destination: d } : {}),
    scopes: d.boardClient ? [SCOPES.BOARD_READ, d.sync.scope, d.scope, SCOPES.BOARD_PROPOSE] : [d.scope, d.sync?.scope, boardScope(d)].filter(Boolean),
    allowMissingResource: false, title: d.app, grants: d.grants,
    notes: d.boardClient ? [BOARD_CLIENT_NOTE] : [d.scope && d.sync ? SYNC_NOTE : null, boardScope(d) ? BOARD_NOTE : null].filter(Boolean),
  };
  return profile;
}

export function clientProfiles(env) {
  const profiles = [{
    id: 'claude', role: 'claude', redirectUri: CLAUDE_CALLBACK,
    resourcePath: RESOURCE_PATHS.MCP, scopes: [SCOPES.HUB_PROPOSE],
    // Granted only when the owner ticks it on the consent page (with the password). Claude only.
    optionalScopes: [{
      scope: SCOPES.HUB_APPROVE,
      label: 'Claude 대화 카드에서 승인도 허용',
      detail: '카드의 「승인」·「거절」 버튼으로만 쓸 수 있고, Claude가 스스로 승인할 수는 없어요. 승인한 기록은 다음에 앱을 열 때 저장돼요.',
    }, {
      scope: SCOPES.WORKOUT_READ,
      label: '운동 기록 읽기',
      detail: 'workout 앱이 올린 최근 8주의 운동 기록·메모·루틴을 Claude가 대화에서 읽을 수 있어요. 읽은 내용은 대화로 전달돼요.',
    }, {
      scope: SCOPES.STICKERBOOK_READ,
      label: '스티커 보기',
      detail: '스티커북 앱이 설명을 부탁한 스티커의 줄인 그림·이름·한마디·날짜·동네를 Claude가 대화에서 볼 수 있어요. 본 내용은 대화로 전달돼요.',
    }, {
      scope: SCOPES.RECAP_READ,
      label: '최근 기록 모아 보기',
      detail: '최근 7일·30일에 앱들에 저장된 기록의 제목·날짜·건수(책·애니·예측·식사·추억·방문·활동·역·앨범·일기 미션)를 Claude가 대화에서 읽을 수 있어요. 운동은 「운동 기록 읽기」도 켠 경우에만 들어가요. 읽은 내용은 대화로 전달돼요.',
    }],
    // Older MCP clients may omit `resource`; the authorization server defaults it to /mcp.
    allowMissingResource: true,
    title: 'Claude',
    grants: '음식·추억·방문·음악 감상·활동·독서·역 방문·애니 진행·예측 기록과 운동 계획·스티커 설명 후보를 Life Hub 수신함에 <strong>제안</strong>할 수 있어요. 제안은 각 앱에서 직접 승인하기 전까지 실제 기록이 되지 않아요.',
  }];
  // Every configured callback of an app gets the app's profile: its variable and, for a renamed app, the old
  // variable too (`legacy.redirectVars`), so both addresses keep connecting.
  for (const d of DESTINATIONS) {
    for (const uri of [...redirectUrisFor(env, d), ...localRedirectUrisFor(env, d)]) profiles.push(destinationProfile(d, uri));
  }
  return profiles;
}

/** The profile for an authorization request, or null if the request must be refused. */
export function profileFor(env, authRequest) {
  const profile = clientProfiles(env).find((p) => p.redirectUri === authRequest.redirectUri) ??
    (isChatgptCallback(authRequest.redirectUri) ? {
      id: 'chatgpt', role: 'chatgpt', redirectUri: authRequest.redirectUri,
      resourcePath: RESOURCE_PATHS.MCP, scopes: [SCOPES.HUB_PROPOSE],
      allowMissingResource: true, title: 'ChatGPT',
      grants: '독서·음식·추억·활동 등 개인 기록의 <strong>후보</strong>를 Life Hub에 제안할 수 있어요. 각 사이트에서 승인하기 전까지 실제 기록은 변경되지 않아요.',
    } : null) ??
    (isCodexCallback(authRequest.redirectUri) ? {
      id: 'codex', role: 'codex', redirectUri: authRequest.redirectUri,
      resourcePath: RESOURCE_PATHS.MCP, scopes: [SCOPES.HUB_PROPOSE],
      allowMissingResource: true, title: 'Codex',
      grants: '개인 기록 후보를 Life Hub 수신함에 <strong>제안</strong>할 수 있어요. 각 앱에서 직접 승인하기 전까지 실제 기록은 바뀌지 않아요.',
    } : null);
  if (!profile) return null;
  const expected = env.HUB_PUBLIC_ORIGIN + profile.resourcePath;
  if (authRequest.resource === undefined ? !profile.allowMissingResource : authRequest.resource !== expected) {
    // An app from before its rename asks for its old resource: same profile, bound to that resource,
    // with the scopes spelled as it knows them . New requests for the current resource get the current ones.
    const legacyPath = (profile.legacyResourcePaths ?? []).find((p) => authRequest.resource === env.HUB_PUBLIC_ORIGIN + p);
    if (!legacyPath) return null;
    const d = profile.destination;
    const old = d.legacy.paths.indexOf(legacyPath);
    return { ...profile, resourcePath: legacyPath, scopes: profile.scopes.map((s) => scopeAliases(d, s)[1 + old] ?? s) };
  }
  return profile;
}
