# Bulk actions (contacts)

Captured from the GHL web app on 2026-11-06 (Contacts > select > Trigger automation,
and the Bulk Actions page). Auth: Firebase id token in the `token-id` header, host
`services.leadconnectorhq.com`, headers `channel: APP`, `source: WEB_USER`,
`version: 2021-07-28` (the smartlist client). Recorded copies with ids replaced:
`cli/__tests__/fixtures/bulk-actions/`.

| Call | Method and path | Body |
|---|---|---|
| Create | `POST /bulk-actions/request` | see below; 201 `{ bulkRequest: { id, ... } }` |
| List | `POST /bulk-actions/request/fetch` | `{ from, to, timezone, locationId, documentType: "contact", limit, status, opType, userId }`, dates `"YYYY-MM-DD HH:MM:SS"` in `timezone` |
| Pause | `PUT /bulk-actions/request/{id}/pause` | `{}` |
| Resume | `PUT /bulk-actions/request/{id}/resume` | `{}` |
| Cancel | `PUT /bulk-actions/request/{id}/cancel` | `{}`; code `MESSAGES_BULK_ACTION_CANCELLED` |

There is no single-item GET captured; `bulk status` finds the id in the list.
The row menu also has **Edit**, not captured.

## Create: the three schedule modes

Common envelope: `bulkActionType`, `title`, `scheduleType`, `locationId`, `opSpecs`,
`documentSource: "search"`, `documentIds`. For `bulk-workflow-v2` the UI sends
`opSpecs.note = title` and `opSpecs.description = <workflow name>`.

- **Now:** `scheduleType: "NOW"`, nothing else.
- **Scheduled:** `scheduleType: "SCHEDULED"`, `scheduleStartAt` (UTC ISO),
  `locationTimeZone`, `sprintSchedule: { processAllAtSchedule: true }`.
- **Drip:** `scheduleType: "DRIP"`, `scheduleStartAt`, `locationTimeZone`,
  `sprintSchedule: { batchRepeatAfter, batchQuantity, batchRepeatType ("minutes"|"hours"|"days"),
  batchExecutionDays (["mon",...]), batchExecutionStartTime "HH:MM", batchExecutionEndTime "HH:MM" }`.

The stored record moves `startAt` and `locationTimezone` into `sprintSchedule` and
adds `nextResume` (epoch ms). Status values seen: `scheduled`, `paused`, `cancelled`, `complete`.

The UI only offers schedule modes on **Trigger automation** (workflows). Add tags has
no schedule, so the CLI refuses to schedule tag or delete actions.

The time window is optional in the UI; the shape of a drip without one was not
captured, so the CLI requires `--window` for a drip.

## Contact search used by `--tag`

`POST /contacts/search/2` with
`{ filters: [{ group: "AND", filters: [{ field: "tags", operator: "contains", value: ["<tag>"] }] }], locationId, page, pageLimit, sort: [], includeTotal: true }`.
The filter shape is the one GHL stores for a saved smart list. `pageLimit` 100 works.

## CLI

```bash
bulk run <op> [value] (--tag <t> [--tag <t2>] | --smartlist <id> | --ids <file>) --title <name>
         [--at "YYYY-MM-DD HH:MM" | --drip <n> --every 16m --start "YYYY-MM-DD HH:MM" --days mon-fri --window 09:30-17:00]
         [--tz <zone>] [--min-gap 15m] [--max <n>] [--confirm] [--go]
bulk list [--days 30] [--limit 25] [--status scheduled]
bulk status <id>
bulk pause|resume|cancel <id> [--go]
```

Ops: `add-to-workflow <wfId>`, `add-tag <tag>`, `remove-tag <tag>`, `delete` (needs `--confirm`).
Everything previews unless `--go`. Times are in the location's time zone (read from
the location) unless `--tz`. The preview's batch times are our model of GHL's drip:
every interval from the start, and a batch outside the days or window waits for the
next opening. `--min-gap` refuses any plan that could send two contacts closer than
the gap (batch over 1, a shorter interval, or now/scheduled with more than one contact).
If `GHL_UNLOCKED_BULK_LOG` is set, every `--go` appends one JSON line (contact ids, no names).
