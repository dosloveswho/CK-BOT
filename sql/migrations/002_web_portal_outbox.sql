-- Migration 002: Hybrid Web Portal Outbox Queue, Role Cache & Staff Notes
-- Run this in the Supabase SQL Editor AFTER sql/migrations/001_ux_security_hardening.sql.
-- Safe to re-run (idempotent).

begin;

-- 1. Link applications to optional Discord private interview thread.
alter table applications add column if not exists interview_thread_id text;

-- 2. Durable outbox queue processed by the Railway Discord bot.
create table if not exists bot_jobs (
  id uuid primary key default gen_random_uuid(),
  application_id uuid not null references applications (id) on delete restrict,
  job_type text not null,
  payload jsonb not null default '{}'::jsonb,
  status text not null default 'PENDING',
  attempts integer not null default 0,
  max_attempts integer not null default 3,
  last_error text,
  discord_thread_id text,
  discord_message_id text,
  requested_by text,
  locked_at timestamptz,
  completed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint chk_bot_jobs_job_type
    check (job_type in ('NOTIFY_SUBMITTED', 'APPROVE_SYNC', 'REJECT_SYNC', 'CK_SYNC', 'OPEN_INTERVIEW')),
  constraint chk_bot_jobs_status
    check (status in ('PENDING', 'PROCESSING', 'COMPLETED', 'FAILED')),
  constraint chk_bot_jobs_attempts
    check (attempts >= 0),
  constraint chk_bot_jobs_max_attempts
    check (max_attempts >= 1)
);

create index if not exists idx_bot_jobs_queue
  on bot_jobs (status, created_at asc)
  where status in ('PENDING', 'PROCESSING');
create index if not exists idx_bot_jobs_application_created
  on bot_jobs (application_id, created_at desc);

-- 3. Guild role cache synced by the Discord bot so the web portal needs no DISCORD_TOKEN.
create table if not exists guild_roles_cache (
  role_id text primary key,
  name text not null,
  color integer not null default 0,
  position integer not null default 0,
  allowlisted boolean not null default false,
  updated_at timestamptz not null default now()
);

-- 4. Private internal staff notes (never returned on applicant-facing endpoints).
create table if not exists staff_notes (
  id uuid primary key default gen_random_uuid(),
  application_id uuid not null references applications (id) on delete restrict,
  author_id text not null,
  author_username text not null,
  body text not null,
  created_at timestamptz not null default now(),
  constraint chk_staff_notes_body_length
    check (char_length(body) between 1 and 2000)
);

create index if not exists idx_staff_notes_application_created
  on staff_notes (application_id, created_at asc);

-- 5. Default-deny RLS on all new tables.
alter table bot_jobs enable row level security;
alter table guild_roles_cache enable row level security;
alter table staff_notes enable row level security;

-- 6. updated_at triggers (reuses set_updated_at() from 001).
drop trigger if exists trg_bot_jobs_updated_at on bot_jobs;
create trigger trg_bot_jobs_updated_at
before update on bot_jobs
for each row execute function set_updated_at();

drop trigger if exists trg_guild_roles_cache_updated_at on guild_roles_cache;
create trigger trg_guild_roles_cache_updated_at
before update on guild_roles_cache
for each row execute function set_updated_at();

-- 7. Outbox & Web Portal transactional RPCs.

-- Claim up to p_limit queued jobs (or stale PROCESSING jobs > 2m old) without contention.
create or replace function claim_bot_jobs(
  p_limit integer default 5
)
returns setof bot_jobs
language plpgsql
security invoker
set search_path = public, pg_temp
as $$
declare
  v_limit integer := least(greatest(coalesce(p_limit, 5), 1), 50);
begin
  return query
  with claimable as (
    select id
    from bot_jobs
    where (status = 'PENDING' and attempts < max_attempts)
       or (status = 'PROCESSING' and locked_at < now() - interval '2 minutes' and attempts < max_attempts)
    order by created_at asc
    limit v_limit
    for update skip locked
  )
  update bot_jobs b
  set
    status = 'PROCESSING',
    locked_at = now(),
    attempts = b.attempts + 1
  from claimable c
  where b.id = c.id
  returning b.*;
end;
$$;

-- Re-queue a FAILED bot job for another round of retries.
create or replace function retry_bot_job(
  p_job_id uuid
)
returns boolean
language plpgsql
security invoker
set search_path = public, pg_temp
as $$
declare
  v_updated integer;
begin
  update bot_jobs
  set
    status = 'PENDING',
    attempts = 0,
    last_error = null,
    locked_at = null
  where id = p_job_id
    and status = 'FAILED';

  get diagnostics v_updated = row_count;
  return v_updated > 0;
end;
$$;

-- Atomically submit a new application from the web portal (with explicit CK consent),
-- clear any saved draft, and enqueue a NOTIFY_SUBMITTED bot job.
-- Unique violation (23505) on uq_applications_one_pending_per_user propagates for HTTP 409.
create or replace function submit_web_application(
  p_user_id text,
  p_username text,
  p_character_name text,
  p_character_age integer,
  p_ooc_age integer,
  p_faction_experience text,
  p_application_reason text,
  p_recruiter text,
  p_server_experience text,
  p_character_suitability text,
  p_signature text,
  p_agreement_version text
)
returns applications
language plpgsql
security invoker
set search_path = public, pg_temp
as $$
declare
  v_now timestamptz := now();
  v_app applications%rowtype;
begin
  insert into applications (
    user_id,
    username,
    character_name,
    discord_username,
    character_age,
    ooc_age,
    faction_experience,
    application_reason,
    recruiter,
    server_experience,
    character_suitability,
    signature,
    agreement_accepted,
    agreement_version,
    agreement_timestamp,
    status,
    submitted_at
  )
  values (
    p_user_id,
    p_username,
    p_character_name,
    p_username,
    p_character_age,
    p_ooc_age,
    p_faction_experience,
    p_application_reason,
    p_recruiter,
    p_server_experience,
    p_character_suitability,
    p_signature,
    true,
    p_agreement_version,
    v_now,
    'PENDING',
    v_now
  )
  returning * into v_app;

  insert into agreement_acceptances (
    application_id,
    user_id,
    agreement_version,
    accepted,
    accepted_at
  )
  values (
    v_app.id,
    p_user_id,
    p_agreement_version,
    true,
    v_now
  );

  insert into staff_actions (
    application_id,
    staff_id,
    staff_username,
    action,
    metadata
  )
  values (
    v_app.id,
    p_user_id,
    p_username,
    'AGREEMENT_ACCEPTED',
    jsonb_build_object('source', 'web', 'agreement_version', p_agreement_version)
  );

  delete from application_drafts where user_id = p_user_id;

  insert into bot_jobs (
    application_id,
    job_type,
    payload,
    requested_by
  )
  values (
    v_app.id,
    'NOTIFY_SUBMITTED',
    jsonb_build_object('source', 'web'),
    p_user_id
  );

  return v_app;
end;
$$;

-- Atomically approve a PENDING (agreement-accepted) application from the web portal and enqueue APPROVE_SYNC.
create or replace function web_approve_application(
  p_application_id uuid,
  p_staff_id text,
  p_staff_username text,
  p_assigned_role_id text,
  p_role_name text
)
returns uuid
language plpgsql
security invoker
set search_path = public, pg_temp
as $$
declare
  v_updated integer;
  v_job_id uuid;
begin
  update applications
  set
    status = 'APPROVED',
    reviewed_by = p_staff_id,
    reviewed_at = now(),
    assigned_role_id = p_assigned_role_id
  where id = p_application_id
    and status = 'PENDING'
    and agreement_accepted = true;

  get diagnostics v_updated = row_count;
  if v_updated = 0 then
    return null;
  end if;

  insert into staff_actions (application_id, staff_id, staff_username, action, reason, metadata)
  values (
    p_application_id,
    p_staff_id,
    p_staff_username,
    'APPROVED',
    'Role: ' || p_role_name,
    jsonb_build_object(
      'source', 'web',
      'role_id', p_assigned_role_id,
      'role_name', p_role_name,
      'prev_status', 'PENDING',
      'new_status', 'APPROVED'
    )
  );

  insert into bot_jobs (application_id, job_type, payload, requested_by)
  values (
    p_application_id,
    'APPROVE_SYNC',
    jsonb_build_object(
      'role_id', p_assigned_role_id,
      'role_name', p_role_name,
      'staff_id', p_staff_id,
      'staff_username', p_staff_username
    ),
    p_staff_id
  )
  returning id into v_job_id;

  return v_job_id;
end;
$$;

-- Atomically reject a PENDING application from the web portal and enqueue REJECT_SYNC.
create or replace function web_reject_application(
  p_application_id uuid,
  p_staff_id text,
  p_staff_username text,
  p_reason text
)
returns uuid
language plpgsql
security invoker
set search_path = public, pg_temp
as $$
declare
  v_updated integer;
  v_job_id uuid;
begin
  update applications
  set
    status = 'REJECTED',
    reviewed_by = p_staff_id,
    reviewed_at = now(),
    rejection_reason = p_reason
  where id = p_application_id
    and status = 'PENDING';

  get diagnostics v_updated = row_count;
  if v_updated = 0 then
    return null;
  end if;

  insert into staff_actions (application_id, staff_id, staff_username, action, reason, metadata)
  values (
    p_application_id,
    p_staff_id,
    p_staff_username,
    'REJECTED',
    p_reason,
    jsonb_build_object('source', 'web', 'prev_status', 'PENDING', 'new_status', 'REJECTED')
  );

  insert into bot_jobs (application_id, job_type, payload, requested_by)
  values (
    p_application_id,
    'REJECT_SYNC',
    jsonb_build_object(
      'reason', p_reason,
      'staff_id', p_staff_id,
      'staff_username', p_staff_username
    ),
    p_staff_id
  )
  returning id into v_job_id;

  return v_job_id;
end;
$$;

-- Atomically CK an APPROVED application from the web portal and enqueue CK_SYNC.
create or replace function web_ck_application(
  p_application_id uuid,
  p_staff_id text,
  p_staff_username text,
  p_reason text
)
returns uuid
language plpgsql
security invoker
set search_path = public, pg_temp
as $$
declare
  v_assigned_role_id text;
  v_job_id uuid;
begin
  update applications
  set
    status = 'CK',
    ck_by = p_staff_id,
    ck_at = now(),
    ck_reason = p_reason
  where id = p_application_id
    and status = 'APPROVED'
  returning assigned_role_id into v_assigned_role_id;

  if not found then
    return null;
  end if;

  insert into staff_actions (application_id, staff_id, staff_username, action, reason, metadata)
  values (
    p_application_id,
    p_staff_id,
    p_staff_username,
    'CK',
    p_reason,
    jsonb_build_object(
      'source', 'web',
      'removed_role_id', v_assigned_role_id,
      'prev_status', 'APPROVED',
      'new_status', 'CK'
    )
  );

  insert into bot_jobs (application_id, job_type, payload, requested_by)
  values (
    p_application_id,
    'CK_SYNC',
    jsonb_build_object(
      'reason', p_reason,
      'role_id', v_assigned_role_id,
      'staff_id', p_staff_id,
      'staff_username', p_staff_username
    ),
    p_staff_id
  )
  returning id into v_job_id;

  return v_job_id;
end;
$$;

-- Idempotently enqueue a private Discord interview thread job for an application.
-- Returns null if the application does not exist or already has interview_thread_id set;
-- returns the existing job ID if a PENDING/PROCESSING OPEN_INTERVIEW job already exists.
create or replace function enqueue_interview_thread(
  p_application_id uuid,
  p_staff_id text,
  p_staff_username text
)
returns uuid
language plpgsql
security invoker
set search_path = public, pg_temp
as $$
declare
  v_thread_id text;
  v_existing_job_id uuid;
  v_job_id uuid;
begin
  select interview_thread_id
  into v_thread_id
  from applications
  where id = p_application_id
  for update;

  if not found or v_thread_id is not null then
    return null;
  end if;

  select id
  into v_existing_job_id
  from bot_jobs
  where application_id = p_application_id
    and job_type = 'OPEN_INTERVIEW'
    and status in ('PENDING', 'PROCESSING')
  order by created_at asc
  limit 1;

  if found then
    return v_existing_job_id;
  end if;

  insert into bot_jobs (application_id, job_type, payload, requested_by)
  values (
    p_application_id,
    'OPEN_INTERVIEW',
    jsonb_build_object(
      'staff_id', p_staff_id,
      'staff_username', p_staff_username
    ),
    p_staff_id
  )
  returning id into v_job_id;

  return v_job_id;
end;
$$;

-- Restrict RPC execution strictly to service_role.
revoke execute on function claim_bot_jobs(integer) from public;
revoke execute on function retry_bot_job(uuid) from public;
revoke execute on function submit_web_application(text, text, text, integer, integer, text, text, text, text, text, text, text) from public;
revoke execute on function web_approve_application(uuid, text, text, text, text) from public;
revoke execute on function web_reject_application(uuid, text, text, text) from public;
revoke execute on function web_ck_application(uuid, text, text, text) from public;
revoke execute on function enqueue_interview_thread(uuid, text, text) from public;

do $$
begin
  if exists (select 1 from pg_roles where rolname = 'anon') then
    revoke execute on function claim_bot_jobs(integer) from anon;
    revoke execute on function retry_bot_job(uuid) from anon;
    revoke execute on function submit_web_application(text, text, text, integer, integer, text, text, text, text, text, text, text) from anon;
    revoke execute on function web_approve_application(uuid, text, text, text, text) from anon;
    revoke execute on function web_reject_application(uuid, text, text, text) from anon;
    revoke execute on function web_ck_application(uuid, text, text, text) from anon;
    revoke execute on function enqueue_interview_thread(uuid, text, text) from anon;
  end if;
  if exists (select 1 from pg_roles where rolname = 'authenticated') then
    revoke execute on function claim_bot_jobs(integer) from authenticated;
    revoke execute on function retry_bot_job(uuid) from authenticated;
    revoke execute on function submit_web_application(text, text, text, integer, integer, text, text, text, text, text, text, text) from authenticated;
    revoke execute on function web_approve_application(uuid, text, text, text, text) from authenticated;
    revoke execute on function web_reject_application(uuid, text, text, text) from authenticated;
    revoke execute on function web_ck_application(uuid, text, text, text) from authenticated;
    revoke execute on function enqueue_interview_thread(uuid, text, text) from authenticated;
  end if;
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    grant execute on function claim_bot_jobs(integer) to service_role;
    grant execute on function retry_bot_job(uuid) to service_role;
    grant execute on function submit_web_application(text, text, text, integer, integer, text, text, text, text, text, text, text) to service_role;
    grant execute on function web_approve_application(uuid, text, text, text, text) to service_role;
    grant execute on function web_reject_application(uuid, text, text, text) to service_role;
    grant execute on function web_ck_application(uuid, text, text, text) to service_role;
    grant execute on function enqueue_interview_thread(uuid, text, text) to service_role;
  end if;
end;
$$;

commit;
