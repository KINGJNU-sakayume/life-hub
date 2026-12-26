/**
 * Every destination app in one place. Adding an app means: an adapter (src/adapters/<id>.js), an entry
 * here, its id in core/candidates.js, its MCP tool(s), and an optional redirect variable in the deploy
 * config (scripts/render-wrangler-config.mjs, wrangler.example.jsonc, .github/workflows/deploy.yml).
 *
 * For each entry the hub serves an OAuth protected resource at `path` (scope `scope`, token role
 * `role`), a client profile chosen by the exact redirect URI in `redirectVar`, and the inbox API at
 * `<path>/v1`. Without the redirect variable the app's profile and API are off.
 * Optional: `card` (a Claude conversation card; `approve` only once the app syncs approved candidates),
 * `refKinds` (reference lists the app may upload for card pickers) and `listOnRequest` (candidate types the inbox
 * lists only when the app names them in `?types=`, so an app version that predates a type never receives it).
 *
 * Optional `sync` (docs/P6_SYNC.md): the app may keep one JSON document on this Hub, served at
 * `<path>/v1/sync`. `scope` is its own OAuth scope; `maxBytes` (default 1 MiB) and `keep` (default 10 versions)
 * override the limits in src/sync/api.js. `docs` names further documents of the same app, each with its own
 * versions, limits (`{ maxBytes?, keep? }`) and shape check, served at `<path>/v1/sync/<name>` with the same scope
 * and stored as `<id>:<name>` (syncDocs below; P6_SYNC.md section 12). An app with an inbox (`scope`) gets the sync scope as a second
 * required scope (since 2026-11-04; it was an opt-in checkbox before); a SYNC-ONLY app (no `scope`, `types`
 * or `adapter`, e.g. elosorter) has no inbox, candidates or card, and its sync scope is required. Sync-only
 * ids must never be added to the candidate destinations in src/core/candidates.js.
 *
 * Every app may also publish its board tiles (docs/P7_BOARD.md) at `<path>/v1/board` with the scope
 * `<id>:board` (boardScope below), granted with the app's other scopes.
 *
 * `cardOnly: true` marks an app without a review screen or web page (the workout phone app): its candidates are decided only
 * in Claude cards, so cards never link to it.
 *
 * `boardTiles: false` marks an app that never uploads board tiles, so it is never granted that scope.
 *
 * `boardClient: true` marks Life Board itself (P7 B4): it is a destination for `memo` candidates (approved in Claude
 * cards only) with a sync document for its layout, and it reads every app's tiles (`board:read`, /board/v1/tiles).
 * It never uploads tiles of its own, so it has no `board:board` scope. Its base scope is `board:read`, so grants from
 * stages B1–B3 keep reading tiles; its inbox answers 403 insufficient_scope until it reconnects.
 *
 * `ownApi: true` (스티커북) replaces the inbox API with the app's own one (src/server/index.js), and `checkEdit(before, after)`
 * throws when a card edit changes something the owner may not change there.
 *
 * Optional `legacy` keeps a renamed app working under its old names: `ids` (stored destination / board app names
 * and token roles), `paths` (OAuth resources and routes served by the same handler), `redirectVars` and
 * `localRedirectVars` (old deploy variables, read as fallbacks and still given a profile) and `keyName` (the name
 * MCP idempotency keys hash). Old scopes are the old id with the same suffix. No destination has one now (music's
 * `potcast` aliases were removed on 2026-12-03); a top-level `keyName` sets only the idempotency hash name.
 */
import { toFoodCandidate } from './adapters/food.js';
import { toKyeokyeoiCandidate } from './adapters/kyeokyeoi.js';
import { toMusicCandidate } from './adapters/music.js';
import { toAchievementCandidate } from './adapters/achievement.js';
import { toLetterbookxdCandidate } from './adapters/letterbookxd.js';
import { toSubCandidate } from './adapters/sub.js';
import { toAnimanCandidate } from './adapters/animan.js';
import { toDiaryrouletteCandidate } from './adapters/diaryroulette.js';
import { toBoardCandidate } from './adapters/board.js';
import { toDecisionCandidate } from './adapters/decision.js';
import { toWorkoutCandidate, checkWorkoutEdit } from './adapters/workout.js';
import { toStickerbookCandidate, checkStickerEdit } from './adapters/stickerbook.js';

export const DESTINATIONS = Object.freeze([
  {
    id: 'food', app: 'PALATE', role: 'palate', path: '/palate', scope: 'food:inbox', legacyProposeScope: 'food:propose',
    redirectVar: 'HUB_PALATE_REDIRECT_URI', localRedirectVar: 'HUB_PALATE_LOCAL_REDIRECT_URI', types: ['meal', 'wish'], adapter: toFoodCandidate, label: 'PALATE',
    // Conversation card (src/mcp/cards). PALATE saves `approved` candidates since its stage-2 release.
    card: { approve: true },
    grants: 'Life Hub 수신함의 <strong>음식 후보를 가져오고</strong>, PALATE에서 승인하거나 거절한 결과를 돌려보낼 수 있어요.',
  },
  {
    id: 'kyeokyeoi', app: '켜켜이', role: 'kyeokyeoi', path: '/kyeokyeoi', scope: 'kyeokyeoi:inbox', legacyProposeScope: 'kyeokyeoi:propose',
    redirectVar: 'HUB_KYEOKYEOI_REDIRECT_URI', localRedirectVar: 'HUB_KYEOKYEOI_LOCAL_REDIRECT_URI', types: ['memory', 'visit'], adapter: toKyeokyeoiCandidate, label: 'kyeokyeoi',
    // Conversation card; 켜켜이 saves `approved` candidates since its stage-2 release.
    card: { approve: true },
    // Reference lists the app may publish for card pickers (PUT /kyeokyeoi/v1/refs/<kind>).
    refKinds: ['regions'],
    grants: 'Life Hub 수신함의 <strong>추억·방문 후보를 가져오고</strong>, 켜켜이에서 승인하거나 거절한 결과를 돌려보낼 수 있어요.',
  },
  {
    id: 'music', app: 'music', role: 'music', path: '/music', scope: 'music:inbox',
    redirectVar: 'HUB_MUSIC_REDIRECT_URI', types: ['album_listening'], adapter: toMusicCandidate, label: 'music',
    // Optional: the same app run on the owner's computer (`npm run dev`), e.g. http://127.0.0.1:5173/lifehub/.
    // It registers itself by DCR for that loopback callback (RFC 8252) and gets the same profile; the consent page
    // warns that the grant goes to this computer.
    localRedirectVar: 'HUB_MUSIC_LOCAL_REDIRECT_URI',
    // Album card (track by track); the app records `approved` albums since its stage-7 release.
    card: { approve: true },
    // Renamed from `potcast` (2026-11-19); the old names were served as aliases until 2026-12-03 (migration 0013).
    // MCP idempotency keys of album proposals still hash the old name, so an album proposed before the rename
    // de-duplicates against the same proposal today. This is only the hash input, not a name the Hub answers to.
    keyName: 'potcast',
    grants: 'Life Hub 수신함의 <strong>앨범 감상 후보를 가져오고</strong>, music에서 승인하거나 거절한 결과를 돌려보낼 수 있어요.',
  },
  {
    id: 'achievement', app: '업적 라이브러리', role: 'achievement', path: '/achievement', scope: 'achievement:inbox',
    redirectVar: 'HUB_ACHIEVEMENT_REDIRECT_URI', localRedirectVar: 'HUB_ACHIEVEMENT_LOCAL_REDIRECT_URI', types: ['activity_record', 'achievement_definition'], adapter: toAchievementCandidate, label: 'achievement',
    // Record/achievement card; the app saves `approved` items since its stage-4 release.
    card: { approve: true },
    // The owner's category tree (ids, names, top-level group) for the card's category picker.
    refKinds: ['categories'],
    grants: 'Life Hub 수신함의 <strong>활동 기록·새 업적 후보를 가져오고</strong>, 카테고리 이름 목록을 공유하고, 업적 라이브러리에서 승인하거나 거절한 결과를 돌려보낼 수 있어요.',
  },
  {
    id: 'letterbookxd', app: '책장', role: 'letterbookxd', path: '/letterbookxd', scope: 'letterbookxd:inbox',
    redirectVar: 'HUB_LETTERBOOKXD_REDIRECT_URI', localRedirectVar: 'HUB_LETTERBOOKXD_LOCAL_REDIRECT_URI', types: ['reading_record', 'book_entry'], adapter: toLetterbookxdCandidate, label: 'letterbookxd',
    // Book entries (docs/P3_LETTERBOOKXD_BOOK_ENTRY.md) are listed only to an app that asks for them by name
    // (`GET …/candidates?types=reading_record,book_entry`), so a 책장 that does not know them yet never receives one.
    listOnRequest: ['book_entry'],
    // Reading card; the app records `approved` books since its stage-6 release.
    card: { approve: true },
    // The app's catalogue: works (id, title, author) and editions (id, publisher, "workId/volume").
    refKinds: ['works', 'editions'],
    // Reading logs sync as one document; the catalogue additions (books added through Life Hub or in the app) as a
    // second one, `catalog` (docs/P3_LETTERBOOKXD_BOOK_ENTRY.md section 5). The catalogue override stays on the device.
    sync: { scope: 'letterbookxd:sync', docs: { catalog: {} } },
    // Work titles and authors as long as a book entry's (200/100) so a long title never fails the whole upload.
    refLimits: { works: { label: 200, group: 100 } },
    grants: 'Life Hub 수신함의 <strong>독서 기록·책 등록 후보를 가져오고</strong>, 책 목록(제목·지은이·판본)을 공유하고, 책장에서 승인하거나 거절한 결과를 돌려보낼 수 있어요.',
  },
  {
    id: 'sub', app: '역 도장깨기', role: 'sub', path: '/sub', scope: 'sub:inbox',
    redirectVar: 'HUB_SUB_REDIRECT_URI', localRedirectVar: 'HUB_SUB_LOCAL_REDIRECT_URI', types: ['station_visit', 'station_draw'], adapter: toSubCandidate, label: 'sub',
    // Station card (draw + stamp); the app saves `approved` items since its stage-5 release.
    card: { approve: true },
    // lines (name, colour), stations (the public line-station list) and pool (what can be drawn now, which
    // reflects "unvisited only"). The card gets lines and stations, never the pool.
    refKinds: ['lines', 'stations', 'pool'], cardRefKinds: ['lines', 'stations'],
    refLimits: { stations: { items: 800, bytes: 49152 }, pool: { items: 800, bytes: 49152 } },
    grants: 'Life Hub 수신함의 <strong>역 방문·역 뽑기 후보를 가져오고</strong>, 노선·역 목록과 지금 뽑을 수 있는 역(아직 안 간 역 설정 반영)을 공유하고, 역 도장깨기에서 승인하거나 거절한 결과를 돌려보낼 수 있어요.',
  },
  {
    id: 'animan', app: 'AniMan', role: 'animan', path: '/animan', scope: 'animan:inbox',
    redirectVar: 'HUB_ANIMAN_REDIRECT_URI', localRedirectVar: 'HUB_ANIMAN_LOCAL_REDIRECT_URI', types: ['media_progress'], adapter: toAnimanCandidate, label: 'animan',
    // Progress card; the app marks `approved` progress since its stage-6 release.
    card: { approve: true },
    // Watch progress syncs as one document.
    sync: { scope: 'animan:sync' },
    // The app's catalogue: series id, title and accent colour, for the card's title list.
    refKinds: ['series'],
    grants: 'Life Hub 수신함의 <strong>애니·만화 진행 후보를 가져오고</strong>, 작품 목록(제목)을 공유하고, AniMan에서 승인하거나 거절한 결과를 돌려보낼 수 있어요.',
  },
  {
    id: 'diaryroulette', app: '일기 룰렛', role: 'diaryroulette', path: '/diaryroulette', scope: 'diaryroulette:inbox',
    redirectVar: 'HUB_DIARYROULETTE_REDIRECT_URI', localRedirectVar: 'HUB_DIARYROULETTE_LOCAL_REDIRECT_URI', types: ['daily_mission'], adapter: toDiaryrouletteCandidate, label: 'diaryroulette',
    // Roulette card; the app saves `approved` missions after its own day/cooldown checks.
    card: { approve: true },
    // The mission list and today's state (resting missions, a mission already drawn today) the app shares.
    refKinds: ['missions', 'state'],
    grants: 'Life Hub 수신함의 <strong>오늘의 미션 후보를 가져오고</strong>, 미션 목록과 오늘 상태(쉬는 미션·오늘 뽑은 미션)를 공유하고, 일기 룰렛에서 정한 결과를 돌려보낼 수 있어요. 일기 내용은 보내지 않아요.',
  },
  {
    id: 'decision', app: 'Decision', role: 'decision', path: '/decision', scope: 'decision:inbox',
    redirectVar: 'HUB_DECISION_REDIRECT_URI', localRedirectVar: 'HUB_DECISION_LOCAL_REDIRECT_URI', types: ['forecast', 'forecast_revision'], adapter: toDecisionCandidate, label: 'decision',
    // Forecast card; the app saves `approved` forecasts and revisions after its own lock and deadline checks.
    card: { approve: true },
    // The open forecasts (id, statement cut to 80, domain) so a revision can name its forecast; no probabilities.
    refKinds: ['forecasts'],
    // The whole decision journal syncs as one document (docs/P3_DECISION.md).
    sync: { scope: 'decision:sync' },
    grants: 'Life Hub 수신함의 <strong>예측·확률 수정 후보를 가져오고</strong>, 진행 중인 예측 목록(명제·분야)을 공유하고, 기록 전체를 다른 기기와 <strong>동기화</strong>하고, Decision에서 승인하거나 거절한 결과를 돌려보낼 수 있어요.',
  },
  {
    id: 'workout', app: 'workout', role: 'workout', path: '/workout', scope: 'workout:inbox',
    redirectVar: 'HUB_WORKOUT_REDIRECT_URI', types: ['workout_plan', 'run_plan'], adapter: toWorkoutCandidate, label: 'workout',
    // An iPhone app (docs/P3_WORKOUT.md): plans are approved only in Claude cards; the app applies `approved` ones.
    card: { approve: true }, cardOnly: true, boardTiles: false, checkEdit: checkWorkoutEdit,
    // The last 8 weeks of workouts and the routines, which Claude may read with its own scope (`workout:read`).
    sync: { scope: 'workout:sync' },
    grants: '최근 8주 <strong>운동 기록·메모·루틴 요약을 보관</strong>하고, Claude 대화 카드에서 <strong>승인한 운동 계획과 러닝 목표를 가져오고</strong>, 적용한 결과를 돌려보낼 수 있어요.',
  },
  {
    id: 'stickerbook', app: '스티커북', role: 'stickerbook', path: '/stickerbook', scope: 'stickerbook:inbox',
    redirectVar: 'HUB_STICKERBOOK_REDIRECT_URI', types: ['sticker_notes'], adapter: toStickerbookCandidate, label: 'stickerbook',
    // An iPhone app (docs/P3_STICKERBOOK.md) with its own API (src/stickerbook/api.js) instead of the inbox API: one card holds
    // many stickers, and approving takes only those still waiting. `checkEdit` keeps a card's stickers fixed.
    card: { approve: true }, cardOnly: true, boardTiles: false, ownApi: true, checkEdit: checkStickerEdit,
    grants: '설명을 부탁한 스티커의 <strong>줄인 그림·이름·한마디·날짜·동네를 맡기고</strong>, Claude 대화 카드에서 <strong>승인한 설명을 가져갈</strong> 수 있어요. 가져간 스티커의 그림은 Life Hub에서 지워져요.',
  },
  {
    // Sync-only: no inbox, candidates or card. The session lives on this Hub's private database.
    id: 'elosorter', app: 'ELO Sorter', role: 'elosorter', path: '/elosorter',
    redirectVar: 'HUB_ELOSORTER_REDIRECT_URI', localRedirectVar: 'HUB_ELOSORTER_LOCAL_REDIRECT_URI', label: 'elosorter',
    sync: { scope: 'elosorter:sync' },
    grants: 'ELO Sorter의 세션(곡·분류·비교 기록)을 이 Life Hub의 비공개 저장소에 <strong>보관하고 다른 기기에서 불러올 수</strong> 있어요. 내용은 공개 저장소에 올라가지 않아요.',
  },
  {
    // Life Board (docs/P7_BOARD.md): reads every app's tiles, keeps its layout, saves approved Claude memos.
    id: 'board', app: 'Life Board', role: 'board', path: '/board', scope: 'board:inbox',
    redirectVar: 'HUB_BOARD_REDIRECT_URI', localRedirectVar: 'HUB_BOARD_LOCAL_REDIRECT_URI', types: ['memo'], adapter: toBoardCandidate, label: 'board',
    // Memos are no longer proposed (the tool and its card were removed). The inbox stays so that the deployed board
    // site, which still asks for this scope, can fetch memos the owner approved earlier and send their receipts.
    sync: { scope: 'board:sync', maxBytes: 65536, keep: 10 },
    boardClient: true,
    grants: '각 앱이 올린 <strong>보드 타일 목록</strong>과 승인을 기다리는 제안 <strong>개수</strong>를 읽고, 보드 <strong>배치</strong>를 보관하고, Claude 대화 카드에서 <strong>승인한 메모</strong>를 가져오고, 룰렛으로 뽑은 역을 역 도장깨기에 <strong>제안</strong>할 수 있어요. 제안은 역 도장깨기에서 승인하기 전까지 기록이 되지 않고, 보드는 앱의 기록을 바꾸지 못해요.',
  },
]);

/** Names a named sync document may not take: they are paths of the app's main document. */
export const RESERVED_SYNC_DOC_NAMES = Object.freeze(['meta', 'versions']);
/** An app's named sync documents: `{ name, key, maxBytes, keep }`, `key` being the stored destination value. */
export const syncDocs = (destination) => Object.entries(destination.sync?.docs ?? {}).map(([name, limits]) => ({
  name, key: destination.id + ':' + name, maxBytes: limits.maxBytes, keep: limits.keep,
}));

/** The OAuth scope with which an app uploads its board manifest (docs/P7_BOARD.md section 5). */
export const boardScope = (destination) => (destination.boardClient || destination.boardTiles === false ? null : `${destination.id}:board`);

/** The scope Life Board needs for every request to its resource (tiles); its inbox and sync check their own. */
export const BOARD_READ_SCOPE = 'board:read';

const BY_ID = new Map(DESTINATIONS.flatMap((d) => [d.id, ...(d.legacy?.ids ?? [])].map((id) => [id, d])));
/** The destination for an id, or for one of its legacy ids. */
export const destinationById = (id) => BY_ID.get(id) ?? null;
/** The current id for a stored or legacy id; unknown ids are returned unchanged. */
export const canonicalDestinationId = (id) => BY_ID.get(id)?.id ?? id;
/** Every id a destination's rows and board manifests may carry: current first, then legacy. */
export const destinationIds = (destination) => [destination.id, ...(destination.legacy?.ids ?? [])];
/** Every resource path the destination answers on: current first, then legacy aliases. */
export const destinationPaths = (destination) => [destination.path, ...(destination.legacy?.paths ?? [])];
/** A scope and its legacy spellings (`<id>:board` → [`<id>:board`, `<old id>:board`]); other scopes are returned alone. */
export function scopeAliases(destination, scope) {
  if (!scope) return [];
  const prefix = destination.id + ':';
  if (!scope.startsWith(prefix)) return [scope];
  return [scope, ...(destination.legacy?.ids ?? []).map((id) => id + ':' + scope.slice(prefix.length))];
}
/** Only the legacy spellings of a scope. */
export const legacyScopes = (destination, scope) => scopeAliases(destination, scope).slice(1);

const HTTPS_URL = /^https:\/\/[a-z0-9.-]+(?::\d{1,5})?\/[^\s#?]*$/;
const validHttps = (value) => typeof value === 'string' && HTTPS_URL.test(value) && value.length <= 300;
/** Every valid redirect URI configured for an app (its variable, then legacy fallbacks), without duplicates. */
export function redirectUrisFor(env, destination) {
  const vars = [destination.redirectVar, ...(destination.legacy?.redirectVars ?? [])];
  return [...new Set(vars.map((v) => env[v]).filter(validHttps))];
}
/** A destination app's redirect URI comes from deploy config; null when unset or malformed. Legacy variables are a fallback. */
export function redirectUriFor(env, destination) {
  return redirectUrisFor(env, destination)[0] ?? null;
}

const LOOPBACK_URL = /^http:\/\/127\.0\.0\.1:\d{1,5}\/[A-Za-z0-9._~\/-]*$/;
/** An app callback on this computer: numeric IPv4 loopback, explicit port, a plain path (no query, fragment or dot segments). */
export function isLoopbackAppUrl(value) {
  return typeof value === 'string' && value.length <= 300 && LOOPBACK_URL.test(value) && !/\/\.\.?(?:\/|$)/.test(value);
}
/** Every valid local-copy callback configured for an app (`localRedirectVar`, then legacy fallbacks), without duplicates. */
export function localRedirectUrisFor(env, destination) {
  const vars = [destination.localRedirectVar, ...(destination.legacy?.localRedirectVars ?? [])].filter(Boolean);
  return [...new Set(vars.map((v) => env[v]).filter(isLoopbackAppUrl))];
}
/** A destination app's local-copy callback from deploy config (`localRedirectVar`); null when unset or malformed. */
export function localRedirectUriFor(env, destination) {
  return localRedirectUrisFor(env, destination)[0] ?? null;
}

/** The app's public start page for card links: the redirect URI's origin + first path segment. */
export function appUrlFor(env, destination) {
  const redirect = redirectUriFor(env, destination);
  if (!redirect) return null;
  const url = new URL(redirect);
  const first = url.pathname.split('/').filter(Boolean)[0];
  return url.origin + '/' + (first ? first + '/' : '');
}

/** Adapter validation failures (no user data in the message): reported as fixable input errors. */
export const ADAPTER_ERROR = new RegExp(`^(?:Invalid Life Hub|(?:Invalid|Unsupported) (?:${DESTINATIONS.map((d) => d.label).join('|')}) )`);
