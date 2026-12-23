-- Migration 001: UX Polish & Critical Security Hardening
-- Safe to run on an existing Supabase database created with the original sql/schema.sql.
--
-- =============================================================================
-- STEP 0: RUN THESE PRE-CHECK QUERIES FIRST (must all return 0 rows!)
-- Resolve any reported rows manually before running the migration below.
-- =============================================================================
--
-- -- 1. Duplicate PENDING applications per user:
-- select user_id, count(*), array_agg(id order by created_at desc)
-- from applications where status = 'PENDING'
-- group by user_id having count(*) > 1;
--
-- -- 2. Duplicate OPEN tickets per applicant:
-- select applicant_id, count(*), array_agg(id order by created_at desc)
-- from tickets where status in ('OPEN', 'CLOSING')
-- group by applicant_id having count(*) > 1;
--
-- -- 3. Multiple tickets pointing to the same application:
-- select application_id, count(*), array_agg(id order by created_at desc)
-- from tickets where application_id is not null
-- group by application_id having count(*) > 1;
--
-- -- 4. Orphaned audit rows with NULL application_id:
-- select 'staff_actions' as tbl, count(*) from staff_actions where application_id is null
-- union all
-- select 'agreement_acceptances', count(*) from agreement_acceptances where application_id is null;
--
-- -- 5. Out-of-range ages (informational only — constraints are added NOT VALID
-- --    so legacy historical rows are tolerated while all future inserts/updates
-- --    enforce IC 18–99 and OOC 16–99):
-- select id, character_age, ooc_age from applications
-- where (character_age is not null and (character_age < 18 or character_age > 99))
--    or (ooc_age is not null and (ooc_age < 16 or ooc_age > 99));
--
-- -- 6. Invalid statuses or actions:
-- select id, status from applications
-- where status not in ('PENDING', 'APPROVED', 'REJECTED', 'DECLINED', 'CK', 'ORPHANED');
-- select id, status from tickets
-- where status not in ('OPEN', 'CLOSING', 'CLOSED');
-- select id, action from staff_actions
-- where action not in (
--   'APPROVED', 'REJECTED', 'CK', 'CLOSED', 'REOPENED', 'RECREATED',
--   'ORPHANED', 'AGREEMENT_ACCEPTED', 'AGREEMENT_DECLINED', 'CLOSE_CANCELLED', 'ANONYMIZED'
-- );
--
-- -- 7. Inconsistent agreement / review / CK / closed fields:
-- select id, status, agreement_accepted, agreement_timestamp, agreement_version
-- from applications
-- where agreement_accepted and (agreement_timestamp is null or agreement_version is null);
-- select id, status, reviewed_by, reviewed_at from applications
-- where status in ('APPROVED', 'REJECTED') and (reviewed_by is null or reviewed_at is null);
-- select id, status, ck_by, ck_at from applications
-- where status = 'CK' and (ck_by is null or ck_at is null);
-- select id, status, closed_at from tickets
-- where status = 'CLOSED' and closed_at is null;
--
-- =============================================================================
-- STEP 1: SCHEMA CHANGES
-- =============================================================================

begin;

-- 1a. Applications columns (including earlier CK/auto-role columns if missing).
alter table applications add column if not exists assigned_role_id text;
alter table applications add column if not exists ck_reason text;
alter table applications add column if not exists ck_by text;
alter table applications add column if not exists ck_at timestamptz;
alter table applications add column if not exists submitted_at timestamptz;
alter table applications add column if not exists deleted_at timestamptz;

-- Backfill submitted_at for legacy submitted applications so review metrics stay useful.
update applications
set submitted_at = coalesce(submitted_at, created_at)
where character_name is not null and submitted_at is null;

-- 1b. Tickets columns.
alter table tickets add column if not exists ticket_number bigint;
alter table tickets add column if not exists updated_at timestamptz not null default now();
alter table tickets add column if not exists pending_delete_at timestamptz;
alter table tickets add column if not exists transcript_storage_path text;
alter table tickets add column if not exists transcript_message_count integer;
alter table tickets add column if not exists transcript_size_bytes bigint;

-- Backfill sequential ticket_number for existing rows in chronological order.
with numbered as (
  select
    id,
    coalesce((select max(ticket_number) from tickets), 0)
      + row_number() over (order by created_at asc, id asc) as seq_no
  from tickets
  where ticket_number is null
)
update tickets t
set ticket_number = n.seq_no
from numbered n
where t.id = n.id;

alter table tickets alter column ticket_number set not null;

do $$
declare
  v_is_identity text;
  v_max_no bigint;
  v_seq text;
begin
  select is_identity into v_is_identity
  from information_schema.columns
  where table_schema = 'public'
    and table_name = 'tickets'
    and column_name = 'ticket_number';

  if v_is_identity is distinct from 'YES' then
    alter table tickets alter column ticket_number add generated by default as identity;
  end if;

  select max(ticket_number) into v_max_no from tickets;
  v_seq := pg_get_serial_sequence('public.tickets', 'ticket_number');
  if v_seq is not null then
    if v_max_no is null or v_max_no < 1 then
      perform setval(v_seq, 1, false);
    else
      perform setval(v_seq, v_max_no, true);
    end if;
  end if;

  if not exists (
    select 1 from pg_constraint
    where conrelid = 'public.tickets'::regclass
      and conname = 'uq_tickets_ticket_number'
  ) then
    alter table tickets add constraint uq_tickets_ticket_number unique (ticket_number);
  end if;
end;
$$;

-- 1c. Staff actions metadata column.
alter table staff_actions add column if not exists metadata jsonb not null default '{}'::jsonb;

-- 1d. New application_drafts table (replaces in-memory step-1 Maps).
create table if not exists application_drafts (
  user_id text primary key,
  username text not null,
  character_name text not null,
  character_age integer,
  ooc_age integer,
  faction_experience text not null,
  channel_id text,
  agreement_message_id text,
  expires_at timestamptz not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- 1e. Tighten FKs (drop old auto-named FKs safely and re-add ON DELETE RESTRICT).
do $$
declare
  v_conname text;
begin
  -- tickets.application_id -> ON DELETE RESTRICT
  for v_conname in
    select c.conname
    from pg_constraint c
    join pg_attribute a on a.attrelid = c.conrelid and a.attnum = any(c.conkey)
    where c.conrelid = 'public.tickets'::regclass
      and c.contype = 'f'
      and a.attname = 'application_id'
  loop
    execute format('alter table public.tickets drop constraint %I', v_conname);
  end loop;
  alter table public.tickets
    add constraint fk_tickets_application_id
    foreign key (application_id) references public.applications (id) on delete restrict;

  -- staff_actions.application_id -> NOT NULL + ON DELETE RESTRICT
  for v_conname in
    select c.conname
    from pg_constraint c
    join pg_attribute a on a.attrelid = c.conrelid and a.attnum = any(c.conkey)
    where c.conrelid = 'public.staff_actions'::regclass
      and c.contype = 'f'
      and a.attname = 'application_id'
  loop
    execute format('alter table public.staff_actions drop constraint %I', v_conname);
  end loop;
  alter table public.staff_actions alter column application_id set not null;
  alter table public.staff_actions
    add constraint fk_staff_actions_application_id
    foreign key (application_id) references public.applications (id) on delete restrict;

  -- agreement_acceptances.application_id -> NOT NULL + ON DELETE RESTRICT
  for v_conname in
    select c.conname
    from pg_constraint c
    join pg_attribute a on a.attrelid = c.conrelid and a.attnum = any(c.conkey)
    where c.conrelid = 'public.agreement_acceptances'::regclass
      and c.contype = 'f'
      and a.attname = 'application_id'
  loop
    execute format('alter table public.agreement_acceptances drop constraint %I', v_conname);
  end loop;
  alter table public.agreement_acceptances alter column application_id set not null;
  alter table public.agreement_acceptances
    add constraint fk_agreement_acceptances_application_id
    foreign key (application_id) references public.applications (id) on delete restrict;
end;
$$;

-- 1f. Add CHECK constraints idempotently.
do $$
begin
  -- applications
  if not exists (select 1 from pg_constraint where conrelid = 'public.applications'::regclass and conname = 'chk_applications_status') then
    alter table applications add constraint chk_applications_status
      check (status in ('PENDING', 'APPROVED', 'REJECTED', 'DECLINED', 'CK', 'ORPHANED'));
  end if;
  if not exists (select 1 from pg_constraint where conrelid = 'public.applications'::regclass and conname = 'chk_applications_character_age') then
    alter table applications add constraint chk_applications_character_age
      check (character_age is null or (character_age >= 18 and character_age <= 99)) not valid;
  end if;
  if not exists (select 1 from pg_constraint where conrelid = 'public.applications'::regclass and conname = 'chk_applications_ooc_age') then
    alter table applications add constraint chk_applications_ooc_age
      check (ooc_age is null or (ooc_age >= 16 and ooc_age <= 99)) not valid;
  end if;
  if not exists (select 1 from pg_constraint where conrelid = 'public.applications'::regclass and conname = 'chk_applications_agreement_fields') then
    alter table applications add constraint chk_applications_agreement_fields
      check (not agreement_accepted or (agreement_timestamp is not null and agreement_version is not null));
  end if;
  if not exists (select 1 from pg_constraint where conrelid = 'public.applications'::regclass and conname = 'chk_applications_reviewed_fields') then
    alter table applications add constraint chk_applications_reviewed_fields
      check (status not in ('APPROVED', 'REJECTED') or (reviewed_by is not null and reviewed_at is not null));
  end if;
  if not exists (select 1 from pg_constraint where conrelid = 'public.applications'::regclass and conname = 'chk_applications_ck_fields') then
    alter table applications add constraint chk_applications_ck_fields
      check (status <> 'CK' or (ck_by is not null and ck_at is not null));
  end if;

  -- tickets
  if not exists (select 1 from pg_constraint where conrelid = 'public.tickets'::regclass and conname = 'chk_tickets_status') then
    alter table tickets add constraint chk_tickets_status
      check (status in ('OPEN', 'CLOSING', 'CLOSED'));
  end if;
  if not exists (select 1 from pg_constraint where conrelid = 'public.tickets'::regclass and conname = 'chk_tickets_closed_fields') then
    alter table tickets add constraint chk_tickets_closed_fields
      check (status <> 'CLOSED' or closed_at is not null);
  end if;
  if not exists (select 1 from pg_constraint where conrelid = 'public.tickets'::regclass and conname = 'chk_tickets_transcript_message_count') then
    alter table tickets add constraint chk_tickets_transcript_message_count
      check (transcript_message_count is null or transcript_message_count >= 0);
  end if;
  if not exists (select 1 from pg_constraint where conrelid = 'public.tickets'::regclass and conname = 'chk_tickets_transcript_size_bytes') then
    alter table tickets add constraint chk_tickets_transcript_size_bytes
      check (transcript_size_bytes is null or transcript_size_bytes >= 0);
  end if;

  -- staff_actions
  if not exists (select 1 from pg_constraint where conrelid = 'public.staff_actions'::regclass and conname = 'chk_staff_actions_action') then
    alter table staff_actions add constraint chk_staff_actions_action
      check (action in (
        'APPROVED', 'REJECTED', 'CK', 'CLOSED', 'REOPENED', 'RECREATED',
        'ORPHANED', 'AGREEMENT_ACCEPTED', 'AGREEMENT_DECLINED', 'CLOSE_CANCELLED', 'ANONYMIZED'
      ));
  end if;

  -- application_drafts
  if not exists (select 1 from pg_constraint where conrelid = 'public.application_drafts'::regclass and conname = 'chk_application_drafts_character_age') then
    alter table application_drafts add constraint chk_application_drafts_character_age
      check (character_age is null or (character_age >= 18 and character_age <= 99));
  end if;
  if not exists (select 1 from pg_constraint where conrelid = 'public.application_drafts'::regclass and conname = 'chk_application_drafts_ooc_age') then
    alter table application_drafts add constraint chk_application_drafts_ooc_age
      check (ooc_age is null or (ooc_age >= 16 and ooc_age <= 99));
  end if;
end;
$$;

-- 1g. Partial unique & composite/FK indexes.
create unique index if not exists uq_applications_one_pending_per_user
  on applications (user_id)
  where status = 'PENDING';
create index if not exists idx_applications_user_created
  on applications (user_id, created_at desc);
create index if not exists idx_applications_status_created
  on applications (status, created_at desc);
create index if not exists idx_applications_character_name_norm
  on applications (lower(trim(character_name)))
  where character_name is not null;

create unique index if not exists uq_tickets_one_active_per_applicant
  on tickets (applicant_id)
  where status in ('OPEN', 'CLOSING');
create unique index if not exists uq_tickets_application_id
  on tickets (application_id)
  where application_id is not null;
create index if not exists idx_tickets_applicant_created
  on tickets (applicant_id, created_at desc);
create index if not exists idx_tickets_status_created
  on tickets (status, created_at desc);
create index if not exists idx_tickets_pending_delete
  on tickets (pending_delete_at)
  where status = 'CLOSED' and pending_delete_at is not null;

create index if not exists idx_staff_actions_app_created
  on staff_actions (application_id, created_at asc);
create index if not exists idx_staff_actions_staff_created
  on staff_actions (staff_id, created_at desc);

create index if not exists idx_agreement_acceptances_app_accepted
  on agreement_acceptances (application_id, accepted_at asc);
create index if not exists idx_agreement_acceptances_user_accepted
  on agreement_acceptances (user_id, accepted_at desc);

create index if not exists idx_application_drafts_expires_at
  on application_drafts (expires_at);
create index if not exists idx_application_drafts_channel_id
  on application_drafts (channel_id)
  where channel_id is not null;

-- 1h. Default-deny RLS on all tables.
alter table applications enable row level security;
alter table tickets enable row level security;
alter table staff_actions enable row level security;
alter table agreement_acceptances enable row level security;
alter table application_drafts enable row level security;

-- 1i. Triggers with pinned search_path.
create or replace function set_updated_at()
returns trigger
language plpgsql
set search_path = public, pg_temp
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

drop trigger if exists trg_applications_updated_at on applications;
create trigger trg_applications_updated_at
before update on applications
for each row execute function set_updated_at();

drop trigger if exists trg_tickets_updated_at on tickets;
create trigger trg_tickets_updated_at
before update on tickets
for each row execute function set_updated_at();

drop trigger if exists trg_application_drafts_updated_at on application_drafts;
create trigger trg_application_drafts_updated_at
before update on application_drafts
for each row execute function set_updated_at();

create or replace function prevent_audit_mutation()
returns trigger
language plpgsql
set search_path = public, pg_temp
as $$
begin
  raise exception 'Audit table % is append-only and cannot be modified or deleted.', tg_table_name;
end;
$$;

drop trigger if exists trg_staff_actions_append_only on staff_actions;
create trigger trg_staff_actions_append_only
before update or delete on staff_actions
for each row execute function prevent_audit_mutation();

drop trigger if exists trg_agreement_acceptances_append_only on agreement_acceptances;
create trigger trg_agreement_acceptances_append_only
before update or delete on agreement_acceptances
for each row execute function prevent_audit_mutation();

-- 1j. Transactional RPCs.
create or replace function allocate_ticket_number()
returns bigint
language plpgsql
security invoker
set search_path = public, pg_temp
as $$
begin
  return nextval(pg_get_serial_sequence('public.tickets', 'ticket_number'));
end;
$$;

create or replace function create_application_with_ticket(
  p_user_id text,
  p_username text,
  p_channel_id text,
  p_ticket_number bigint,
  p_character_name text,
  p_character_age integer,
  p_ooc_age integer,
  p_faction_experience text,
  p_application_reason text,
  p_recruiter text,
  p_server_experience text,
  p_character_suitability text,
  p_signature text,
  p_agreement_version text default null,
  p_agreement_accepted boolean default false,
  p_agreement_timestamp timestamptz default now()
)
returns jsonb
language plpgsql
security invoker
set search_path = public, pg_temp
as $$
declare
  v_app applications%rowtype;
  v_ticket tickets%rowtype;
  v_ts timestamptz := coalesce(p_agreement_timestamp, now());
begin
  insert into applications (
    user_id, username, character_name, discord_username,
    character_age, ooc_age, faction_experience, application_reason,
    recruiter, server_experience, character_suitability, signature,
    agreement_accepted, agreement_version, agreement_timestamp,
    status, submitted_at
  )
  values (
    p_user_id, p_username, p_character_name, p_username,
    p_character_age, p_ooc_age, p_faction_experience, p_application_reason,
    p_recruiter, p_server_experience, p_character_suitability, p_signature,
    p_agreement_accepted,
    case when p_agreement_accepted then p_agreement_version else null end,
    case when p_agreement_accepted then v_ts else null end,
    'PENDING',
    now()
  )
  returning * into v_app;

  insert into tickets (ticket_number, channel_id, applicant_id, application_id, status)
  values (p_ticket_number, p_channel_id, p_user_id, v_app.id, 'OPEN')
  returning * into v_ticket;

  if p_agreement_accepted then
    insert into agreement_acceptances (application_id, user_id, agreement_version, accepted, accepted_at)
    values (v_app.id, p_user_id, p_agreement_version, true, v_ts);

    insert into staff_actions (application_id, staff_id, staff_username, action, metadata)
    values (
      v_app.id, p_user_id, p_username, 'AGREEMENT_ACCEPTED',
      jsonb_build_object('agreement_version', p_agreement_version, 'channel_id', p_channel_id)
    );
  end if;

  delete from application_drafts where user_id = p_user_id;

  return jsonb_build_object('application', to_jsonb(v_app), 'ticket', to_jsonb(v_ticket));
end;
$$;

create or replace function record_agreement_decision(
  p_application_id uuid,
  p_user_id text,
  p_username text,
  p_version text,
  p_accepted boolean,
  p_timestamp timestamptz default now()
)
returns boolean
language plpgsql
security invoker
set search_path = public, pg_temp
as $$
declare
  v_ts timestamptz := coalesce(p_timestamp, now());
  v_updated integer;
begin
  if p_accepted then
    update applications
    set agreement_accepted = true, agreement_version = p_version, agreement_timestamp = v_ts
    where id = p_application_id and status = 'PENDING' and agreement_accepted = false;

    get diagnostics v_updated = row_count;
    if v_updated = 0 then return false; end if;

    insert into agreement_acceptances (application_id, user_id, agreement_version, accepted, accepted_at)
    values (p_application_id, p_user_id, p_version, true, v_ts);

    insert into staff_actions (application_id, staff_id, staff_username, action, metadata)
    values (p_application_id, p_user_id, p_username, 'AGREEMENT_ACCEPTED', jsonb_build_object('agreement_version', p_version));
  else
    update applications
    set status = 'DECLINED'
    where id = p_application_id and status = 'PENDING' and agreement_accepted = false;

    get diagnostics v_updated = row_count;
    if v_updated = 0 then return false; end if;

    insert into agreement_acceptances (application_id, user_id, agreement_version, accepted, accepted_at)
    values (p_application_id, p_user_id, p_version, false, v_ts);

    insert into staff_actions (application_id, staff_id, staff_username, action, metadata)
    values (p_application_id, p_user_id, p_username, 'AGREEMENT_DECLINED', jsonb_build_object('agreement_version', p_version));
  end if;

  return true;
end;
$$;

create or replace function approve_application(
  p_application_id uuid,
  p_staff_id text,
  p_staff_username text,
  p_role_id text,
  p_role_name text
)
returns boolean
language plpgsql
security invoker
set search_path = public, pg_temp
as $$
declare
  v_updated integer;
begin
  update applications
  set status = 'APPROVED', reviewed_by = p_staff_id, reviewed_at = now(), assigned_role_id = p_role_id
  where id = p_application_id and status = 'PENDING' and agreement_accepted = true;

  get diagnostics v_updated = row_count;
  if v_updated = 0 then return false; end if;

  insert into staff_actions (application_id, staff_id, staff_username, action, reason, metadata)
  values (
    p_application_id, p_staff_id, p_staff_username, 'APPROVED', 'Role: ' || p_role_name,
    jsonb_build_object('role_id', p_role_id, 'role_name', p_role_name, 'prev_status', 'PENDING', 'new_status', 'APPROVED')
  );

  return true;
end;
$$;

create or replace function reject_application(
  p_application_id uuid,
  p_staff_id text,
  p_staff_username text,
  p_reason text
)
returns boolean
language plpgsql
security invoker
set search_path = public, pg_temp
as $$
declare
  v_updated integer;
begin
  update applications
  set status = 'REJECTED', reviewed_by = p_staff_id, reviewed_at = now(), rejection_reason = p_reason
  where id = p_application_id and status = 'PENDING';

  get diagnostics v_updated = row_count;
  if v_updated = 0 then return false; end if;

  insert into staff_actions (application_id, staff_id, staff_username, action, reason, metadata)
  values (
    p_application_id, p_staff_id, p_staff_username, 'REJECTED', p_reason,
    jsonb_build_object('prev_status', 'PENDING', 'new_status', 'REJECTED')
  );

  return true;
end;
$$;

create or replace function ck_application(
  p_application_id uuid,
  p_staff_id text,
  p_staff_username text,
  p_reason text
)
returns boolean
language plpgsql
security invoker
set search_path = public, pg_temp
as $$
declare
  v_assigned_role_id text;
begin
  update applications
  set status = 'CK', ck_by = p_staff_id, ck_at = now(), ck_reason = p_reason
  where id = p_application_id and status = 'APPROVED'
  returning assigned_role_id into v_assigned_role_id;

  if not found then return false; end if;

  insert into staff_actions (application_id, staff_id, staff_username, action, reason, metadata)
  values (
    p_application_id, p_staff_id, p_staff_username, 'CK', p_reason,
    jsonb_build_object('removed_role_id', v_assigned_role_id, 'prev_status', 'APPROVED', 'new_status', 'CK')
  );

  return true;
end;
$$;

create or replace function reopen_declined_application(
  p_application_id uuid,
  p_reset_agreement boolean,
  p_actor_id text,
  p_actor_username text
)
returns boolean
language plpgsql
security invoker
set search_path = public, pg_temp
as $$
declare
  v_updated integer;
begin
  update applications
  set
    status = 'PENDING',
    rejection_reason = null,
    reviewed_by = null,
    reviewed_at = null,
    agreement_accepted = case when p_reset_agreement then false else agreement_accepted end,
    agreement_version = case when p_reset_agreement then null else agreement_version end,
    agreement_timestamp = case when p_reset_agreement then null else agreement_timestamp end
  where id = p_application_id and status = 'DECLINED';

  get diagnostics v_updated = row_count;
  if v_updated = 0 then return false; end if;

  insert into staff_actions (application_id, staff_id, staff_username, action, metadata)
  values (
    p_application_id, p_actor_id, p_actor_username, 'REOPENED',
    jsonb_build_object('reset_agreement', p_reset_agreement, 'prev_status', 'DECLINED', 'new_status', 'PENDING')
  );

  return true;
end;
$$;

create or replace function mark_ticket_orphaned(
  p_channel_id text,
  p_note text,
  p_actor_id text default 'system:channel-deleted'
)
returns boolean
language plpgsql
security invoker
set search_path = public, pg_temp
as $$
declare
  v_app_id uuid;
  v_app_updated integer;
begin
  update tickets
  set status = 'CLOSED', closed_by = p_actor_id, closed_at = now(), pending_delete_at = null
  where channel_id = p_channel_id and status in ('OPEN', 'CLOSING')
  returning application_id into v_app_id;

  if not found then return false; end if;

  if v_app_id is not null then
    update applications
    set status = 'ORPHANED', rejection_reason = p_note, reviewed_by = 'system', reviewed_at = now()
    where id = v_app_id and status = 'PENDING';

    get diagnostics v_app_updated = row_count;
    if v_app_updated > 0 then
      insert into staff_actions (application_id, staff_id, staff_username, action, reason, metadata)
      values (
        v_app_id, p_actor_id, 'system', 'ORPHANED', p_note,
        jsonb_build_object('channel_id', p_channel_id, 'prev_status', 'PENDING', 'new_status', 'ORPHANED')
      );
    end if;
  end if;

  return true;
end;
$$;

create or replace function anonymize_application(
  p_application_id uuid,
  p_staff_id text,
  p_staff_username text,
  p_reason text default 'PII anonymization requested'
)
returns boolean
language plpgsql
security invoker
set search_path = public, pg_temp
as $$
declare
  v_user_id text;
begin
  update applications
  set
    username = '[anonymized]',
    discord_username = null,
    character_name = '[anonymized]',
    character_age = null,
    ooc_age = null,
    faction_experience = null,
    application_reason = null,
    recruiter = null,
    server_experience = null,
    character_suitability = null,
    signature = null,
    deleted_at = now()
  where id = p_application_id and deleted_at is null
  returning user_id into v_user_id;

  if not found then return false; end if;

  delete from application_drafts where user_id = v_user_id;

  insert into staff_actions (application_id, staff_id, staff_username, action, reason)
  values (p_application_id, p_staff_id, p_staff_username, 'ANONYMIZED', p_reason);

  return true;
end;
$$;

-- Restrict RPC execution strictly to service_role.
revoke execute on function allocate_ticket_number() from public;
revoke execute on function create_application_with_ticket(text, text, text, bigint, text, integer, integer, text, text, text, text, text, text, text, boolean, timestamptz) from public;
revoke execute on function record_agreement_decision(uuid, text, text, text, boolean, timestamptz) from public;
revoke execute on function approve_application(uuid, text, text, text, text) from public;
revoke execute on function reject_application(uuid, text, text, text) from public;
revoke execute on function ck_application(uuid, text, text, text) from public;
revoke execute on function reopen_declined_application(uuid, boolean, text, text) from public;
revoke execute on function mark_ticket_orphaned(text, text, text) from public;
revoke execute on function anonymize_application(uuid, text, text, text) from public;

do $$
begin
  if exists (select 1 from pg_roles where rolname = 'anon') then
    revoke execute on function allocate_ticket_number() from anon;
    revoke execute on function create_application_with_ticket(text, text, text, bigint, text, integer, integer, text, text, text, text, text, text, text, boolean, timestamptz) from anon;
    revoke execute on function record_agreement_decision(uuid, text, text, text, boolean, timestamptz) from anon;
    revoke execute on function approve_application(uuid, text, text, text, text) from anon;
    revoke execute on function reject_application(uuid, text, text, text) from anon;
    revoke execute on function ck_application(uuid, text, text, text) from anon;
    revoke execute on function reopen_declined_application(uuid, boolean, text, text) from anon;
    revoke execute on function mark_ticket_orphaned(text, text, text) from anon;
    revoke execute on function anonymize_application(uuid, text, text, text) from anon;
  end if;
  if exists (select 1 from pg_roles where rolname = 'authenticated') then
    revoke execute on function allocate_ticket_number() from authenticated;
    revoke execute on function create_application_with_ticket(text, text, text, bigint, text, integer, integer, text, text, text, text, text, text, text, boolean, timestamptz) from authenticated;
    revoke execute on function record_agreement_decision(uuid, text, text, text, boolean, timestamptz) from authenticated;
    revoke execute on function approve_application(uuid, text, text, text, text) from authenticated;
    revoke execute on function reject_application(uuid, text, text, text) from authenticated;
    revoke execute on function ck_application(uuid, text, text, text) from authenticated;
    revoke execute on function reopen_declined_application(uuid, boolean, text, text) from authenticated;
    revoke execute on function mark_ticket_orphaned(text, text, text) from authenticated;
    revoke execute on function anonymize_application(uuid, text, text, text) from authenticated;
  end if;
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    grant execute on function allocate_ticket_number() to service_role;
    grant execute on function create_application_with_ticket(text, text, text, bigint, text, integer, integer, text, text, text, text, text, text, text, boolean, timestamptz) to service_role;
    grant execute on function record_agreement_decision(uuid, text, text, text, boolean, timestamptz) to service_role;
    grant execute on function approve_application(uuid, text, text, text, text) to service_role;
    grant execute on function reject_application(uuid, text, text, text) to service_role;
    grant execute on function ck_application(uuid, text, text, text) to service_role;
    grant execute on function reopen_declined_application(uuid, boolean, text, text) to service_role;
    grant execute on function mark_ticket_orphaned(text, text, text) to service_role;
    grant execute on function anonymize_application(uuid, text, text, text) to service_role;
  end if;
end;
$$;

commit;
