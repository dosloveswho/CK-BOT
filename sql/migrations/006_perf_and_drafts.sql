-- Migration 006: Full Application Drafts, Dashboard Stats RPC, Member Record Counts RPC & Performance Indexes
-- Run this in the Supabase SQL Editor AFTER migrations 001–005.
-- Safe to re-run (idempotent).

begin;

-- 1. Extend application_drafts so all 8 form fields persist server-side across devices/reloads.
alter table application_drafts
  add column if not exists application_reason text,
  add column if not exists recruiter text,
  add column if not exists server_experience text,
  add column if not exists character_suitability text;

-- 2. Performance indexes for staff dashboard, roster, role requests & discipline counts.
create index if not exists idx_guild_members_cache_highest_role
  on guild_members_cache (highest_role_id);
create index if not exists idx_applications_status_created_active
  on applications (status, created_at desc)
  where deleted_at is null;
create index if not exists idx_role_requests_status_created
  on role_requests (status, created_at desc);
create index if not exists idx_member_records_expires
  on member_records (user_id, record_type, expires_at);
create index if not exists idx_staff_actions_action_created
  on staff_actions (action, created_at desc);

-- 3. Aggregated staff dashboard / badge / metrics RPC (replaces 10+ round-trip queries).
create or replace function get_staff_dashboard_stats()
returns jsonb
language sql
security invoker
set search_path = public, pg_temp
as $$
  with app_counts as (
    select
      count(*) filter (where status = 'PENDING')::integer as pending_applications,
      count(*) filter (where status = 'APPROVED')::integer as approved_count,
      count(*) filter (where status = 'REJECTED')::integer as rejected_count,
      count(*) filter (where status = 'DECLINED')::integer as declined_count,
      count(*) filter (where status = 'CK')::integer as ck_count,
      count(*) filter (where status = 'ORPHANED')::integer as orphaned_count,
      count(*)::integer as total_applications,
      round(
        (
          avg(extract(epoch from (reviewed_at - coalesce(submitted_at, created_at))) / 3600.0)
          filter (
            where status in ('APPROVED', 'REJECTED')
              and reviewed_at is not null
              and reviewed_at >= coalesce(submitted_at, created_at)
          )
        )::numeric,
        1
      ) as avg_review_hours
    from applications
    where deleted_at is null
  ),
  req_counts as (
    select count(*)::integer as pending_role_requests
    from role_requests
    where status = 'PENDING'
  ),
  promo_counts as (
    select count(*)::integer as promotions_count
    from staff_actions
    where action = 'PROMOTED'
  ),
  top_reviewers as (
    select coalesce(
      jsonb_agg(
        jsonb_build_object(
          'staffId', r.staff_id,
          'username', r.username,
          'count', r.action_count
        )
        order by r.action_count desc, r.staff_id asc
      ),
      '[]'::jsonb
    ) as items
    from (
      select
        staff_id,
        coalesce(
          (array_agg(staff_username order by created_at desc) filter (where staff_username is not null))[1],
          staff_id
        ) as username,
        count(*)::integer as action_count
      from staff_actions
      where action in ('APPROVED', 'REJECTED', 'CK', 'PROMOTED', 'ROLE_REQUEST_APPROVED', 'ROLE_REQUEST_REJECTED')
        and staff_id is not null
        and staff_id not like 'system%'
      group by staff_id
      order by action_count desc, staff_id asc
      limit 5
    ) r
  ),
  members_by_role as (
    select coalesce(
      jsonb_agg(
        jsonb_build_object(
          'roleId', g.role_id,
          'name', g.name,
          'color', g.color,
          'count', g.member_count
        )
        order by g.position desc, g.member_count desc, g.role_id asc
      ),
      '[]'::jsonb
    ) as items
    from (
      select
        m.highest_role_id as role_id,
        coalesce(r.name, max(m.highest_role_name), m.highest_role_id) as name,
        coalesce(r.color, 0) as color,
        coalesce(r.position, -1) as position,
        count(*)::integer as member_count
      from guild_members_cache m
      left join guild_roles_cache r on r.role_id = m.highest_role_id
      where m.highest_role_id is not null
      group by m.highest_role_id, r.name, r.color, r.position
    ) g
  )
  select jsonb_build_object(
    'pending_applications', ac.pending_applications,
    'approved_count', ac.approved_count,
    'rejected_count', ac.rejected_count,
    'declined_count', ac.declined_count,
    'ck_count', ac.ck_count,
    'orphaned_count', ac.orphaned_count,
    'total_applications', ac.total_applications,
    'pending_role_requests', rc.pending_role_requests,
    'promotions_count', pc.promotions_count,
    'avg_review_hours', ac.avg_review_hours,
    'top_reviewers', tr.items,
    'members_by_role', mr.items
  )
  from app_counts ac
  cross join req_counts rc
  cross join promo_counts pc
  cross join top_reviewers tr
  cross join members_by_role mr;
$$;

-- 4. Active member discipline / commendation counts RPC (ignores expired records).
create or replace function get_member_record_counts()
returns table (
  user_id text,
  strike_count integer,
  warning_count integer,
  commendation_count integer
)
language sql
security invoker
set search_path = public, pg_temp
as $$
  select
    mr.user_id,
    (count(*) filter (where mr.record_type = 'STRIKE'))::integer as strike_count,
    (count(*) filter (where mr.record_type = 'WARNING'))::integer as warning_count,
    (count(*) filter (where mr.record_type = 'COMMENDATION'))::integer as commendation_count
  from member_records mr
  where mr.expires_at is null
     or mr.expires_at > now()
  group by mr.user_id;
$$;

-- 5. Restrict RPC execution strictly to service_role.
revoke execute on function get_staff_dashboard_stats() from public;
revoke execute on function get_member_record_counts() from public;

do $$
begin
  if exists (select 1 from pg_roles where rolname = 'anon') then
    revoke execute on function get_staff_dashboard_stats() from anon;
    revoke execute on function get_member_record_counts() from anon;
  end if;
  if exists (select 1 from pg_roles where rolname = 'authenticated') then
    revoke execute on function get_staff_dashboard_stats() from authenticated;
    revoke execute on function get_member_record_counts() from authenticated;
  end if;
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    grant execute on function get_staff_dashboard_stats() to service_role;
    grant execute on function get_member_record_counts() to service_role;
  end if;
end;
$$;

commit;
