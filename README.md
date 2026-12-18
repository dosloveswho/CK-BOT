# Faction Membership Application & Ticket Bot

TypeScript + discord.js v14 + Supabase PostgreSQL. Manages faction membership
applications end-to-end: application panel → private ticket → CK Agreement →
two-step application form → verified-role-only approve/reject/close →
HTML transcript + logging.

Clicking **Approve** now prompts the staff member to pick a role from a
dropdown; once picked, the bot approves the application, **grants that role**
to the applicant, **sets their server nickname to their IC (character) name**,
DMs them, and logs it. Once an application is **Approved**, staff get a **CK**
button on that message to Character-Kill the member later — this **removes
the role that was granted at approval**, posts a status update in the ticket
channel, DMs the applicant, and logs to the same log channel.

## 1. Supabase setup

1. Create a Supabase project.
2. Open the SQL editor and run the contents of `sql/schema.sql`. This creates
   the `applications`, `tickets`, `staff_actions`, and `agreement_acceptances`
   tables, indexes, and an `updated_at` trigger. If you already have a
   database from before the CK feature, instead run just the three `alter
   table` lines near the top of that file (they're commented, for exactly
   this situation).
3. Grab your project's **URL** and **service_role key** (Project Settings → API).
   The service role key is required — the bot runs as a trusted backend and
   bypasses row-level security.

## 2. Discord setup

1. Create an application + bot user at the Discord Developer Portal.
2. Under **Bot**, enable the **Server Members Intent** and **Message Content
   Intent** (needed for role checks and transcript generation).
3. Invite the bot to your server with the `applications.commands` and `bot`
   scopes, and at least: Manage Channels, Manage Messages, Manage Roles,
   Manage Nicknames, Send Messages, Embed Links, Attach Files, Read Message
   History, View Channels. Manage Roles and Manage Nicknames are required for
   the approve-time auto-role and IC-name nickname — also make sure the bot's
   own role is positioned **above** every role staff might grant on approval,
   or Discord will silently refuse the role/nickname change (the bot will
   still tell staff this happened).
4. Note down:
   - `DISCORD_TOKEN` (Bot → Reset Token)
   - `DISCORD_CLIENT_ID` (General Information → Application ID)
   - `DISCORD_GUILD_ID` (your server ID, Developer Mode → right-click server → Copy ID)
   - `VERIFIED_ROLE_ID` — the role allowed to manage tickets/applications
   - `STAFF_ROLE_ID_2` (optional) — a second role also allowed to manage tickets/applications
   - `TICKET_CATEGORY_ID` — the category new `application-username` channels go under
   - `APPLICATION_LOG_CHANNEL_ID` — where transcripts + activity logs are posted

## 3. Local configuration

```bash
cp .env.example .env
# fill in every value in .env
npm install
npm run deploy-commands   # registers /setup_ticket, /close and /resend to your guild
npm run dev                # or: npm run build && npm run start
```

Then, in the channel you want the panel in, run `/setup_ticket` as an
administrator. Staff (anyone with `VERIFIED_ROLE_ID`) can run `/close` inside
any open ticket channel as an alternative to clicking the "Close Ticket"
button — both show the same confirm/cancel prompt and go through the same
server-side permission check.

If an applicant's "Agree and Continue" button (or the private "Continue: Step 2
of 2" button) goes missing, they can run `/resend` inside their ticket to get it
back. Staff can run it on the applicant's behalf. It re-posts the agreement
buttons, removes the stale older copies, and — if the applicant already
finished step 1 — also gives them a fresh private Step 2 button. It does
nothing once the application has been submitted, approved, rejected or CK'd.
If the applicant clicked **Decline**, `/resend` reopens the application (and
logs it) so they can change their answer. If the ticket's application record is missing
(for example, the row was deleted in Supabase), `/resend` creates a fresh one and
relinks it to the ticket. **After pulling
this update, run `npm run deploy-commands` again so Discord learns about
`/resend`.**

## 4. Deploying: GitHub → Railway

Since you're pushing to GitHub first and importing into Railway from there:

1. **Push to GitHub.**
   ```bash
   git init
   git add .
   git commit -m "Initial commit: faction application bot"
   git branch -M main
   git remote add origin <your-repo-url>
   git push -u origin main
   ```
   `.env` is already in `.gitignore` — don't commit real secrets. Double-check
   `git status` before your first push.

2. **Import into Railway.**
   - New Project → Deploy from GitHub repo → select this repo.
   - Railway will detect `package.json` and `railway.json` automatically
     (Nixpacks builder, `npm ci && npm run build` for the build step,
     `npm run start` to run it).

3. **Set environment variables in Railway** (Project → Variables): add every
   key from `.env.example` with your real values. Do this before the first
   deploy finishes, or redeploy after adding them.

4. **Register slash commands once.** Railway only runs the `start` command,
   not `deploy-commands`. Easiest options:
   - Run `npm run deploy-commands` locally once (it only needs `DISCORD_TOKEN`,
     `DISCORD_CLIENT_ID`, `DISCORD_GUILD_ID`, which can come from your local
     `.env`), or
   - Temporarily add a Railway **one-off/Run command** (or a pre-deploy step,
     if you're on a plan that supports it) that runs `npm run deploy-commands`.

   Guild commands propagate instantly, so you only need to do this once (and
   again whenever you add/change a command).

5. **Watch the deploy logs.** On a clean boot you should see:
   `Logged in as <bot>#0000` followed by the startup open-ticket check.

6. Redeploys on every push to `main` happen automatically once connected.

## Notes on a few judgment calls made while building this

- **Two-step modal, not one continuous flow:** Discord doesn't allow a modal
  submission to directly trigger a second modal — only a button or slash
  command interaction can call `showModal`. So after Modal 1 (Personal Info)
  is submitted, the applicant gets an ephemeral "Continue: Step 2 of 2" button;
  clicking it opens Modal 2 (Membership Info). This is the standard discord.js
  workaround for >5-field forms.
- **Signature validation:** the bot requires the "Signature (Full Character
  Name)" field to match the "Character Name" field (case-insensitive). This
  wasn't explicitly required by the spec — if you'd rather it be a free-text
  field with no matching check, remove the check in
  `src/interactions/applicationModals.ts` (`handleMembershipInfoModal`).
- **In-memory step-1 cache:** answers from Modal 1 are held in memory only
  until Modal 2 is submitted (not written to Supabase until the full
  application is complete, per the spec's "combine the information and save
  the completed application"). If the bot restarts between Modal 1 and Modal
  2, the applicant is asked to restart from "Agree and Continue" — this is a
  few seconds of form re-entry, not data loss, since nothing was persisted yet.
- **Permission checks are always server-side and always re-fetched:** every
  staff action (`approve`, `reject`, `close`, and the close-confirmation step)
  re-fetches the acting member's roles from Discord and re-checks ticket
  status immediately before acting — never cached, never inferred from which
  buttons are visible.
- **Transcript failure handling:** if transcript generation or upload to the
  log channel fails, the ticket is **not** marked closed in Supabase and the
  channel is left open, with an error surfaced to the staff member so they can
  retry — per spec section VII.C.
- **Ticket channel is deleted on close, not archived:** once the transcript is
  successfully uploaded to the log channel and the ticket is marked closed in
  Supabase, a short "this channel will be deleted" notice is posted and the
  channel is deleted ~10 seconds later. The transcript in the log channel is
  the permanent record from that point on. If you'd rather keep closed ticket
  channels around (renamed/locked instead of deleted), that's a one-line
  change in `handleCloseConfirmButton` — ask and it can be added back.

## Project structure

```
src/
  config.ts                  Env loading + validation (zod)
  types.ts                   Shared row/result types
  customIds.ts                Button/modal custom ID constants
  index.ts                    Bot entry point
  deployCommands.ts           One-off slash command registration script
  db/
    supabaseClient.ts
    applicationsRepo.ts
    ticketsRepo.ts
    staffActionsRepo.ts        (also exports AgreementRepo)
  utils/
    permissions.ts             Centralized server-side permission handler
    embeds.ts
    sanitize.ts
    channelNaming.ts
    logger.ts
    agreementMessage.ts        CK agreement message builder + stale-button cleanup
  commands/
    setupTicket.ts             /setup_ticket
    closeTicket.ts             /close
    resend.ts                  /resend
  handlers/
    interactionRouter.ts       Dispatches all button/modal/command interactions
    restoreTickets.ts          Startup sanity check for open tickets
  interactions/
    applyButton.ts             Apply Now → create ticket
    resend.ts                  /resend — re-post the Agree / Step 2 buttons
    agreementButtons.ts        Agree / Decline CK agreement
    applicationModals.ts       Two-step application form
    managementButtons.ts       Approve / open reject modal / open CK modal
    rejectModal.ts             Reject modal submit
    ckModal.ts                 CK (Character Kill) modal submit
    closeTicket.ts             Close ticket (confirm → transcript → delete channel)
  transcripts/
    generateTranscript.ts      HTML transcript generation + upload
sql/
  schema.sql                   Run this in Supabase first
```
