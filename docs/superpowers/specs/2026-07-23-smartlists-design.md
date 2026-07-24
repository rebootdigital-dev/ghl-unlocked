# Smartlists CRUD — Design

**Date:** 2026-07-23
**Status:** Approved design, pending implementation plan

## Goal

Add a `smartlist` command domain to `ghl-unlocked` giving full CRUD over
GoHighLevel Smart Lists per subaccount. Smart Lists are not exposed through the
public API (PIT), so this wraps the internal API, discovered via HAR capture.

## Discovery (how we got the endpoints)

Captured four DevTools HARs while exercising the Smart Lists UI
(`scratch/smartlists*.har`) and filtered them to `*.leadconnectorhq.com` calls,
stripping session-recording/analytics noise (`pathfinder.gohighlevel.com`,
`sentry.io`, `firestore`, etc.): the first two covered CRUD + list, the last two
covered the bulk-action endpoints. HARs contain live Firebase tokens and are
git-ignored (`scratch/`, `*.har`).

## Confirmed internal API

All calls authenticate with the **Firebase `token-id`** header — the same
mechanism the existing `audit` domain uses (NOT a PIT, NOT the exchanged GHL
session JWT; both 401 on these routes). Shared headers on every call:

```
token-id: <firebase id token>
channel: APP
source: WEB_USER
version: 2021-07-28
```

| Op | Method + host + path | Request | Response |
|----|----------------------|---------|----------|
| **List** | `GET services.leadconnectorhq.com/contacts/smartlist/search` | query: `locationId`, `userId`, `globals=true`, `transform=true` | `{ smartLists: [ … ] }` |
| **Get** | `GET services.leadconnectorhq.com/contacts/smartlist/{id}?transform=true` | — | `{ smartList: { … } }` |
| **Create** | `POST services.leadconnectorhq.com/contacts/smartlist` | `{ columns[], filterSpecs, sortSpecs?, locationId?, … }` | `201 { smartList: { id, userId }, traceId }` |
| **Update** | `PUT services.leadconnectorhq.com/contacts/smartlist/{id}` | full object incl. `locationId`, `columns`, `filterSpecs` | `200 { smartList: { … } }` |
| **Delete** | `POST api.leadconnectorhq.com/smartlist/delete` | `{ "smartlist_id": "<id>" }` | `200 "OK"` (text) |
| **Share** | `POST api.leadconnectorhq.com/smartlist/update_shares` | `{ "smartlist_id": "<id>", … }` | `200 "OK"` (text) |
| **Evaluate** | `POST services.leadconnectorhq.com/contacts/search/2` | `{ filters, locationId, page, pageLimit, sort, includeTotal }` | matching contacts + total |
| **Bulk action** | `POST services.leadconnectorhq.com/bulk-actions/request` | see below | `201 { bulkRequest: { id, … } }` (async job) |
| **Bulk export** | `POST services.leadconnectorhq.com/bulk-actions/export` | `{ title, documentType, locationId, projections[] }` | `201` (export job) |

### Bulk actions (mass-update contacts in a smart list)

One endpoint handles every bulk action; only `bulkActionType` / `opType` /
`opSpecs` vary. Same Firebase `token-id` auth, same GHL headers.

```json
{
  "bulkActionType": "bulk-tag-add-v2",
  "title": "…",
  "scheduleType": "NOW",
  "locationId": "…",
  "opSpecs": { "opType": "bulk-tag-add-v2", "note": "…", "tags": ["industry"] },
  "documentSource": "search",
  "documentIds": ["id1", "id2", …]
}
```

All bulk-action types and their `opSpecs` are confirmed from capture and listed
under the `apply` command below (add/remove tag, workflow, delete, plus
SMS/email/opportunities via `--data`). Even the UI's "select all N matching"
resolved to an explicit `documentIds` array in the capture, so the CLI drives it
by first collecting IDs via `eval`, then posting them here. Returns a job id
(`bulkRequest.id`); the action runs async. A `/bulk-actions/request/fetch`
route exists for job history/status (not needed for v1).

### Notes on the payloads

- **Two hosts.** Get/Create/Update/List/Evaluate live on
  `services.leadconnectorhq.com`; Delete/Share live on
  `api.leadconnectorhq.com`. The client must support both.
- **`userId` for List.** The list route requires a `userId` query param. It is
  the `user_id` claim inside the Firebase id token — decode it from the token,
  no extra config needed. `globals=true` includes agency/shared ("global")
  lists alongside the user's own.
- **Name field is `listName`** (not `name`). List items carry:
  `id, listName, columns, filterSpecs, sortSpecs, displayOrder, deleted,
  userId, locationId, sharedWith`. `global: true` marks shared/agency lists.
- **`filterSpecs`** is a nested boolean tree:
  `filterSpecs.filters[]` where each node is either a group
  (`{ group: "OR"|"AND", filters: [...] }`) or a leaf
  (`{ field, operator, value, options? }`). Too complex to model with flags.
- Delete/Share return the literal text `OK`, not JSON — the client must not
  assume a JSON body for those.

## Architecture

Three units, each following the existing project conventions.

### 1. `cli/lib/smartlist-api-client.js`

Modeled on `audit-api-client.js`, generalized:

- Accepts `{ getIdToken, locationId }` (same as audit).
- Supports `get`, `post`, `put` with an optional JSON body.
- Accepts a **per-call host** (default `services.leadconnectorhq.com`,
  override to `api.leadconnectorhq.com` for delete/share).
- Sends the shared GHL headers + `token-id`.
- Parses JSON when the response is JSON; returns raw text otherwise (delete/share).
- Throws `API error <status>: <body>` on non-2xx, matching audit's behavior.

A small helper decodes the `user_id` claim from the id token (reuse the
base64url-decode approach already in the extension's `decodeJwtExp`; a local
copy in this module is fine — no new dependency).

### 2. `cli/lib/client-builder.js` — add `buildSmartlistClient(cmd)`

Mirror `buildAuditClient`: resolve profile, require
`firebase_refresh_token`, mint the id token via `getIdToken`, construct the
smartlist client. Returns `{ client, locationId, getIdToken }` (getIdToken
exposed so the CLI can obtain `userId` for the list route).

### 3. `cli/commands/smartlist.js` + `cli/commands/smartlist-cli.js`

`smartlist.js` — thin API functions:
`listSmartlists`, `getSmartlist`, `createSmartlist`, `updateSmartlist`,
`deleteSmartlist`, `shareSmartlist`, `evalSmartlist`, `applyBulkAction`. Plus a
`formatSmartlist` row formatter for table output (id + listName + owner/global +
filter count).

`smartlist-cli.js` — registers commands, following `audit-cli.js` /
`obj`-style conventions:

```
smartlist list                              # GET .../smartlist/search
smartlist get <id>                          # GET .../smartlist/{id}
smartlist create --name <n> --data '<json>' # POST .../smartlist
smartlist update <id> --data '<json>'       # PUT .../smartlist/{id}
smartlist delete <id>                       # POST api/smartlist/delete
smartlist share <id> --data '<json>'        # POST api/smartlist/update_shares
smartlist eval <id> [--page <n>] [--limit <n>]  # POST .../contacts/search/2
smartlist apply <id> [--add-tag <t>] [--remove-tag <t>] [--add-to-workflow <wfId>] \
                     [--delete --confirm] [--export] \
                     [--data '<json>'] [--dry-run]   # POST .../bulk-actions/{request,export}
```

- **`create` / `update`** take raw `--data '<json>'` for `columns` +
  `filterSpecs` (precedent: `wf add-action --data`, `obj record-create --data`)
  — the primary "Claude builds the filter JSON from a natural-language ask"
  flow. `--name` is a convenience that sets `listName`.
- **Default columns (Q1 resolved):** `create` is optimized for "just give me a
  filtered list." When `--data` omits `columns`, default to the
  name/phone/email/dateAdded/tags set captured from the HAR, so the caller only
  has to supply `filterSpecs`. An explicit `columns` in `--data` overrides.
- **`eval <id>`** fetches the smart list, pulls its `filterSpecs.filters`, and
  POSTs to `/contacts/search/2` to return the contacts the list currently
  matches (with `includeTotal`).
- **`apply <id>` (mass-update, native bulk):** `eval` the list to collect the
  matching `documentIds`, then POST one `/bulk-actions/request`. `--data
  '<json>'` is the escape hatch for any other `opType`/`opSpecs`. `--dry-run`
  prints the resolved `documentIds` + payload **without** posting, so the
  caller can confirm the blast radius before mutating contacts. Prints the
  returned `bulkRequest.id`.

  First-class flags — all payloads confirmed via HAR capture:

  | Flag | bulkActionType | opSpecs |
  |------|----------------|---------|
  | `--add-tag <t>` | `bulk-tag-add-v2` | `{opType, note, tags[]}` |
  | `--remove-tag <t>` | `bulk-tag-remove-v2` | `{opType, note, tags[]}` |
  | `--add-to-workflow <wfId>` | `bulk-workflow-v2` | `{opType, note, workflowId, description}` |
  | `--delete` | `bulk-delete-v2` | `{opType}` (no other fields) |

  **`--export`** is a **separate endpoint**, `POST
  services…/bulk-actions/export`, not `/bulk-actions/request`:

  ```json
  { "title": "Export_Contacts_<name>_<date>.csv", "documentType": "contact",
    "locationId": "…", "projections": [ { "key", "name", "exportName" }, … ] }
  ```
  → `201` (job). Default `projections` from the smart list's own `columns` (or a
  standard id/name/phone/email/dateAdded set). v1 only **triggers** the export
  job; retrieving the generated CSV was not captured and is out of scope.

  **Safety model:** `--dry-run` is available on every `apply` invocation
  (resolves + prints `documentIds` and the payload, posts nothing). The
  irreversible `--delete` additionally requires an explicit `--confirm` flag —
  without it, `--delete` behaves as a dry-run and prints what *would* be
  deleted. Non-destructive actions (tags, workflow, export) run directly.

  Reachable via `--data` only (payloads documented, not first-class):
  - `bulk-sms-v2` — `{opType, message, fromNumber, attachments[], note}`
  - `bulk-email` (shape uncaptured; same family as SMS)
  - `bulk-ops-v2` (opportunities) — `{opType, note, pipelineId,
    pipelineStageId, description, customFields[]}`
- All commands honor the global `--json` flag (print raw JSON) vs. a table.
- Register `registerSmartlistCommands` in `cli/index.js` alongside the others.

## Error handling

- Missing Firebase token → same guided message as `buildAuditClient`
  ("Run: ghl-unlocked auth refresh …").
- Non-2xx → surface `API error <status>: <body>`.
- `delete`/`share` success is the text `OK`; treat any 2xx as success and
  print a confirmation line (not JSON) unless `--json`.
- `create`/`update` with malformed `--data` JSON → clear parse error before
  any network call.

## Testing

Follow the existing `cli/__tests__` pattern (vitest, mocked fetch). New file
`cli/__tests__/smartlist.test.js`:

- URL/host/params built correctly for each op (esp. list's `userId` + `globals`,
  and delete/share hitting `api.` not `services.`).
- `token-id` + GHL headers present on every request.
- `user_id` correctly decoded from a sample token for the list route.
- Delete/share tolerate a plain-text `OK` response (no JSON parse crash).
- `--data` JSON parse-error path fails before fetch.
- `apply` builds the correct bulk envelope: `--add-tag` → `bulk-tag-add-v2`
  with `opSpecs.tags`, `--add-to-workflow` → `bulk-workflow-v2` with
  `opSpecs.workflowId`; `documentIds` come from the `eval` result.
- `apply --dry-run` posts nothing and prints the resolved ids/payload.

Run `npm test` after implementation (README says 76 tests / 16 files — this
adds one file).

## Out of scope (explicitly deferred)

- **`sniff` HAR analyzer (option C).** Parked at the user's request. The
  throwaway node one-liners used during discovery are enough for now; packaging
  them into `ghl-unlocked sniff <file.har>` is a separate follow-up.
- Modeling `filterSpecs` with typed flags / a filter DSL. `--data` is the
  escape hatch; a friendlier builder can come later if needed.

## Docs to update on completion

- `CLAUDE.md` — add the `smartlist` domain to the command list and note it's a
  Firebase-token (internal API) domain, like `audit`. Bump "20 command domains".
- `README.md` — same command reference addition.
