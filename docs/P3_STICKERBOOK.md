# 스티커북 (iPhone app)

The owner cuts things out of photos and pastes them on a page. In a Claude conversation they say "스티커 설명 써줘"; Claude looks at the
stickers that wait, proposes descriptions in one card, and the app takes the approved ones the next time it opens.

| Step | Where |
| --- | --- |
| The app uploads a reduced picture (JPEG, long side 400, ≤ 40 KB), a ≤ 5 KB thumbnail, name, own words, date and town. Songs: title and artist only | `PUT /stickerbook/v1/waiting/<id>` |
| Claude reads a few at a time, ≤ 100 KB of pictures per result | `read_stickers` |
| Claude proposes 1–12 descriptions as one candidate (`sticker_notes`) | `propose_sticker_notes` |
| The owner edits, takes out and approves in the card | `card_edit`, `card_approve` |
| The app reads approved descriptions, writes them to the phone, then says so; the pictures are deleted | `GET /approved`, `POST /saved` |

## Rules

- **Scopes.** The app: `stickerbook:inbox`. Claude: `stickerbook:read` ("스티커 보기"), opt-in on the consent page, needed for both tools.
  ChatGPT and Codex get neither tool nor scope.
- **Table.** `sticker_waiting` (migration 0014) holds at most 200; then a new sticker is refused with 409 `full`. Pictures are stored and
  sent as base64 text, so nothing is converted within the 10 ms of CPU time.
- **Request.** Each round of asking has its own `request`. A card names the request it describes, and approval takes only stickers that
  still wait for exactly that one. So a card from before the owner cleared a description cannot fill it again.
- **First approval wins.** Approval and taking the stickers are one transaction (`approveStickers`). Stickers deleted, asked again or taken
  by another card are left out; the card says how many. With none left, nothing is approved.
- **Receiving.** `GET /approved` gives 20 cards at a time in a fixed number of queries; the app confirms them and asks again until none is left.
- **Taken out** (`removed`) stickers keep waiting. 「전체 거절」 asks once more and rejects the card; its stickers keep waiting too
  and can be described again.
- **The model writes only `name` and `note`.** It returns the `request` it read, and a different one in the table refuses the proposal, so a
  description cannot land on content Claude did not see. An owner's own name (`named`) and the artist come from the table. A card edit may
  change only name, note and `removed` (`checkStickerEdit`).
- **Pictures for the card** travel in the result `_meta` beside the ticket, never in what the model reads.
- **90 days** without the app looking (`GET /waiting`): waiting stickers are deleted; approved descriptions stay without their picture.
- Disconnecting in the app deletes everything here first (`DELETE /waiting`). Cloudflare's restore history may keep it 7 more days.

## Setup

`HUB_STICKERBOOK_REDIRECT_URI` is the app's callback page. Apply migration 0014 before deploying the Worker. Then reconnect Life Hub in Claude
and tick 「스티커 보기」 (and 「Claude 대화 카드에서 승인도 허용」).
