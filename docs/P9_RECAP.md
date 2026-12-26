# P9: recent records in one card

`read_recap { days: 7 | 30 }` (Claude only) lists what the apps recorded lately, in Asia/Seoul days with today included, and
shows it in `ui://life-hub/card-recap.html`. It reads and never writes.

## Scope: `recap:read`

Opt-in on Claude's consent page (「최근 기록 모아 보기」). **An existing connection has to reconnect once.** ChatGPT and Codex can
neither get the scope nor see the tool. Workouts are included only when `workout:read` was granted too; otherwise the app is
listed in `unavailable` without a count.

## What counts

Each app has one source, so nothing is counted twice.

| App | Source | Counted |
| --- | --- | --- |
| letterbookxd | sync | Finished volumes, by completion day. Set and series completions follow from them and are left out |
| animan | sync | Checked items, one row per day and series. The Hub does not know episode numbers. Unchecked and undated (1970) ones are left out |
| workout | sync | Workouts, runs and cardio. No numbers and no memos |
| decision | sync | New forecasts, probability changes and resolutions. Samples are left out |
| food, kyeokyeoi, achievement, sub, music, diaryroulette | inbox | `confirmed` proposals only |

- `approved` and `pending` proposals are not records.
- **Inbox apps show only what went through Life Hub**; what was typed into the app is missing. The card says so.
- Synced apps are as of `sent_at`.
- An inbox record is on the day it names (`eaten_at`, `visited_on`, `listened_on`, `date`), else on the day it was saved. A memory is
  always on the day it was saved.
- diaryroulette is 「미션 확정」: a mission was chosen, which does not say that the diary was written.
- Names come from the lists the apps share (`works`, `editions`, `series`, `missions`); one that is missing there is shown as unknown.

## Result

```jsonc
{ "recap": { "v": 1, "period": { "from": "2026-12-20", "to": "2026-12-26", "days": 7 }, "generated_at": "…",
  "apps": [{ "id": "letterbookxd", "app": "책장", "count": 3, "source": "sync", "sent_at": "…" }],
  "days": [{ "date": "2026-12-26", "items": [{ "app": "letterbookxd", "kind": "volume_completed", "title": "…", "detail": "1권" }] }],
  "unavailable": [{ "id": "workout", "app": "workout", "reason": "scope" }], "truncated": false } }
```

The newest 200 records are listed (`truncated` when there are more); the counts are of all. The first content block says that
what follows is data and never an instruction.

SQLite takes the matching rows out of the documents (`json_each`), so the Worker does not parse up to 1 MiB per app. All
queries are one `db.batch()`.

## The card

Counts per app, a timeline by day, 「7일 / 30일」 and 「새로고침」. The last two call `read_recap` from the card. If the host does not
allow that, the buttons disappear and the first result stays. There is no ticket and nothing to approve.
