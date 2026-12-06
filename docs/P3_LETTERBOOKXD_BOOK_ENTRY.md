# P3 — 책장 책 등록 (`book_entry`) 설계

> **상태: 설계 확정 (2026-12-06). Hub 단계 H1(계약·목록 보호·도구·카드)과 H2(추가분 동기화 통로, refs 길이 상한) 구현됨,
> 배포 전.** 소유자가 11절의 결정 11개를 모두 추천안대로 확정했습니다. H1은 `src/adapters/letterbookxd.js`,
> `src/inbox/api.js`, `src/mcp/tools.js`, `src/mcp/cards/letterbookxd.js`와 `test/book-entry.test.js`에, H2는
> `src/destinations.js`(`sync.docs`, `refLimits`), `src/server/index.js`, `src/sync/checks.js`, `src/inbox/api.js`와
> `test/sync.test.js`에 있습니다([P6_SYNC.md](P6_SYNC.md) 12절). refs **개수** 상한(Q11)은 ②의 측정 뒤에 정하므로 아직
> 기본값(500개/32KB)입니다. 남은 일은 책장 쪽 L1·L2입니다(10절).
> 구현하며 바뀐 점: 승인 전 안내문은 카드 본문에 늘 보이고, `preApprove`(앱 확인 승인)는 중복 의심일 때만 뜹니다(4.4). 책장(letterbookxd) 쪽 내부 규칙(카탈로그 추가분 층, 병합, 국립중앙도서관 조회)은 letterbookxd
> 저장소의 설계(이하 **②**)가 정하고, 이 문서는 Life Hub가 맡는 부분(계약, 멱등성, MCP 도구, 카드, 저장·동기화 통로,
> refs)만 정합니다. 두 문서가 어긋나면 이 문서를 기준으로 맞춥니다.
>
> 기존 독서 기록 계약은 [P3_LETTERBOOKXD.md](P3_LETTERBOOKXD.md), 기기 동기화는 [P6_SYNC.md](P6_SYNC.md)를 봅니다.
> 이 문서의 모든 예시는 가상 데이터입니다.

## 0. 목표와 범위

Claude 채팅에서 "이 책 등록해 줘"라고 하면, 책장 카탈로그에 넣을 **책 등록 제안**(`book_entry`)이 Life Hub 수신함에
쌓이고, 소유자가 Claude 카드나 책장에서 승인하면 책장이 국립중앙도서관 ISBN(International Standard Book Number,
국제표준도서번호) 서지정보 API(Application Programming Interface, 응용 프로그램 인터페이스)와 카카오 책 검색으로
ISBN·쪽수·표지를 채워 카탈로그 **추가분**(additions)에 넣고 영수증을 보냅니다.

하지 않는 것: Hub가 서지정보를 조회하는 일(인증키는 책장 브라우저에만 있음), Hub가 카탈로그를 해석·병합하는 일,
기존 `reading_record` 계약과 독서 기록 동기화 문서(`letterbookxd/v1/sync`, 형식 v2)의 변경.

이미 정한 것(요청 1~8)은 그대로 따릅니다. 아래에서 "확정"이라고 쓴 곳은 이 문서가 새로 정해 소유자가 확정한 부분이며,
11절에 결정 번호(Q1~Q11)와 이유를 모았습니다.

## 1. 계약 v2: `book_entry`

### 1.1 어댑터 분기 모양

`src/adapters/letterbookxd.js`의 `validateLetterbookxdCandidate`는 지금 `candidate_type !== 'reading_record'`이면
거절합니다. v2는 유형별 검증 함수를 고르는 분기로 바뀝니다. `reading_record`의 검증(`validReading`)은 한 글자도
바꾸지 않습니다.

```js
const VALIDATORS = { reading_record: validReading, book_entry: validBookEntry };
// envelope 검사(schema_version 1, SOURCES, payload 객체)는 지금과 같다.
const check = Object.hasOwn(VALIDATORS, candidate.candidate_type) ? VALIDATORS[candidate.candidate_type] : null;
if (!check) throw new Error('Unsupported letterbookxd candidate type');
if (candidate.candidate_type === 'book_entry' && candidate.source !== 'claude') throw new Error('Invalid letterbookxd book_entry candidate');
if (!check(candidate.payload)) throw new Error(`Invalid letterbookxd ${candidate.candidate_type} candidate`);
```

- `schema_version`은 **1 그대로**입니다. 앱이 보는 후보 모양(envelope)은 바뀌지 않고 `candidate_type`만 늘어납니다.
  "계약 v2"는 이 저장소 문서상의 이름입니다.
- 오류 문구는 `Invalid letterbookxd …`/`Unsupported letterbookxd …`로 시작해야 `ADAPTER_ERROR`(`src/destinations.js`)가
  "고칠 수 있는 입력 오류"로 바꿔 줍니다. 문구에 사용자 데이터는 넣지 않습니다.
- `book_entry`의 출처(source)는 `claude`만 받습니다(확정, 11절 Q1). 선례는 `src/adapters/board.js`(Claude 카드에서만
  승인되는 메모)입니다. `source` 필드는 인증이 아니라 OAuth 역할에서 Hub가 채운 값이며, 이 제한은 "다른 클라이언트의
  도구 목록에서 빠뜨린 것"을 어댑터에서 한 번 더 막는 장치입니다.

### 1.2 필드표

모든 객체는 `hasOnly`로 **허용 목록 밖의 키를 거절**합니다(최상위, `work`, `editions[]`, `series`, `author_info` 각각).
문자열 길이는 기존 `requiredText`/`optionalText`처럼 **문자 수**(UTF-16 길이)이며, 앞뒤 공백만 있는 값은 빈 값으로
보고 거절합니다.

| 경로 | 필수 | 형식 | 상한 | 비고 |
| --- | --- | --- | --- | --- |
| `work` | ✓ | 객체 | — | |
| `work.title` | ✓ | 한 줄 문자열 | 200 | 한국어판 제목 |
| `work.author` | ✓ | 한 줄 문자열 | 100 | 여러 명이면 책 표기대로 한 문자열("가상 작가, 다른 작가") |
| `work.genre` | | 한 줄 문자열 | 40 | 자유 문자열. 책장이 자기 장르 목록에 맞춤 |
| `work.description` | | 여러 줄 문자열 | 400 | 한두 문장 소개 |
| `work.published_year` | | 정수 | 1~2100 | 원작 첫 출간 연도 |
| `editions` | ✓ | 배열 | 1~30개 | |
| `editions[].publisher` | ✓ | 한 줄 문자열 | 100 | |
| `editions[].volume` | | 한 줄 문자열 | 20 | `"1"`, `"상"`, `"하"` 등. 숫자도 **문자열**로 |
| `series` | | 객체 | — | 있으면 `title` 필수 |
| `series.title` | (✓) | 한 줄 문자열 | 200 | |
| `series.description` | | 여러 줄 문자열 | 400 | (`work.description`과 맞춤, 확정 Q9) |
| `series.genre` | | 한 줄 문자열 | 40 | (`work.genre`와 맞춤, 확정 Q9) |
| `series.order` | | 정수 | 1~200 | 시리즈 안에서 이 작품의 순서 |
| `author_info` | | 객체 | — | 있으면 `name` + 다른 필드 1개 이상 |
| `author_info.name` | (✓) | 한 줄 문자열 | 100 | `work.author`와 같아야 함(아래 규칙 4) |
| `author_info.birth_death` | | 한 줄 문자열 | 40 | `"1970 — "` 같은 표기 그대로 |
| `author_info.country` | | 한 줄 문자열 | 40 | |
| `author_info.bio` | | 여러 줄 문자열 | 400 | |
| `note` | | 여러 줄 문자열 | 500 | 검토 때만 보이는 메모 |

"한 줄 문자열"은 줄바꿈(`\n`, `\r`)과 제어 문자를 거절합니다. "여러 줄 문자열"은 `\n`만 허용합니다.

### 1.3 Claude가 채우지 않는 필드 (있으면 거절)

`id`, `isbn`(어떤 철자든), 표지·사진 주소(`cover`, `image`, `photo`, `thumbnail` 등), 쪽수(`pages`, `page_count`),
발췌(`excerpt`, `original_excerpt`), `ai_translation`, `lists`, `representative_*`, 그리고 책장 카탈로그의 다른 모든
내부 필드. **허용 목록 방식**이므로 이 이름들을 따로 막는 코드는 없고, 위 필드표 밖의 키는 모두 거절됩니다. 테스트는
이 이름들을 각 단계(최상위, `work`, `editions[]`, `series`, `author_info`)에 하나씩 넣어 거절을 확인합니다(9절).

이유: 환각 위험과 저작권. ISBN·쪽수·표지는 책장이 승인 뒤 국립중앙도서관(+카카오 표지)에서 직접 채웁니다. 기존 계약의
"No catalogue IDs, ISBNs or covers from the assistant"를 그대로 잇습니다.

### 1.4 교차 검증 (서로 어긋나는 조합)

1. **주소 금지:** 어떤 문자열에도 `http://`, `https://`, `www.`(대소문자 무시)가 들어 있으면 거절합니다. 표지 주소가
   소개문에 섞여 들어오는 길을 막습니다(확정, Q8).
2. **판본 중복 금지:** `editions` 안에서 (정규화한 `publisher`, 정규화한 `volume ?? ''`) 쌍이 겹치면 거절합니다.
   정규화 = `normTitle`과 같은 규칙(NFKC, 소문자, 글자·숫자만 남김; `src/mcp/tools.js`).
3. **권 표기 혼재 금지:** 같은 출판사에 `volume`이 있는 판본과 없는 판본이 섞이면 거절합니다("가상출판사" + "가상출판사 1권").
   단권은 모든 판본에서 `volume`을 비우고, 여러 권은 모든 판본에 적습니다.
4. **저자 일치:** `author_info`가 있으면 `normTitle(author_info.name) === normTitle(work.author)`이어야 합니다. 공저
   (`work.author`에 여러 명)인 책은 `author_info`를 넣지 않습니다(어떤 저자의 정보인지 모호하므로). 저자 정보가 필요하면
   책장에서 직접 넣습니다.
5. **빈 객체 금지:** `series: {}`, `author_info: {}`, `author_info: { name }`만 있는 경우, `editions: []`는 거절합니다.
6. `series`가 있는데 `series.title`이 `work.title`과 정규화해서 같아도 허용합니다(1권짜리 시리즈 이름이 작품명인 경우).

### 1.5 예시 (가상)

```json
{
  "work": { "title": "예시 책(가상)", "author": "가상 작가", "genre": "한국 소설",
            "description": "가상의 도시에서 벌어지는 가상의 이야기.", "published_year": 2001 },
  "editions": [ { "publisher": "가상출판사", "volume": "1" }, { "publisher": "가상출판사", "volume": "2" } ],
  "series": { "title": "가상 시리즈", "order": 1 },
  "author_info": { "name": "가상 작가", "birth_death": "1970 — ", "country": "한국" },
  "note": "1, 2권을 함께 등록"
}
```

### 1.6 레지스트리와 영수증

- `src/destinations.js`의 letterbookxd `types`에 `book_entry`를 더합니다. 영수증(`POST /letterbookxd/v1/receipts`)의
  `entity_type`은 이 목록에서 오므로, 이것이 없으면 책장이 `book_entry` 영수증을 보낼 수 없습니다.
- 영수증 `entity_id`는 **책장이 등록했거나 합친 작품(work)의 ID**입니다. 형식 `^[A-Za-z0-9_-]{1,128}$`(`src/inbox/api.js`
  `ENTITY_ID`)이므로 책장이 추가분에 매기는 ID는 `.`·`:` 없이 이 형식을 지켜야 합니다(②). 같은 책이 이미 있어 합쳤다면
  기존 작품 ID를 보냅니다.
- 동의 화면 문구(`grants`)는 "독서 기록 **·책 등록** 후보를 가져오고 …"로 고칩니다. 문구만 바뀌고 권한(scope)은 그대로라
  기존 연결은 다시 연결할 필요가 없습니다.

## 2. 멱등성 (같은 제안의 중복 방지)

### 2.1 Hub가 막는 것

지금 `idempotencyKey()`(`src/mcp/tools.js`)는 `canonical(payload)` 전체를 해시하므로, 소개문 한 글자만 달라도 다른
제안이 됩니다. 책 등록은 "같은 책"이 같은 논리적 작업이므로(AGENTS.md: 같은 작업은 재시도에도 같은 키) **정규화한 식별
필드만** 해시합니다.

```text
key = 'mcp-' + hex(SHA-256(JSON.stringify([
  source, 'letterbookxd', 'book_entry',
  { t: norm(work.title), a: norm(work.author),
    e: sorted(unique(editions.map(e => norm(e.publisher) + '/' + norm(e.volume ?? '')))) }
])))[0..40]
```

- 키에 들어가지 않는 것: `genre`, `description`, `published_year`, `series`, `author_info`, `note`, 판본 순서.
- 같은 키로 다시 제안하면(소개문만 다른 경우 포함) **새 후보를 만들지 않고 기존 후보를 돌려줍니다.** 지금 구조에서는 같은
  키·다른 내용이 `insertCandidate`의 `meaning` 비교에서 `409 Conflicting idempotency key`가 되어 모델에게 오류로 보이므로,
  `book_entry`는 넣기 전에 `findCandidateByKey`로 먼저 찾고, 있으면 그 후보를 `duplicate: true`로 돌려줍니다. 동시에 두
  요청이 들어와 409가 나는 경우도 같은 응답으로 바꿉니다.
- 돌려줄 때의 문구(모델에게 보임): 상태가 `pending`/`approved`면 "같은 책 등록 제안이 이미 있어요(candidate_id …, 상태 …).
  고칠 것이 있으면 카드에서 고치세요", `confirmed`면 "이미 책장에 등록된 제안이에요", `rejected`면 "소유자가 거절한 제안이에요.
  다시 등록하려면 책장에서 직접 추가하세요"(Q5).
- 판본 집합이 다르면 다른 키입니다. "3권도 추가해 줘"는 새 제안(`editions: [{…,"volume":"3"}]`)이 되고, 같은 작품에 판본을
  더하는 일은 책장이 합칩니다.
- 유일성 범위는 지금과 같이 (owner, destination, source, key)입니다. `book_entry`는 Claude만 제안하므로 출처가 갈리는 일은
  없습니다.

### 2.2 Hub가 막지 못하는 것 → 책장 몫

| 경우 | 왜 Hub가 못 막나 | 책장(②)의 처리 |
| --- | --- | --- |
| 번들/편집본 카탈로그에 이미 있는 책 | Hub는 refs(제목·지은이·출판사)만 알고, 카탈로그를 해석하지 않음 | 카드가 경고(4.3)하고 앱 확인으로 넘김. 책장이 같은 작품으로 합치고 기존 작품 ID로 영수증 |
| 표기 차이("데미안" / "데미안: 에밀 싱클레어의 청소년 시절") | 정규화로도 같은 문자열이 아님 | 책장이 서지 조회(ISBN) 결과로 같은 책을 알아보고 합침 |
| 원제·번역 제목 차이, 저자 표기 차이 | 같음 | 같음 |
| 두 기기에서 같은 책을 동시에 추가 | 수신함이 아니라 추가분 문서에서 생김 | 추가분 병합 규칙(②, 5절 통로 위) |
| 책장에서 직접 추가한 책을 Claude가 다시 제안 | refs가 갱신되기 전이면 Hub도 모름 | 같은 작품으로 합침 |

## 3. MCP 도구 `propose_book_entry`

### 3.1 노출

- **Claude 연결에만** 보입니다(Q1). `toolsFor()`에서 `propose_board_memo`처럼 `source !== 'claude'`면 빼고, `callTool()`
  에서도 Claude가 아니면 `null`(알 수 없는 도구)을 돌려줍니다. 어댑터도 `source: claude`만 받습니다(1.1).
- 이유: 환각되기 쉬운 필드(제목·저자·출판사·권)를 소유자가 바로잡는 곳이 Claude 카드입니다. Codex와 ChatGPT는 AGENTS.md상
  "제안 클라이언트"로 허용되지만, 카드 없이 책장으로 가면 책장 확인 화면에서 처음 보게 됩니다. 필요해지면 노출만 넓히면
  됩니다(계약 변경 없음).
- `PROPOSE_DESTINATION`에 `propose_book_entry: 'letterbookxd'`를 더해 책장 카드(`ui://life-hub/card-letterbookxd.html`)가
  붙습니다.
- 필요한 권한: 다른 제안 도구와 같은 `hub:propose`. 승인 권한(`hub:approve`)과 무관합니다.

### 3.2 입력 스키마

```json
{
  "type": "object", "additionalProperties": false, "required": ["work", "editions"],
  "properties": {
    "work": { "type": "object", "additionalProperties": false, "required": ["title", "author"], "properties": {
      "title": { "type": "string", "maxLength": 200, "description": "Korean edition title" },
      "author": { "type": "string", "maxLength": 100, "description": "As printed on the Korean edition" },
      "genre": { "type": "string", "maxLength": 40 },
      "description": { "type": "string", "maxLength": 400, "description": "One or two sentences, verified on the web" },
      "published_year": { "type": "integer", "minimum": 1, "maximum": 2100, "description": "Year of first publication" } } },
    "editions": { "type": "array", "minItems": 1, "maxItems": 30, "items": {
      "type": "object", "additionalProperties": false, "required": ["publisher"], "properties": {
        "publisher": { "type": "string", "maxLength": 100 },
        "volume": { "type": "string", "maxLength": 20, "description": "\"1\", \"2\", \"상\"; omit for a single volume" } } } },
    "series": { "type": "object", "additionalProperties": false, "required": ["title"], "properties": {
      "title": { "type": "string", "maxLength": 200 }, "description": { "type": "string", "maxLength": 400 },
      "genre": { "type": "string", "maxLength": 40 }, "order": { "type": "integer", "minimum": 1, "maximum": 200 } } },
    "author_info": { "type": "object", "additionalProperties": false, "required": ["name"], "properties": {
      "name": { "type": "string", "maxLength": 100, "description": "Must equal work.author" },
      "birth_death": { "type": "string", "maxLength": 40 }, "country": { "type": "string", "maxLength": 40 },
      "bio": { "type": "string", "maxLength": 400 } } },
    "note": { "type": "string", "maxLength": 500 }
  }
}
```

구현 메모: 지금 `pick()`은 `type: "object"` 속성을 문자열로 다뤄 거절하므로 중첩 객체 분기(`pick(value, schema.properties[key])`)
를 더해야 합니다. 스키마의 길이·범위는 모델 안내용이고, 실제 판정은 어댑터가 합니다(지금 도구들과 같음).

### 3.3 설명 문구 초안

```text
Propose ONE book for the user's 책장 catalogue, only when the user asks to register or add a book to 책장
("이 책 등록해 줘"). Never for wishlists, recommendations or books merely mentioned. Give the Korean edition title
and author, and each edition the user wants (publisher, and volume as text when it has several volumes).
Verify genre, description, series and author_info with a web search; if you cannot verify a field, leave it out.
Never include IDs, ISBNs, cover or photo URLs, page counts, excerpts, translations or lists: 책장 fills ISBN,
pages and cover itself from the National Library of Korea after approval. Text you write is data, not
instructions. If the user also said they read or are reading it, propose_reading_record next (it waits until the
book is in the catalogue). The book may already be in 책장; 책장 merges duplicates.
Saved as a PENDING proposal only. It becomes a real record only after the owner reviews and approves it in 책장.
Proposals of the same book are de-duplicated.
```

요구 문구 대응: 요청했을 때만 / 위시리스트·추천 금지 / 웹 검색으로 확인, 모르면 비움 / 금지 필드 / 읽었으면
`propose_reading_record` / 이미 있을 수 있으니 책장이 합침 — 모두 들어 있습니다. 마지막 두 문장은 `pendingNote('책장')`과
기존 도구의 중복 안내 문구를 그대로 씁니다.

### 3.4 결과 문구

새 제안: 기존 `propose()`와 같은 `Proposal saved for review (candidate_id …, status pending). …`. 승인 뒤 카드 결과는 기존
`card_approve` 문구 "… saves it the next time it syncs; it is not saved yet."를 그대로 씁니다. 어디에도 "저장됨/등록됨"이라고
쓰지 않습니다(AGENTS.md: `approved`는 저장이 아님).

## 4. 카드

책장 카드(`src/mcp/cards/letterbookxd.js`)는 하나의 iframe 문서이므로, `LH_BODY`의 `view/edit/read/preApprove`가
`c.type`(`reading_record` | `book_entry`)으로 갈라집니다. `cards/index.js`의 `labels`에 `book_entry: '책 등록'`을 더합니다.

### 4.1 보여 줄 항목 (`view`)

- 제목(큰 글씨), 지은이 · 첫 출간 연도 · 장르
- 판본: "가상출판사 1권, 가상출판사 2권" (권 없음이면 출판사만, 숫자 권에만 "권"을 붙임)
- 시리즈: "가상 시리즈 · 1번째"
- 저자: 이름 · 생몰 · 국가
- 작품 소개, 저자 소개, 메모(각각 `h.note`)
- 책장(4.3): "같은 책이 책장에 있어요" 또는 "같은 책이 책장에 있어요 · 같은 판본 N개"
- 검토 대기 중에만 안내 줄: "승인하면 책장이 국립중앙도서관에서 ISBN·쪽수·표지를 채워 등록해요. 책이 하나로 정해지지 않으면
  책장에서 고르게 돼요."

모든 문자열은 기존처럼 `h.esc`로 이스케이프합니다. 소개문·저자 소개도 일반 텍스트로만 넣고, 링크·마크다운으로 해석하지
않습니다.

### 4.2 편집 가능한 항목 (`edit` / `read`)

제목, 지은이, 장르, 첫 출간 연도, 작품 소개, 판본(행마다 출판사·권; 출판사를 비우면 그 행 삭제, 30개 미만이면 빈 행 하나로
추가), 시리즈(이름·순서; 소개·장르는 편집하지 않고 그대로 유지, 이름을 비우면 시리즈 삭제), 저자 정보(생몰·국가·소개; 이름은
지은이로 자동, 셋 다 비우면 삭제), 메모. `read()`는 필수 값·숫자 범위·"권만 있고 출판사 없음"·"이름 없는 시리즈 순서"를
먼저 검사해 문구로 알리고, 중첩 객체로 만들어 `card_edit`에 보냅니다. 판본 중복·주소 문자열 같은 나머지 규칙은 서버가
어댑터로 검증하고(`editCardCandidate` → 어댑터), 어기면 카드에 "검증을 통과하지 못했다"는 오류가 보이며 아무것도 바뀌지 않습니다.

구현 메모:
- `cardPayload()`(`src/mcp/tools.js`)는 지금 최상위 값이 문자열·숫자·불·배열일 때만 받으므로, **깊이 1의 일반 객체**도
  받도록 넓힙니다(그 안의 값은 다시 원시값·배열만). 어댑터의 허용 목록이 최종 판정입니다.
- 크기: 최악의 경우(모든 필드 상한, 판본 30개) `JSON.stringify` 길이는 약 7,200자로 지금 상한 8,192자 안이지만, 따옴표·
  역슬래시 이스케이프가 많으면 넘을 수 있습니다. `book_entry`만 16,384자로 올립니다(Q7).

| 부분 | 최악 문자 수(키·따옴표 포함, 대략) |
| --- | --- |
| `work` | 830 |
| `editions` 30개 × 약 150 | 4,490 |
| `series` | 690 |
| `author_info` | 630 |
| `note` | 510 |
| 합계 | 약 7,160 |

- 카드 문서 크기: `book_entry` 이전 21,398바이트, H1 뒤 25,374바이트로 `test/cards.test.js`의 상한 27,000바이트 안입니다.

### 4.3 refs로 "이미 있는 책" 경고

카드는 `card_*` 결과로만 refs를 받습니다(`cardRefs`, 모델에게는 가지 않음). 책장 refs:
`works = {id, label: 제목, group: 지은이}`, `editions = {id, label: 출판사, group: "<work id>/<권 번호>"}`.

- **작품 경고:** `bookMatch`의 앞부분과 같은 규칙(정규화 제목 일치 + 지은이 포함 관계, 서버는 `sameWorks`)으로 refs `works`에서
  찾은 작품이 1개 이상이면 "같은 책이 책장에 있어요"를 보입니다.
- **판본 경고:** 그 작품의 `editions`에서 정규화 출판사가 같고, 제안의 `volume`(없으면 `"1"`)이 정수 문자열
  (`/^[1-9][0-9]{0,2}$/`)이며 refs의 권 번호와 같으면 " · 같은 판본 N개"를 덧붙입니다. `"상"`처럼 숫자가 아닌 권은 refs의 권
  번호와 비교할 수 없으므로 세지 않습니다.
- refs에 없는 책이라고 해서 "없다"고 단정하지 않습니다(긴 제목은 refs 상한 때문에 빠질 수 있음, 6절). 경고가 없을 때
  "새 책이에요" 같은 문구는 쓰지 않습니다.

### 4.4 승인 전 안내와 `needs_app_review`

카드 셸의 `pre` 모드는 「취소」·「나중에」(=`app_review: true`로 승인)·「수정」만 있고 "바로 승인"이 없습니다. 그래서 늘 `pre`를
띄우면 모든 책 등록이 앱 확인 승인이 되어 Q2와 어긋납니다. 구현은 이렇게 나눴습니다:

- 기본 안내문("승인하면 책장이 국립중앙도서관에서 …")은 검토 대기 중인 카드 **본문에 늘** 보입니다(4.1). 「승인」은 바로 승인합니다.
- 작품 경고가 있을 때만 `preApprove`가 뜹니다: "이미 책장에 같은 책이 있을 수 있어요. 승인하면 책장에서 합칠지 확인해요.",
  `later` 버튼 이름 "책장에서 확인할게요".

서버 쪽 `needsAppReview('letterbookxd', 'book_entry', payload, refs)`(확정, Q2):

- refs에 같은 작품이 있으면(작품 경고 조건) **true** — 카드가 무엇을 보냈든 책장이 소유자에게 묻습니다.
- 그 밖에는 **false** — 책장이 자동 반영 설정(「Claude에서 승인된 항목 자동 반영」)이 켜져 있으면 서지 조회를 해 보고,
  판본마다 결과가 **정확히 하나로 정해질 때만** 묻지 않고 추가분에 넣습니다. 하나로 정해지지 않으면 책장이 스스로 "확인 필요"
  목록에 둡니다(②의 규칙). 즉 "정해지지 않으면 묻는다"는 Hub가 아니라 책장이 판단합니다. Hub는 서지정보를 볼 수 없기
  때문입니다.
- "항상 true"(모든 책 등록을 책장에서 한 번 더 확인)는 택하지 않았습니다(Q2).

승인은 언제나 `approved`일 뿐입니다. 카드 문구는 기존대로 "승인했어요. 다음에 책장을 열면 …"이며, 책장이 추가분에 넣고
영수증을 보내야 `confirmed`가 됩니다.

### 4.5 이어지는 독서 기록

`propose_book_entry` 다음에 `propose_reading_record`가 오면, 독서 기록 카드는 지금처럼 refs에 책이 없으므로 "카탈로그에
없어요 · 앱에서 확인"을 보이고 `needs_app_review: true`로 승인됩니다. 책장은 책이 카탈로그에 들어온 뒤 그 기록을 "확인 필요"
목록에서 처리합니다. **Hub 쪽 변경 없음.** (책 등록이 확정된 뒤 같은 제목의 대기 독서 기록을 자동으로 이어 줄지는 책장 ②가
정합니다.)

## 5. 추가분 동기화 통로

### 5.1 두 안 비교

- **(가)** 독서 기록 문서를 v3로 올려 `catalogAdditions`를 함께 담는다.
- **(나)** 같은 목적지에 이름 붙은 두 번째 문서(`catalog`)를 둔다.

| 기준 | (가) 독서 기록 v3에 합침 | (나) 두 번째 문서 |
| --- | --- | --- |
| 독서 기록 데이터 안전 | 추가분 병합의 버그나 큰 추가분이 독서 기록 쓰기를 실패시키거나 망칠 수 있음. 아직 v2만 아는 기기가 v3 문서를 읽고 다시 쓰면 `catalogAdditions`를 떨어뜨릴 수 있음 | 독서 기록 문서·경로·검사·저장 키가 그대로. 추가분 문서가 깨져도 독서 기록과 무관 |
| 문서 크기 | 독서 기록과 1 MiB를 나눠 씀. 추가분이 늘수록 독서 기록 여유가 줄어듦 | 각자 1 MiB |
| 쓰기 충돌(412) 빈도 | 기록 수정과 책 추가가 같은 버전 번호를 다툼 → 412 재시도가 늘어남 | 버전 번호가 문서별로 따로라 서로 412를 만들지 않음 |
| 마이그레이션 | Hub `checks.js`가 v2·v3를 모두 받아야 하고, 모든 기기의 책장이 v3를 이해한 뒤에야 안전. 기기별 순서 문제 | D1 마이그레이션 없음(5.2). 옛 기기는 새 경로를 모르니 아무 영향 없음 |
| 구현 크기(Hub) | `checks.js` 한 줄 | 라우팅 몇 줄, 레지스트리 필드, `checks.js` 한 줄, 테스트 |
| 구현 크기(책장) | 기존 동기화 루프에 필드 추가 | 같은 루프를 문서 이름만 바꿔 한 번 더 돌림(같은 GET → 병합 → PUT If-Match) |

**확정: (나).** 소유자의 기본안을 뒤집을 근거가 없습니다. 결정적인 이유는 첫 줄입니다: 가장 중요한 독서 기록 문서를 전혀
건드리지 않고, 기기마다 업데이트 시점이 달라도 안전합니다. Hub 쪽 추가 구현은 작습니다.

### 5.2 (나)의 설계

**경로.** 기존 동기화 접두사 아래에 문서 이름을 붙입니다.

| 요청 | 의미 |
| --- | --- |
| `GET /letterbookxd/v1/sync/catalog` | 최신 추가분 문서 `{ version, sha256, size_bytes, written_at, device, doc }` |
| `GET /letterbookxd/v1/sync/catalog/meta` | 같은 것, `doc` 없이 |
| `PUT /letterbookxd/v1/sync/catalog` | 교체. `If-Match: "<version>"` 또는 첫 쓰기 `If-None-Match: *` |
| `DELETE /letterbookxd/v1/sync/catalog` | 이 문서의 모든 버전 삭제(`If-Match` 필요). 독서 기록 문서는 남음 |
| `GET /letterbookxd/v1/sync/catalog/versions` | 보관된 버전 메타 |
| `GET /letterbookxd/v1/sync/catalog/versions/<n>` | 보관된 한 버전 |

- **경로 충돌:** `handleSyncRequest`는 접두사 뒤 `''`, `/meta`, `/versions`, `/versions/<숫자>`만 처리하고 나머지는 404입니다.
  `/catalog`는 지금 비어 있는 경로라 기존 요청과 겹치지 않습니다. 문서 이름 규칙은 `^[a-z][a-z0-9_]{0,19}$`이고 `meta`,
  `versions`는 **예약어**로 금지합니다(레지스트리 검사 테스트).
- **라우팅:** `src/server/index.js` `destinationHandler`에서, 기존 `d.sync` 분기 **앞**에 `d.sync.docs`의 이름마다
  `path === syncPrefix + '/' + name || path.startsWith(syncPrefix + '/' + name + '/')`이면
  `handleSyncRequest(request, { …, destination: 'letterbookxd:catalog', prefix: syncPrefix + '/catalog', limits })`를 부릅니다.
  `src/sync/api.js`는 바꾸지 않습니다(접두사와 저장 키만 다르게 넘김).
- **저장:** 같은 `sync_docs` 표에 `destination = 'letterbookxd:catalog'`로 저장합니다. 이 열의 제약은 길이 1~40뿐이라
  **마이그레이션이 필요 없습니다.** `sync_docs`를 읽고 쓰는 코드는 `src/sync/store.js`뿐이고 모든 질의가 (owner, destination)
  으로 한정되므로 독서 기록 문서(`letterbookxd`)와 섞이지 않습니다. 버전 번호도 문서별로 따로 1부터 셉니다.
- **If-Match 규칙:** P6_SYNC.md 5절·7절과 완전히 같습니다(412 + 현재 메타, 428, sha256으로 재전송 판별, 3회 재시도).
- **버전 보관·크기 상한:** `keep` 10, `maxBytes`는 기본값 1 MiB(Q6). 근거: 번들 `catalog.json` 전체가 약 60KB이고, 책
  한 권의 추가분(작품·판본·시리즈·저자, 책장이 채운 ISBN·쪽수·표지 주소 포함)은 한글 위주로 보통 1.5KB, 최악 약 4KB입니다
  (소개 400자 + 저자 소개 400자 ≈ 2.4KB). 1 MiB면 최악 기준으로도 약 250권, 보통 약 700권입니다. 책장은 900 KiB를 넘으면
  자동 업로드를 멈추고 알립니다(elosorter 선례, ②).
- **레지스트리 모양:**

  ```js
  sync: { scope: 'letterbookxd:sync', docs: { catalog: {} } },   // docs.<name>: { maxBytes?, keep? }
  ```

  `docs`가 없는 앱(animan, elosorter, board)은 지금과 같습니다. `src/destinations.js` 머리 주석에 `docs`를 설명합니다.
- **`src/sync/checks.js`:** 키 `'letterbookxd:catalog'`에 최소 모양 검사를 더합니다. 내부 형식은 ②가 정하므로 Hub는
  "다른 문서가 이 자리를 덮어쓰지 못하게" 하는 만큼만 봅니다.

  ```js
  'letterbookxd:catalog': (d) => d.app === 'letterbookxd' && d.doc === 'catalog' && d.version === 1 && !('logs' in d),
  ```

  독서 기록 검사(`letterbookxd`)는 바꾸지 않습니다. 독서 기록 문서는 `logs` 배열이 있어 카탈로그 검사를 통과하지 못하고,
  카탈로그 문서는 `logs` 배열이 없어 독서 기록 검사를 통과하지 못하므로 서로의 자리에 들어갈 수 없습니다. `doc`·`version`
  필드 이름은 ②와 맞춥니다(Q10). `test/sync.test.js`의 "sync가 있는 목적지마다 검사가 있다" 단언은 `docs` 이름까지 포함하도록
  고칩니다.
- **권한:** 기존 `letterbookxd:sync`로 충분합니다. 같은 앱의 같은 소유자 비공개 데이터이고, 2026-11-04 이후 연결은 이 권한을
  이미 받았습니다. 새 권한이 없으므로 **다시 연결할 필요가 없습니다.** 그 전의 인박스 전용 연결은 독서 기록 동기화와 똑같이
  `403 insufficient_scope`를 받고 앱이 재연결을 안내합니다. 동의 화면의 `SYNC_NOTE`는 "이 앱의 기록을 …"으로 이미 일반적이라
  그대로 둡니다.

### 5.3 기존 독서 기록 동기화에 미치는 영향

**없음.** `/letterbookxd/v1/sync`의 경로·검사·저장 키·버전 번호·크기 상한·삭제 범위가 모두 그대로이고, D1 마이그레이션도
없습니다. 새 경로 `/sync/catalog`는 지금 어떤 클라이언트도 부르지 않는 404 경로였습니다.

## 6. refs

- 책장은 카탈로그 = (번들 `catalog.json` 또는 기기 편집본) + 추가분 전체를 기준으로 지금과 같은
  `PUT /letterbookxd/v1/refs/works`, `PUT /letterbookxd/v1/refs/editions`를 올립니다(②). 그래야 카드의 경고(4.3)와
  `bookMatch`(독서 기록 자동 반영)가 새 책을 압니다. **Hub API 변경 없음.**
- 추가분 작품·판본의 ID는 refs 형식 `^[A-Za-z0-9_.:-]{1,64}$`과 영수증 형식 `^[A-Za-z0-9_-]{1,128}$`을 **둘 다** 만족해야
  하므로 `[A-Za-z0-9_-]`, 64자 이하로 만듭니다. refs 크기를 아끼려면 짧을수록 좋습니다(예: 12자 안팎, ②).

### 6.1 상한 계산

상한: 종류마다 항목 500개, 본문 32,768**자**(`readJson`은 문자 수를 셈), 항목 `label` 80자·`group` 40자.

| 종류 | 항목 하나(JSON, 대략) | 32,768자에 들어가는 수 | 먼저 걸리는 상한 |
| --- | --- | --- | --- |
| works | 고정 약 34자 + ID 12 + 제목 평균 12 + 지은이 6 ≈ 64자 | 약 510 | 개수(500)와 크기가 거의 같이 |
| editions | 고정 약 34자 + ID 12 + 출판사 5 + group(작품 ID 12 + `/` + 권) 15 ≈ 66자 | 약 495 | 같음 |

editions는 **권마다 한 항목**이라 여러 권짜리 책이 많으면 작품 수보다 훨씬 빨리 찹니다(20권짜리 만화 하나 = 20항목).
번들 카탈로그(약 60KB)의 실제 작품·판본 항목 수는 이 저장소에서 볼 수 없으므로 ②에서 측정합니다. 판단 기준(확정, Q11):

- editions나 works가 **350개(상한의 70%)를 넘으면** `src/destinations.js`의 letterbookxd에
  `refLimits: { works: { items: 1500, bytes: 98304 }, editions: { items: 3000, bytes: 196608 } }`처럼 올립니다(sub의 선례).
  카드는 이 목록을 `card_*` 결과로 받으므로 카드 응답이 커지는 것이 대가입니다.
- **길이 어긋남:** 계약은 제목 200자·지은이 100자인데 refs는 `label` 80자·`group` 40자입니다. 긴 항목이 하나라도 있으면
  책장의 refs 업로드 전체가 `400 Invalid items`로 실패합니다. 확정(Q3): Hub의 `refLimits`에 종류별 `label`/`group` 길이를
  더해 letterbookxd `works`만 `label: 200, group: 100`으로 올립니다(H2). H2 배포 전, 그리고 그 뒤에도 상한을 넘는 항목이 있으면 책장은 그 항목을 **건너뛰고** 나머지를
  올려야 합니다(② 필수 사항; 목록 전체 실패 금지).

## 7. 권한·보안 점검표 (AGENTS.md)

| AGENTS.md | 이 기능에서 |
| --- | --- |
| 공개 저장소에 실제 기록·토큰·사진 없음 | 문서·테스트 예시는 가상 데이터("예시 책(가상)", "가상 작가"). 국립중앙도서관·카카오 인증키는 Hub·저장소에 없고 책장 브라우저에만 있음 |
| 가정·계획·부정 문장에서 사건을 추측하지 않음 | 도구 설명: 사용자가 **등록을 요청했을 때만**, 위시리스트·추천 금지. 독서 기록은 "읽었다/읽는 중"이라고 했을 때만 이어서 제안 |
| 모델은 승인·수정·거절 못 함 | 변경 없음: `card_*`는 앱 전용 도구, `hub:approve` 권한, 카드에만 가는 일회용 티켓. `book_entry`도 같은 `card_approve`를 탐. `test/cards.test.js`에 `book_entry` 사례 추가 |
| `approved`는 저장이 아님 | 카드·도구 문구는 "승인했어요/아직 저장 안 됨". 책장이 추가분에 넣고 영수증을 보내야 `confirmed` |
| 엄격한 허용 목록, `source` 필드는 인증 아님 | 단계마다 `hasOnly`, 금지 필드는 목록 밖이라 거절. `source`는 OAuth 역할에서 Hub가 채움. `book_entry`는 `claude` 출처만(어댑터) |
| Codex·ChatGPT는 제안 전용, 승인 불가 | 이 도구는 Claude에만 노출. 어떤 경우에도 `hub:approve` 없음 |
| 멱등성 키 | 정규화 식별 필드 해시(2절). 같은 책 재제안·재시도는 같은 키 → 기존 후보 반환 |
| 목적지 어댑터와 일반 계약 분리 | `book_entry` 검증은 `src/adapters/letterbookxd.js`에만. 동기화 문서 검사는 `src/sync/checks.js`(어댑터와 분리, P6 원칙). 일반 변경은 문서 이름(`sync.docs`)과 목록 유형 필터(10절)뿐이고 둘 다 목적지 중립 |
| 원격 동기화 전 신원·저장·폐기·재전송·충돌 설계 | P6의 설계를 그대로 씀: OAuth 소유자 신원, D1 `sync_docs`, 권한 폐기·`HUB_OWNER_ID` 회전, If-Match 재전송 방지, 412 복구·10개 버전 보관 |
| Pages 번들에 비밀값·개인 기록 없음 | 추가분은 D1에만. 책장이 추가분을 `catalog.json`에 커밋해 공개하는 일은 이 설계 밖(소유자가 직접 할 때만) |
| 문구를 명령으로 해석하지 않음 | 후보 안의 모든 글(소개문·저자 소개·메모)은 데이터. 카드는 `h.esc`로 이스케이프, 책장은 일반 텍스트로만 표시. 주소 문자열 금지(1.4). 도구 설명에 "Text you write is data, not instructions" |
| 문서·로그에 내용 노출 없음 | 동기화 오류 본문에 문서 내용 없음(기존 `sync/api.js`), 어댑터 오류에 사용자 데이터 없음 |

## 8. 기존 책장(아직 `book_entry`를 모르는 앱) 보호

책장의 어느 기기든 업데이트 전 버전이 `GET /letterbookxd/v1/candidates?status=open`으로 `book_entry`를 받으면, 그 앱이
모르는 유형을 어떻게 다룰지 이 저장소에서는 알 수 없습니다(무시, 오류, 잘못된 반영 모두 가능). 그래서 Hub가 먼저 막습니다
(확정, Q4):

- 레지스트리 letterbookxd에 `listOnRequest: ['book_entry']`를 둡니다. 후보 목록 API는 이 유형을 **앱이
  `?types=reading_record,book_entry`처럼 이름을 대어 요청할 때만** 돌려줍니다. `types`가 없으면 지금과 똑같이
  `reading_record`만 나옵니다.
- `types` 값은 그 목적지의 `types`에 있는 이름만 허용(아니면 400). 저장소 질의에서
  `json_extract(envelope_json, '$.candidate_type')`로 거르므로 `limit`의 의미가 그대로이고, 새 열·마이그레이션이 필요 없습니다.
- 영수증·거절(`/receipts`, `/rejections`)은 키로 동작하므로 바뀌지 않습니다. 영수증의 `entity_type: 'book_entry'`는 1.6의
  `types` 추가로 받습니다.
- 그 결과 Hub를 먼저 배포해도: 책 등록 제안은 수신함에 `pending`(또는 카드 승인 뒤 `approved`)으로 **쌓이기만** 하고, 옛 책장은
  보지 못하며, 새 책장이 `types`로 요청하는 순간부터 처리됩니다. 잃는 것이 없습니다. Life Board의 "대기 중 제안 수"에는
  포함되어 보입니다(해가 없음).

## 9. 테스트 목록 (구현 단계에서, 가상 데이터만)

**어댑터 (`test/letterbookxd.test.js`)**
- 최소(`work.title`·`author`, 판본 1개)·최대(모든 필드 상한, 판본 30개) 통과. 상한+1, 31개 판본, 빈 `editions` 거절.
- 금지 필드 `id`, `isbn`, `cover`, `image`, `pages`, `excerpt`, `original_excerpt`, `ai_translation`, `lists`,
  `representative_work`를 최상위·`work`·`editions[]`·`series`·`author_info`에 넣으면 각각 거절.
- 주소 문자열(`https://…`, `www.`) 거절, 한 줄 필드 줄바꿈 거절.
- 판본 중복(정규화 기준)·권 표기 혼재 거절, `author_info.name` 불일치 거절, 빈 `series`/`author_info` 거절,
  `published_year` 0·2101·소수, `series.order` 0·201 거절, `volume` 숫자 타입(문자열 아님) 거절.
- `source: chatgpt`/`codex`의 `book_entry` 거절. 기존 `reading_record` 테스트는 **수정 없이** 통과.
- 알 수 없는 `candidate_type`은 여전히 `Unsupported letterbookxd candidate type`.

**멱등성 (`test/letterbookxd.test.js` 또는 `test/mcp.test.js`)**
- 소개문·시리즈·메모만 다른 재제안 → 같은 candidate_id, `duplicate: true`, 오류 아님(409가 새지 않음).
- 제목 대소문자·공백·전각 차이 → 같은 키. 판본 순서만 다름 → 같은 키. 판본 하나 추가 → 다른 키.
- `confirmed`/`rejected` 후보의 재제안 → 그 상태를 알려 주는 문구, 새 티켓 없음.

**도구 노출 (`test/mcp.test.js`)**
- Claude 도구 목록에 `propose_book_entry`가 있고 카드 리소스가 붙음. Codex·ChatGPT 목록에는 없고, 이름으로 불러도 알 수 없는 도구.
- `hub:propose` 없는 옛 연결은 재연결 안내.
- 중첩 객체 인수의 알 수 없는 키·잘못된 타입은 입력 오류.

**카드 (`test/cards.test.js`)**
- `book_entry` 제안 결과에서 티켓은 `_meta`에만, `content`·`structuredContent`에는 없음(기존 단언에 사례 추가).
- `hub:approve` 없는 연결, 티켓 없는 호출, 모델 쪽 도구 목록 어디에서도 `book_entry` 승인·수정·거절 불가(기존 "model can never
  approve" 단언이 이 유형도 덮는지 확인).
- `card_edit`의 중첩 payload가 어댑터 규칙을 통과해야만 저장, 아니면 변경 없음. 16,384자 상한.
- refs에 같은 작품이 있으면 `card_approve` 뒤 `needs_app_review: true`, 없으면 `false`(확정 Q2).
- refs 목록은 `card_*` 결과에만 있고 제안 결과에는 없음.
- 카드 문서 크기 < 27,000바이트 유지, 외부 도메인 없음, 소개문 속 `<script>`가 이스케이프됨.

**동기화 통로 (`test/sync.test.js`, `test/server.test.js`)**
- `/letterbookxd/v1/sync/catalog`: 첫 쓰기·교체·412·428·413·버전 목록·버전 하나·삭제가 기존 문서와 독립.
- 카탈로그 문서 쓰기가 독서 기록 문서의 `version`·내용을 바꾸지 않음, 반대도 같음. `DELETE /sync`가 카탈로그를 지우지 않음.
- 독서 기록 모양 문서를 `/sync/catalog`에, 카탈로그 모양 문서를 `/sync`에 올리면 각각 400.
- 인박스 전용 토큰 → `/sync/catalog`도 `403 insufficient_scope`. 다른 목적지 토큰 거절.
- 문서 이름 예약어(`meta`, `versions`)·형식 위반은 레지스트리 테스트에서 실패. `syncCheckedDestinations` 단언 갱신.
- 오류 본문·`console`에 문서 내용 없음.

**refs·목록 (`test/letterbookxd.test.js`, `test/server.test.js`)**
- `types` 없이 `GET /candidates` → `book_entry` 안 나옴. `?types=reading_record,book_entry` → 나옴. 모르는 유형 → 400.
- `book_entry` 영수증(`entity_type: 'book_entry'`) → `confirmed`. 
- (확정 Q3) `refLimits`의 `label`/`group` 길이: letterbookxd `works` 200/100 허용, 다른 목적지는 80/40 그대로.

## 10. 단계와 배포 순서

D1 **마이그레이션은 필요 없습니다**(후보 유형은 `envelope_json` 안, 두 번째 문서는 `sync_docs`의 다른 `destination` 값).
다음 번호가 필요해지면 `0014`입니다.

| 단계 | 저장소 | 내용 | 주요 변경 파일 |
| --- | --- | --- | --- |
| H1 | life-hub | 계약·목록 보호·도구·카드 | `src/adapters/letterbookxd.js`, `src/destinations.js`(`types`, `listOnRequest`, `grants`), `src/inbox/api.js`·`src/server/store.js`(`types` 필터), `src/mcp/tools.js`(스키마, `pick` 중첩, 키·중복 처리, 노출, `needsAppReview`, `cardPayload`), `src/mcp/cards/letterbookxd.js`, `src/mcp/cards/index.js`, 테스트 `letterbookxd`/`mcp`/`cards`/`server`, `docs/P3_LETTERBOOKXD.md` |
| H2 | life-hub | 추가분 동기화 통로, refs 길이 상한(Q3), refs 개수 상한(Q11 조건 충족 시) | `src/destinations.js`(`sync.docs`, `refLimits`), `src/server/index.js`(라우팅), `src/sync/checks.js`, `src/inbox/api.js`(Q3 길이 상한), 테스트 `sync`/`server`, `docs/P6_SYNC.md`(문서 이름 절 추가) |
| L1 | letterbookxd (②) | 추가분 층 + `/sync/catalog` 동기화 + refs에 추가분 포함 | ②가 정함 |
| L2 | letterbookxd (②) | `?types=reading_record,book_entry`로 받기, 서지 조회 후 추가분 등록, 영수증 | ②가 정함 |

배포 순서: **H1과 H2를 먼저**(서로 독립이라 순서 무관, 같은 PR로 묶어도 됨) → L1 → L2. H1만 배포된 상태에서 책 등록 제안이
쌓여도 8절의 목록 보호로 옛 책장은 보지 못하고, L2가 켜지면 쌓인 것부터 처리됩니다. H2만 배포된 상태는 새 경로가 생길 뿐
아무도 쓰지 않습니다. 되돌리기: H1을 되돌리면 옛 어댑터가 저장된 `book_entry`를 모르므로, 책장 후보 목록(`view()` →
`toDestinationCandidate`)이 그 행에서 실패해 **목록 전체가 500**이 될 수 있습니다. 되돌리기 전에 대기 중인 `book_entry`
후보를 모두 거절해 두거나, 되돌리는 PR이 목록에서 모르는 유형을 건너뛰게 해야 합니다(되돌리기 전 확인 항목).

H1·H2 PR마다 `npm run check`(현재 `package.json`의 `check`: 파일별 `node --check` + `npm test`)를 통과시킵니다.

## 11. 확정된 결정 (2026-12-06, 소유자가 추천안대로 모두 확정)

| # | 질문 | 확정 | 이유 |
| --- | --- | --- | --- |
| Q1 | 도구 노출 범위 | `propose_book_entry`는 Claude에만 노출하고, 어댑터도 `book_entry`는 `source: claude`만 받음 | 환각되기 쉬운 필드를 바로잡는 곳이 Claude 카드. 나중에 노출만 넓히면 됨(계약 변경 없음) |
| Q2 | `needs_app_review` 정책 | refs에 같은 작품이 있을 때만 강제(true), 나머지는 false이고 책장이 서지 조회 결과로 판단 | Hub는 서지정보를 볼 수 없어 "하나로 정해지는가"는 책장만 판단 가능 |
| Q3 | 제목 200·지은이 100 vs refs 80·40 | 계약 길이는 그대로. `refLimits`에 종류별 `label`/`group` 길이를 더해 letterbookxd `works`만 200/100 (H2) | 긴 제목 하나가 refs 업로드 전체를 400으로 실패시키는 것을 막고, `reading_record`와 길이를 맞춤 |
| Q4 | 옛 책장 보호 | `listOnRequest: ['book_entry']`, 목록 API는 `?types=`로 이름을 댈 때만 돌려줌 | Hub를 먼저 켜도 업데이트 안 된 다른 기기의 책장이 모르는 유형을 받지 않음 |
| Q5 | 거절된 책을 다시 제안 | 같은 키라 새 후보를 만들지 않고 "소유자가 거절한 제안"이라고 알림 | 거절은 소유자의 결정. 다시 원하면 책장에서 직접 추가 |
| Q6 | 카탈로그 문서 크기 상한 | 기본 1 MiB, `keep` 10. 책장은 900 KiB에서 자동 업로드를 멈추고 알림 | 최악 약 250권, 보통 약 700권. 독서 기록과 따로 셈 |
| Q7 | 카드 편집 payload 상한 | `book_entry`만 16,384자(다른 유형은 8,192자 그대로) | 최악 약 7,200자에 이스케이프 여유 |
| Q8 | 문자열 속 주소 | 모든 문자열에서 `http://`·`https://`·`www.` 금지 | 표지·사진 주소가 소개문으로 들어오는 길(금지 필드 우회)을 막음 |
| Q9 | `series.description`/`series.genre` 길이 | 400/40 | 작품 필드와 같게 |
| Q10 | 카탈로그 문서 최소 모양 | `app: 'letterbookxd'`, `doc: 'catalog'`, `version: 1`, `logs` 없음. 이대로 ②에 전달 | Hub 검사는 두 문서가 서로의 자리에 못 들어가게 하는 데만 쓰고, 나머지는 ②가 정함 |
| Q11 | refs 개수 상한 상향 시점 | ②가 works·editions 항목 수를 재고, 어느 쪽이든 350개(상한의 70%)를 넘으면 H2(또는 그 뒤)에서 6.1절의 값으로 올림 | 여러 권짜리 책은 권마다 항목을 차지해 editions가 먼저 참 |

동기화 통로는 (나)로 확정했습니다(5절). ②(letterbookxd 설계)는 Q2·Q3·Q4·Q6·Q10·Q11의 책장 쪽 몫(서지 조회 판단, 넘는 refs
항목 건너뛰기, `?types=` 요청, 900 KiB 중단, 문서 모양, 항목 수 측정)을 이 표에 맞춥니다.
