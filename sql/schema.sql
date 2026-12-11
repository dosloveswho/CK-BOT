-- Run this in the Supabase SQL editor before starting the bot.
create extension if not exists "pgcrypto";

create table if not exists applications (
  id uuid primary key default gen_random_uuid(),
  user_id text not null,
  username text not null,
  character_name text,
  discord_username text,
  character_age integer,
  ooc_age integer,
  faction_experience text,
  application_reason text,
  recruiter text,
  server_experience text,
  character_suitability text,
  signature text,
  agreement_accepted boolean not null default false,
  agreement_timestamp timestamptz,
  agreement_version text,
  status text not null default 'PENDING',
  rejection_reason text,
  reviewed_by text,
  reviewed_at timestamptz,
  assigned_role_id text,
  ck_reason text,
  ck_by text,
  ck_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- If you already ran this schema before the CK (Character Kill) feature and
-- the staff-selected auto-role feature were added, run this once against an
-- existing database instead of the create table above:
-- alter table applications add column if not exists assigned_role_id text;
-- alter table applications add column if not exists ck_reason text;
-- alter table applications add column if not exists ck_by text;
-- alter table applications add column if not exists ck_at timestamptz;

create index if not exists idx_applications_user_id on applications (user_id);
create index if not exists idx_applications_status on applications (status);

create table if not exists tickets (
  id uuid primary key default gen_random_uuid(),
  channel_id text unique not null,
  applicant_id text not null,
  application_id uuid references applications (id) on delete set null,
  status text not null default 'OPEN',
  created_at timestamptz not null default now(),
  closed_at timestamptz,
  closed_by text,
  transcript_url text
);

create index if not exists idx_tickets_applicant_id on tickets (applicant_id);
create index if not exists idx_tickets_status on tickets (status);

create table if not exists staff_actions (
  id uuid primary key default gen_random_uuid(),
  application_id uuid references applications (id) on delete cascade,
  staff_id text not null,
  staff_username text,
  action text not null,
  reason text,
  created_at timestamptz not null default now()
);

create index if not exists idx_staff_actions_application_id on staff_actions (application_id);

create table if not exists agreement_acceptances (
  id uuid primary key default gen_random_uuid(),
  application_id uuid references applications (id) on delete cascade,
  user_id text not null,
  agreement_version text not null,
  accepted boolean not null,
  accepted_at timestamptz not null default now()
);

create index if not exists idx_agreement_acceptances_application_id on agreement_acceptances (application_id);

-- Trigger to keep applications.updated_at current
create or replace function set_updated_at()
returns trigger as $$
begin
  new.updated_at = now();
  return new;
end;
$$ language plpgsql;

drop trigger if exists trg_applications_updated_at on applications;
create trigger trg_applications_updated_at
before update on applications
for each row execute function set_updated_at();
