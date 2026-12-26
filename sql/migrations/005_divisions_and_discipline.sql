-- Migration 005: Divisions / Squads, Strikes & Commendations, and Force Roster Sync
-- Run in Supabase SQL Editor AFTER sql/migrations/004_roster_settings_blacklist_rules.sql.
-- Safe to re-run (idempotent).

begin;

-- 1. Configurable divisions list in portal_settings.
-- Each element: { "id": "slug", "name": "Squad Name", "color": "#d99a2b", "discordRoleId": null }
alter table portal_settings
  add column if not exists divisions_json jsonb not null default '[]'::jsonb;

-- 2. Member division assignment stored on guild_members_cache (preserved across regular Discord syncs).
alter table guild_members_cache
  add column if not exists division text;

create index if not exists idx_guild_members_cache_division
  on guild_members_cache (division)
  where division is not null;

-- 3. Staff-only member discipline & commendations log (NEVER returned on public endpoints).
create table if not exists member_records (
  id uuid primary key default gen_random_uuid(),
  user_id text not null,
  username text not null,
  record_type text not null,
  reason text not null,
  expires_at timestamptz,
  issued_by text not null,
  issued_by_username text not null,
  created_at timestamptz not null default now(),
  constraint chk_member_records_type
    check (record_type in ('STRIKE', 'WARNING', 'COMMENDATION')),
  constraint chk_member_records_reason_length
    check (char_length(reason) between 1 and 500)
);

create index if not exists idx_member_records_user_created
  on member_records (user_id, created_at desc);
create index if not exists idx_member_records_type
  on member_records (record_type);

alter table member_records enable row level security;

-- 4. Expand bot_jobs for FORCE_ROSTER_SYNC, DISCIPLINE_DM, and DIVISION_ROLE_SYNC.
alter table bot_jobs drop constraint if exists chk_bot_jobs_job_type;
alter table bot_jobs add constraint chk_bot_jobs_job_type
  check (job_type in (
    'NOTIFY_SUBMITTED', 'APPROVE_SYNC', 'REJECT_SYNC', 'CK_SYNC', 'OPEN_INTERVIEW',
    'ROLE_REQUEST_NOTIFY', 'ROLE_CHANGE_SYNC',
    'DIRECT_ROLE_SYNC', 'DIRECT_CK_SYNC',
    'FORCE_ROSTER_SYNC', 'DISCIPLINE_DM', 'DIVISION_ROLE_SYNC'
  ));

alter table bot_jobs drop constraint if exists chk_bot_jobs_target;
alter table bot_jobs add constraint chk_bot_jobs_target
  check (
    application_id is not null
    or role_request_id is not null
    or job_type in (
      'DIRECT_ROLE_SYNC', 'DIRECT_CK_SYNC',
      'FORCE_ROSTER_SYNC', 'DISCIPLINE_DM', 'DIVISION_ROLE_SYNC'
    )
  );

commit;
