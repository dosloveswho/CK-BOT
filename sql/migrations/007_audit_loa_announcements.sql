-- Migration 007: Unified Audit Log, Leave of Absence (LOA), Announcements & Rules Reminders
-- Run this in the Supabase SQL Editor AFTER migrations 001–006.
-- Safe to re-run (idempotent).

begin;

-- 1. Unified staff & lifecycle audit log (backfilled once from staff_actions, member_records, blacklist).
create table if not exists audit_log (
  id uuid primary key default gen_random_uuid(),
  actor_id text not null,
  actor_username text not null,
  action text not null,
  target_user_id text,
  target_label text,
  details jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create index if not exists idx_audit_log_created_at
  on audit_log (created_at desc);
create index if not exists idx_audit_log_actor_id
  on audit_log (actor_id, created_at desc);
create index if not exists idx_audit_log_target_user_id
  on audit_log (target_user_id, created_at desc)
  where target_user_id is not null;
create index if not exists idx_audit_log_action
  on audit_log (action, created_at desc);

-- 2. Member Leave of Absence (LOA) requests (at most one active PENDING/APPROVED per user).
create table if not exists loa_requests (
  id uuid primary key default gen_random_uuid(),
  user_id text not null,
  username text not null,
  start_date date not null,
  end_date date not null,
  reason text not null,
  status text not null default 'PENDING',
  reviewed_by text,
  reviewed_by_username text,
  review_note text,
  reviewed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint chk_loa_requests_status
    check (status in ('PENDING', 'APPROVED', 'REJECTED', 'CANCELLED')),
  constraint chk_loa_requests_dates
    check (end_date >= start_date),
  constraint chk_loa_requests_reason_length
    check (char_length(reason) between 1 and 500)
);

create unique index if not exists uq_loa_requests_one_active_per_user
  on loa_requests (user_id)
  where status in ('PENDING', 'APPROVED');
create index if not exists idx_loa_requests_status_created
  on loa_requests (status, created_at desc);
create index if not exists idx_loa_requests_user_id
  on loa_requests (user_id, created_at desc);

drop trigger if exists trg_loa_requests_updated_at on loa_requests;
create trigger trg_loa_requests_updated_at
before update on loa_requests
for each row execute function set_updated_at();

-- 3. Portal & Discord announcements.
create table if not exists announcements (
  id uuid primary key default gen_random_uuid(),
  title text not null,
  body text not null,
  kind text not null default 'NOTICE',
  pinned boolean not null default false,
  created_by text not null,
  created_by_username text not null,
  discord_posted boolean not null default false,
  created_at timestamptz not null default now(),
  constraint chk_announcements_title_length
    check (char_length(title) between 1 and 120),
  constraint chk_announcements_body_length
    check (char_length(body) between 1 and 2000),
  constraint chk_announcements_kind
    check (kind in ('NOTICE', 'PROMOTION', 'RULE_UPDATE', 'OPS'))
);

create index if not exists idx_announcements_pinned_created
  on announcements (pinned desc, created_at desc);

-- 4. Rules compliance reminder cooldown tracking (per user + rules version).
create table if not exists rules_reminders (
  user_id text not null,
  rules_version text not null,
  last_reminded_at timestamptz not null default now(),
  primary key (user_id, rules_version)
);

-- 5. Optional Discord announcement channel ID in portal_settings.
alter table portal_settings
  add column if not exists announcement_channel_id text;

-- 6. Expand bot_jobs constraints with ANNOUNCEMENT_POST, RULES_REMINDER_DM, LOA_NOTIFY.
alter table bot_jobs drop constraint if exists chk_bot_jobs_job_type;
alter table bot_jobs add constraint chk_bot_jobs_job_type
  check (job_type in (
    'NOTIFY_SUBMITTED', 'APPROVE_SYNC', 'REJECT_SYNC', 'CK_SYNC', 'OPEN_INTERVIEW',
    'ROLE_REQUEST_NOTIFY', 'ROLE_CHANGE_SYNC',
    'DIRECT_ROLE_SYNC', 'DIRECT_CK_SYNC',
    'FORCE_ROSTER_SYNC', 'DISCIPLINE_DM', 'DIVISION_ROLE_SYNC',
    'ANNOUNCEMENT_POST', 'RULES_REMINDER_DM', 'LOA_NOTIFY'
  ));

alter table bot_jobs drop constraint if exists chk_bot_jobs_target;
alter table bot_jobs add constraint chk_bot_jobs_target
  check (
    application_id is not null
    or role_request_id is not null
    or job_type in (
      'DIRECT_ROLE_SYNC', 'DIRECT_CK_SYNC',
      'FORCE_ROSTER_SYNC', 'DISCIPLINE_DM', 'DIVISION_ROLE_SYNC',
      'ANNOUNCEMENT_POST', 'RULES_REMINDER_DM', 'LOA_NOTIFY'
    )
  );

-- 7. Default-deny RLS on all new tables (service_role only, matching existing schema).
alter table audit_log enable row level security;
alter table loa_requests enable row level security;
alter table announcements enable row level security;
alter table rules_reminders enable row level security;

-- 8. One-time idempotent backfill into audit_log (guarded with NOT EXISTS so reruns never duplicate).
insert into audit_log (
  actor_id,
  actor_username,
  action,
  target_user_id,
  target_label,
  details,
  created_at
)
select
  sa.staff_id,
  coalesce(sa.staff_username, sa.staff_id),
  'APP_' || sa.action,
  a.user_id,
  sa.application_id::text,
  coalesce(sa.metadata, '{}'::jsonb)
    || case when sa.reason is not null then jsonb_build_object('reason', sa.reason) else '{}'::jsonb end
    || jsonb_build_object('backfill_source', 'staff_actions', 'source_id', sa.id::text),
  sa.created_at
from staff_actions sa
left join applications a on a.id = sa.application_id
where not exists (
  select 1
  from audit_log al
  where al.details->>'backfill_source' = 'staff_actions'
    and al.details->>'source_id' = sa.id::text
);

insert into audit_log (
  actor_id,
  actor_username,
  action,
  target_user_id,
  target_label,
  details,
  created_at
)
select
  mr.issued_by,
  mr.issued_by_username,
  'MEMBER_' || mr.record_type,
  mr.user_id,
  mr.username,
  jsonb_build_object('reason', mr.reason, 'backfill_source', 'member_records', 'source_id', mr.id::text),
  mr.created_at
from member_records mr
where not exists (
  select 1
  from audit_log al
  where al.details->>'backfill_source' = 'member_records'
    and al.details->>'source_id' = mr.id::text
);

insert into audit_log (
  actor_id,
  actor_username,
  action,
  target_user_id,
  target_label,
  details,
  created_at
)
select
  b.added_by,
  b.added_by_username,
  'BLACKLIST_ADD',
  b.user_id,
  coalesce(b.character_name, b.user_id),
  jsonb_build_object(
    'reason', b.reason,
    'character_name', b.character_name,
    'expires_at', b.expires_at,
    'backfill_source', 'blacklist',
    'source_id', b.id::text
  ),
  b.created_at
from blacklist b
where not exists (
  select 1
  from audit_log al
  where al.details->>'backfill_source' = 'blacklist'
    and al.details->>'source_id' = b.id::text
);

commit;
