# Teams and Reps: build plan

Status: draft for review. Nothing in this plan has been built.
Date: 2026-12-03

A reseller layer so stations and agencies sell Dioshift through their own
sales reps. Three levels of access:

| Level | Lives in | Sees |
| --- | --- | --- |
| Dioshift admin | `/admin` (exists today) | Everything, every team |
| Team admin | `/portal` (new) | Every rep and client in their own team. Can also sell. |
| Rep | `/portal` (new) | Only their own clients |

This plan is based on the code as it is today. The key files it builds on:

- Auth: `lib/admin/auth.ts`, `lib/admin/login.ts`, `lib/admin/session-token.ts`,
  `app/admin/_actions/auth.ts`, `proxy.ts`
- Signup and payment: `app/api/signup/route.ts`, `app/api/signup/checkout/route.ts`,
  `lib/checkout.ts`, `app/api/stripe/webhook/route.ts`, `lib/signups.ts`, `lib/stripe.ts`
- Admin data and UI: `lib/admin/data.ts`, `lib/admin/clients-query.ts`,
  `lib/admin/activity.ts`, `lib/admin/status.ts`, `app/admin/(panel)/**`,
  `components/admin/**`
- Email: `lib/emails/signup.ts`, `lib/emails/admin.ts`, `lib/emails/layout.ts`
- Contact: `app/api/contact/route.ts`
- Schema: `supabase/streaming_signups.sql`, `supabase/2026-11-27_admin.sql`
- Pricing: `lib/packages.ts`

---

## Contents

1. Data model
2. Permissions matrix and server-side scoping
3. Auth: shared /login and roles
4. Attribution: rep links, cookie, invites
5. Changes to signup, checkout, webhook and emails
6. New pages and routes
7. Commissions
8. Emails
9. Build stages
10. Risks and edge cases
11. Open questions

---

## 1. Data model

### 1.1 Naming and a pre-flight check

The SaaS at app.dioshift.com shares this Supabase project (Prisma). Prisma
tables could already use names like `teams`, `team_members` or `sales_reps`.
Every new object in this plan is prefixed or specific enough to avoid that
(`reseller_teams`, `reseller_members`, ...). Because every migration uses
`create table if not exists`, a name clash would be skipped silently, so each
stage's SQL file starts with a guard that stops if any new name already exists
and wasn't made by us:

```sql
do $$
declare clash text;
begin
  select string_agg(table_name, ', ') into clash
  from information_schema.tables
  where table_schema = 'public'
    and table_name in ('reseller_teams', 'reseller_members', 'reseller_slug_history',
                       'reseller_rate_changes', 'reseller_activity', 'signup_assignments')
    and obj_description(('public.' || table_name)::regclass) not like 'Dioshift web:%';
  if clash is not null then
    raise exception 'Stop: these tables already exist and were not made by dioshift-web: %', clash;
  end if;
end $$;
```

Every new table's comment starts with `Dioshift web:` so the guard passes on a re-run.

All tables follow the existing pattern from `supabase/2026-11-27_admin.sql`:
row level security on, no policies, `grant all ... to service_role`, then
`notify pgrst, 'reload schema'`. Postgres functions are
`security invoker`, `set search_path = ''`, with execute revoked from
`public, anon, authenticated` and granted to `service_role` only.

Money is integer cents. Rates are integer basis points (1% = 100 bps,
range 0 to 10000). Months are a `date` holding the first day of the month in
New York time (`ADMIN_TIME_ZONE` in `lib/admin/format.ts`).

### 1.2 New tables

#### `reseller_teams`

```sql
create table if not exists public.reseller_teams (
  id uuid primary key default gen_random_uuid(),
  name text not null default 'Team'
    constraint reseller_teams_name_check check (char_length(btrim(name)) between 1 and 40),
  active boolean not null default true,
  -- What the team pays its reps by default (set by the team admin).
  default_rate_bps integer not null default 0
    constraint reseller_teams_default_rate_check check (default_rate_bps between 0 and 10000),
  -- What Dioshift pays the team, if Dioshift pays teams (open question 1). Dioshift admins only.
  partner_rate_bps integer
    constraint reseller_teams_partner_rate_check check (partner_rate_bps between 0 and 10000),
  -- Who Dioshift pays commissions to for this team (open question 1).
  payout_mode text not null default 'team'
    constraint reseller_teams_payout_mode_check check (payout_mode in ('team', 'rep')),
  -- Per-team pricing later. Only 'standard' (lib/packages.ts) exists today.
  price_book text not null default 'standard'
    constraint reseller_teams_price_book_check check (price_book in ('standard')),
  -- Future link to the SaaS (Clerk organization id). Not used yet.
  saas_organization_id text unique,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  created_by text not null,          -- Dioshift admin email
  deactivated_at timestamptz,
  deactivated_by text
);
create index if not exists reseller_teams_active_idx on public.reseller_teams (active, name);
-- updated_at trigger: reuse public.set_updated_at() from streaming_signups.sql.
```

#### `reseller_members` (team admins and reps)

```sql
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
  -- Optional per-rep override of the team default. Null = use the team default.
  rate_override_bps integer
    constraint reseller_members_rate_check check (rate_override_bps between 0 and 10000),
  active boolean not null default true,
  invited_by text not null,           -- email of the Dioshift admin or team admin
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deactivated_at timestamptz,
  deactivated_by text,
  last_sign_in_at timestamptz,
  -- Future link to the SaaS (Clerk user id). Not used yet.
  saas_user_id text unique,
  -- Lets other tables require "this rep belongs to this team" with one foreign key.
  constraint reseller_members_id_team_key unique (id, team_id)
);
create index if not exists reseller_members_team_idx on public.reseller_members (team_id, active, role);
```

One email, one account: `email` is unique across all teams, so each person is
in exactly one team. Dioshift admins live in `admin_users` and are kept
separate in code: adding a member whose email is an admin (or the
`ADMIN_BOOTSTRAP_EMAIL` owner) is refused, and `addAdmin` in
`app/admin/_actions/admins.ts` refuses an email that is an active member.

A team admin also sells: they have a slug, a rep link and clients like a rep.
In the data, "rep" in a column name (`rep_id`) means "any member who gets the
credit", team admin or rep.

#### `reseller_slug_history`

Old slugs keep working if a Dioshift admin ever corrects a slug (for example
a misspelled name).

```sql
create table if not exists public.reseller_slug_history (
  slug text primary key,
  member_id uuid not null references public.reseller_members (id) on delete restrict,
  retired_at timestamptz not null default now(),
  retired_by text not null
);
```

#### `reseller_rate_changes` (rate history)

Commissions use "the rate in effect at that time", and webhook retries can
arrive hours late, so rates are looked up by the payment's `paid_at`, not by
"now". `reseller_teams.default_rate_bps` and
`reseller_members.rate_override_bps` hold the current values for display; this
table is the source of truth for history. Both are written together by the
`set_commission_rate` function (section 1.5).

```sql
create table if not exists public.reseller_rate_changes (
  id uuid primary key default gen_random_uuid(),
  team_id uuid not null references public.reseller_teams (id) on delete restrict,
  member_id uuid,                     -- null = the team default
  rate_bps integer                    -- null = override removed (member rows only)
    constraint reseller_rate_changes_rate_check check (rate_bps between 0 and 10000),
  kind text not null default 'rep'
    constraint reseller_rate_changes_kind_check check (kind in ('rep', 'partner')),
  effective_at timestamptz not null default now(),
  changed_by text not null,
  constraint reseller_rate_changes_member_fk foreign key (member_id, team_id)
    references public.reseller_members (id, team_id),
  constraint reseller_rate_changes_default_not_null check (member_id is not null or rate_bps is not null)
);
create index if not exists reseller_rate_changes_lookup_idx
  on public.reseller_rate_changes (team_id, kind, member_id, effective_at desc);
```

#### `reseller_activity` (team-level history)

Like `signup_activity`, for things that happen to a team: created, renamed,
member invited, role changed, deactivated, rate changed, payout recorded.

```sql
create table if not exists public.reseller_activity (
  id uuid primary key default gen_random_uuid(),
  team_id uuid not null references public.reseller_teams (id) on delete cascade,
  member_id uuid references public.reseller_members (id) on delete set null, -- who it was about
  actor text not null,               -- an email, 'system' or 'stripe'
  action text not null,
  details jsonb,
  created_at timestamptz not null default now()
);
create index if not exists reseller_activity_team_idx on public.reseller_activity (team_id, created_at desc);
```

#### `signup_assignments` (who owned a client, and when)

The full ownership history of each client. Payment snapshots look up the
owner at the moment of payment here, and the client history shows it.

```sql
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
-- At most one open assignment per client.
create unique index if not exists signup_assignments_open_idx
  on public.signup_assignments (signup_id) where ended_at is null;
create index if not exists signup_assignments_lookup_idx
  on public.signup_assignments (signup_id, started_at desc);
```

No row for a client means House for that period.

#### `signup_payments` (one row per paid invoice, with an owner snapshot)

A fact table: every paid invoice on one of our subscriptions, first payment
and every renewal, with the team and rep the client belonged to when it was
paid. House clients get rows too (useful for Dioshift's own revenue numbers).
Reassigning a client later never changes these rows.

```sql
create table if not exists public.signup_payments (
  id uuid primary key default gen_random_uuid(),
  signup_id uuid not null references public.streaming_signups (id) on delete restrict,
  stripe_invoice_id text not null unique,          -- the idempotency key
  stripe_subscription_id text not null,
  stripe_payment_intent_id text,
  stripe_charge_id text,
  billing_reason text,                             -- subscription_create, subscription_cycle, ...
  amount_paid_cents integer not null check (amount_paid_cents >= 0),
  paid_at timestamptz not null,                    -- invoice.status_transitions.paid_at
  period_month date not null,                      -- month of paid_at, New York
  -- Snapshot of the owner at paid_at (from signup_assignments). Null team = House.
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
```

#### `commission_entries` (the commission ledger)

Append-only. Earning, reversing and reinstating are separate signed rows, so
a commission that was already paid out is never edited: a later refund shows
up as a negative entry and comes off the next payout.

```sql
create table if not exists public.commission_entries (
  id uuid primary key default gen_random_uuid(),
  payment_id uuid references public.signup_payments (id) on delete restrict, -- null only for manual adjustments
  signup_id uuid not null references public.streaming_signups (id) on delete restrict,
  team_id uuid not null references public.reseller_teams (id) on delete restrict,
  rep_id uuid,                        -- null = credited to the team with no rep
  kind text not null constraint commission_entries_kind_check
    check (kind in ('earned', 'refund_reversal', 'dispute_reversal', 'dispute_reinstated', 'adjustment')),
  beneficiary text not null default 'rep'
    constraint commission_entries_beneficiary_check check (beneficiary in ('rep', 'partner')),
  base_cents integer not null,        -- the money the rate was applied to
  rate_bps integer not null check (rate_bps between 0 and 10000),
  amount_cents integer not null,      -- signed: reversals are negative
  period_month date not null,         -- month this entry counts in (see section 7)
  idempotency_key text not null unique,
  payout_id uuid,                     -- set when included in a payout (fk added below)
  note text,
  created_by text not null default 'stripe',
  created_at timestamptz not null default now(),
  constraint commission_entries_rep_fk foreign key (rep_id, team_id)
    references public.reseller_members (id, team_id)
);
create index if not exists commission_entries_team_month_idx on public.commission_entries (team_id, period_month);
create index if not exists commission_entries_rep_month_idx on public.commission_entries (rep_id, period_month);
create index if not exists commission_entries_unpaid_idx on public.commission_entries (team_id) where payout_id is null;
create index if not exists commission_entries_payment_idx on public.commission_entries (payment_id);
```

`beneficiary = 'partner'` rows exist only if Dioshift pays teams a separate
partner rate (open question 1). With that off, only `'rep'` rows are written.

#### `commission_payouts`

Works for both payout models: Dioshift pays the team, Dioshift pays the rep,
and (if the team pays its reps) the team admin recording what they paid each
rep.

```sql
create table if not exists public.commission_payouts (
  id uuid primary key default gen_random_uuid(),
  payer text not null constraint commission_payouts_payer_check check (payer in ('dioshift', 'team')),
  payee_type text not null constraint commission_payouts_payee_check check (payee_type in ('team', 'rep')),
  team_id uuid not null references public.reseller_teams (id) on delete restrict,
  rep_id uuid,
  amount_cents integer not null check (amount_cents >= 0),
  paid_at timestamptz not null,
  method text,                        -- "ACH", "Check", free text
  reference text,                     -- check number, transfer id
  note text,
  marked_by text not null,
  created_at timestamptz not null default now(),
  voided_at timestamptz,
  voided_by text,
  constraint commission_payouts_rep_fk foreign key (rep_id, team_id)
    references public.reseller_members (id, team_id),
  constraint commission_payouts_rep_shape check ((payee_type = 'rep') = (rep_id is not null))
);
create index if not exists commission_payouts_team_idx on public.commission_payouts (team_id, paid_at desc);

alter table public.commission_entries
  drop constraint if exists commission_entries_payout_fk;
alter table public.commission_entries
  add constraint commission_entries_payout_fk foreign key (payout_id)
  references public.commission_payouts (id) on delete restrict;
```

If the team pays its reps, an entry can be in two payouts (Dioshift to team,
then team to rep). In that mode a second column `team_payout_id` is added the
same way. Left out until open question 1 is answered.

#### `client_invites` ("Send client a link")

```sql
create table if not exists public.client_invites (
  id uuid primary key default gen_random_uuid(),
  team_id uuid not null references public.reseller_teams (id) on delete restrict,
  rep_id uuid not null,
  email text not null constraint client_invites_email_lowercase check (email = lower(email)),
  contact_name text,
  business_name text,
  suggested_package_id text,          -- validated against lib/packages.ts in code
  token_hash text not null unique,    -- SHA-256 of the link token; a resend makes a new one
  created_at timestamptz not null default now(),
  last_sent_at timestamptz not null default now(),
  send_count integer not null default 1,
  first_clicked_at timestamptz,
  last_clicked_at timestamptz,
  click_count integer not null default 0,
  signup_id uuid references public.streaming_signups (id) on delete set null,
  signed_up_at timestamptz,
  paid_at timestamptz,
  expires_at timestamptz not null,    -- created_at + 60 days, pushed out on resend
  canceled_at timestamptz,
  constraint client_invites_rep_fk foreign key (rep_id, team_id)
    references public.reseller_members (id, team_id)
);
create index if not exists client_invites_rep_idx on public.client_invites (rep_id, created_at desc);
create index if not exists client_invites_team_idx on public.client_invites (team_id, created_at desc);
create index if not exists client_invites_email_idx on public.client_invites (email);
```

Status is computed, never stored: Canceled, Paid, Signed up, Clicked, Sent,
Expired, checked in that order.

#### `rep_signup_drafts` ("Sign up with client now")

The rep fills the form, but the signup row is only created once the client
accepts the Terms. Until then the answers live here. This keeps
`streaming_signups.terms_accepted_at not null` true for every row, and keeps
half-finished rep drafts out of the admin client list.

```sql
create table if not exists public.rep_signup_drafts (
  id uuid primary key default gen_random_uuid(),
  team_id uuid not null references public.reseller_teams (id) on delete restrict,
  rep_id uuid not null,
  form jsonb not null,                -- the signup payload minus termsAccepted, checked with signupSchema
  package_id text not null,
  client_email text not null,
  client_name text not null,
  business_name text not null,
  status text not null default 'draft' constraint rep_signup_drafts_status_check
    check (status in ('draft', 'awaiting_client', 'accepted', 'canceled')),
  review_token_hash text unique,      -- set when handed to the client (on this device or by email)
  review_token_expires_at timestamptz,
  handoff text constraint rep_signup_drafts_handoff_check check (handoff in ('rep_device', 'client_email')),
  sent_at timestamptz,
  opened_at timestamptz,
  accepted_at timestamptz,
  signup_id uuid references public.streaming_signups (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint rep_signup_drafts_rep_fk foreign key (rep_id, team_id)
    references public.reseller_members (id, team_id)
);
create index if not exists rep_signup_drafts_rep_idx on public.rep_signup_drafts (rep_id, created_at desc);
create index if not exists rep_signup_drafts_team_idx on public.rep_signup_drafts (team_id, created_at desc);
```

### 1.3 New columns on existing tables

`streaming_signups`:

```sql
alter table public.streaming_signups add column if not exists team_id uuid
  references public.reseller_teams (id) on delete restrict;           -- null = House
alter table public.streaming_signups add column if not exists rep_id uuid;
alter table public.streaming_signups drop constraint if exists streaming_signups_rep_fk;
alter table public.streaming_signups add constraint streaming_signups_rep_fk
  foreign key (rep_id, team_id) references public.reseller_members (id, team_id);
alter table public.streaming_signups drop constraint if exists streaming_signups_rep_needs_team;
alter table public.streaming_signups add constraint streaming_signups_rep_needs_team
  check (rep_id is null or team_id is not null);

-- How the client first came in. Never changes after insert (reassignment doesn't touch it).
alter table public.streaming_signups add column if not exists attribution_source text not null default 'house';
alter table public.streaming_signups drop constraint if exists streaming_signups_attribution_source_check;
alter table public.streaming_signups add constraint streaming_signups_attribution_source_check
  check (attribution_source in ('house', 'rep_link', 'invite', 'rep_assisted', 'inactive_rep_link'));
alter table public.streaming_signups add column if not exists attributed_member_id uuid
  references public.reseller_members (id) on delete restrict;          -- whose link it was, even if inactive
alter table public.streaming_signups add column if not exists invite_id uuid
  references public.client_invites (id) on delete set null;
alter table public.streaming_signups add column if not exists draft_id uuid
  references public.rep_signup_drafts (id) on delete set null;
-- How the client accepted the Terms.
alter table public.streaming_signups add column if not exists terms_accepted_via text;
alter table public.streaming_signups drop constraint if exists streaming_signups_terms_via_check;
alter table public.streaming_signups add constraint streaming_signups_terms_via_check
  check (terms_accepted_via is null or terms_accepted_via in ('client_self', 'rep_device', 'client_email'));

create index if not exists streaming_signups_team_idx on public.streaming_signups (team_id, created_at desc);
create index if not exists streaming_signups_rep_idx on public.streaming_signups (rep_id, created_at desc);
```

`team_id` and `rep_id` are the current owner (what every list filters on).
`signup_assignments` is the history.

`contact_messages`:

```sql
alter table public.contact_messages add column if not exists team_id uuid
  references public.reseller_teams (id) on delete restrict;
alter table public.contact_messages add column if not exists rep_id uuid;
alter table public.contact_messages add constraint contact_messages_rep_fk
  foreign key (rep_id, team_id) references public.reseller_members (id, team_id);
-- Read state in the portal, separate from Dioshift's read_at.
alter table public.contact_messages add column if not exists portal_read_at timestamptz;
create index if not exists contact_messages_team_idx on public.contact_messages (team_id, created_at desc);
create index if not exists contact_messages_rep_idx on public.contact_messages (rep_id, created_at desc);
```

`signup_notes`:

```sql
-- 'internal': Dioshift admins only (every note that exists today).
-- 'team': visible to the client's rep and team admins too.
alter table public.signup_notes add column if not exists visibility text not null default 'internal';
alter table public.signup_notes add constraint signup_notes_visibility_check
  check (visibility in ('internal', 'team'));
alter table public.signup_notes add column if not exists author_member_id uuid
  references public.reseller_members (id) on delete set null;
```

`signup_activity`: no schema change. New `action` values (added to
`ACTIVITY_ACTIONS` in `lib/admin/activity.ts`): `client_reassigned`,
`signup_started_by_rep`, `terms_accepted`, `invite_signed_up`,
`payment_received` (renewals), `commission_reversed`.

`admin_login_tokens`: no schema change. It becomes the sign-in token table for
everyone (see section 3). Only its comment is updated.

### 1.4 Moving existing signups to House

No data changes are needed. Every existing row gets `team_id = null`,
`rep_id = null` and `attribution_source = 'house'` from the column defaults,
and has no `signup_assignments` rows, which means House. Existing
`signup_notes` default to `'internal'`, so no rep ever sees a note written
before this feature.

A Dioshift admin moves a House client into a team with the normal reassign
action (section 6), which writes the first `signup_assignments` row and logs
it. Commissions only start from payments made after that move. Earlier
payments stay House (section 10 covers the "but they signed with Mike last
year" case).

### 1.5 Database functions (atomic writes)

supabase-js has no multi-statement transactions, so writes that must succeed
or fail together are Postgres functions called with `.rpc()`. All are
`security invoker`, `set search_path = ''`, service_role only.

1. **Trigger `streaming_signups_open_assignment`** (after insert): if
   `new.team_id` is not null, insert the first `signup_assignments` row
   (`reason 'signup'`, `assigned_by 'system'`). The signup and its first
   assignment can't disagree.

2. **`reassign_signup(p_signup_id, p_team_id, p_rep_id, p_expect_team_id, p_expect_rep_id, p_actor, p_reason)`**
   returns boolean. Compare and set: updates `streaming_signups` only where
   `team_id`/`rep_id` still equal the expected values (`is not distinct from`),
   closes the open assignment, opens a new one, and inserts the
   `client_reassigned` activity row with from/to ids and names. Returns false
   if the client changed underneath (the action says "Refresh and try again",
   like `CHANGED_UNDERNEATH` in `app/admin/_actions/clients.ts`).

3. **`set_commission_rate(p_team_id, p_member_id, p_rate_bps, p_kind, p_actor)`**:
   updates the current value on `reseller_teams` or `reseller_members` and
   inserts the `reseller_rate_changes` row and a `reseller_activity` row.

4. **`record_commission_payout(p_payer, p_payee_type, p_team_id, p_rep_id, p_entry_ids, p_expected_total, p_paid_at, p_method, p_reference, p_note, p_actor)`**
   returns the payout id. Locks the entries (`for update`), checks every one is
   unpaid and belongs to that payee, checks the sum equals
   `p_expected_total` and is not negative, inserts the payout and sets
   `payout_id`. Raises an exception otherwise, so a double click or a stale
   page can't pay anything twice.

5. **`void_commission_payout(p_payout_id, p_actor)`**: sets `voided_at` and
   clears `payout_id` on its entries.

### 1.6 Future SaaS mapping

`reseller_teams.saas_organization_id` and `reseller_members.saas_user_id` are
nullable, unique text columns for Clerk ids. Later, a sync job (or the SaaS)
fills them in. Roles map directly: `team_admin` to Org Manager, `rep` to Sales
Rep. Nothing in this plan reads or writes the SaaS tables.

---

## 2. Permissions matrix and server-side scoping

### 2.1 Matrix

DA = Dioshift admin, TA = team admin (own team only), Rep = rep (own clients only).
"Own" for a TA also covers their own sales.

| Action | DA | TA | Rep |
| --- | --- | --- | --- |
| **Teams** | | | |
| List all teams, open any team | Yes | No | No |
| Create a team, invite its first team admin | Yes | No | No |
| Rename team | Yes | Own team | No |
| Deactivate or reactivate a team | Yes | No | No |
| Set partner rate (Dioshift to team), payout mode | Yes | No | No |
| **Members** | | | |
| See members | Any team | Own team | No (sees own team name) |
| Invite team admin or rep | Any team | Own team | No |
| Edit a member's name and phone | Any | Own team | Self only |
| Change a member's email or slug | Yes | No | No |
| Promote or demote (rep and team admin) | Any | Own team, never the last active team admin | No |
| Deactivate or reactivate a member | Any | Own team, never themselves | No |
| Set team default rate, per-rep override | Any team | Own team | No (sees own rate) |
| **Clients** | | | |
| See clients | All | Team | Own |
| Contact info, targeting, commercial, billing status | Yes | Team | Own |
| Campaign status (read only in portal) | Edit | Read | Read |
| Stripe ids and dashboard links, CSV with Stripe columns | Yes | No | No |
| Mark live, launch date, campaign status, cancellations | Yes | No | No |
| Add a note | Internal or team note | Team note, team clients | Team note, own clients |
| Read notes | All | Team notes on team clients | Team notes on own clients |
| Read history | All | Team clients | Own clients |
| Reassign between reps in a team | Any team | Own team | No |
| Reassign across teams, House into a team, team back to House | Yes | No | No |
| Export clients CSV | All columns | Team, no Stripe columns | Own, no Stripe columns |
| **Selling** | | | |
| Rep link and QR code | Can view any | Own, and view team's | Own |
| Send client a link (invite) | No (not a seller) | As themselves | As themselves |
| See invites | All | Team | Own |
| Sign up with client now (draft) | No | As themselves | As themselves |
| **Messages** | | | |
| See contact messages | All | Attributed to team | Attributed to self |
| Mark read (portal read state) | n/a | Team messages | Own messages |
| **Money** | | | |
| Book (active clients, monthly value) | All, by team and rep | Team, by rep | Own |
| Commission reports | All | Team | Own |
| Record a payout from Dioshift, void one, manual adjustment | Yes | No | No |
| Record a payout from team to rep (team-pays mode only) | Yes | Own team | No |
| **Admin only** | | | |
| `/admin/admins`, `/admin/messages` (all), overview | Yes | No | No |

### 2.2 How scoping is enforced

1. **One session object, never ids from the browser.** `getPortalSession()`
   returns `{ memberId, teamId, role, email, displayName, teamName }`, loaded
   fresh from the database on every request (section 3). Scope comes only from
   this object.

2. **One data module for the portal.** Every portal read and write goes
   through `lib/portal/data.ts` (reads) and `app/portal/_actions/*` (writes).
   Every function takes the session as its first argument and starts from a
   scoped query:

   ```ts
   // lib/portal/scope.ts
   export function scopeSignups<Q>(query: Q, s: PortalSession): Q {
     query = query.eq("team_id", s.teamId);
     return s.role === "rep" ? query.eq("rep_id", s.memberId) : query;
   }
   ```

   The same helper exists for messages, invites, drafts, payments and
   commission entries. Detail reads put the id and the scope in the same
   query (`.eq("id", id)` plus the scope), so an out-of-scope id returns
   nothing and the page shows the normal not-found page (404, never 403, so
   it doesn't confirm the id exists).

3. **Explicit columns.** Portal client reads select a fixed column list
   (`PORTAL_CLIENT_COLUMNS`) that leaves out `stripe_customer_id`,
   `stripe_subscription_id`, `stripe_checkout_session_id` and anything added
   later, unlike the admin's `select("*")`. A new column is hidden from the
   portal until someone adds it on purpose.

4. **Writes re-check scope inside the update.** Example: a team admin
   reassigning calls `reassign_signup` only after loading the client with the
   team scope, and checks the target rep with
   `.eq("team_id", s.teamId).eq("active", true)`. The composite foreign keys
   (`(rep_id, team_id)`) make it impossible at the database level to put a
   client on a rep from another team.

5. **Lint rule.** `eslint.config.mjs` gets a `no-restricted-imports` rule:
   files under `app/portal/**` and `components/portal/**` may not import
   `@/lib/supabase-admin` or `@/lib/admin/data`. All data has to come through
   `lib/portal/data.ts`.

6. **Admin stays as it is.** `/admin` keeps `requireAdmin()` everywhere. A
   portal session can never pass `requireAdmin()` (different cookie, secret and
   audience, section 3).

7. **Notes and history filters.** Portal note reads add
   `.eq("visibility", "team")`. Portal history hides Stripe ids in details and
   shows any Dioshift admin actor as "Dioshift" rather than their email.

### 2.3 Tests that prove it

The project has no test runner today. Stage 1 adds **Vitest** (dev
dependency, `npm test`), with two kinds of tests.

**Unit tests** (no database, run anywhere):

- `can(session, action, target)` matrix test: one table-driven test per row
  of the matrix above, for all three roles, including "TA of team A acting on
  team B" and "rep acting on another rep's client in the same team".
- Session token: a portal cookie fails admin verification and the reverse;
  wrong audience, expired, tampered and missing-secret cases.
- Attribution cookie: sign, verify, tamper, expiry at 60 days, last link wins.
- Slug generation: rules, reserved words, collisions (`mike-smith-2`).
- Commission math: rounding, partial refunds, dispute reversal and
  reinstatement, rate lookup by `paid_at` with overrides added and removed.

**Scope tests** (integration, against a separate test Supabase project, never
production; skipped unless `TEST_SUPABASE_URL` and `TEST_SUPABASE_SECRET_KEY`
are set):

- Seed: two teams (A, B), each with two team admins and two reps, House
  clients, clients per rep, messages, notes (internal and team), invites,
  drafts, payments and commission entries.
- For every exported function in `lib/portal/data.ts`, call it as each seeded
  member and assert every returned row is in scope, and that the counts match
  the seed exactly (so "returns nothing" can't pass by accident).
- For every portal Server Action, call it as rep A1 with ids belonging to
  rep A2, team B and House, and assert it fails and that nothing changed in
  the database.
- Signed-out and deactivated: deactivate a member and a team, and assert
  `getPortalSession()` returns null on the next call.
- Columns: assert no portal client read returns any `stripe_` key.
- A guard test that every file under `app/portal/**/page.tsx` and
  `app/portal/_actions/*.ts` calls `requirePortal` or `requireTeamAdmin`
  (a simple source scan, like the lint rule, so a new page can't forget it).

---

## 3. Auth: shared /login and roles

### 3.1 What stays the same

- Hashed one-time tokens (`lib/admin/login.ts`: 32 random bytes, SHA-256 in
  the database, 15 minute life, single use via a conditional update).
- GET shows a button; only the POST signs in (email scanners open links).
- Always answer "sent", with the lookup and email in `after()`, and rate
  limited per IP (`adminLogin` limiter in `lib/rate-limit.ts`).
- Access is re-checked on every request.
- The admin cookie `ds_admin`, its secret `ADMIN_SESSION_SECRET`, issuer and
  audience, `requireAdmin()` and `isAllowedAdmin()` don't change. The admin is
  not weakened: nothing new can mint a `ds_admin` cookie, and the only path to
  one is still `isAllowedAdmin(email) === true` at confirm time.

### 3.2 What changes

1. **One sign-in page: `/login`** (new `app/login/page.tsx` and
   `app/login/confirm/page.tsx`, same centered card as
   `app/admin/(auth)/layout.tsx`). `LoginForm` and `ConfirmForm` move to
   `components/auth/` and are shared.

2. **Account lookup.** New `lib/auth/accounts.ts`:

   ```ts
   type Account =
     | { kind: "admin"; email: string }
     | { kind: "member"; email: string; member: MemberRow; team: TeamRow };
   export async function resolveAccount(email: string): Promise<Account | null>
   ```

   Admin first (`isAllowedAdmin`), then an active member in an active team.
   If an email is somehow both, admin wins and the server logs a warning.

3. **Sending the link.** `sendSignInLinkIfAdmin` becomes
   `sendSignInLinkIfAccount` in `lib/auth/login.ts`. Same token code, same
   `admin_login_tokens` table (renaming it would make deploy order matter for
   no gain; the table comment is updated to say it holds every sign-in link).
   The link goes to `/login/confirm?token=...`. The email wording depends on
   the account: "Sign in to the Dioshift admin" or "Sign in to Saga on
   Dioshift".

4. **Confirming.** `consumeSignInToken` stays as is, then calls
   `resolveAccount` again at that moment and starts the matching session:

   - admin: `startAdminSession` (unchanged), clear any portal cookie, go to
     `/admin`.
   - member: `startPortalSession`, clear any admin cookie, set
     `last_sign_in_at`, go to `/portal`.
   - neither: the same "link is invalid" screen as today.

5. **Portal session cookie.** `lib/admin/session-token.ts` is generalized to
   `lib/auth/session-token.ts` with a realm parameter. The admin realm keeps
   exactly today's name, secret, issuer and audience. The portal realm:

   | | Admin (unchanged) | Portal (new) |
   | --- | --- | --- |
   | Cookie | `ds_admin` | `ds_portal` |
   | Secret | `ADMIN_SESSION_SECRET` | `PORTAL_SESSION_SECRET` (new, at least 32 chars) |
   | Issuer / audience | `dioshift-admin` | `dioshift-portal` |
   | Claims | `email` | `email`, `mid` (member id) |
   | Lifetime | 30 days | 30 days |
   | Flags | httpOnly, secure, sameSite lax, path / | same |

   A separate secret means a leak of one can't forge the other, and the
   audience check means a token can't cross realms even with the same secret.

6. **Every request re-checks.** `getPortalSession()` (React `cache()` per
   request, `connection()` first, like `getAdminSession`): verify the cookie,
   then load the member by `mid` and require `active`, the same email as the
   token, and an active team. A deactivated member, a deactivated team, or a
   changed email loses access on the next request. `requirePortal()` redirects
   to `/login`. `requireTeamAdmin()` also requires `role = 'team_admin'` and
   otherwise returns `notFound()`.

7. **proxy.ts.** Matcher adds `/portal/:path*`, `/api/portal/:path*`,
   `/login`, `/login/:path*`, `/r/:path*`, `/i/:path*`. The portal gets the
   same first-layer gate as `adminGate` (signature check only, redirect to
   `/login`, 401 for API) with the same `X-Robots-Tag` and `Referrer-Policy`
   headers. The admin gate's redirect target changes from `/admin/login` to
   `/login`.

8. **Old admin URLs keep working.** `/admin/login` redirects to `/login`.
   `/admin/auth/confirm?token=...` redirects to `/login/confirm?token=...` so
   links already sitting in inboxes still work. `requireAdmin()` redirects to
   `/login`.

9. **Signing out.** One `signOut` action clears both cookies.

---

## 4. Attribution

### 4.1 Rep link format and slug rules

- Link: `https://dioshift.com/r/{slug}` (let the client choose) or
  `https://dioshift.com/r/{slug}/{package}` (for example `/r/mike-smith/150k`).
- Slug rules: lowercase letters, digits and single hyphens, 3 to 40 characters,
  starts and ends with a letter or digit. Generated once from the display name
  at creation (`Mike O'Brien` becomes `mike-obrien`, accents stripped). If
  taken, add `-2`, `-3`, and so on. Reserved words are refused (`admin`,
  `portal`, `login`, `signup`, `api`, `team`, `dioshift`, `house`, `test`).
- The slug never changes when the name changes. A Dioshift admin can correct
  it on the member page; the old slug goes into `reseller_slug_history` and
  keeps redirecting.
- Slugs are global across teams, so a link never needs the team in it.

### 4.2 The link route

`app/r/[slug]/[[...package]]/route.ts` (GET Route Handler):

1. Look up the slug (current slugs, then `reseller_slug_history`).
2. Decide what to set:
   - Active member, active team: attribution to that member.
   - Inactive member, active team: attribution to the member, flagged
     inactive. At signup the team gets the client with no rep (section 4.6).
   - Team inactive, or slug not found: no cookie, just redirect. The visitor
     is House.
3. Set the cookie (4.3), overwriting any earlier one.
4. Redirect (307) to `/signup?package={id}` when a valid package was given,
   otherwise to `/signup`. Unknown package ids are ignored.
5. Headers: `Cache-Control: private, no-store`, `X-Robots-Tag: noindex`.

### 4.3 The attribution cookie

| | |
| --- | --- |
| Name | `ds_ref` |
| Value | Signed JWT (HS256), secret `REFERRAL_COOKIE_SECRET` (new) |
| Claims | `mid` (member id), `src` (`link` or `invite`), `iid` (invite id, invites only), `iat` |
| Lifetime | 60 days (`maxAge` and JWT `exp` both) |
| Flags | httpOnly, secure in production, sameSite lax, path / |
| Rule | Last link wins: every `/r/...` or `/i/...` visit overwrites it. Visiting the site any other way never clears or changes it. |

It holds ids only, no names or emails. The server resolves names at read
time, so a renamed rep or team shows the new name. A tampered or expired
cookie is ignored (House). New helper `lib/attribution.ts`:
`readAttribution(cookieValue)` returns
`{ member, team, invite, inactive } | null` after checking the database.

### 4.4 Invites carry attribution across devices

An invite email links to `https://dioshift.com/i/{token}` (random 32 bytes,
base64url, only its SHA-256 stored in `client_invites.token_hash`).
`app/i/[token]/route.ts`:

1. Look up the invite by hash. Unknown, canceled or expired: redirect to `/`
   with no cookie.
2. Record the click (`first_clicked_at` if empty, `last_clicked_at`,
   `click_count + 1`).
3. Set `ds_ref` with `src: invite` and `iid`, so any device that opens the
   email link is attributed, whoever forwarded it.
4. Redirect to `/signup?package={suggested}` (or `/signup`) with the name,
   business and email prefilled. Prefill is read on the server from the
   invite (via the cookie), not from the URL, so the client's email never
   sits in a URL.

**Fallback when there is no cookie.** If a signup arrives with no valid
`ds_ref` but its email matches an open (not canceled, not expired) invite,
the signup is attributed to that invite's rep. This covers a client who read
the email on their phone and later typed dioshift.com on a laptop.

### 4.5 How attribution flows through

1. **Signup form.** `app/(site)/signup/page.tsx` already renders the form at
   request time inside `<Suspense>`. That async block also reads `ds_ref` and
   passes `rep={ name, teamName }` (and invite prefill) to `SignupForm`. The
   form shows a small line above step 1 and in the order summary:
   **"Your rep: Mike Smith, Saga"**. When the team still has the default name
   "Team", it shows just **"Your rep: Mike Smith"**. The browser never sends
   attribution; the server reads the cookie again on submit.

2. **`POST /api/signup`** reads `ds_ref` from the request, resolves it, and
   inserts `team_id`, `rep_id`, `attribution_source`,
   `attributed_member_id`, `invite_id` and `terms_accepted_via = 'client_self'`.
   The insert trigger opens the first assignment. If the invite is used, it
   sets `signup_id` and `signed_up_at` on the invite.

3. **Stripe metadata.** `createCheckoutSession` in `lib/checkout.ts` adds
   `team_id` and `rep_id` (empty string for House) to both `metadata` and
   `subscription_data.metadata`. These are for reading in the Stripe
   dashboard only. The webhook never trusts them for commissions; the
   database (`signup_assignments`) is the truth, because reassignments don't
   update Stripe.

4. **Emails.** The client confirmation names the rep (section 8). The admin
   signup notification gets a "Sold by" row: "Mike Smith (Saga)" or "House".

5. **Contact form.** `POST /api/contact` reads `ds_ref` and saves `team_id`
   and `rep_id` on `contact_messages`. The rep and the team admins get an
   email copy (section 8). Dioshift keeps getting the existing email, with a
   new "Came through" row.

### 4.6 Deactivated rep's link

Recommended (matches your suggestion):

- The link still works and the visitor still gets the "Your rep" line,
  showing the team instead: **"Your team: Saga"**.
- A signup through it goes to the team with no rep (`rep_id = null`,
  `attribution_source = 'inactive_rep_link'`, `attributed_member_id` = the old
  rep for the record).
- Every active team admin gets an email: "Someone signed up through Mike
  Smith's old link. Assign them to a rep."
- The team overview shows "Clients with no rep" so it doesn't get lost.

---

## 5. Changes to signup, checkout, webhook and emails

### 5.1 Signup (`app/api/signup/route.ts`)

- Read and resolve attribution (4.5). The price is still computed only from
  `lib/packages.ts`, now through a new `getPriceBook(team)` wrapper that
  returns `PACKAGES` for every team (the per-team pricing hook, 5.5).
- Insert the new columns. Log `signup_created` with
  `{ team, rep, source }` in details.
- After the insert (in `after()`, never blocking the response), email the rep
  and team admins "signup started" (section 8). Failures are logged only.

### 5.2 Rep-assisted signup routes

- `POST /api/portal/drafts` and Server Actions in `app/portal/_actions/drafts.ts`
  save, update and cancel drafts, validated with `signupSchema` minus
  `termsAccepted`.
- **On the rep's device:** "Client is ready to review" creates a review token
  (32 random bytes, hashed, 7 days) and navigates to
  `/signup/review/{token}`. That page is public (not inside `/portal`), shows
  a clear banner "This step is for {client name}. Please read and accept the
  Terms yourself.", the full summary, the Terms checkbox, and a "Type your
  full name" field (recommended, open question 5). It uses no portal session.
- **By email:** "Send to client to review and pay" emails the same link to the
  client.
- `POST /api/signup/review` (rate limited with the `signup` limiter):
  consumes the token, re-validates the draft with `signupSchema` including
  `termsAccepted: true`, inserts the `streaming_signups` row with
  `attribution_source 'rep_assisted'`, `terms_accepted_at = now()`,
  `terms_version = TERMS_VERSION`, `terms_accepted_via` = `rep_device` or
  `client_email`, `draft_id`, logs `terms_accepted` (with the typed name and
  user agent), marks the draft `accepted`, then calls `createCheckoutSession`
  exactly like today. Cancel from Stripe returns to the existing
  `/signup/resume?id=...`.

### 5.3 Checkout (`lib/checkout.ts`, `app/api/signup/checkout/route.ts`)

Only the metadata addition (4.5). Resume and retry are unchanged.

### 5.4 Webhook (`app/api/stripe/webhook/route.ts`)

Existing handlers keep their behavior and their emails to Dioshift. Changes:

1. **Record every paid invoice.** New `recordPayment(invoice)` runs at the top
   of `onInvoicePaid`, before the current early return for
   `billing_reason === "subscription_create"`, so the first payment and every
   renewal are recorded:
   - Skip if not ours (`ourInvoice`) or `amount_paid === 0`.
   - Find the signup by `signup_id` from the subscription metadata (works even
     if `invoice.paid` arrives before `checkout.session.completed`), falling
     back to `stripe_subscription_id`.
   - `paid_at` = `invoice.status_transitions.paid_at`. Owner = the
     `signup_assignments` row covering `paid_at` (none = House).
   - Payment intent and charge: from the invoice's payments
     (`stripe.invoicePayments.list({ invoice })`, or retrieving the invoice
     with `expand: ["payments"]`; check which one the installed `stripe@23`
     types support while building). In this API version invoices no longer
     carry `charge` or `payment_intent` directly.
   - Insert into `signup_payments` with
     `on conflict (stripe_invoice_id) do nothing`
     (`upsert(..., { onConflict: "stripe_invoice_id", ignoreDuplicates: true })`).
     If a row was inserted, write the commission entries (section 7) and send
     the rep "payment received" email for renewals. A retry inserts nothing
     and sends nothing.
   - Throws on database errors so Stripe retries, like the rest of the file.

2. **Activity.** Renewals log `payment_received` (today renewals log nothing
   unless they recover a past due plan).

3. **New events** (add to the Stripe endpoint and the comment in
   `.env.example`): `charge.refunded`, `charge.dispute.created`,
   `charge.dispute.closed`. These carry no `metadata.source` (the charge
   belongs to the shared account), so "is it ours?" is answered by finding a
   `signup_payments` row with that payment intent or charge id. No row means
   not ours: acknowledge and ignore.
   - `charge.refunded`: set `refunded_cents = charge.amount_refunded`, write
     the reversal (section 7). Log `commission_reversed` when one is written.
   - `charge.dispute.created`: set `dispute_status`, reverse.
   - `charge.dispute.closed`: set `dispute_status`. If `won`, reinstate.

4. **Rep emails.** `onCheckoutPaid`, `onPaymentFailed`, `onInvoicePaid`
   (recovered) and `onSubscriptionDeleted` also send the rep version
   (section 8) after the Dioshift emails, each in its own try/catch so a rep
   email failure never changes what Dioshift receives or causes a retry.

5. **Invites.** `onCheckoutPaid` sets `client_invites.paid_at` when the signup
   has an `invite_id`.

### 5.5 Pricing, later per team

Today every price comes from `lib/packages.ts` via `getPackageById`. The plan
adds `getPriceBook(team: { price_book } | null)` in `lib/packages.ts` that
returns the same `PACKAGES` for `'standard'`. The signup route, review route,
rep link builder and invite form all call it with the attributed team. Adding
team pricing later means adding a price book value and its packages, with no
change to the signup, checkout or webhook code (the row already stores its own
price, impressions and CPM).

---

## 6. New pages and routes

Layouts copy the admin: desktop sidebar at `md` and up, phone top bar plus
bottom tab bar with safe area padding. `components/admin/AdminNav.tsx` is
refactored into a shared `PanelNav` that takes its items and wordmark label,
used by both. Admin UI pieces in `components/admin/ui.tsx`, `StatusBadge`,
`CopyButton` and `CollapsiblePanel` are reused as they are.

### 6.1 Public

| Route | What |
| --- | --- |
| `/login`, `/login/confirm` | Shared sign-in (section 3). Copy: "Sign in to Dioshift", "Enter your email and we'll send you a sign-in link." |
| `/r/{slug}`, `/r/{slug}/{package}` | Rep link (Route Handler). |
| `/i/{token}` | Invite link (Route Handler). |
| `/signup/review/{token}` | Client reviews a rep-filled signup and accepts the Terms. noindex. |
| `/signup` (changed) | "Your rep" line, invite prefill. |
| `/signup/success` (changed) | "Your rep, Mike Smith, will be in touch" when attributed. |

### 6.2 Portal (`/portal`)

Wordmark label shows the role: "Saga Admin" or "Saga Rep" (or "Team Admin" /
"Team Rep" with the default name).

| Route | Who | What |
| --- | --- | --- |
| `/portal` | All | Overview. Rep: active clients, monthly plan value, this month's commission, recent activity, things to follow up (drafts waiting on the client, invites not clicked, pending payments). TA adds: team totals, a by-rep table, "Clients with no rep". |
| `/portal/clients` | All | List with the admin's search, billing filter and sort (`lib/admin/clients-query.ts` reused). TA also gets a Rep filter (including "No rep"). Phone: cards. CSV export (no Stripe columns). |
| `/portal/clients/{id}` | All | Contact, business, plan, targeting, commercial, billing status badge, campaign status (read only), team notes, history. TA: Reassign panel. No Stripe links. |
| `/portal/sell` | All | Hub with three cards: My link, Send client a link, Sign up with client now. |
| `/portal/sell/link` | All | Link builder: pick a package or "Let the client choose", see the link and QR code, Copy link, Share (Web Share API on phones, copy fallback), Download QR (SVG and PNG). TA can switch to see any rep's link. |
| `/portal/sell/invites` | All | Send form (email required; name, business, suggested package optional) and a list with status chips: Sent, Clicked, Signed up, Paid, Expired. Resend and Cancel. TA sees the team's, filterable by rep. |
| `/portal/sell/new` | All | The signup form (same steps as `/signup`, reused from `components/signup/`, with the Terms step replaced by "Hand to client"). Autosaves as a draft. |
| `/portal/sell/drafts/{id}` | All | Draft status. Buttons: "Client is ready to review on this device", "Email it to the client", Edit, Cancel. |
| `/portal/messages` | All | Messages attributed to the rep (TA: team), with read and unread. |
| `/portal/commissions` | All | By month: earned, reversed, net, paid, unpaid. Rep: own. TA: by rep and team total, plus "Record payment to rep" in team-pays mode. CSV export. |
| `/portal/team` | TA | Members (name, role, link, active clients, rate), Invite member, team name, team default rate. |
| `/portal/team/{memberId}` | TA | Edit name and phone, role, rate override, deactivate (with "move their clients to" choice), their clients. |
| `/portal/account` | All | Own name and phone, email (read only), sign out. |

Phone tab bar: Overview, Clients, Sell, Messages, More (Commissions, Team,
Account).

### 6.3 Admin changes

| Route | What |
| --- | --- |
| `/admin/teams` (new) | All teams: name, active, members, active clients, monthly value, unpaid commission. "New team". |
| `/admin/teams/new` (new) | Team name (default "Team"), first team admin's name and email, team default rate, partner rate, payout mode. Creates the team and member and emails them. |
| `/admin/teams/{id}` (new) | Everything a TA sees, plus: deactivate or reactivate the team, partner rate and payout mode, change a member's email or slug, team history. |
| `/admin/commissions` (new) | Unpaid balances by payee, monthly report by team and rep, "Record payment" (picks a payee and the unpaid entries, shows the total, calls `record_commission_payout`), void, manual adjustment with a required note. CSV. |
| `/admin/clients` (changed) | New filters "Team" (any team or House) and "Rep", a "Sold by" column, both in `parseClientsQuery` so CSV export matches. |
| `/admin/clients/{id}` (changed) | "Sold by" panel: team, rep, how they came in, ownership history, and Reassign (any team and rep, or House). Note form gets a "Visible to the team" checkbox, off by default. |
| `/admin/messages` (changed) | "Came through" line and a Team filter. |
| `/admin` overview (changed) | "By team" card: active clients and monthly value per team and House. |
| Nav | Adds Teams and Commissions. Phone tab bar: Overview, Clients, Messages, Teams, More (Commissions, Admins). |

### 6.4 Reassignment rules

- TA: any active member of their team, or "No rep". Client must be in their team.
- DA: any active member of any active team, "Team, no rep", or "House".
- Always through `reassign_signup` (compare and set, history row, activity
  row). The new rep gets an email. Past payments and commissions don't move.
- History line (client history, all levels): "Moved from Mike Smith (Saga) to
  Ana Ruiz (Saga) by jane@saga.com".

### 6.5 Dependencies

- `qrcode` (npm) for server-side SVG and PNG QR codes. The only new runtime
  dependency.
- `vitest` (dev).

---

## 7. Commissions

### 7.1 When one is earned

Each time `recordPayment` inserts a new `signup_payments` row whose
`team_id` is not null:

```
base_cents   = amount_paid_cents        (what the client actually paid; tax is not collected today)
rate_bps     = rate for the owner at paid_at
amount_cents = round(base_cents * rate_bps / 10000)   (half up, integer math)
period_month = month of paid_at in New York
idempotency_key = 'earned:' || stripe_invoice_id
```

Rate at `paid_at`, from `reseller_rate_changes`:

1. Owner has a rep: that member's latest change with
   `effective_at <= paid_at`. If one exists and its `rate_bps` is not null,
   use it.
2. Otherwise the team's latest default with `effective_at <= paid_at`.
3. None at all: 0 (and the entry still gets written, so it's visible).

No rep on the client (team credit): team default rate, `rep_id = null`.

If partner rates are on (open question 1), a second `beneficiary = 'partner'`
entry is written with the partner rate and key `'partner:' || invoice id`.

Failed payments never create a `signup_payments` row, so they never earn.

### 7.2 Reversals

All reversals are new negative entries in the month the reversal happened
(not the original month), so a month that was already paid out never changes.

- **Refund** (`charge.refunded`, full or partial). Target total reversal =
  `round(earned_amount * amount_refunded / amount_paid)`. Write the
  difference between that and what was already reversed for this payment,
  with key `'refund:' || charge_id || ':' || amount_refunded`. A retry has the
  same key and is skipped; a second partial refund has a new amount and a new
  key.
- **Dispute opened**: reverse whatever is still standing, key
  `'dispute:' || dispute_id`.
- **Dispute won** (`charge.dispute.closed`, status `won`): reinstate the
  disputed amount, key `'dispute_won:' || dispute_id`.
- **Dispute lost**: nothing more; the reversal stands.
- **Manual adjustment** (DA only): any signed amount, a required note, key
  `'adjust:' || uuid`.

Reversals go to the same team and rep as the original entry, even if the
client has moved since.

### 7.3 Reporting

- Per rep per month: sum of `amount_cents` grouped by `rep_id, period_month`,
  split into earned, reversed, net, paid (has a `payout_id`), unpaid.
- Rep sees only their rows. TA sees their team, by rep, with "Team, no rep"
  as its own line. DA sees all teams.
- Book (not commission): active clients and the sum of `monthly_price_cents`
  for the current owner, from `streaming_signups` (`status = 'active'`;
  past due shown separately).
- CSV export of entries for any of these views.

### 7.4 Marking paid

- DA opens `/admin/commissions`, picks a payee (the team, or a rep, depending
  on the team's `payout_mode`), sees unpaid entries (filterable by month),
  ticks them (all by default), enters date, method and reference, and saves.
  `record_commission_payout` checks and links everything in one transaction.
- The payee gets an email.
- If the selected total is negative (refunds bigger than earnings), the
  payout is refused and the balance carries to next month.
- Void undoes a payout (entries become unpaid again), logged.

---

## 8. Emails

All use `lib/emails/layout.ts`, escape every user value, and never block the
action that sends them (failures are logged). "TAs" means every active team
admin on the team, except the person who did the action. Dioshift admins keep
receiving everything they get today.

| # | Email | Trigger | To | Summary |
| --- | --- | --- | --- | --- |
| 1 | Sign-in link (portal) | `/login` request by a member | Member | "Sign in to Saga on Dioshift", button, expires in 15 minutes. |
| 2 | You've been added | DA creates a team, or a TA or DA invites a member | New member | "Jane Doe added you to Saga on Dioshift as a Saga Rep. Sign in at dioshift.com/login." |
| 3 | Client started signup | Signup row created through the rep | Rep, cc TAs | "Acme Plumbing started signing up for Growth. They haven't paid yet." |
| 4 | Client signed up and paid | `checkout.session.completed` | Rep, cc TAs | "Acme Plumbing is signed up: Growth, $3,750 a month." |
| 5 | Payment received | Renewal `invoice.paid` | Rep, cc TAs | "Acme Plumbing paid $3,750. Your commission: $375." |
| 6 | Payment failed | First failure (`active` to `past_due`) | Rep, cc TAs | "Acme Plumbing's payment didn't go through. Their campaign is paused. You may want to reach out." |
| 7 | Payment recovered | `past_due` to `active` | Rep, cc TAs | "Acme Plumbing paid. Their campaign is back on." |
| 8 | Cancellation scheduled | DA schedules one | Rep, cc TAs | "Acme Plumbing is scheduled to cancel on January 5." |
| 9 | Client canceled | `customer.subscription.deleted` | Rep, cc TAs | "Acme Plumbing's plan has ended." |
| 10 | New message | Contact form from an attributed visitor | Rep, cc TAs | The message, with reply-to set to the visitor. |
| 11 | Client invite | Rep sends a link | Client | "Mike Smith from Saga sent you a link to Dioshift Streaming TV." Button to `/i/{token}`. Reply-to: the rep. |
| 12 | Review and pay | Rep chooses "Email it to the client" | Client | "Mike Smith filled out your signup. Please review it, accept the Terms and pay." Button to `/signup/review/{token}`. Reply-to: the rep. |
| 13 | Signup through an inactive rep's link | Signup with `inactive_rep_link` | TAs | "Someone signed up through Mike Smith's old link. Assign them to a rep." |
| 14 | Client assigned to you | Reassignment | New rep, cc TAs | "Acme Plumbing is now your client." |
| 15 | Commission payment recorded | Payout saved | Payee (team: all TAs; rep: the rep) | "Dioshift recorded a $1,250 commission payment for November." |
| 16 | Team deactivated | DA deactivates a team | TAs | "Your Saga account on Dioshift is turned off. Contact Dioshift with questions." |
| 17 | Client confirmation (changed) | Existing, first payment | Client | Adds "Your rep: Mike Smith, Saga, mike@saga.com, (614) 555-0142". Reply-to becomes the rep and Dioshift. |
| 18 | Admin signup notification (changed) | Existing | Dioshift | Adds a "Sold by" row. |
| 19 | Admin payment and cancel notices (changed) | Existing | Dioshift | Add a "Sold by" row. |
| 20 | Contact email to Dioshift (changed) | Existing | Dioshift | Adds a "Came through" row. |

Rep emails (3 to 10, 13, 14) link to the client in `/portal`, never to
Stripe, and contain no Stripe ids.

Invite sending is rate limited per member (new `invite` limiter, 30 per
hour), so a portal account can't be used to send bulk email.

---

## 9. Build stages

Five stages. Each one is safe to deploy alone: run its SQL first (every file
is re-runnable, like the existing ones), then deploy the code. Nothing a
client sees changes until stage 2.

### Stage 1: Teams, members and shared sign-in

**Included**
- SQL: `reseller_teams`, `reseller_members`, `reseller_slug_history`,
  `reseller_rate_changes`, `reseller_activity`, `set_commission_rate`.
- `lib/auth/*` (session-token with realms, accounts, login), `/login`,
  `/login/confirm`, old admin sign-in URLs redirect, `proxy.ts` changes.
- Portal shell: layout, nav, `/portal` (empty states), `/portal/account`,
  `/portal/team` and `/portal/team/{id}` (invite, edit, role, deactivate,
  rename team).
- Admin: `/admin/teams`, `/admin/teams/new`, `/admin/teams/{id}` (members,
  team default rate set at creation, deactivate team). Nav items.
- Emails 1, 2, 16.
- Vitest, unit tests, scope test harness and seed, lint rule.

**SQL**: `supabase/2026-12-xx_teams_1_accounts.sql`.
**Env**: `PORTAL_SESSION_SECRET` (new, 32+ characters).
**Test**
1. `npm test`, `npm run lint`, `npm run build`.
2. Sign in as a Dioshift admin at `/login`, land on `/admin`. Old
   `/admin/login` redirects.
3. Create team "Team" with yourself (a second inbox) as team admin. Sign in
   there, land on `/portal`, see "Team Admin". Rename to "Saga", see "Saga
   Admin".
4. Invite a rep, sign in as the rep, confirm `/portal/team` is a 404 for them.
5. Deactivate the rep from the team admin; the rep's next page load goes to
   `/login`.
6. Try to add an admin's email as a member and a member's email as an admin;
   both are refused.

### Stage 2: Rep links and attribution

**Included**
- SQL: `streaming_signups` columns and trigger, `signup_assignments`,
  `contact_messages` columns, `signup_payments`.
- `/r/...` and the `ds_ref` cookie, `lib/attribution.ts`.
- Signup form "Your rep" line, signup route stamping, Stripe metadata,
  success page line.
- Contact form attribution and email 10.
- `/portal/sell` and `/portal/sell/link` with QR, copy, share.
- Webhook: `recordPayment` for every paid invoice (payments are recorded from
  now on, so stage 5 can compute commissions on them), rep emails 3 to 9 and 13,
  changed emails 17 to 20.
- Admin: Team and Rep filters, "Sold by" column and panel (read only).

**SQL**: `supabase/2026-12-xx_teams_2_attribution.sql`.
**Env**: `REFERRAL_COOKIE_SECRET` (new, 32+ characters).
**Test**
1. As a rep, build a link for Growth, open it in a private window, see
   "Your rep: Mike Smith, Saga" on `/signup`, complete a test-mode payment.
2. Check the row has team and rep, Stripe metadata has them, the client email
   names the rep, the rep and team admin got emails 3 and 4, Dioshift got its
   usual emails plus "Sold by".
3. Open rep A's link then rep B's link, sign up: rep B gets it.
4. Sign up without a link: House, no rep emails.
5. `stripe trigger invoice.paid` or advance a test clock one month: a
   `signup_payments` row appears once even if you resend the event.
6. Deactivate the rep, open their old link, sign up: team gets it with no rep,
   team admin gets email 13.
7. Send the contact form after clicking a link: the message has the rep, the
   rep got email 10.

### Stage 3: Clients in the portal and reassignment

**Included**
- SQL: `signup_notes` columns, `reassign_signup`.
- `/portal/clients`, `/portal/clients/{id}`, team notes, history,
  `/portal/messages`, client CSV.
- Reassignment for TAs (in team) and DAs (anywhere, House into a team), email 14.
- Admin note visibility checkbox; admin messages "Came through".
- Deactivating a member asks where their clients go (default "Team, no rep").
- Full scope tests for every portal read and action.

**SQL**: `supabase/2026-12-xx_teams_3_clients.sql`.
**Env**: none.
**Test**
1. Rep A sees only their clients. Pasting rep B's client URL gives a 404.
2. TA sees all team clients, reassigns one from rep A to rep B. History shows
   it. Rep B gets email 14. Rep A no longer sees it.
3. DA moves a House client into Saga and back to House. History shows both.
4. A DA internal note is not visible in the portal; a team note is.
5. No Stripe ids anywhere in portal pages or CSV.
6. `npm test` with the test Supabase project: all scope tests pass.

### Stage 4: Invites and rep-assisted signups

**Included**
- SQL: `client_invites`, `rep_signup_drafts`, then `streaming_signups.invite_id`
  and `draft_id` (they reference the two new tables, so they can't go in
  stage 2). Stage 2 adds every other `streaming_signups` column, including
  `terms_accepted_via`.
- `/i/{token}`, invite form and list, statuses, resend, cancel, email 11,
  `invite` rate limit, email-match fallback.
- `/portal/sell/new`, drafts, `/signup/review/{token}`, `/api/signup/review`,
  email 12.

**SQL**: `supabase/2026-12-xx_teams_4_invites.sql`.
**Env**: none.
**Test**
1. Send an invite to a second inbox. Open it on a phone: status becomes
   Clicked, the form is prefilled and shows the rep. Sign up and pay: Signed
   up, then Paid.
2. Open the invite on the phone, then sign up on a laptop with the same email
   and no link: still credited to the rep.
3. Forward the invite to a third inbox and sign up there: credited to the rep,
   the invite shows the different email.
4. Fill a draft as a rep, choose "on this device", accept as the client, pay:
   the row has `terms_accepted_via = rep_device` and the typed name is in
   history.
5. Fill another draft, email it, pay from the client inbox:
   `terms_accepted_via = client_email`.
6. Try `/signup/review/{token}` twice after acceptance: the second time goes to
   payment for the same signup or says it's done, never a second row.

### Stage 5: Commissions

**Included**
- SQL: `commission_entries`, `commission_payouts`, `record_commission_payout`,
  `void_commission_payout`.
- Rate UI for TAs (team default, per-rep override) and DAs (partner rate,
  payout mode).
- Commission writing in `recordPayment`; refund and dispute handlers.
- Backfill script `scripts/backfill-commissions.mjs` (dry run by default):
  writes `earned` entries for every `signup_payments` row since stage 2 that
  has none, using the rate history, then checks Stripe for refunds and
  disputes on those payments. Re-runnable (idempotency keys).
- `/portal/commissions`, the overview book numbers, `/admin/commissions`,
  payouts, adjustments, email 15, CSV.

**SQL**: `supabase/2026-12-xx_teams_5_commissions.sql`.
**Env**: none. **Stripe**: add `charge.refunded`, `charge.dispute.created`,
`charge.dispute.closed` to the webhook endpoint (test and live).
**Test**
1. Set Saga's default to 10% and rep B's override to 12%. Pay a test invoice
   for a rep A client (10%) and one for a rep B client (12%).
2. Change rep B to 15%, then resend the earlier event: no new entry, still 12%.
3. Partial refund in the Stripe dashboard: a negative entry for the right
   share appears once. Refund the rest: the remainder reverses.
4. Create a test dispute (Stripe test card for disputes): reversal. Win it:
   reinstated.
5. Record a payout as DA. Try to record the same entries again: refused. Void
   it: unpaid again.
6. Rep sees only their lines; TA sees by rep; DA sees all.
7. Run the backfill dry run, then for real, then again: the second real run
   writes nothing.

---

## 10. Risks and edge cases

| Case | What happens |
| --- | --- |
| **Rep leaves the company** | TA (or DA) deactivates them. They lose portal access on their next request. The deactivate screen asks where their clients go (another rep, or "Team, no rep"); this is a reassignment with reason `rep_deactivated`. Past commissions stay theirs and stay payable. Their link keeps working and credits the team (4.6). |
| **Client switches reps** | Reassignment. Future payments credit the new rep; past ones don't move. Logged in history. |
| **Two rep links clicked** | Last link wins, by design. The earlier rep can see in history that the client came in through another link only if they owned the client; otherwise nothing. Disagreements are settled by a TA (in team) or DA (across teams) reassigning, and only future payments follow. |
| **Rep link, then an invite from another rep (or the reverse)** | Same rule: the last link clicked wins. |
| **Team renamed** | Names are never stored on signups, emails already sent keep the old name, everything shown from now on uses the new one. Logged in team history. Slugs and links don't change. |
| **Team deactivated** | All members lose access. Links stop attributing (visitors become House). DA chooses where the team's clients go (House or another team) in the same step. Commissions already earned stay payable. Reactivation restores access; clients don't move back automatically. |
| **Invite forwarded** | Credited to the rep (they sourced it). The invite shows "Signed up with a different email". Only the token holder can use it; it expires after 60 days. |
| **Rep fills the form but the client never pays** | Before Terms acceptance: a draft only, no client row; shown under "Waiting on the client". After acceptance but no payment: a normal `pending_payment` row that turns "Abandoned" after an hour like today, and the rep can resend the review email which now leads to payment for the same row. Drafts older than 30 days drop off the follow-up list (kept for history). |
| **Client pays, then signs up again for a second business** | Each signup is its own client and its own attribution. |
| **Payment before checkout completes** | `recordPayment` finds the signup by `signup_id` in the subscription metadata, so ordering doesn't matter. |
| **Reassigned between payment and webhook processing** | The owner comes from `signup_assignments` at `paid_at`, so the right rep still gets it. |
| **Rate changed between payment and webhook retry** | The rate comes from history at `paid_at`. |
| **Refund after the commission was paid out** | Negative entry this month, deducted from the next payout. A balance that stays negative carries forward; it's visible to the DA. |
| **A House client "really" came from a rep** | DA moves them into the team. Commission only on payments from then on. If you want back pay, a DA adds a manual adjustment with a note. |
| **Shared Stripe account** | Refund and dispute events are matched by our own `signup_payments` rows, so the other app's charges are ignored. |
| **Rep sees a client's history entries written by Dioshift** | Actor shows as "Dioshift"; Stripe ids are hidden; internal notes never show. |
| **Someone tampers with `ds_ref`** | Signature fails, ignored, House. |
| **Cookie blocked or cleared** | House, unless the email matches an open invite. The rep or TA can ask a DA to reassign. |
| **Member's email changes** | DA only. Their sessions end (the email no longer matches the token). |
| **Same person needs to be both a Dioshift admin and a rep** | Not allowed in this design (one email, one account). They'd use a second email. |
| **Team admin removes the last team admin** | Refused. Only a DA can leave a team with none. |
| **Portal data leaks through a new page** | Lint rule, session-only scope helper, explicit columns, and the scope and guard tests. |

---

## 11. Open questions

1. **Commission payouts: does Dioshift pay the team (which pays its reps),
   or pay reps directly?** The design supports both (`payout_mode`,
   `commission_payouts.payer` and `payee_type`). It also raises a second
   question: if Dioshift pays the team, is the rate the team admin sets (what
   reps earn) the same thing as what Dioshift pays the team? Usually not: an
   agency gets, say, 20% from Dioshift and pays its reps 10%. The plan has an
   optional Dioshift-set `partner_rate_bps` for that. Which model do you want,
   and is the partner rate needed?
2. **Team credit with no rep**: when a client has no rep (inactive link,
   "Team, no rep"), the team default rate is earned by the team. Under "pay
   reps directly", who is paid for those: the team admins, or nobody?
3. **Do team admins earn an override on their reps' sales** (on top of their
   own sales)? Not in this plan unless you say so.
4. **Commission base**: the amount the client paid (after any Stripe
   discount), which is what this plan uses, or the list price?
5. **Terms acceptance in a meeting**: is the checkbox on the review page
   enough, or should the client also type their full name (recommended, it's
   in the plan as a field we can drop)?
6. **Legal**: do the Terms (`content/legal/terms.md`) need a line saying
   Dioshift is the provider and the team is an authorized reseller, and does
   the confirmation email need the same? Worth a quick check with whoever
   wrote the Terms.
7. **Client-facing team name**: shown on the signup form, the success page,
   the client confirmation, invite and review emails. Anywhere else (for
   example the Stripe Checkout description or receipt)? This plan keeps
   Stripe as plain Dioshift.
8. **"Let the client choose" destination**: `/signup` with no package
   preselected (this plan), or the home page or `/pricing` so they browse
   first? Could be a third choice in the link builder.
9. **Rep emails for every renewal**: monthly "Payment received" emails per
   client could get noisy for a rep with many clients. Keep them, or send a
   monthly summary instead?
10. **Invite opens**: "Opened" in this plan means the link was clicked. True
    email-open tracking needs Resend open tracking and a Resend webhook. Worth
    it?
11. **Where do a deactivated team's clients go by default**: House, or must
    the DA always choose?
12. **Can a team admin see each rep's commission rate and earnings**? This plan
    says yes. Can reps see the team default rate? This plan says they see
    only their own rate.
13. **Should reps be able to export their clients to CSV**? This plan says yes
    (no Stripe columns).
