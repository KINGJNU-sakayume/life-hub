# P3 — Decision

Decision (개인 판단력 연구소, repository [decision](https://github.com/KINGJNU-sakayume/decision)) records probability
forecasts, decisions and retrospectives and checks them against what happened. Once a forecast is saved its
statement, deadline and criteria are locked by a hash and every probability change is appended to a hash chain, so
nothing may be written after the fact. Life Hub adds two candidate types proposed by Claude, a conversation card, and
the app's device sync document.

| Destination | Candidate | Receipt `entity_type` / `entity_id` | Refs |
| --- | --- | --- | --- |
| `decision` | `forecast` (`propose_forecast`) | `forecast` / the new forecast's id (`lh_<base64url(key)>`) | `forecasts` |
| `decision` | `forecast_revision` (`propose_forecast_revision`) | `forecast_revision` / the new revision's id (`lh_<base64url(key)>`) | `forecasts` |

## Contract v1

```json
{ "statement": "…", "resolve_by": "2027-04-30", "resolution_criteria": "…", "probability": 70, "domain": "economy",
  "resolution_source": "…", "rationale": "…", "counter_arguments": "…", "tags": ["…"], "note": "…" }
{ "forecast": "금리 인하 예측", "probability": 55.5, "reason": "…", "date": "2026-11-02", "note": "…" }
```

- `probability` is the percentage **the user stated**, 0–100 with at most one decimal (the app stores 0–1). The tool
  descriptions forbid the model's own estimates.
- `domain` is one of the app's eleven: `politics economy society science_tech sports stocks career culture health personal other`. The removed `climate` and `real_estate` are still accepted on older pending candidates (the app reads them as `other` and `economy`) but are not offered to the model. The card shows the
  eleven with the app's own names, and opens an old value as its replacement.
- `resolve_by` must be after today when proposed (the tool refuses otherwise); the app checks again when saving.
- A revision names its forecast by statement (`forecast`), never by id. `reason` is required because the app requires
  one for every change; `date` is the day the user changed their mind.
- Judging a forecast (yes/no), decisions and retrospectives are not proposed: they stay in the app.

## Flow

1. The app (OAuth public client, scopes `decision:inbox decision:sync decision:board`, resource `/decision`) lists
   open proposals behind a badge in its top bar.
2. A forecast is created with the app's own domain function; a revision is appended to the one **open** forecast the
   words mean (the app's `matchForecast`, same rule as `forecastMatches` here). The revision time is the proposal's
   `created_at` (when the user said it) unless that would come before the forecast's last revision, after its
   deadline, or after it was judged or cancelled; then the app only offers 「거절」 with the reason.
3. Records made from a proposal get the deterministic id `lh_<base64url(key)>`, so two devices applying the same
   proposal produce the same record and receipts can be rebuilt from the records themselves.
4. Rejecting changes nothing.

## Card and auto-apply

The card shows the statement, the big probability, deadline, criteria and domain; a revision shows the forecast it
means and the new probability with the reason (the app never shares probabilities). 「수정」 edits every field; the
forecast of a revision can be picked from the open forecasts the app shares (`PUT /decision/v1/refs/forecasts`,
`{id, label: statement cut to 80, group: domain}`). `card_approve` keeps a last check in the app for a revision whose
words do not mean exactly one open forecast. The app saves an approved proposal without asking when it passes its own
checks (setting 「Claude에서 승인된 제안 자동 반영」, default on).

## Device sync

One document at `/decision/v1/sync` (`{ app: 'decision', version: 1, exportedAt, db, tombstones }`, shape check in
`src/sync/checks.js`): `db` is the app's real-workspace `DecisionDB`. Deletions travel in the journal's own audit log
(`decision.deleted`, `retrospective.deleted`, `retro.lesson_removed` events merge as a union by id and the app removes
what they name), so `tombstones` stays an empty array. The app merges with its import merge (`planImport`), which
refuses anything that would change a locked forecast or decision. The demo workspace never syncs. The app keeps the document under 900 KiB (Workers CPU
time, P6 section 9).

## Setup

Repository variable `HUB_DECISION_REDIRECT_URI` = `https://<user>.github.io/decision/lifehub/`; deploy. No migration.
The Claude connector needs no reconnect (`hub:propose` covers every destination); the tools appear in new
conversations after the deploy.
