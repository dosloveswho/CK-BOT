-- Migration 003: Member Role Requests & Staff Promotions
-- Run this in the Supabase SQL Editor AFTER sql/migrations/002_web_portal_outbox.sql.
-- Safe to re-run (idempotent).

begin;

-- 1. Expand staff_actions.action CHECK constraint for promotions and role requests.
alter table staff_actions drop constraint if exists chk_staff_actions_action;
alter table staff_actions add constraint chk_staff_actions_action
  check (action in (
    'APPROVED', 'REJECTED', 'CK', 'CLOSED', 'REOPENED', 'RECREATED',
    'ORPHANED', 'AGREEMENT_ACCEPTED', 'AGREEMENT_DECLINED', 'CLOSE_CANCELLED', 'ANONYMIZED',
    'PROMOTED', 'ROLE_REQUEST_APPROVED', 'ROLE_REQUEST_REJECTED'
  ));

-- 2. Member role / promotion requests table (open to any Discord guild member).
create table if not exists role_requests (
  id uuid primary key default gen_random_uuid(),
  user_id text not null,
  username text not null,
  application_id uuid references applications (id) on delete restrict,
  current_role_id text,
  current_role_name text,
  requested_role_id text not null,
  requested_role_name text not null,
  reason text not null,
  status text not null default 'PENDING',
  reviewed_by text,
  reviewed_by_username text,
  reviewed_at timestamptz,
  review_note text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint chk_role_requests_status
    check (status in ('PENDING', 'APPROVED', 'REJECTED')),
  constraint chk_role_requests_reason_length
    check (char_length(reason) between 5 and 1000),
  constraint chk_role_requests_review_note_length
    check (review_note is null or char_length(review_note) <= 500),
  constraint chk_role_requests_reviewed_fields
    check (status = 'PENDING' or (reviewed_by is not null and reviewed_at is not null))
);

create unique index if not exists uq_role_requests_one_pending_per_user
  on role_requests (user_id)
  where status = 'PENDING';
create index if not exists idx_role_requests_user_created
  on role_requests (user_id, created_at desc);
create index if not exists idx_role_requests_status_created
  on role_requests (status, created_at desc);
create index if not exists idx_role_requests_application_id
  on role_requests (application_id)
  where application_id is not null;

-- Default-deny RLS on role_requests.
alter table role_requests enable row level security;

drop trigger if exists trg_role_requests_updated_at on role_requests;
create trigger trg_role_requests_updated_at
before update on role_requests
for each row execute function set_updated_at();

-- 3. Extend bot_jobs to support role_requests (application_id becomes nullable).
alter table bot_jobs alter column application_id drop not null;
alter table bot_jobs add column if not exists role_request_id uuid references role_requests (id) on delete restrict;

alter table bot_jobs drop constraint if exists chk_bot_jobs_target;
alter table bot_jobs add constraint chk_bot_jobs_target
  check (application_id is not null or role_request_id is not null);

alter table bot_jobs drop constraint if exists chk_bot_jobs_job_type;
alter table bot_jobs add constraint chk_bot_jobs_job_type
  check (job_type in (
    'NOTIFY_SUBMITTED', 'APPROVE_SYNC', 'REJECT_SYNC', 'CK_SYNC', 'OPEN_INTERVIEW',
    'ROLE_REQUEST_NOTIFY', 'ROLE_CHANGE_SYNC'
  ));

create index if not exists idx_bot_jobs_role_request_created
  on bot_jobs (role_request_id, created_at desc)
  where role_request_id is not null;

-- 4. Transactional RPCs (SECURITY INVOKER, pinned search_path, service_role only).

create or replace function submit_role_request(
  p_user_id text,
  p_username text,
  p_application_id uuid,
  p_current_role_id text,
  p_current_role_name text,
  p_requested_role_id text,
  p_requested_role_name text,
  p_reason text
)
returns role_requests
language plpgsql
security invoker
set search_path = public, pg_temp
as $$
declare
  v_row role_requests;
begin
  insert into role_requests (
    user_id,
    username,
    application_id,
    current_role_id,
    current_role_name,
    requested_role_id,
    requested_role_name,
    reason,
    status
  ) values (
    p_user_id,
    p_username,
    p_application_id,
    p_current_role_id,
    p_current_role_name,
    p_requested_role_id,
    p_requested_role_name,
    p_reason,
    'PENDING'
  )
  returning * into v_row;

  insert into bot_jobs (application_id, role_request_id, job_type, payload, status, requested_by)
  values (
    p_application_id,
    v_row.id,
    'ROLE_REQUEST_NOTIFY',
    jsonb_build_object(
      'user_id', p_user_id,
      'username', p_username,
      'current_role_id', p_current_role_id,
      'current_role_name', p_current_role_name,
      'requested_role_id', p_requested_role_id,
      'requested_role_name', p_requested_role_name
    ),
    'PENDING',
    p_user_id
  );

  return v_row;
end;
$$;

create or replace function approve_role_request(
  p_request_id uuid,
  p_staff_id text,
  p_staff_username text,
  p_final_role_id text,
  p_final_role_name text,
  p_review_note text default null
)
returns uuid
language plpgsql
security invoker
set search_path = public, pg_temp
as $$
declare
  v_req role_requests;
  v_job_id uuid;
begin
  update role_requests
  set
    status = 'APPROVED',
    requested_role_id = p_final_role_id,
    requested_role_name = p_final_role_name,
    reviewed_by = p_staff_id,
    reviewed_by_username = p_staff_username,
    reviewed_at = now(),
    review_note = nullif(trim(coalesce(p_review_note, '')), '')
  where id = p_request_id
    and status = 'PENDING'
  returning * into v_req;

  if not found then
    return null;
  end if;

  if v_req.application_id is not null then
    update applications
    set assigned_role_id = p_final_role_id
    where id = v_req.application_id
      and status = 'APPROVED';

    insert into staff_actions (application_id, staff_id, staff_username, action, reason, metadata)
    values (
      v_req.application_id,
      p_staff_id,
      p_staff_username,
      'ROLE_REQUEST_APPROVED',
      nullif(trim(coalesce(p_review_note, '')), ''),
      jsonb_build_object(
        'role_request_id', v_req.id,
        'prev_role_id', v_req.current_role_id,
        'new_role_id', p_final_role_id,
        'role_name', p_final_role_name
      )
    );
  end if;

  insert into bot_jobs (application_id, role_request_id, job_type, payload, status, requested_by)
  values (
    v_req.application_id,
    v_req.id,
    'ROLE_CHANGE_SYNC',
    jsonb_build_object(
      'mode', 'swap_role',
      'kind', 'role_request',
      'user_id', v_req.user_id,
      'username', v_req.username,
      'prev_role_id', v_req.current_role_id,
      'new_role_id', p_final_role_id,
      'new_role_name', p_final_role_name,
      'staff_id', p_staff_id,
      'staff_username', p_staff_username,
      'reason', nullif(trim(coalesce(p_review_note, '')), '')
    ),
    'PENDING',
    p_staff_id
  )
  returning id into v_job_id;

  return v_job_id;
end;
$$;

create or replace function reject_role_request(
  p_request_id uuid,
  p_staff_id text,
  p_staff_username text,
  p_review_note text
)
returns uuid
language plpgsql
security invoker
set search_path = public, pg_temp
as $$
declare
  v_req role_requests;
  v_job_id uuid;
begin
  update role_requests
  set
    status = 'REJECTED',
    reviewed_by = p_staff_id,
    reviewed_by_username = p_staff_username,
    reviewed_at = now(),
    review_note = p_review_note
  where id = p_request_id
    and status = 'PENDING'
  returning * into v_req;

  if not found then
    return null;
  end if;

  if v_req.application_id is not null then
    insert into staff_actions (application_id, staff_id, staff_username, action, reason, metadata)
    values (
      v_req.application_id,
      p_staff_id,
      p_staff_username,
      'ROLE_REQUEST_REJECTED',
      p_review_note,
      jsonb_build_object(
        'role_request_id', v_req.id,
        'requested_role_id', v_req.requested_role_id,
        'role_name', v_req.requested_role_name
      )
    );
  end if;

  insert into bot_jobs (application_id, role_request_id, job_type, payload, status, requested_by)
  values (
    v_req.application_id,
    v_req.id,
    'ROLE_CHANGE_SYNC',
    jsonb_build_object(
      'mode', 'notify_rejected',
      'kind', 'role_request',
      'user_id', v_req.user_id,
      'username', v_req.username,
      'new_role_id', v_req.requested_role_id,
      'new_role_name', v_req.requested_role_name,
      'staff_id', p_staff_id,
      'staff_username', p_staff_username,
      'reason', p_review_note
    ),
    'PENDING',
    p_staff_id
  )
  returning id into v_job_id;

  return v_job_id;
end;
$$;

create or replace function promote_application_member(
  p_application_id uuid,
  p_staff_id text,
  p_staff_username text,
  p_new_role_id text,
  p_new_role_name text,
  p_reason text default null
)
returns uuid
language plpgsql
security invoker
set search_path = public, pg_temp
as $$
declare
  v_app applications;
  v_prev_role_id text;
  v_job_id uuid;
begin
  select * into v_app
  from applications
  where id = p_application_id
    and status = 'APPROVED'
  for update;

  if not found then
    return null;
  end if;

  v_prev_role_id := v_app.assigned_role_id;

  update applications
  set assigned_role_id = p_new_role_id
  where id = p_application_id;

  insert into staff_actions (application_id, staff_id, staff_username, action, reason, metadata)
  values (
    p_application_id,
    p_staff_id,
    p_staff_username,
    'PROMOTED',
    nullif(trim(coalesce(p_reason, '')), ''),
    jsonb_build_object(
      'prev_role_id', v_prev_role_id,
      'new_role_id', p_new_role_id,
      'role_name', p_new_role_name
    )
  );

  insert into bot_jobs (application_id, role_request_id, job_type, payload, status, requested_by)
  values (
    p_application_id,
    null,
    'ROLE_CHANGE_SYNC',
    jsonb_build_object(
      'mode', 'swap_role',
      'kind', 'promotion',
      'user_id', v_app.user_id,
      'username', v_app.username,
      'prev_role_id', v_prev_role_id,
      'new_role_id', p_new_role_id,
      'new_role_name', p_new_role_name,
      'staff_id', p_staff_id,
      'staff_username', p_staff_username,
      'reason', nullif(trim(coalesce(p_reason, '')), '')
    ),
    'PENDING',
    p_staff_id
  )
  returning id into v_job_id;

  return v_job_id;
end;
$$;

-- Restrict RPC execution strictly to service_role.
revoke execute on function submit_role_request(text, text, uuid, text, text, text, text, text) from public;
revoke execute on function approve_role_request(uuid, text, text, text, text, text) from public;
revoke execute on function reject_role_request(uuid, text, text, text) from public;
revoke execute on function promote_application_member(uuid, text, text, text, text, text) from public;

do $$
begin
  if exists (select 1 from pg_roles where rolname = 'anon') then
    revoke execute on function submit_role_request(text, text, uuid, text, text, text, text, text) from anon;
    revoke execute on function approve_role_request(uuid, text, text, text, text, text) from anon;
    revoke execute on function reject_role_request(uuid, text, text, text) from anon;
    revoke execute on function promote_application_member(uuid, text, text, text, text, text) from anon;
  end if;
  if exists (select 1 from pg_roles where rolname = 'authenticated') then
    revoke execute on function submit_role_request(text, text, uuid, text, text, text, text, text) from authenticated;
    revoke execute on function approve_role_request(uuid, text, text, text, text, text) from authenticated;
    revoke execute on function reject_role_request(uuid, text, text, text) from authenticated;
    revoke execute on function promote_application_member(uuid, text, text, text, text, text) from authenticated;
  end if;
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    grant execute on function submit_role_request(text, text, uuid, text, text, text, text, text) to service_role;
    grant execute on function approve_role_request(uuid, text, text, text, text, text) to service_role;
    grant execute on function reject_role_request(uuid, text, text, text) to service_role;
    grant execute on function promote_application_member(uuid, text, text, text, text, text) to service_role;
  end if;
end;
$$;

commit;
