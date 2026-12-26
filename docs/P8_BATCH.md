# P8: propose and review many records in one card

For a series read in one go or a list of shows, one card per record is too much. `propose_batch` (Claude only) takes up to
20 proposals and shows them in one card, `ui://life-hub/card-batch.html`.

**Each entry is an ordinary candidate.** It has the payload, checks and idempotency key its own tool would give it, so the
apps, receipts and retries see no difference. There is no migration and no app change. The stickers keep their own form: one
candidate that holds several.

## `propose_batch`

```jsonc
{ "reading_records": [ /* input of propose_reading_record */ ],   // 책장
  "book_entries":    [ /* input of propose_book_entry */ ],        // 책장
  "media_progress":  [ /* input of propose_media_progress */ ] }   // AniMan
```

- 1–20 items in all; the model is told to use it for 2 or more.
- An item that is refused does not stop the others. The result names it by list and position with the reason.
- The same item twice in one call is proposed once. One proposed before comes back as `duplicate` with its present status.
- Result: `structuredContent.batch = { v: 1, items: [...] }`, each item `{ list, index, candidate_id, status, duplicate, card }`
  or `{ list, index, title, error, reason? }`.
- One ticket per waiting candidate, only in `_meta["life-hub/card"].tickets`, and only for a grant with `hub:approve`.

## The card

- Each entry has 「수정」 (in place) and 「빼기」. The button says what will happen: `11건 승인 · 2건 거절`.
- **Entries taken out are rejected** when the owner approves. Until then 「빼기」 lives only in the open card: reopening the
  conversation brings the entry back.
- With everything taken out only 「전체 거절」 is left. It asks once more.
- The card calls `card_approve` or `card_reject` for one entry after another (`처리 중 5/13`). There is no tool that approves
  several, so tickets, revisions and the approval scope are checked as for any other card.
- What fails stays with its reason and can be sent again, edited or taken out; the rest is done.
- After a 409 the card loads that entry again. If its content changed, the owner sees it and has to press again.
- `승인됨` is not saved: the app saves it the next time it opens.

`card_batch_refresh { items: [{ candidate_id, ticket }] }` is app-only and read-only. It returns the present state of the
entries, and each app's reference lists once.

## Why one call per entry

The D1 free plan allows 50 queries per request, and approving one record takes up to about 8. Proposing uses `db.batch()`
(one query each), so 20 proposals stay within 5 (`test/batch.test.js`).

Not verified here: whether the Claude app asks for permission on each of the calls when several are approved.
