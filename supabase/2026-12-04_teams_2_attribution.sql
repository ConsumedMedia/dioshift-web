-- 2026-12-04: teams and reps, stage 2 (rep links, attribution and payment records).
-- See docs/plans/teams-and-reps.md, sections 1.2, 1.3, 1.5 and 9.2.
--
-- Run in the Supabase SQL Editor (Dashboard > SQL Editor > New query),
-- BEFORE deploying the code that uses these columns and tables. Needs
-- streaming_signups.sql, 2026-11-27_admin.sql and 2026-12-04_teams_1_accounts.sql.
-- Safe to re-run: every statement checks whether its object already exists,
-- and every added constraint is dropped first if it exists.
--
-- The SaaS at app.dioshift.com shares this database (Prisma). The guard below
-- stops the whole file if one of this stage's new table names already exists
-- without our "Dioshift web:" comment.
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
    and table_name in ('signup_assignments', 'signup_payments')
    and coalesce(obj_description(('public.' || quote_ident(table_name))::regclass), '') not like 'Dioshift web:%';
  if clash is not null then
    raise exception 'Stop: these tables already exist and were not made by dioshift-web: %', clash;
  end if;
end $$;

-- Stage 1 must be run first: the new columns reference its tables.
do $$
begin
  if to_regclass('public.reseller_members') is null or to_regclass('public.reseller_teams') is null then
    raise exception 'Stop: run supabase/2026-12-04_teams_1_accounts.sql first.';
  end if;
end $$;

-- ---------------------------------------------------------------------------
-- streaming_signups: who sold the client, how they came in, and the Terms record.
-- team_id and rep_id are the current owner. signup_assignments is the history.
-- invite_id and draft_id come in stage 4.
-- ---------------------------------------------------------------------------
alter table public.streaming_signups add column if not exists team_id uuid
  references public.reseller_teams (id) on delete restrict;           -- null = House
alter table public.streaming_signups add column if not exists rep_id uuid;
alter table public.streaming_signups drop constraint if exists streaming_signups_rep_fk;
alter table public.streaming_signups add constraint streaming_signups_rep_fk
  foreign key (rep_id, team_id) references public.reseller_members (id, team_id);
alter table public.streaming_signups drop constraint if exists streaming_signups_rep_needs_team;
alter table public.streaming_signups add constraint streaming_signups_rep_needs_team
  check (rep_id is null or team_id is not null);

-- How the client first came in. Never changes after insert.
alter table public.streaming_signups add column if not exists attribution_source text not null default 'house';
alter table public.streaming_signups drop constraint if exists streaming_signups_attribution_source_check;
alter table public.streaming_signups add constraint streaming_signups_attribution_source_check
  check (attribution_source in ('house', 'rep_link', 'invite', 'rep_assisted', 'inactive_rep_link'));
alter table public.streaming_signups add column if not exists attributed_member_id uuid
  references public.reseller_members (id) on delete restrict;          -- whose link it was, even if inactive

-- Terms acceptance record (with the existing terms_accepted_at and terms_version).
alter table public.streaming_signups add column if not exists terms_accepted_via text;
alter table public.streaming_signups drop constraint if exists streaming_signups_terms_via_check;
alter table public.streaming_signups add constraint streaming_signups_terms_via_check
  check (terms_accepted_via is null or terms_accepted_via in ('client_self', 'rep_device', 'client_email'));
alter table public.streaming_signups add column if not exists terms_accepted_name text;       -- typed by the client
alter table public.streaming_signups add column if not exists terms_accepted_ip text;
alter table public.streaming_signups add column if not exists terms_accepted_user_agent text; -- trimmed to 500 chars

create index if not exists streaming_signups_team_idx on public.streaming_signups (team_id, created_at desc);
create index if not exists streaming_signups_rep_idx on public.streaming_signups (rep_id, created_at desc);

-- ---------------------------------------------------------------------------
-- contact_messages: which team and rep the visitor came through.
-- ---------------------------------------------------------------------------
alter table public.contact_messages add column if not exists team_id uuid
  references public.reseller_teams (id) on delete restrict;
alter table public.contact_messages add column if not exists rep_id uuid;
alter table public.contact_messages drop constraint if exists contact_messages_rep_fk;
alter table public.contact_messages add constraint contact_messages_rep_fk
  foreign key (rep_id, team_id) references public.reseller_members (id, team_id);
-- Read state in the portal (stage 3), separate from Dioshift's read_at.
alter table public.contact_messages add column if not exists portal_read_at timestamptz;
create index if not exists contact_messages_team_idx on public.contact_messages (team_id, created_at desc);
create index if not exists contact_messages_rep_idx on public.contact_messages (rep_id, created_at desc);

-- ---------------------------------------------------------------------------
-- signup_assignments: who owned a client, and when. No row covering a moment
-- means the client was House at that moment.
-- ---------------------------------------------------------------------------
create table if not exists public.signup_assignments (
  id uuid primary key default gen_random_uuid(),
  signup_id uuid not null references public.streaming_signups (id) on delete cascade,
  team_id uuid references public.reseller_teams (id) on delete restrict, -- null = House
  rep_id uuid,                                                         -- null = team, no rep
  started_at timestamptz not null default now(),
  ended_at timestamptz,
  assigned_by text not null,         -- email, 'system' or 'stripe'
  reason text not null constraint signup_assignments_reason_check
    check (reason in ('signup', 'reassigned', 'rep_deactivated', 'team_deactivated')),
  constraint signup_assignments_rep_fk foreign key (rep_id, team_id)
    references public.reseller_members (id, team_id),
  constraint signup_assignments_rep_needs_team check (rep_id is null or team_id is not null)
);
create unique index if not exists signup_assignments_open_idx
  on public.signup_assignments (signup_id) where ended_at is null;
create index if not exists signup_assignments_lookup_idx
  on public.signup_assignments (signup_id, started_at desc);

alter table public.signup_assignments enable row level security;
comment on table public.signup_assignments is
  'Dioshift web: who owned each client (team and rep) and when. No row = House. RLS on, no policies: server only.';

-- ---------------------------------------------------------------------------
-- The first assignment opens with the signup row, in the same transaction.
-- ---------------------------------------------------------------------------
create or replace function public.streaming_signups_open_assignment()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
begin
  if new.team_id is not null then
    insert into public.signup_assignments (signup_id, team_id, rep_id, started_at, assigned_by, reason)
    values (new.id, new.team_id, new.rep_id, new.created_at, 'system', 'signup');
  end if;
  return null;
end;
$$;

drop trigger if exists streaming_signups_open_assignment on public.streaming_signups;
create trigger streaming_signups_open_assignment
  after insert on public.streaming_signups
  for each row execute function public.streaming_signups_open_assignment();

-- ---------------------------------------------------------------------------
-- signup_payments: one row per paid invoice (first payment and every
-- renewal), with the owner as it was at paid_at. House clients get rows too.
-- Reassigning a client later never changes these rows.
-- ---------------------------------------------------------------------------
create table if not exists public.signup_payments (
  id uuid primary key default gen_random_uuid(),
  signup_id uuid not null references public.streaming_signups (id) on delete restrict,
  stripe_invoice_id text not null unique,          -- the idempotency key
  stripe_subscription_id text not null,
  stripe_payment_intent_id text,
  stripe_charge_id text,
  billing_reason text,                             -- subscription_create, subscription_cycle, ...
  amount_paid_cents integer not null check (amount_paid_cents >= 0),
  tax_cents integer not null default 0 check (tax_cents >= 0),
  -- What commissions are calculated on: amount paid, excluding tax.
  base_cents integer not null check (base_cents >= 0),
  -- streaming_signups.cpm_cents at payment time. Never lib/packages.ts.
  retail_cpm_cents integer not null check (retail_cpm_cents > 0),
  paid_at timestamptz not null,                    -- invoice.status_transitions.paid_at
  period_month date not null,                      -- month of paid_at, New York
  -- Owner at paid_at (from signup_assignments). Null team = House.
  team_id uuid references public.reseller_teams (id) on delete restrict,
  rep_id uuid,
  refunded_cents integer not null default 0 check (refunded_cents >= 0),
  dispute_status text,                             -- null, or Stripe's dispute status
  created_at timestamptz not null default now(),
  constraint signup_payments_rep_fk foreign key (rep_id, team_id)
    references public.reseller_members (id, team_id)
);
create index if not exists signup_payments_signup_idx on public.signup_payments (signup_id, paid_at desc);
create index if not exists signup_payments_team_idx on public.signup_payments (team_id, period_month);
create index if not exists signup_payments_rep_idx on public.signup_payments (rep_id, period_month);
create index if not exists signup_payments_pi_idx on public.signup_payments (stripe_payment_intent_id);
create index if not exists signup_payments_charge_idx on public.signup_payments (stripe_charge_id);

alter table public.signup_payments enable row level security;
comment on table public.signup_payments is
  'Dioshift web: every paid invoice on a Dioshift subscription, with the owner at paid_at. Written by the Stripe webhook. RLS on, no policies: server only.';

-- ---------------------------------------------------------------------------
-- deactivate_team (same signature as stage 1): turns the team and its active
-- members off and moves every client of the team to p_move_to_team_id (null
-- = House), in one transaction. Returns the number of clients moved, or null
-- if the team was already off.
--
-- Each moved client's open assignment is closed at the same instant. Moving
-- to another team opens a new one (reason team_deactivated, no rep); moving to
-- House opens none, because no row means House. That keeps the owner that
-- payments are credited to (signup_payments) right from this moment on.
-- Stage 3 adds the client_reassigned history entries.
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
  v_moved integer := 0;
begin
  if p_move_to_team_id is not null then
    if p_move_to_team_id = p_team_id then
      raise exception 'Clients can''t move to the team being turned off' using errcode = '22023';
    end if;
    perform 1 from public.reseller_teams where id = p_move_to_team_id and active for share;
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

  -- Lock the team's clients so a concurrent change can't slip between the steps below.
  perform 1 from public.streaming_signups where team_id = p_team_id for update;

  update public.signup_assignments a
  set ended_at = v_now
  from public.streaming_signups s
  where s.team_id = p_team_id and a.signup_id = s.id and a.ended_at is null;

  if p_move_to_team_id is not null then
    insert into public.signup_assignments (signup_id, team_id, rep_id, started_at, assigned_by, reason)
    select s.id, p_move_to_team_id, null, v_now, p_actor, 'team_deactivated'
    from public.streaming_signups s
    where s.team_id = p_team_id;
  end if;

  update public.streaming_signups
  set team_id = p_move_to_team_id, rep_id = null
  where team_id = p_team_id;
  get diagnostics v_moved = row_count;

  insert into public.reseller_activity (team_id, actor, action, details)
  values (p_team_id, p_actor, 'team_deactivated',
          jsonb_build_object('move_to_team_id', p_move_to_team_id, 'clients_moved', v_moved));
  return v_moved;
end;
$$;

-- ---------------------------------------------------------------------------
-- Access for the server's secret key only.
-- ---------------------------------------------------------------------------
grant usage on schema public to service_role;
grant all on table public.signup_assignments to service_role;
grant all on table public.signup_payments to service_role;

revoke all on function public.streaming_signups_open_assignment() from public, anon, authenticated;
revoke all on function public.deactivate_team(uuid, uuid, text) from public, anon, authenticated;
grant execute on function public.streaming_signups_open_assignment() to service_role;
grant execute on function public.deactivate_team(uuid, uuid, text) to service_role;

notify pgrst, 'reload schema';
