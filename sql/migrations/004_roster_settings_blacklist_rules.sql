-- Migration 004: Live Roster Cache, Portal Settings, Blacklist/Cooldowns & Rules Acknowledgments
-- Run in Supabase SQL Editor AFTER sql/migrations/003_role_requests_and_promotions.sql.
-- Safe to re-run (idempotent).

begin;

-- 1. Live guild members cache (synced by the Railway bot for /staff/roster, /roster, and avatars).
create table if not exists guild_members_cache (
  user_id text primary key,
  username text not null,
  global_name text,
  nickname text,
  avatar text,
  highest_role_id text,
  highest_role_name text,
  role_ids jsonb not null default '[]'::jsonb,
  joined_at timestamptz,
  updated_at timestamptz not null default now()
);

create index if not exists idx_guild_members_cache_highest_role
  on guild_members_cache (highest_role_id);

-- 2. Single-row portal settings (editable from /staff/settings without redeploying).
create table if not exists portal_settings (
  id integer primary key default 1,
  recruitment_open boolean not null default true,
  recruitment_closed_message text not null default 'Applications are currently closed. Check back soon or contact faction staff in Discord.',
  reject_cooldown_days integer not null default 0,
  ck_cooldown_days integer not null default 0,
  public_roster_enabled boolean not null default false,
  banner_url text,
  tagline text,
  faq_text text,
  rules_version text not null default 'v1.0',
  rules_body text not null default '',
  updated_by text,
  updated_by_username text,
  updated_at timestamptz not null default now(),
  constraint chk_portal_settings_singleton check (id = 1),
  constraint chk_portal_settings_reject_cooldown check (reject_cooldown_days between 0 and 365),
  constraint chk_portal_settings_ck_cooldown check (ck_cooldown_days between 0 and 365),
  constraint chk_portal_settings_rules_version check (char_length(rules_version) between 1 and 32)
);

insert into portal_settings (id)
values (1)
on conflict (id) do nothing;

-- 3. Blacklist (blocks or flags Discord user IDs and/or character names on /apply).
create table if not exists blacklist (
  id uuid primary key default gen_random_uuid(),
  user_id text,
  character_name text,
  reason text not null,
  expires_at timestamptz,
  added_by text not null,
  added_by_username text not null,
  created_at timestamptz not null default now(),
  constraint chk_blacklist_target check (user_id is not null or character_name is not null),
  constraint chk_blacklist_reason_length check (char_length(reason) between 1 and 500)
);

create index if not exists idx_blacklist_user_id
  on blacklist (user_id)
  where user_id is not null;
create index if not exists idx_blacklist_character_name_norm
  on blacklist (lower(trim(character_name)))
  where character_name is not null;

-- 4. Versioned rules acknowledgments.
create table if not exists rules_acknowledgments (
  id uuid primary key default gen_random_uuid(),
  user_id text not null,
  username text not null,
  rules_version text not null,
  acknowledged_at timestamptz not null default now(),
  constraint uq_rules_ack_user_version unique (user_id, rules_version)
);

create index if not exists idx_rules_ack_version
  on rules_acknowledgments (rules_version, acknowledged_at desc);

-- 5. Default-deny RLS on all 4 new tables.
alter table guild_members_cache enable row level security;
alter table portal_settings enable row level security;
alter table blacklist enable row level security;
alter table rules_acknowledgments enable row level security;

-- 6. updated_at triggers.
drop trigger if exists trg_guild_members_cache_updated_at on guild_members_cache;
create trigger trg_guild_members_cache_updated_at
before update on guild_members_cache
for each row execute function set_updated_at();

drop trigger if exists trg_portal_settings_updated_at on portal_settings;
create trigger trg_portal_settings_updated_at
before update on portal_settings
for each row execute function set_updated_at();

-- 7. Extend bot_jobs to support direct roster promotions & direct CKs (even without an application row).
alter table bot_jobs drop constraint if exists chk_bot_jobs_job_type;
alter table bot_jobs add constraint chk_bot_jobs_job_type
  check (job_type in (
    'NOTIFY_SUBMITTED', 'APPROVE_SYNC', 'REJECT_SYNC', 'CK_SYNC', 'OPEN_INTERVIEW',
    'ROLE_REQUEST_NOTIFY', 'ROLE_CHANGE_SYNC',
    'DIRECT_ROLE_SYNC', 'DIRECT_CK_SYNC'
  ));

alter table bot_jobs drop constraint if exists chk_bot_jobs_target;
alter table bot_jobs add constraint chk_bot_jobs_target
  check (
    application_id is not null
    or role_request_id is not null
    or job_type in ('DIRECT_ROLE_SYNC', 'DIRECT_CK_SYNC')
  );

commit;
