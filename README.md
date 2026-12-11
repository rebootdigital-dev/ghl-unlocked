# GHL Unlocked

> **About this fork.** A fork of [thehotbot/ghl-unlocked](https://github.com/thehotbot/ghl-unlocked) (MIT) by Reboot Digital. It adds:
>
> - **Guarded step edits:** `wf set-condition`, `set-reentry`, `set-subject`, `set-sms-body`, `set-from-email`, `set-email-template`, `set-field-value`, `set-webhook`, `set-custom-data`, `swap-field`, `copy-step`, `move-step`, `add-remove-target`, `append-steps`, `import-steps`. Each one changes a single value, requires an exact match of what's there now, and most take `--dry-run`.
> - **Bulk actions:** `bulk run` for add-to-workflow, add-tag, remove-tag and delete, now, scheduled or as a drip. It previews until you add `--go`.
> - Fixes to auth, trigger CRUD, publish and several public-API commands.
>
> Back up a workflow before you change it. Everything below about risk and the Terms of Service applies to this fork too.

Full access to GoHighLevel from the command line. **21 command domains, 100+ operations, 55+ workflow action types** -- contacts, pipelines, workflows, funnels, calendars, invoices, audit logs, and more.

What makes this different: workflow CRUD that the official API doesn't expose (create, clone, delete, add actions, publish, enroll contacts), funnel/form access, plus the entire public API surface in one CLI. Built for GHL agencies, AI agents, and power users.

> ## ⚠️ Use this entire CLI at your own risk — no support, no warranty
>
> **The whole tool is provided as-is.** It talks to both GoHighLevel's official public API and its **internal, undocumented APIs** (workflows, funnels, forms, audit logs, smart lists) by replaying requests the GHL web app makes. Whichever commands you use:
>
> - **There is no support of any kind.** No SLA, no help desk, no guarantee of fixes, no warranty. You are on your own for every command in this CLI.
> - **It can break at any time.** GHL changes its APIs without notice — a working command can start returning errors overnight (this has already happened to the internal-API auth flow).
> - **It may violate GoHighLevel's Terms of Service.** Using undocumented APIs and browser-captured tokens could put your account at risk. You are solely responsible for how you use it.
> - **Destructive commands are real.** `smartlist apply --delete`, `contacts delete`, `wf delete`, bulk actions, etc. permanently change or remove live data. Always `--dry-run` first. Test on accounts you own.
>
> Only run this against GHL accounts you control and are authorized to modify. If any of that isn't acceptable, don't use this tool.

## What You Get

- **21 command domains** -- contacts, opportunities, conversations, calendar, workflows, funnels, forms, audit logs, smart lists, invoices, estimates, products, payments, blog, social, media, emails, surveys, custom objects, location settings, auth
- **Workflow deep access** -- list, inspect steps, create, clone, delete, publish, add 55+ action types, enroll contacts (internal API, not available in official API)
- **Funnel and form access** -- list funnels, inspect pages, list forms (internal API)
- **Chrome extension** for token capture (works on white-label domains)
- **Two-tier auth** -- PIT for the public API; a Firebase/JWT token (captured via the Chrome extension) for the internal API
- **AI-ready** -- JSON output, pipe to `jq`, works with Claude Code, Cursor, Codex CLI

## Quick Start

### Prerequisites

- **Node.js 20+** — check with `node -v` ([install](https://nodejs.org/))
- **npm** — comes with Node.js
- **Git** — to clone the repo
- **A GHL account** — agency or sub-account level access

Works on **macOS, Linux, and Windows**. No Python, Docker, or platform-specific dependencies.

### 1. Clone and install

```bash
git clone https://github.com/rebootdigital-dev/ghl-unlocked.git
cd ghl-unlocked
node install.js
```

### 2. Set up auth

**Option A: PIT only (quickest — covers contacts, opps, calendar, invoices, etc.)**

Get your Private Integration Token from GHL Settings > Business Profile > API Key, then:

```bash
ghl-unlocked auth add --pit <your-token> --location <your-location-id>
```

**Option B: Full access (adds workflow CRUD via internal API)**

1. Load the Chrome extension:
   - Open `chrome://extensions` and enable **Developer mode** (top-right toggle)
   - Click **Load unpacked** and navigate to `~/.ghl-unlocked/chrome-extension/`
   - **Mac:** In the file picker, press **Cmd+Shift+G** and paste: `~/.ghl-unlocked/chrome-extension`
   - **Windows:** Paste into the address bar: `%USERPROFILE%\.ghl-unlocked\chrome-extension`
   - **Linux:** Press **Ctrl+L** and paste the path
2. Log into GHL, click the extension icon, click "Copy Tokens"
3. Run:

```bash
ghl-unlocked auth add --tokens '<paste JSON>' --pit <your-pit>
```

### 3. Verify

```bash
ghl-unlocked auth test
ghl-unlocked contacts list
ghl-unlocked wf list
```

## Command Reference

### Contacts

```bash
ghl-unlocked contacts list                          # List all contacts
ghl-unlocked contacts list -q "john"                # Search
ghl-unlocked contacts get <id>                      # Get details
ghl-unlocked contacts create --email j@d.com --firstName John --tags "lead,vip"
ghl-unlocked contacts update <id> --phone "+1234567890"
ghl-unlocked contacts delete <id>
ghl-unlocked contacts upsert --email j@d.com --firstName John  # Create or update
ghl-unlocked contacts tag <id> --add "vip,client" --remove "lead"
ghl-unlocked contacts notes <id>                    # List notes
ghl-unlocked contacts notes <id> --add "Called today"
ghl-unlocked contacts tasks <id>                    # List tasks
ghl-unlocked contacts tasks <id> --add "Follow up" --due 2026-03-15
```

### Opportunities (Sales Pipeline)

```bash
ghl-unlocked opp search                             # List all
ghl-unlocked opp search -q "acme" --status open
ghl-unlocked opp get <id>
ghl-unlocked opp create --name "Acme Deal" --pipeline <pid> --contact <cid> --value 5000
ghl-unlocked opp update <id> --status won --value 7500
ghl-unlocked opp delete <id>
ghl-unlocked opp pipeline                           # List pipelines + stages
```

### Conversations

```bash
ghl-unlocked conv search                            # List conversations
ghl-unlocked conv search --status unread --contact <id>
ghl-unlocked conv messages <conversationId>
ghl-unlocked conv send --contact <id> --message "Hello!"
ghl-unlocked conv send --contact <id> --type email --subject "Follow up" --message "<p>Hi</p>"
```

### Calendar

```bash
ghl-unlocked cal list                               # List calendars
ghl-unlocked cal events <calId> --start 2026-03-01 --end 2026-03-31
ghl-unlocked cal slots <calId> --start 2026-03-12 --end 2026-03-15 --duration 30
ghl-unlocked cal book --calendar <calId> --contact <cid> --title "Kickoff" \
  --start "2026-03-13T10:00:00" --end "2026-03-13T10:30:00"
ghl-unlocked cal cancel <appointmentId>
```

### Workflows (Internal API)

```bash
# CRUD
ghl-unlocked wf list                                # List all workflows
ghl-unlocked wf get <id>                            # Full workflow JSON
ghl-unlocked wf get-steps <id>                      # Just the action steps
ghl-unlocked wf create "My Workflow"                # Create (draft)
ghl-unlocked wf clone <id> --name "Copy of Flow"    # Clone with remapped IDs
ghl-unlocked wf delete <id>                         # Delete a workflow
ghl-unlocked wf errors                              # Workflow error count

# Lifecycle
ghl-unlocked wf publish <id>                        # Publish (adds trigger if missing)
ghl-unlocked wf unpublish <id>                      # Set to draft
ghl-unlocked wf enroll <wfId> --contact <cid>       # Add contact to workflow
ghl-unlocked wf unenroll <wfId> --contact <cid>     # Remove contact

# Add actions
ghl-unlocked wf add-action <wfId> --type sms --data '{"body":"Hello!"}'
ghl-unlocked wf add-action <wfId> --type email --data '{"subject":"Hi","html":"<p>Hello</p>"}'
ghl-unlocked wf add-action <wfId> --type if_else --data '{"conditions":[{"operator":"contains","field":"contact.tags","value":"vip"}]}'
ghl-unlocked wf add-action <wfId> --type internal_create_opportunity --data '{"pipeline":"<pid>","stage":"<sid>","value":5000}'
ghl-unlocked wf add-action <wfId> --type custom_code --data '{"code":"return {result: contact.first_name}"}'
ghl-unlocked wf add-action <wfId> --type wait --data '{"value":5,"unit":"minutes"}' --position 0

# Triggers (what lets contacts enter a workflow)
# Auth: Firebase token-id, NOT the session JWT — so these work even when the JWT has expired.
ghl-unlocked wf triggers <wfId>                     # List triggers on a workflow
ghl-unlocked wf add-trigger <wfId> --type contact_tag --tag vip --name "VIP tagged"
ghl-unlocked wf add-trigger <wfId> --type form_submission --name "Form in"
ghl-unlocked wf add-trigger <wfId> --type contact_tag --data '[{"operator":"index-of-true","field":"tagsAdded","value":"vip","title":"Tag added","type":"select","id":"tag-added"}]'
ghl-unlocked wf add-trigger <wfId> --type some_new_type --force   # bypass type validation
ghl-unlocked wf delete-trigger <wfId> <triggerId>   # Remove a trigger
# `--type` is validated against 52 verified strings; typos (e.g. contact_tag_added,
# form_submitted) are rejected because the builder renders them as dead {} boxes.
# For contact_tag, the tag should already exist (see `loc tags` / `loc tag-create`).
```

**52 verified trigger types** (workflow builder v2 — uses campaign-style strings, not the `_added`/`_submitted` variants):

| Category | Types |
|----------|-------|
| Contact | `contact_created`, `contact_changed`, `contact_tag`, `dnd_contact`, `birthday_reminder`, `note_add`, `note_changed`, `task_added`, `task_completed`, `task_due_date_reminder`, `custom_date_reminder`, `contact_engagement_score` |
| Events | `form_submission`, `two_step_form_submission`, `survey_submission`, `trigger_link`, `mailgun_email_event`, `customer_reply`, `inbound_webhook`, `scheduler_trigger`, `call_status`, `validation_error`, `facebook_lead_gen`, `conv_ai_trigger`, `external_tracking`, `quiz_submitted` |
| Appointments | `appointment`, `customer_appointment`, `service_booking`, `rental_booking` |
| Opportunities | `opportunity_created`, `opportunity_changed`, `opportunity_status_changed`, `pipeline_stage_updated`, `opportunity_decay` |
| Courses | `membership_contact_created`, `user_log_in`, `product_access_granted`, `product_access_removed`, `product_completed`, `offer_access_granted`, `offer_access_removed`, `category_started`, `category_completed`, `lesson_started`, `lesson_completed` |
| Affiliate | `affiliate_created`, `affiliate_sales` |
| Ecommerce | `shopify_order_placed`, `shopify_order_fulfilled`, `shopify_abandoned_cart`, `abandoned_checkout` |

**Not supported** — these trigger types appear in the GHL builder but are **not creatable via this CLI**. They're Apps-tab / ad-network integration triggers whose internal type strings are app-namespaced and not recoverable by testing; every naive/alternative string we tried renders as a dead `{}` box that never fires:

> Inbound email, User replied, Messaging error (SMS), Number-validation variants, Funnel/website pageview, Video tracking, Prospect generated, New review received, Product review submitted, AI studio form submitted, LinkedIn lead form, TikTok form, Click-to-WhatsApp ads, Order fulfilled (non-Shopify), Lead created (affiliate), Affiliate enrolled in campaign, Manual trigger.

If you need one of these, add it in the GHL builder UI. (`--force` will send an unverified string, but it will not render/fire unless the string happens to be correct.)

**55+ supported action types:**

| Category | Types |
|----------|-------|
| Communication | `sms`, `email`, `voicemail`, `manual_call`, `whatsapp`, `facebook_messenger`, `instagram_dm`, `gmb_message`, `live_chat_message`, `internal_notification`, `conversation_ai` |
| Contact | `add_contact_tag`, `remove_contact_tag`, `update_contact_field`, `create_contact`, `find_contact`, `delete_contact`, `assign_user`, `remove_assigned_user`, `add_note`, `add_task`, `copy_contact`, `edit_conversation`, `set_dnd`, `add_contact_to_dnd`, `remove_contact_from_dnd` |
| Flow control | `wait`, `if_else`, `goto`, `add_to_workflow`, `remove_from_workflow`, `goal_event`, `end`, `split`, `drip`, `custom_code`, `math_operation` |
| Pipeline | `internal_create_opportunity`, `internal_update_opportunity`, `find_opportunity`, `delete_opportunity`, `remove_opportunity` |
| Integrations | `webhook`, `slack_message`, `google_sheets`, `fb_conversion_api`, `stripe_one_time_charge` |
| AI | `ai_prompt`, `conversation_ai` |
| Appointments | `update_appointment_status`, `booking_link` |
| IVR | `ivr_gather_input`, `ivr_play_message`, `ivr_connect_call`, `ivr_end_call` |
| Other | `send_invoice`, `send_review_request`, `course_grant_offer`, `course_revoke_offer` |

### Funnels (Internal API)

```bash
ghl-unlocked funnels list                           # List all funnels/sites
ghl-unlocked funnels get <id>                       # Funnel detail (domain, tracking, steps)
ghl-unlocked funnels pages <funnelId>               # List pages in a funnel
```

### Forms (Internal API)

```bash
ghl-unlocked forms list                             # List all forms
ghl-unlocked forms get <id>                         # Form detail
```

### Audit Log (Internal API)

Who/what/when changed a record — every tag add/remove, field update, create, and delete, attributed to the exact workflow, integration, or user that did it. The same data as **Settings > Audit Logs** in the GHL UI, but filterable and scriptable. Ideal for troubleshooting "why did this contact get tagged / dropped / overwritten?"

```bash
ghl-unlocked audit contact <contactId>              # Full change history for one contact (auto-paginated)
ghl-unlocked audit search --contact <id>            # Same, single page
ghl-unlocked audit search --id <docId>              # Any document (opportunity, etc.)
ghl-unlocked audit search                           # Account-wide feed (last 90 days)
ghl-unlocked audit search --contact <id> --all      # Paginate through everything
ghl-unlocked audit search --start 2026-05-01T00:00:00Z --end 2026-06-01T00:00:00Z
ghl-unlocked --json audit contact <id> | jq '.[] | {t:.type, by:.source, sid:.sourceId}'
```

Each event carries a full `before`/`after` diff, `changedFields`, `source` + `sourceId` (workflow/integration ID), and timestamp — richer than the UI. A contact's document ID is its contact ID.

> **Auth note:** the audit endpoint requires the raw Firebase ID token (not a PIT, not the exchanged session JWT). It uses the same Chrome-extension credential as the workflow commands, minted fresh per run — so if `wf list` works, `audit` works.

### Smart Lists (Internal API)

Filter, sort, and bulk-update contacts — mass-tag, enroll in workflows, or delete matched contacts. Built on the same Firebase token as audit logs.

```bash
ghl-unlocked smartlist list                              # Own + global lists
ghl-unlocked smartlist get <id>                          # Columns, filters, sort
ghl-unlocked smartlist create --name "VIPs" --data '{"filterSpecs":{"filters":[...]}}'
ghl-unlocked smartlist update <id> --data '{"filterSpecs":{"filters":[...]}}'
ghl-unlocked smartlist delete <id>                       # Delete the list (not contacts)
ghl-unlocked smartlist share <id> [--data '<json>']      # Share with team
ghl-unlocked smartlist eval <id>                         # See which contacts match now
ghl-unlocked smartlist eval <id> --page 2 --limit 50     # Paginate
ghl-unlocked smartlist apply <id> --add-tag "vip"        # Mass-tag matched contacts
ghl-unlocked smartlist apply <id> --remove-tag "lead"
ghl-unlocked smartlist apply <id> --add-to-workflow <wfId>  # Enroll in workflow
ghl-unlocked smartlist apply <id> --delete --confirm     # Delete all matched (careful!)
ghl-unlocked smartlist apply <id> --delete --dry-run     # Preview without deleting
ghl-unlocked smartlist apply <id> --export               # Export matched contacts (CSV job)
```

### Bulk actions: now, scheduled or drip

`bulk` builds the same requests the GHL UI sends (recorded in `docs/bulk-actions.md`). It previews unless you add `--go`.

```bash
# 1 contact every 16 min, weekdays 9:30-5, everyone tagged "drip 11-09", into a workflow
ghl-unlocked bulk run add-to-workflow <wfId> --tag "drip 11-09" --title "Opener drip 11-09" \
  --drip 1 --every 16m --start "2026-11-09 09:30" --days mon-fri --window 09:30-17:00 --min-gap 15m
ghl-unlocked bulk run add-to-workflow <wfId> --smartlist <id> --title "Monday batch" --at "2026-11-09 09:30"
ghl-unlocked bulk run add-tag "vip" --ids ids.txt --title "Tag VIPs"
ghl-unlocked bulk list --status scheduled
ghl-unlocked bulk status <bulkId>
ghl-unlocked bulk pause|resume|cancel <bulkId> --go
```

`create`/`update` take the filter tree via `--data`; `columns` default if you omit them, so you usually only supply `filterSpecs`:

```bash
# Everyone with an email, tagged "vip"
ghl-unlocked smartlist create --name "VIPs" --data '{
  "locationId":"<loc>",
  "filterSpecs":{"filters":[{"group":"OR","filters":[{"group":"AND","filters":[
    {"field":"email","operator":"exists"},
    {"field":"tags","operator":"eq","options":{"minimumMatch":"all"},"value":["vip"]}
  ]}]}}
}'
```

The first-class `apply` flags (`--add-tag`, `--remove-tag`, `--add-to-workflow`, `--delete`, `--export`) cover the common cases. For anything else, pass a raw bulk-action envelope via `--data` — `documentIds` and `locationId` are injected for you:

```bash
# Bulk SMS to matched contacts
ghl-unlocked smartlist apply <id> --data '{"bulkActionType":"bulk-sms-v2","opSpecs":{"opType":"bulk-sms-v2","message":"Hello!","fromNumber":"+15551234567"}}'
# Add matched contacts to a pipeline/stage
ghl-unlocked smartlist apply <id> --data '{"bulkActionType":"bulk-ops-v2","opSpecs":{"opType":"bulk-ops-v2","pipelineId":"<pid>","pipelineStageId":"<sid>","description":"New leads"}}'
```

> **Auth note:** Smart Lists use the Firebase ID token (same as `audit` and `wf` commands). If `audit` or `wf list` works, so does `smartlist`. Always `--dry-run` before `--delete`, and never forget `--confirm` when you intend to delete.
>
> **Gotchas (learned the hard way):** `apply` acts on the first `--limit` matches (default 500) — no pagination, so raise `--limit` for very large lists. `--add-to-workflow` needs the target workflow's ID (get it from `wf list`). Bulk actions run **async** — the command returns a job ID immediately; the change lands a few seconds later.

### Invoices

```bash
ghl-unlocked inv list                               # List invoices
ghl-unlocked inv get <id>
ghl-unlocked inv create --contact <cid> --title "March Retainer" --currency USD
ghl-unlocked inv send <id>                          # Email to client
ghl-unlocked inv void <id>
ghl-unlocked inv delete <id>
ghl-unlocked inv record-payment <id> --amount 5000  # $50.00 in cents
ghl-unlocked inv number                             # Generate next number
ghl-unlocked inv templates                          # List templates
```

### Estimates

```bash
ghl-unlocked est list
ghl-unlocked est create --contact <cid> --title "Website Quote" --currency USD
ghl-unlocked est send <id>
```

### Products

```bash
ghl-unlocked prod list
ghl-unlocked prod get <id>
ghl-unlocked prod create --name "Consulting Hour"
ghl-unlocked prod update <id> --name "Premium Hour"
ghl-unlocked prod delete <id>
ghl-unlocked prod prices <productId>
ghl-unlocked prod price-create <productId> --name "Standard" --amount 9900
ghl-unlocked prod collections
ghl-unlocked prod collection-create --name "Services"
ghl-unlocked prod inventory
```

### Payments

```bash
ghl-unlocked pay orders                             # List orders
ghl-unlocked pay order <id>
ghl-unlocked pay transactions
ghl-unlocked pay transaction <id>
ghl-unlocked pay subscriptions
ghl-unlocked pay subscription <id>
ghl-unlocked pay coupons
ghl-unlocked pay coupon-create --name "Summer20" --code SUMMER20 --type percentage --value 20
```

### Location Settings

```bash
ghl-unlocked loc get                                # Location details
ghl-unlocked loc tags                               # List tags
ghl-unlocked loc tag-create --name "Premium"
ghl-unlocked loc tag-delete <tagId>
ghl-unlocked loc fields                             # Custom fields
ghl-unlocked loc fields --model contact
ghl-unlocked loc field-create --name "Lead Source" --type TEXT
ghl-unlocked loc field-delete <fieldId>
ghl-unlocked loc values                             # Custom values
ghl-unlocked loc value-create --name "Source Options"
ghl-unlocked loc templates --originId <id>
```

### Blog

```bash
ghl-unlocked blog sites
ghl-unlocked blog posts <siteId>
ghl-unlocked blog post <postId>
ghl-unlocked blog post-create <siteId> --title "My Post" --content "<p>Hello</p>"
ghl-unlocked blog post-update <postId> --title "Updated"
ghl-unlocked blog post-delete <postId>
ghl-unlocked blog authors <siteId>
ghl-unlocked blog categories <siteId>
```

### Social Media

```bash
ghl-unlocked social list
ghl-unlocked social get <id>
ghl-unlocked social create --content "Hello from the CLI!"
ghl-unlocked social delete <id>
ghl-unlocked social accounts                        # Connected accounts
```

### Media

```bash
ghl-unlocked media list
ghl-unlocked media delete <id>
```

### Emails

```bash
ghl-unlocked emails campaigns
ghl-unlocked emails templates
```

### Surveys

```bash
ghl-unlocked surveys list
ghl-unlocked surveys submissions <surveyId>
```

### Custom Objects

```bash
ghl-unlocked obj schemas
ghl-unlocked obj schema <key>
ghl-unlocked obj records <schemaKey>
ghl-unlocked obj record <schemaKey> <id>
ghl-unlocked obj record-create <schemaKey> --data '{"name":"Acme"}'
ghl-unlocked obj record-update <schemaKey> <id> --data '{"name":"Acme Corp"}'
ghl-unlocked obj record-delete <schemaKey> <id>
```

### Auth Management

```bash
ghl-unlocked auth add --pit <token> --location <id>       # PIT-only setup
ghl-unlocked auth add --tokens '<json>' --pit <token>      # Full setup
ghl-unlocked auth set-pit <token>                          # Add/update PIT
ghl-unlocked auth list                                     # Show all profiles
ghl-unlocked auth test                                     # Check token status
ghl-unlocked auth refresh --tokens '<json>'                # Re-paste JWT tokens
ghl-unlocked auth remove                                   # Delete profile
```

### Global Flags

```bash
--profile <name>   # Named profile (default: "default")
--location <id>    # Override location ID
--json             # Machine-readable JSON output
```

## Piping and Scripting

```bash
# Extract emails from contacts
ghl-unlocked --json contacts list -q "john" | jq '.[].email'

# Count open deals
ghl-unlocked --json opp search --status open | jq 'length'

# Onboard a client
CONTACT=$(ghl-unlocked --json contacts upsert --email "john@acme.com" --firstName John | jq -r '.contact.id')
ghl-unlocked contacts tag $CONTACT --add "client"
ghl-unlocked opp create --name "John - Premium" --pipeline <pid> --contact $CONTACT --value 5000
```

## Two-Tier Auth

GHL Unlocked uses two APIs:

| API | Base URL | Auth | Used for |
|-----|----------|------|----------|
| **Public API v2** | `services.leadconnectorhq.com` | PIT (never expires) | Contacts, opps, calendar, invoices, etc. |
| **Internal API** | `backend`/`services.leadconnectorhq.com` | Firebase token / session JWT (from the Chrome extension) | Workflow CRUD, funnels, forms, audit logs, smart lists |

**Most users only need a PIT** -- it covers 16 of 21 command domains. The Chrome extension token is only needed for workflow deep access, funnels, forms, audit logs, and smart lists.

> **Heads-up on the internal-API tokens:** there are two, with very different lifetimes:
> - The **session JWT** used by `wf`/`funnels`/`forms` lasts **~1 hour**. GHL changed its refresh mechanism, so the CLI can no longer auto-refresh it — when it expires you'll see a `401 E002`, and you re-copy tokens from the Chrome extension and run `auth refresh --tokens '<json>'` again.
> - The **Firebase token** used by `audit` and `smartlist` (and stored on re-paste) lasts **about a week or more** and mints fresh session tokens on demand, so those commands keep working far longer between re-pastes.
> - **PIT-backed commands never expire.**

## Security

- Config file (`~/.ghl-unlocked/config.json`) is created with mode `0600` (owner read/write only)
- Never commit your config file or tokens to git
- PIT tokens grant full access to the sub-account — treat like a password
- The Firebase API key in the code is a *public* client key (not a secret)
- If you suspect token compromise, rotate your PIT in GHL Settings

## AI Integration

The CLI is just shell commands — any AI coding assistant with terminal access can use it:

- **Claude Code** — full support. Includes `CLAUDE.md` and an installable skill.
- **Cursor / Windsurf / Copilot** — works out of the box.
- **Codex CLI / aider** — any terminal-based AI agent can run the commands.

Does NOT work with ChatGPT/Grok/Gemini web (no terminal access).

## Development

```bash
npm test              # 106 tests
npm run test:watch
```

## License

MIT - The Hot Bot
