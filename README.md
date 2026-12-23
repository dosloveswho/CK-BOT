# Faction Membership Application & Ticket Bot

TypeScript + discord.js v14 + Supabase PostgreSQL. Manages faction membership
applications end-to-end:

1. **Direct-to-form intake:** Clicking **Apply Now** opens the two-step
   application modal immediately (no ticket channel yet). Step-1 answers are
   persisted as a TTL-expiring draft in Supabase (`application_drafts`), so
   restarts don't lose progress and applicants can resume Step 2.
2. **Sequential private ticket:** After Step 2 is submitted (with `OOC` age
   `16–99`, `IC` age `18–99`, `Character Name` capped at `32` chars for Discord
   nicknames, and exact-match signature check ignoring case/extra spaces), the
   bot allocates a sequential ticket number (`application-<name>-0042`) and
   creates the private ticket channel.
3. **Explicit in-ticket CK Agreement consent:** The CK Agreement is posted
   inside the new ticket with **Agree** / **Decline** buttons. The application
   is **not** auto-accepted; the summary embed posts with **Approve** disabled
   until the applicant clicks **Agree**. Clicking **Decline** sets the
   application to `DECLINED` and disables the decision buttons while keeping
   **Close Ticket** available.
4. **Staff review & CK lifecycle:** Staff holding `VERIFIED_ROLE_ID` or
   `STAFF_ROLE_ID_2` can approve (picking from the `APPROVED_ROLE_IDS`
   allowlist — grants role, updates nickname, DMs applicant), reject (public
   in-ticket notice + DM), CK an approved member later (removes granted role),
   or close the ticket (HTML transcript + status DM + 10-second countdown with
   **Cancel Close**).

## 1. Supabase setup

1. Create a Supabase project.
2. Run the SQL script in the Supabase SQL Editor:
   - **Fresh database:** run `sql/schema.sql`. This creates `applications`,
     `tickets`, `staff_actions`, `agreement_acceptances`, and
     `application_drafts`, default-deny **RLS** on all 5 tables, `CHECK`
     constraints, `ON DELETE RESTRICT` + append-only audit triggers, partial
     unique indexes, triggers, and transactional RPCs.
   - **Existing database (upgrading):** run the commented **Step 0 pre-check
     queries** at the top of `sql/migrations/001_ux_security_hardening.sql`
     first, resolve any flagged rows (duplicates, NULL audit FKs, out-of-range
     ages, invalid statuses/timestamps), and then run
     `sql/migrations/001_ux_security_hardening.sql` **before** deploying the
     updated bot code.
3. *(Optional)* If you want oversized HTML transcripts (>9.5 MiB) uploaded to
   Supabase Storage instead of split into multi-part HTML attachments, create a
   **private** Storage bucket (no public read access) and set
   `TRANSCRIPT_STORAGE_BUCKET` to its name. The bot generates 7-day signed URLs.
4. Copy your project's **URL** and **service_role key** (Project Settings →
   API). The service-role key is required so the backend bot can bypass
   default-deny RLS on all tables.

## 2. Discord setup

1. Create an application + bot user in the Discord Developer Portal.
2. Under **Bot**, enable:
   - **Server Members Intent** (required for `guildMemberRemove` alerts when an
     applicant leaves mid-review).
   - **Message Content Intent** (required for HTML transcript generation).
3. Invite the bot with `applications.commands` and `bot` scopes and at least:
   `Manage Channels`, `Manage Messages`, `Manage Roles`, `Manage Nicknames`,
   `Send Messages`, `Embed Links`, `Attach Files`, `Read Message History`,
   `View Channels`. Position the bot's role **above** every role listed in
   `APPROVED_ROLE_IDS`.
4. Note your IDs (Developer Mode → Copy ID) and fill in `.env` / Railway
   Variables (see `.env.example`):
   - `DISCORD_TOKEN` — Bot token
   - `DISCORD_CLIENT_ID` — Application ID
   - `DISCORD_GUILD_ID` — Home server ID (interactions from other guilds/DMs are rejected)
   - `VERIFIED_ROLE_ID` — Primary staff role allowed to manage tickets/applications
   - `STAFF_ROLE_ID_2` *(optional)* — Second staff role with the same ticket/application management access (leave blank if unused)
   - `APPROVED_ROLE_IDS` *(required for approvals)* — Comma-separated allowlist of role IDs staff may assign on approval (if blank, approvals **fail closed**)
   - `TICKET_CATEGORY_ID` — Category where `application-<name>-0042` channels are created (bot alerts log channel if category hits Discord's 50-channel limit)
   - `APPLICATION_LOG_CHANNEL_ID` — Guild text/announcement/thread channel for transcripts, activity logs, and operational alerts
   - `APPLICATION_REVIEW_CHANNEL_ID` *(optional)* — Dedicated standard guild text channel for web application notifications and private interview threads (falls back to `APPLICATION_LOG_CHANNEL_ID`)
   - `WEB_PORTAL_URL` *(optional)* — Public URL of the Vercel Next.js web portal (e.g. `https://faction.vercel.app`); turns `/setup_ticket`'s **Apply Now** button into a Link Button and adds staff deep-links to bot embeds
   - `BOT_JOB_POLL_MS` *(optional, default `5000`)* — Outbox polling interval for `bot_jobs` (`1000–60000` ms)
   - `SUPABASE_URL` — `https://` Supabase project URL
   - `SUPABASE_SERVICE_ROLE_KEY` — Service-role key
   - `TRANSCRIPT_STORAGE_BUCKET` *(optional)* — Private Supabase Storage bucket for oversized transcripts
   - `DRAFT_TTL_HOURS` *(optional, default `24`)* — Lifetime of saved Step-1 drafts (`1–720`)
   - `AGREEMENT_VERSION` *(optional, default `v1.0`)* — Shown on CK Agreement and embeds (normalized to avoid `vv1.0`)
   - `LOG_LEVEL` *(optional, default `info`)* — `debug | info | warn | error`
   - `NODE_ENV` *(optional, default `production`)*

## 3. Local setup & slash commands

```bash
cp .env.example .env
# fill in values in .env
npm install
npm run deploy-commands   # registers /setup_ticket, /close, and /resend to DISCORD_GUILD_ID
npm run dev               # or: npm run build && npm run start
```

`npm run deploy-commands` **only requires** `DISCORD_TOKEN`,
`DISCORD_CLIENT_ID`, and `DISCORD_GUILD_ID` (it reads from
`src/commands/registry.ts` with lazy handler imports, so it does not require
Supabase or role/channel IDs).

### Commands

- **`/setup_ticket [message_id]`** *(Administrator only)* — Posts a new
  application panel in the current server text, announcement, or thread
  channel, or edits an existing bot-owned panel message in place when
  `message_id` is provided.
- **`/close`** *(Staff: `VERIFIED_ROLE_ID` or `STAFF_ROLE_ID_2`)* — Opens the
  confirm/cancel close prompt inside an open ticket channel. Closing locks the
  ticket (`OPEN` → `CLOSING`), uploads the HTML transcript (escaped against
  script-injection XSS; uploaded to Storage or split into multi-part HTML if
  >9.5 MiB), sends a brief status DM to the applicant (warning staff if DMs are
  closed), records `pending_delete_at`, and starts a 10-second countdown with a
  **Cancel Close** button.
- **`/resend`** *(Applicant or Staff)* — Inside an `OPEN` ticket, resends
  missing Agree/Decline buttons (disabling older copies instead of deleting
  them) and, for the applicant, restores a Step 2 button if a draft exists.
  **Reopening a `DECLINED` application is staff-only.** Recreating a missing
  application record is also guarded and logged. `ORPHANED` applications cannot
  be reopened with `/resend`.

## 4. Operational behavior & safeguards

- **Manual channel deletion (`channelDelete`):** If someone deletes an `OPEN`
  or `CLOSING` ticket channel directly in Discord, the bot marks the ticket and
  its `PENDING` application **`ORPHANED`** (distinct from user-`DECLINED`) and
  posts an immediate alert to `APPLICATION_LOG_CHANNEL_ID`.
- **Applicant leaves server (`guildMemberRemove`):** If an applicant leaves
  while their ticket is `OPEN`, the bot posts a warning embed inside the ticket
  channel so staff can review it (it does **not** auto-close).
- **Startup reconciliation & graceful shutdown:**
  - On `ClientReady`, the bot checks Supabase health, validates configured
    guild/category/log channel/roles/bot permissions/`APPROVED_ROLE_IDS`, purges
    expired drafts, checks `OPEN`/`CLOSING` tickets with bounded concurrency
    (marking only Discord `10003` Unknown Channel as `ORPHANED`, never transient
    403/429/5xx errors), and sweeps any `CLOSED` tickets with `pending_delete_at`
    left over from a prior restart.
  - On `SIGTERM`/`SIGINT`, pending close/sweep timers are cleared and the
    Discord client is destroyed cleanly; surviving `CLOSED` channels with
    `pending_delete_at` are picked up on next boot.
- **Role hierarchy & security:** Approvals enforce `APPROVED_ROLE_IDS`, reject
  `@everyone`/managed roles, check `role.editable` and
  `role.position < actingMember.roles.highest.position`, and fetch the
  applicant member **before** committing approval in Supabase. All
  applicant-entered markdown/links are escaped in embeds, and log/alert sends
  use `allowedMentions: { parse: [] }`.

## 5. Hybrid Web Portal Setup (Vercel Free + Railway + Supabase)

Instead of flooding your Discord server with ticket channels, you can deploy the
companion Next.js web portal in `web/` on **Vercel Hobby Free**. Applicants sign
in with Discord OAuth2, accept the full 6-clause CK Agreement, and submit from
their browser; staff review in a clean web dashboard; and the Railway bot polls
the Supabase `bot_jobs` outbox to post notifications, sync roles/nicknames, send
DMs, and open private interview threads only when needed. **No `DISCORD_TOKEN`
is ever stored in Vercel.**

### Step 1 — Run Supabase migrations (in order)

In the Supabase SQL Editor, run:
1. `sql/migrations/001_ux_security_hardening.sql` (patched with `NOT VALID` on
   the age `CHECK` constraints so legacy historical rows do not block upgrade).
2. `sql/migrations/002_web_portal_outbox.sql` (adds `interview_thread_id`,
   `bot_jobs`, `guild_roles_cache`, `staff_notes`, RLS policies, and web RPCs).

*(For a brand-new database, run `sql/schema.sql` alone.)*

### Step 2 — Configure Discord OAuth2 Redirects

In the **Discord Developer Portal → your application → OAuth2 → Redirects**, add:
- Production: `https://<your-vercel-domain>/api/auth/callback/discord`
- Local dev: `http://localhost:3000/api/auth/callback/discord`

Copy the **Client Secret** (OAuth2 → Client Secret) for Vercel.

### Step 3 — Deploy `web/` to Vercel

1. In Vercel, import `dosloveswho/CK-BOT`.
2. Set **Root Directory** to `web`.
3. Add these Vercel Environment Variables:

| Variable | Required | Description |
| --- | --- | --- |
| `SUPABASE_URL` | Yes | `https://` Supabase project URL |
| `SUPABASE_SERVICE_ROLE_KEY` | Yes | Supabase service-role key (server-side only) |
| `DISCORD_CLIENT_ID` | Yes | Discord Application ID |
| `DISCORD_CLIENT_SECRET` | Yes | Discord OAuth2 Client Secret |
| `DISCORD_GUILD_ID` | Yes | Home Discord server snowflake ID |
| `VERIFIED_ROLE_ID` | Yes | Primary staff role snowflake ID |
| `STAFF_ROLE_ID_2` | No | Optional second staff role snowflake ID |
| `APPROVED_ROLE_IDS` | Yes (for approvals) | Comma-separated allowlisted role snowflake IDs |
| `SESSION_SECRET` | Yes | Random secret string (minimum 32 chars) for AES-256-GCM session cookies |
| `APP_URL` | Yes | Public portal URL with no trailing slash (e.g. `https://ck-bot.vercel.app`) |
| `AGREEMENT_VERSION` | No | Defaults to `v1.0` |
| `NEXT_PUBLIC_FACTION_NAME` | No | Display title (defaults to `Faction Portal`) |

4. Deploy and copy your live Vercel URL.

### Step 4 — Enable web mode on Railway

Add these variables in **Railway → Variables** and redeploy the bot:
- `WEB_PORTAL_URL=https://<your-vercel-domain>` (no trailing slash needed)
- `APPLICATION_REVIEW_CHANNEL_ID=<channel-id>` *(optional — must be a **standard text channel**, not an Announcement channel, to support private interview threads; falls back to `APPLICATION_LOG_CHANNEL_ID`)*
- `BOT_JOB_POLL_MS=5000` *(optional — `1000–60000` ms)*

Once live, re-run `/setup_ticket` (or pass `message_id` to edit your existing
panel). Its **Apply Now** button automatically becomes a **Link Button**
pointing to `<WEB_PORTAL_URL>/apply`. Leaving `WEB_PORTAL_URL` blank keeps the
legacy in-Discord ticket modal panel active.

## 6. Deploying: GitHub → Railway

1. Push to GitHub (`.env` and `.env.*` except `.env.example` are gitignored).
2. Import the repo into Railway (uses `railway.json`: Nixpacks builder,
   `npm run build`, `npm run start`).
3. Add all required variables from `.env.example` in **Railway → Variables**
   (make sure `APPROVED_ROLE_IDS` is populated before approving applications).
4. Run `npm run deploy-commands` locally (or via a one-off command) whenever
   slash commands are added or updated.
5. Watch startup logs (structured JSON lines) for `Logged in as <bot>` followed
   by `Startup open-ticket check complete`.

## Project structure

```text
src/
  config.ts                   Env parsing + validation (zod)
  types.ts                    Shared row/status/RPC types
  customIds.ts                Static + bound dynamic custom ID helpers & modal fields
  index.ts                    Entry point, lifecycle events, graceful shutdown
  deployCommands.ts           Standalone guild slash command registration
  commands/
    registry.ts               Single command registry (shared by router & deploy)
    setupTicket.ts            /setup_ticket [message_id]
    closeTicket.ts            /close
    resend.ts                 /resend
  db/
    supabaseClient.ts         Supabase client (10s timeout, error formatting, health check)
    applicationsRepo.ts       Application CRUD + atomic RPC transitions
    ticketsRepo.ts            Ticket lifecycle, sequential numbering, pending-delete sweep
    staffActionsRepo.ts       Typed StaffActionsRepo + AgreementRepo
    draftsRepo.ts             TTL-backed Step-1 draft persistence
    botJobsRepo.ts            Web portal outbox job claiming/completion/retries
    guildRolesRepo.ts         Allowlisted Discord role cache sync repo
  handlers/
    interactionRouter.ts      Guild-locked dispatcher with full error/deferred handling
    restoreTickets.ts         Startup preflight, orphan reconciliation & pending-delete sweep
    botJobWorker.ts           Outbox worker (notify, approve/reject/CK sync, interview threads)
    roleCacheSync.ts          Syncs APPROVED_ROLE_IDS metadata to guild_roles_cache
  interactions/
    applyButton.ts            Apply Now → direct Modal 1 / Resume Step 2
    applicationModals.ts      2-step form, drafts, ticket allocation, in-ticket CK prompt
    agreementButtons.ts       In-ticket Agree / Decline (updates summary & enables Approve)
    managementButtons.ts      Approve role select (allowlisted), Reject/CK modal launchers
    rejectModal.ts            Reject submission + public notice + DM
    ckModal.ts                CK submission + role removal + notice + DM
    closeTicket.ts            Lock → transcript → DM → 10s countdown + Cancel Close
    resend.ts                 Resend buttons / staff-only reopen declined
    _shared.ts                Shared auth/loading/embed/modal helpers
  transcripts/
    generateTranscript.ts     XSS-hardened HTML transcripts (Storage or multi-part fallback)
  utils/
    permissions.ts            Centralized staff auth + validateApprovalRole
    embeds.ts                 Limit-safe embeds, escaped fields, timestamps, status badges
    sanitize.ts               Input normalization, markdown/link escaping, bounded ints
    channelNaming.ts          Sequential ticket & transcript filenames
    logger.ts                 JSON structured logger with secret redaction
    agreementMessage.ts       CK Agreement message builder + disable-in-place cleanup
    createTicketChannel.ts    Preflighted channel creator (50-channel guard, strict perms)
sql/
  schema.sql                  Fresh-install schema, RLS, triggers, RPCs
  migrations/
    001_ux_security_hardening.sql  Pre-checks + idempotent upgrade migration
    002_web_portal_outbox.sql      Web portal outbox, role cache, staff notes & RPCs
web/                          Companion Next.js 15 App Router web portal (Vercel)
```
