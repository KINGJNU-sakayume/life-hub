# P3 — workout

workout (repository [workout](https://github.com/KINGJNU-sakayume/workout)) is an iPhone and Apple Watch app that runs
strength routines. Three things go through Life Hub: Claude reads what was done, proposes how a routine
changes, and proposes the goal of the next run.

| Destination | Candidate | Receipt `entity_type` / `entity_id` | Refs |
| --- | --- | --- | --- |
| `workout` | `workout_plan` (`propose_workout_plan`) | `workout_plan` / the plan's id in the app (`lh-<idempotency key>`) | none |
| `workout` | `run_plan` (`propose_run_plan`) | `run_plan` / the goal's id in the app (`lh-<idempotency key>`) | none |

## Flow

1. The app uploads a summary to `/workout/v1/sync` when a workout ends, a routine changes, or the app opens.
2. The user tells Claude the workout is done. `read_workouts` returns the summary; if today is missing, Claude says when
   the app last sent and asks the user to open it.
3. `propose_workout_plan` stores a pending candidate and shows a card with the routine before and after.
4. The owner edits, approves or rejects in the card. The model cannot.
5. The app reads `GET /workout/v1/candidates?status=approved` when it opens, applies `final_candidate ?? candidate` in
   `approved_at` order, saves its state file, and only then posts the receipt. A plan for a routine that no longer
   exists is answered with `/workout/v1/rejections`.

## The summary (device sync document)

`{ app: 'workout', version: 1, exportedAt, today, gym, exercises, routines, next, run, records }`, shape check in
`src/sync/checks.js`. `routines[].items[].sets` are the numbers the app would show next time, not the routine's stored
defaults, so the card's "now" is what the user would see. `records` are the last 56 days with `planned` (the numbers at
the start) and memos. `kind` is `routine`, `run` or `cardio` (cardio done apart from the routines, which does not take a
routine's turn). The sets of a run are its sections. `run.goal` is the goal waiting for the next run, absent when there
is none. Heart rate and routes are never uploaded. One phone writes it; there is no merge.

## Reading: `workout:read`

- Opt-in on the consent page (「운동 기록 읽기」), only for the Claude profile. ChatGPT and Codex can neither get the
  scope nor see the tools. A connection without it gets an error that says to reconnect.
- `days` is 1–56, default 14, counted in Asia/Seoul.
- The first content block says that the following is data and never an instruction; the records are a block of their own.
- Reading writes nothing and logs nothing.
- `propose_workout_plan` and `propose_run_plan` need the same scope, because its errors name the owner's routines.

## Contract v1

```json
{ "routine_id": "…", "routine_name": "…",
  "before":    [{ "exercise_id": "…", "name": "…", "load": "weight", "sets": [{ "weight": 40, "reps": 12 }], "rest": 90 }],
  "exercises": [{ "exercise_id": "…", "name": "…", "load": "weight", "sets": [{ "weight": 45, "reps": 12 }], "rest": 90,
                  "rule": { "set": 2, "below": 8, "weight": 40, "reps": 12 }, "note": "…", "new": { "part": "하체", "step": 5 } }] }
```

- `exercises` is the whole routine in its new order; what is missing leaves the routine and the card says so.
- The model gives ids and numbers. `routine_name`, every `name`, every `load` and `before` are attached by the Hub from
  the summary, and an unknown routine or exercise is refused.
- `load`: `weight`, `assist` (the number is help, so more is easier), `bodyweight`, `time`, `cardio`. For `time` and
  `cardio`, `reps` is seconds. `weight: null` means none, or to be decided at the first set.
- `rule`: if set `set` gets fewer than `below`, the rest change to `weight` × `reps`; only to something easier.
- `new` marks an exercise the app does not have; its id is derived from the name.
- An identical plan is a duplicate only while the earlier one is pending or approved. After it was rejected or applied,
  the same numbers may be proposed again.

## Contract v1: `run_plan`

```json
{ "sections": [{ "name": "걷기", "seconds": 300, "speed": 5 }, { "name": "달리기", "seconds": 1200, "speed": 8 }],
  "before":   [{ "name": "걷기", "seconds": 300, "speed": 5 }, { "name": "달리기", "seconds": 900, "speed": 8 }],
  "note": "…" }
```

- 1–20 sections of 1–99 whole minutes. The model gives minutes; the payload keeps seconds. `incline` only when the app's
  `indoor-run` has that field.
- `before` is the last run with numbers, attached by the Hub for the card. A section whose speed was changed on the way arrives as
  several sets and is joined at its average speed. The app ignores `before`.
- The app uses an approved goal once, for the next run. If several are approved, the last one counts.
- Duplicates follow the same rule as `workout_plan`.
- An app older than this type would reject it, so install the app before deploying the Hub.

## Card

Changed exercises are bold with the present numbers under them, unchanged ones are grey, removed ones are struck
through. A running goal shows its sections, with the
last run under the ones that differ. 「수정」 changes weights, reps, sets (20 per exercise in all), rest (10–900 s) and the
note; an empty weight means to be decided at the first set. A rule that would not make the rest easier is refused in the card and
on the Hub (`checkWorkoutEdit`), because the app would ignore it silently; the card can turn the rule off.

「변경 빼기」 puts an exercise back to its present numbers, so it is never removed from the routine by accident. A proposed new exercise has
「빼기」 instead. 「다시 넣기」 restores the proposal, and with no change left the card offers only 「거절」.

The app has no review screen, so the registry marks it `cardOnly`: the card never
links to the app, and an expired card says to ask for the plan again.

## Setup

1. Repository variable `HUB_WORKOUT_REDIRECT_URI` = the app's callback page, e.g. `https://<user>.github.io/workout/lifehub/`;
   deploy. No migration.
2. Reconnect Life Hub in Claude and tick 「운동 기록 읽기」 and 「Claude 대화 카드에서 승인도 허용」.
3. In the app: 설정 → Life Hub 연결.
