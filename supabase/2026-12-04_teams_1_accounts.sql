-- 2026-12-04: teams and reps, stage 1 (teams, members and shared sign-in).
-- See docs/plans/teams-and-reps.md, sections 1 and 9.1.
--
-- Run in the Supabase SQL Editor (Dashboard > SQL Editor > New query),
-- BEFORE deploying the code that uses these tables. Needs
-- streaming_signups.sql (for public.set_updated_at) and 2026-11-27_admin.sql.
-- Safe to re-run: every statement checks whether its object already exists.
--
-- The SaaS at app.dioshift.com shares this database (Prisma). Every object
-- here has a reseller_ prefix, and the guard below stops the whole file if one
-- of these table names already exists without our "Dioshift web:" comment.
--
-- Every table has row level security ON with NO policies. Only the server's
-- secret key (SUPABASE_SECRET_KEY, the service_role) can read or write them.
-- Do not add policies.

-- ---------------------------------------------------------------------------
-- Guard: stop if a table with one of our names exists and isn't ours.
-- ---------------------------------------------------------------------------
do $$
declare clash text;
begin
  select string_agg(table_name, ', ') into clash
  from information_schema.tables
  where table_schema = 'public'
    and table_name in ('reseller_teams', 'reseller_members', 'reseller_slug_history',
                       'reseller_rate_changes', 'reseller_activity')
    and coalesce(obj_description(('public.' || quote_ident(table_name))::regclass), '') not like 'Dioshift web:%';
  if clash is not null then
    raise exception 'Stop: these tables already exist and were not made by dioshift-web: %', clash;
  end if;
end $$;

create extension if not exists pgcrypto; -- gen_random_uuid()

-- ---------------------------------------------------------------------------
-- Teams
-- ---------------------------------------------------------------------------
create table if not exists public.reseller_teams (
  id uuid primary key default gen_random_uuid(),
  name text not null default 'Team'
    constraint reseller_teams_name_check check (char_length(btrim(name)) between 1 and 40),
  active boolean not null default true,
  -- Current values, for display. The dated history in reseller_rate_changes is
  -- what commissions use. Both are written only through set_commission_rate.
  -- Wholesale CPM (cents per 1,000 impressions): set by Dioshift admins only.
  wholesale_cpm_cents integer not null
    constraint reseller_teams_wholesale_cpm_check check (wholesale_cpm_cents > 0),
  -- Default rep share of the team commission (basis points). Null until a
  -- team admin or Dioshift admin sets it.
  default_rep_share_bps integer
    constraint reseller_teams_rep_share_check check (default_rep_share_bps between 0 and 10000),
  -- Receives the team's monthly statement email (stage 5). Dioshift admins only.
  payment_contact_email text
    constraint reseller_teams_payment_contact_lowercase check (payment_contact_email = lower(payment_contact_email)),
  -- Per-team pricing later. Only 'standard' (lib/packages.ts) exists today.
  price_book text not null default 'standard'
    constraint reseller_teams_price_book_check check (price_book in ('standard')),
  -- Future link to the SaaS (Clerk organization id). Not used yet.
  saas_organization_id text unique,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  created_by text not null,
  deactivated_at timestamptz,
  deactivated_by text
);
create index if not exists reseller_teams_active_idx on public.reseller_teams (active, name);

drop trigger if exists reseller_teams_set_updated_at on public.reseller_teams;
create trigger reseller_teams_set_updated_at
  before update on public.reseller_teams
  for each row execute function public.set_updated_at();

alter table public.reseller_teams enable row level security;
comment on table public.reseller_teams is
  'Dioshift web: reseller teams (stations, agencies). RLS on, no policies: server only.';

-- ---------------------------------------------------------------------------
-- Members: team admins and reps. One email, one account, one team.
-- ---------------------------------------------------------------------------
create table if not exists public.reseller_members (
  id uuid primary key default gen_random_uuid(),
  team_id uuid not null references public.reseller_teams (id) on delete restrict,
  email text not null unique
    constraint reseller_members_email_lowercase check (email = lower(email)),
  display_name text not null
    constraint reseller_members_name_check check (char_length(btrim(display_name)) between 1 and 80),
  phone text,
  role text not null constraint reseller_members_role_check check (role in ('team_admin', 'rep')),
  -- Rep link slug. Set once at creation, never changes when the name changes.
  slug text not null unique
    constraint reseller_members_slug_check check (slug ~ '^[a-z0-9](?:[a-z0-9-]{1,38}[a-z0-9])$'),
  -- Optional override of the team's default rep share (current value, for display).
  rep_share_override_bps integer
    constraint reseller_members_rep_share_check check (rep_share_override_bps between 0 and 10000),
  active boolean not null default true,
  invited_by text not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deactivated_at timestamptz,
  deactivated_by text,
  last_sign_in_at timestamptz,
  -- Future link to the SaaS (Clerk user id). Not used yet.
  saas_user_id text unique,
  -- Lets other tables require "this member belongs to this team" with one foreign key.
  constraint reseller_members_id_team_key unique (id, team_id)
);
create index if not exists reseller_members_team_idx on public.reseller_members (team_id, active, role);

drop trigger if exists reseller_members_set_updated_at on public.reseller_members;
create trigger reseller_members_set_updated_at
  before update on public.reseller_members
  for each row execute function public.set_updated_at();

alter table public.reseller_members enable row level security;
comment on table public.reseller_members is
  'Dioshift web: team admins and reps. Emails stored lowercased, unique across all teams. RLS on, no policies: server only.';

-- ---------------------------------------------------------------------------
-- Retired slugs keep working after a Dioshift admin corrects a slug.
-- ---------------------------------------------------------------------------
create table if not exists public.reseller_slug_history (
  slug text primary key,
  member_id uuid not null references public.reseller_members (id) on delete restrict,
  retired_at timestamptz not null default now(),
  retired_by text not null
);
create index if not exists reseller_slug_history_member_idx on public.reseller_slug_history (member_id);

alter table public.reseller_slug_history enable row level security;
comment on table public.reseller_slug_history is
  'Dioshift web: retired rep link slugs. RLS on, no policies: server only.';

-- ---------------------------------------------------------------------------
-- Dated rate history. Commissions look rates up by the payment's paid_at.
-- ---------------------------------------------------------------------------
create table if not exists public.reseller_rate_changes (
  id uuid primary key default gen_random_uuid(),
  team_id uuid not null references public.reseller_teams (id) on delete restrict,
  member_id uuid,
  kind text not null constraint reseller_rate_changes_kind_check
    check (kind in ('wholesale_cpm', 'rep_share')),
  value integer,
  effective_at timestamptz not null default now(),
  changed_by text not null,
  created_at timestamptz not null default now(),
  constraint reseller_rate_changes_member_fk foreign key (member_id, team_id)
    references public.reseller_members (id, team_id),
  constraint reseller_rate_changes_shape check (
    (kind = 'wholesale_cpm' and member_id is null and value > 0)
    or (kind = 'rep_share' and member_id is null and value between 0 and 10000)
    or (kind = 'rep_share' and member_id is not null and (value is null or value between 0 and 10000))
  )
);
create index if not exists reseller_rate_changes_lookup_idx
  on public.reseller_rate_changes (team_id, kind, member_id, effective_at desc);

alter table public.reseller_rate_changes enable row level security;
comment on table public.reseller_rate_changes is
  'Dioshift web: dated wholesale CPM and rep share changes. Written only by set_commission_rate. RLS on, no policies: server only.';

-- ---------------------------------------------------------------------------
-- Team-level history.
-- ---------------------------------------------------------------------------
create table if not exists public.reseller_activity (
  id uuid primary key default gen_random_uuid(),
  team_id uuid not null references public.reseller_teams (id) on delete cascade,
  member_id uuid references public.reseller_members (id) on delete set null,
  actor text not null, -- an email, 'system' or 'stripe'
  action text not null,
  details jsonb,
  team_admin_only boolean not null default false,
  created_at timestamptz not null default now()
);
create index if not exists reseller_activity_team_idx on public.reseller_activity (team_id, created_at desc);

alter table public.reseller_activity enable row level security;
comment on table public.reseller_activity is
  'Dioshift web: what happened to a team and who did it. RLS on, no policies: server only.';

-- ---------------------------------------------------------------------------
-- set_commission_rate: one dated rate change, plus the current value when it
-- takes effect now. Who may set which kind is checked in the app first.
-- p_effective_at null = now (the database clock).
-- ---------------------------------------------------------------------------
create or replace function public.set_commission_rate(
  p_team_id uuid,
  p_member_id uuid,
  p_kind text,
  p_value integer,
  p_effective_at timestamptz,
  p_actor text
) returns uuid
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_effective timestamptz := coalesce(p_effective_at, now());
  v_id uuid;
begin
  if v_effective < now() then
    raise exception 'effective_at can''t be in the past' using errcode = '22023';
  end if;

  insert into public.reseller_rate_changes (team_id, member_id, kind, value, effective_at, changed_by)
  values (p_team_id, p_member_id, p_kind, p_value, v_effective, p_actor)
  returning id into v_id;

  if v_effective <= now() then
    if p_kind = 'wholesale_cpm' then
      update public.reseller_teams set wholesale_cpm_cents = p_value where id = p_team_id;
    elsif p_member_id is null then
      update public.reseller_teams set default_rep_share_bps = p_value where id = p_team_id;
    else
      update public.reseller_members set rep_share_override_bps = p_value
      where id = p_member_id and team_id = p_team_id;
    end if;
  end if;

  insert into public.reseller_activity (team_id, member_id, actor, action, details, team_admin_only)
  values (p_team_id, p_member_id, p_actor, 'rate_changed',
          jsonb_build_object('kind', p_kind, 'value', p_value, 'effective_at', v_effective),
          true);
  return v_id;
end;
$$;

-- ---------------------------------------------------------------------------
-- create_team: the team, its first team admin and the first wholesale rate,
-- in one transaction. No default rep share: the team admin sets it later.
-- ---------------------------------------------------------------------------
create or replace function public.create_team(
  p_name text,
  p_wholesale_cpm_cents integer,
  p_admin_email text,
  p_admin_name text,
  p_admin_slug text,
  p_actor text
) returns uuid
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_team public.reseller_teams;
  v_member_id uuid;
begin
  if p_wholesale_cpm_cents is null or p_wholesale_cpm_cents <= 0 then
    raise exception 'A wholesale CPM is required' using errcode = '22023';
  end if;

  insert into public.reseller_teams (name, wholesale_cpm_cents, created_by)
  values (btrim(p_name), p_wholesale_cpm_cents, p_actor)
  returning * into v_team;

  insert into public.reseller_members (team_id, email, display_name, role, slug, invited_by)
  values (v_team.id, lower(btrim(p_admin_email)), btrim(p_admin_name), 'team_admin', p_admin_slug, p_actor)
  returning id into v_member_id;

  insert into public.reseller_activity (team_id, actor, action, details)
  values (v_team.id, p_actor, 'team_created', jsonb_build_object('name', v_team.name));
  insert into public.reseller_activity (team_id, member_id, actor, action, details)
  values (v_team.id, v_member_id, p_actor, 'member_added',
          jsonb_build_object('role', 'team_admin', 'name', btrim(p_admin_name)));

  -- Dated at the team's created_at (the same instant as now() in this
  -- transaction), so the wholesale history covers the team's whole life.
  perform public.set_commission_rate(v_team.id, null, 'wholesale_cpm', p_wholesale_cpm_cents, v_team.created_at, p_actor);

  return v_team.id;
end;
$$;

-- ---------------------------------------------------------------------------
-- deactivate_team: turns the team and its active members off. Returns the
-- number of clients moved, or null if the team was already off.
-- Stage 1: no client has a team yet, so nothing moves. Stage 2 replaces this
-- body (same signature) to move the team's clients to p_move_to_team_id
-- (null = House).
-- ---------------------------------------------------------------------------
create or replace function public.deactivate_team(
  p_team_id uuid,
  p_move_to_team_id uuid,
  p_actor text
) returns integer
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_now timestamptz := now();
begin
  if p_move_to_team_id is not null then
    if p_move_to_team_id = p_team_id then
      raise exception 'Clients can''t move to the team being turned off' using errcode = '22023';
    end if;
    perform 1 from public.reseller_teams where id = p_move_to_team_id and active;
    if not found then
      raise exception 'The team to move clients to isn''t active' using errcode = '22023';
    end if;
  end if;

  update public.reseller_teams
  set active = false, deactivated_at = v_now, deactivated_by = p_actor
  where id = p_team_id and active;
  if not found then
    return null;
  end if;

  update public.reseller_members
  set active = false, deactivated_at = v_now, deactivated_by = p_actor
  where team_id = p_team_id and active;

  insert into public.reseller_activity (team_id, actor, action, details)
  values (p_team_id, p_actor, 'team_deactivated',
          jsonb_build_object('move_to_team_id', p_move_to_team_id, 'clients_moved', 0));
  return 0;
end;
$$;

-- ---------------------------------------------------------------------------
-- reactivate_team: turns the team back on, and only the members that the
-- team deactivation turned off (same deactivated_at). Clients don't move back.
-- ---------------------------------------------------------------------------
create or replace function public.reactivate_team(
  p_team_id uuid,
  p_actor text
) returns boolean
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_deactivated_at timestamptz;
begin
  select deactivated_at into v_deactivated_at
  from public.reseller_teams
  where id = p_team_id and not active
  for update;
  if not found then
    return false;
  end if;

  update public.reseller_teams
  set active = true, deactivated_at = null, deactivated_by = null
  where id = p_team_id;

  update public.reseller_members
  set active = true, deactivated_at = null, deactivated_by = null
  where team_id = p_team_id and not active and deactivated_at = v_deactivated_at;

  insert into public.reseller_activity (team_id, actor, action)
  values (p_team_id, p_actor, 'team_reactivated');
  return true;
end;
$$;

-- ---------------------------------------------------------------------------
-- change_member_slug: retire the old slug (it keeps working) and set a new
-- one. Returns false if the member doesn't exist or already has that slug.
-- ---------------------------------------------------------------------------
create or replace function public.change_member_slug(
  p_member_id uuid,
  p_new_slug text,
  p_actor text
) returns boolean
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_member public.reseller_members;
begin
  select * into v_member from public.reseller_members where id = p_member_id for update;
  if not found or v_member.slug = p_new_slug then
    return false;
  end if;

  if exists (select 1 from public.reseller_members where slug = p_new_slug)
     or exists (select 1 from public.reseller_slug_history where slug = p_new_slug and member_id <> p_member_id) then
    raise exception 'That slug is taken' using errcode = '23505';
  end if;

  -- Taking back one of this member's own retired slugs.
  delete from public.reseller_slug_history where slug = p_new_slug and member_id = p_member_id;

  insert into public.reseller_slug_history (slug, member_id, retired_by)
  values (v_member.slug, p_member_id, p_actor);

  update public.reseller_members set slug = p_new_slug where id = p_member_id;

  insert into public.reseller_activity (team_id, member_id, actor, action, details)
  values (v_member.team_id, p_member_id, p_actor, 'member_slug_changed',
          jsonb_build_object('from', v_member.slug, 'to', p_new_slug));
  return true;
end;
$$;

-- ---------------------------------------------------------------------------
-- Access for the server's secret key only.
-- ---------------------------------------------------------------------------
grant usage on schema public to service_role;
grant all on table public.reseller_teams to service_role;
grant all on table public.reseller_members to service_role;
grant all on table public.reseller_slug_history to service_role;
grant all on table public.reseller_rate_changes to service_role;
grant all on table public.reseller_activity to service_role;

revoke all on function public.set_commission_rate(uuid, uuid, text, integer, timestamptz, text) from public, anon, authenticated;
revoke all on function public.create_team(text, integer, text, text, text, text) from public, anon, authenticated;
revoke all on function public.deactivate_team(uuid, uuid, text) from public, anon, authenticated;
revoke all on function public.reactivate_team(uuid, text) from public, anon, authenticated;
revoke all on function public.change_member_slug(uuid, text, text) from public, anon, authenticated;
grant execute on function public.set_commission_rate(uuid, uuid, text, integer, timestamptz, text) to service_role;
grant execute on function public.create_team(text, integer, text, text, text, text) to service_role;
grant execute on function public.deactivate_team(uuid, uuid, text) to service_role;
grant execute on function public.reactivate_team(uuid, text) to service_role;
grant execute on function public.change_member_slug(uuid, text, text) to service_role;

-- admin_login_tokens now holds sign-in links for everyone (admins and members).
comment on table public.admin_login_tokens is
  'Sign-in link tokens for Dioshift admins and team members (SHA-256 hashes only). Rows older than 24 hours are deleted when a new link is sent. RLS on, no policies: server only.';

notify pgrst, 'reload schema';
