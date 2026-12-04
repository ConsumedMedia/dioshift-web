# Teams and Reps: build plan

Status: revision 3. Stage 1 is built (section 9.1). Stages 2 to 5 are not.
Date: 2026-12-04 (revision 2: 2026-12-03)

A reseller layer so stations and agencies sell Dioshift through their own
sales reps. Three levels of access:

| Level | Lives in | Sees |
| --- | --- | --- |
| Dioshift admin | `/admin` (exists today) | Everything, every team |
| Team admin | `/portal` (new) | Every rep and client in their own team. Can also sell. |
| Rep | `/portal` (new) | Only their own clients and their own earnings |

**Commissions are display only.** The software calculates and shows
commissions. It never moves money and never tracks whether anything was paid.
Dioshift pays team admins directly, outside the software and outside Stripe,
using the monthly statement. Teams pay their reps however they like.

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
- Public site layout: `app/(site)/layout.tsx`
- Legal: `content/legal/terms.md`, `content/legal/privacy.md`, `lib/legal.ts`
- Schema: `supabase/streaming_signups.sql`, `supabase/2026-11-25_terms_and_past_due.sql`,
  `supabase/2026-11-27_admin.sql`
- Pricing: `lib/packages.ts`

---

## Contents

1. Data model
2. Permissions matrix and server-side scoping
3. Auth: shared /login and roles
4. Attribution: rep links, cookie, invites, the partner bar
5. Changes to signup, checkout, webhook and emails
6. New pages and routes
7. Commissions
8. Emails
9. Build stages, database tests and go-live
10. Risks and edge cases
11. Decisions and open questions

---

## 1. Data model

### 1.1 Rules every SQL file follows

**Naming and a pre-flight check.** The SaaS at app.dioshift.com shares this
Supabase project (Prisma). Prisma tables could already use names like `teams`
or `sales_reps`. Every new object here is prefixed or specific enough to avoid
that (`reseller_teams`, `reseller_members`, ...). Because migrations use
`create table if not exists`, a clash would be skipped silently, so each
stage's SQL file starts with a guard that stops if one of its new table names
already exists and wasn't made by us:

```sql
do $$
declare clash text;
begin
  select string_agg(table_name, ', ') into clash
  from information_schema.tables
  where table_schema = 'public'
    and table_name in (/* this stage's new tables */)
    and coalesce(obj_description(('public.' || table_name)::regclass), '') not like 'Dioshift web:%';
  if clash is not null then
    raise exception 'Stop: these tables already exist and were not made by dioshift-web: %', clash;
  end if;
end $$;
```

Every new table's comment starts with `Dioshift web:` so the guard passes on
a re-run.

**Security.** Same pattern as `supabase/2026-11-27_admin.sql`: row level
security on, no policies, `grant all ... to service_role`, then
`notify pgrst, 'reload schema'`. Postgres functions are `security invoker`,
`set search_path = ''`, with execute revoked from `public, anon, authenticated`
and granted to `service_role` only.

**Re-runnable.** Every file can run twice with no error and no change:

- `create table if not exists`, `create index if not exists`,
  `add column if not exists`.
- **Every `alter table ... add constraint` is directly preceded by
  `alter table ... drop constraint if exists` with the same name.** Audit of
  every constraint added to an existing table in this plan:
  `streaming_signups_rep_fk`, `streaming_signups_rep_needs_team`,
  `streaming_signups_attribution_source_check`, `streaming_signups_terms_via_check`,
  `contact_messages_rep_fk`, `signup_notes_visibility_check`. All six have the
  drop in front of them in section 1.3. Constraints declared inside a
  `create table if not exists` need nothing extra.
- Foreign keys added inline with `add column if not exists ... references`
  are skipped together with the column on a re-run.
- `drop trigger if exists` before every `create trigger`;
  `create or replace function` for every function.

**Units.** Money is integer cents. Shares are integer basis points (1% = 100
bps, range 0 to 10000). CPMs are integer cents per 1,000 impressions ($25 =
2500). Months are a `date` holding the first day of the month in New York
time (`ADMIN_TIME_ZONE` in `lib/admin/format.ts`).

**No test-data flags.** The database is wiped before go-live
(`scripts/launch-reset.mjs`, section 9.7), so no table has a `livemode` or
"is test" column. The webhook ignores events from the other Stripe mode
(section 5.4).

### 1.2 New tables

#### `reseller_teams`

```sql
create table if not exists public.reseller_teams (
  id uuid primary key default gen_random_uuid(),
  name text not null default 'Team'
    constraint reseller_teams_name_check check (char_length(btrim(name)) between 1 and 40),
  active boolean not null default true,
  -- Current values, for display. The dated history in reseller_rate_changes is
  -- what commissions use. Both are written only through set_commission_rate.
  -- Wholesale CPM: set by Dioshift admins only. Required, no default.
  wholesale_cpm_cents integer not null
    constraint reseller_teams_wholesale_cpm_check check (wholesale_cpm_cents > 0),
  -- Default rep share of the team commission: set by the team admin (or a
  -- Dioshift admin). Null until someone sets it: the create-team form doesn't
  -- ask for it, and the portal shows team admins a banner until it is set.
  default_rep_share_bps integer
    constraint reseller_teams_rep_share_check check (default_rep_share_bps between 0 and 10000),
  -- Who receives the team's monthly statement email (stage 5). Set only by
  -- Dioshift admins. Any email, not just a team admin's. Null = the team's
  -- active team admins.
  payment_contact_email text
    constraint reseller_teams_payment_contact_lowercase check (payment_contact_email = lower(payment_contact_email)),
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

The database can't check "wholesale is below retail" because retail is per
client. The code refuses to save a wholesale CPM that is greater than or
equal to the team's price book CPM (today `CPM` in `lib/packages.ts`, $25),
and the formula in section 7 floors the team commission at 0 for any client
whose stored retail CPM is lower.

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
  -- Optional override of the team's default rep share (current value, for display).
  rep_share_override_bps integer
    constraint reseller_members_rep_share_check check (rep_share_override_bps between 0 and 10000),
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

A team admin also sells: they have a slug, a rep link and clients, and earn a
rep share on their own sales exactly like a rep (team default or their own
override). In column names, `rep_id` means "the member who gets the credit",
team admin or rep.

#### `reseller_slug_history`

Old slugs keep working if a Dioshift admin corrects a slug.

```sql
create table if not exists public.reseller_slug_history (
  slug text primary key,
  member_id uuid not null references public.reseller_members (id) on delete restrict,
  retired_at timestamptz not null default now(),
  retired_by text not null
);
```

#### `reseller_rate_changes` (dated rate history)

Commissions use the rates in effect when the client paid, and webhook retries
can arrive hours late, so rates are looked up by the payment's `paid_at`, never
by "now". Two kinds:

| kind | Level | value means | Who sets it |
| --- | --- | --- | --- |
| `wholesale_cpm` | Team only (`member_id` null) | cents per 1,000 impressions | Dioshift admins |
| `rep_share` | Team default (`member_id` null) | bps of the team commission | Team admin or Dioshift admin |
| `rep_share` | Member override | bps, or null = override removed | Team admin or Dioshift admin |

```sql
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
```

`effective_at` can be now or a future date (for example "starting January 1"),
never in the past. `create_team` dates the first wholesale row at the team's
`created_at` (section 1.5). There is no team `rep_share` row until a team
admin or Dioshift admin first sets the default share.

#### `reseller_activity` (team-level history)

Like `signup_activity`, for things that happen to a team: created, renamed,
member invited, deactivated, rate changed.

```sql
create table if not exists public.reseller_activity (
  id uuid primary key default gen_random_uuid(),
  team_id uuid not null references public.reseller_teams (id) on delete cascade,
  member_id uuid references public.reseller_members (id) on delete set null, -- who it was about
  actor text not null,               -- an email, 'system' or 'stripe'
  action text not null,
  details jsonb,
  -- Rate changes that involve the wholesale CPM are hidden from reps (they
  -- never see team activity at all today, but the flag keeps it explicit).
  team_admin_only boolean not null default false,
  created_at timestamptz not null default now()
);
create index if not exists reseller_activity_team_idx on public.reseller_activity (team_id, created_at desc);
```

#### `signup_assignments` (who owned a client, and when)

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
create unique index if not exists signup_assignments_open_idx
  on public.signup_assignments (signup_id) where ended_at is null;
create index if not exists signup_assignments_lookup_idx
  on public.signup_assignments (signup_id, started_at desc);
```

No row for a client means House for that period.

#### `signup_payments` (one row per paid invoice, with an owner snapshot)

Every paid invoice on one of our subscriptions, first payment and every
renewal, with the team, rep and retail CPM as they were when it was paid.
House clients get rows too (Dioshift's own revenue numbers). Reassigning a
client later never changes these rows.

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
```

#### `commission_entries` (append-only ledger, display only)

Earned amounts and reversals as separate signed rows, so the numbers shown
stay right after refunds, disputes and reassignments. Nothing here says
whether anything was paid; the software doesn't know or track that.

```sql
create table if not exists public.commission_entries (
  id uuid primary key default gen_random_uuid(),
  payment_id uuid not null references public.signup_payments (id) on delete restrict,
  signup_id uuid not null references public.streaming_signups (id) on delete restrict,
  team_id uuid not null references public.reseller_teams (id) on delete restrict,
  -- 'team': the full team commission. 'rep': the rep's share of it.
  beneficiary text not null constraint commission_entries_beneficiary_check
    check (beneficiary in ('team', 'rep')),
  -- Set on 'rep' entries only. Team entries never carry a rep, so a query
  -- filtered by rep_id can't return one even if it forgets the beneficiary.
  rep_id uuid,
  kind text not null constraint commission_entries_kind_check
    check (kind in ('earned', 'refund_reversal', 'dispute_reversal', 'dispute_reinstated')),
  -- Inputs, recorded so every number can be explained later.
  base_cents integer not null,           -- the payment's base (amount paid excluding tax)
  retail_cpm_cents integer not null,
  wholesale_cpm_cents integer not null,  -- in effect at paid_at
  rep_share_bps integer,                 -- 'rep' entries only, in effect at paid_at
  amount_cents integer not null,         -- signed: reversals are negative
  period_month date not null,            -- month this entry counts in (section 7.3)
  idempotency_key text not null unique,
  created_at timestamptz not null default now(),
  constraint commission_entries_rep_fk foreign key (rep_id, team_id)
    references public.reseller_members (id, team_id),
  constraint commission_entries_shape check (
    (beneficiary = 'team' and rep_id is null and rep_share_bps is null)
    or (beneficiary = 'rep' and rep_id is not null and rep_share_bps between 0 and 10000)
  )
);
create index if not exists commission_entries_team_month_idx
  on public.commission_entries (team_id, period_month, beneficiary);
create index if not exists commission_entries_rep_month_idx
  on public.commission_entries (rep_id, period_month);
create index if not exists commission_entries_payment_idx on public.commission_entries (payment_id);
```

Team net (team commission minus rep amounts) is computed for display, never
stored. House payments write no entries.

#### `client_invites` ("Send client a link")

```sql
create table if not exists public.client_invites (
  id uuid primary key default gen_random_uuid(),
  team_id uuid not null references public.reseller_teams (id) on delete restrict,
  rep_id uuid not null,
  email text not null constraint client_invites_email_lowercase check (email = lower(email)),
  contact_name text,
  business_name text,
  suggested_package_id text,          -- validated against the team's price book in code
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

Status is computed, never stored, checked in this order: Canceled, Paid,
Signed up, Clicked, Expired, Sent. There is no "Opened": no email open
tracking, link clicks only.

#### `rep_signup_drafts` ("Sign up with client now")

The rep fills the form, but the signup row is only created once the client
accepts the Terms. This keeps `streaming_signups.terms_accepted_at not null`
true for every row and keeps unfinished drafts out of client lists.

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
  review_token_hash text unique,
  review_token_expires_at timestamptz,
  handoff text constraint rep_signup_drafts_handoff_check check (handoff in ('rep_device', 'client_email')),
  sent_at timestamptz,
  opened_at timestamptz,              -- review link clicked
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

#### `monthly_summary_sends` (one summary email per person per month)

```sql
create table if not exists public.monthly_summary_sends (
  id uuid primary key default gen_random_uuid(),
  member_id uuid not null references public.reseller_members (id) on delete cascade,
  period_month date not null,
  status text not null default 'sending'
    constraint monthly_summary_sends_status_check check (status in ('sending', 'sent', 'failed', 'skipped')),
  attempts integer not null default 1,
  error text,
  claimed_at timestamptz not null default now(),
  sent_at timestamptz,
  constraint monthly_summary_sends_once unique (member_id, period_month)
);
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
```

Added in stage 4, because they reference tables created in stage 4:

```sql
alter table public.streaming_signups add column if not exists invite_id uuid
  references public.client_invites (id) on delete set null;
alter table public.streaming_signups add column if not exists draft_id uuid
  references public.rep_signup_drafts (id) on delete set null;
```

`team_id` and `rep_id` are the current owner (what every list filters on).
`signup_assignments` is the history. `cpm_cents` (existing) is the client's
retail CPM and is what commissions use.

`contact_messages`:

```sql
alter table public.contact_messages add column if not exists team_id uuid
  references public.reseller_teams (id) on delete restrict;
alter table public.contact_messages add column if not exists rep_id uuid;
alter table public.contact_messages drop constraint if exists contact_messages_rep_fk;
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
-- 'team': also visible to the client's rep and the team admins.
alter table public.signup_notes add column if not exists visibility text not null default 'internal';
alter table public.signup_notes drop constraint if exists signup_notes_visibility_check;
alter table public.signup_notes add constraint signup_notes_visibility_check
  check (visibility in ('internal', 'team'));
alter table public.signup_notes add column if not exists author_member_id uuid
  references public.reseller_members (id) on delete set null;
```

`signup_activity`: no schema change. New `action` values (added to
`ACTIVITY_ACTIONS` in `lib/admin/activity.ts`): `client_reassigned`,
`signup_started_by_rep`, `terms_accepted`, `invite_signed_up`,
`payment_received` (renewals), `commission_reversed`. Commission amounts are
never put in activity details (history is visible to reps).

`admin_login_tokens`: no schema change. It becomes the sign-in token table
for everyone (section 3). Only its comment is updated.

### 1.4 Existing signups become House

No data changes are needed. Existing rows get `team_id = null`,
`rep_id = null` and `attribution_source = 'house'` from the defaults and have
no `signup_assignments` rows, which means House. Existing `signup_notes`
default to `'internal'`.

Since the database is wiped before go-live (section 9.7), this mostly matters
for development and testing, but the migrations stay correct either way.

### 1.5 Database functions (atomic writes)

supabase-js has no multi-statement transactions, so writes that must succeed
or fail together are Postgres functions called with `.rpc()`.

1. **Trigger `streaming_signups_open_assignment`** (after insert): if
   `new.team_id` is not null, insert the first `signup_assignments` row
   (`reason 'signup'`, `assigned_by 'system'`).

2. **`set_commission_rate(p_team_id, p_member_id, p_kind, p_value, p_effective_at, p_actor)`**:
   inserts the `reseller_rate_changes` row; if `p_effective_at <= now()`,
   also updates the current value (`reseller_teams.wholesale_cpm_cents`,
   `reseller_teams.default_rep_share_bps` or
   `reseller_members.rep_share_override_bps`); inserts a `reseller_activity`
   row (`team_admin_only = true`). `p_effective_at` null means now (the
   database clock, so a caller's clock can't make "now" land in the past).
   Refuses an `effective_at` before the start of the current transaction, which
   `create_team` never hits because it passes the team's `created_at`, which is
   that same instant. Who may set which kind is checked in the Server
   Action before the call (section 2). Future-dated changes are applied to the
   current-value columns by the next read that notices them (the display
   helpers always resolve from history, so the columns are a convenience).

3. **`create_team(p_name, p_wholesale_cpm_cents, p_admin_email, p_admin_name, p_admin_slug, p_actor)`**
   returns the team id. In one transaction: inserts the team (wholesale CPM is
   required, so a team can't exist without one), inserts the first team admin,
   and calls `set_commission_rate` once (`wholesale_cpm`) with `p_effective_at`
   = the team's `created_at`, so the wholesale history covers every moment the
   team has existed. The default rep share is not asked for at creation; it
   stays null (no `rep_share` row) until a team admin sets it.

4. **`reassign_signup(p_signup_id, p_team_id, p_rep_id, p_expect_team_id, p_expect_rep_id, p_actor, p_reason)`**
   returns boolean. Compare and set on `streaming_signups`
   (`is not distinct from` the expected values), closes the open assignment,
   opens a new one, inserts the `client_reassigned` activity row. Returns false
   if the client changed underneath.

5. **`deactivate_team(p_team_id, p_move_to_team_id, p_actor)`** returns the
   number of clients moved, or null if the team was already inactive. Marks
   the team and its active members inactive (the members get the team's
   `deactivated_at`) and reassigns every client of the team to
   `p_move_to_team_id` (null = House) with reason `team_deactivated`, in one
   transaction. **Built in stage 1** with the same signature. In stage 1 no
   client has a team yet, so it moves nothing and returns 0. The stage 2 SQL
   file must `create or replace` it so it also moves clients (stage 2 adds
   `streaming_signups.team_id`), and stage 3 adds the `reassign_signup` history
   rows.

6. **`reactivate_team(p_team_id, p_actor)`** returns boolean. Turns the team
   back on, and turns back on only the members whose `deactivated_at` equals
   the team's (the ones the team deactivation turned off). A rep deactivated
   separately before that stays off. Clients don't move back. Built in stage 1.

7. **`change_member_slug(p_member_id, p_new_slug, p_actor)`**: moves the old
   slug into `reseller_slug_history` and sets the new one in one transaction.
   Refuses a slug that is in use or retired by another member. Built in stage 1.

### 1.6 Future SaaS mapping

`reseller_teams.saas_organization_id` and `reseller_members.saas_user_id` are
nullable, unique text columns for Clerk ids. Roles map directly: `team_admin`
to Org Manager, `rep` to Sales Rep. Nothing here reads or writes SaaS tables.

---

## 2. Permissions matrix and server-side scoping

### 2.1 Matrix

DA = Dioshift admin, TA = team admin (own team only), Rep = rep (own clients only).
A TA selling is treated like a rep for their own sales.

| Action | DA | TA | Rep |
| --- | --- | --- | --- |
| **Teams** | | | |
| List all teams, open any team | Yes | No | No |
| Create a team (with wholesale CPM), invite its first TA | Yes | No | No |
| Rename team | Yes | Own team | No |
| Deactivate or reactivate a team | Yes | No | No |
| Set the team's payment contact email | Yes | No | No |
| **Members** | | | |
| See members | Any team | Own team | No (sees own team name) |
| Invite a rep | Any team | Own team | No |
| Invite another team admin | Any team | Own team | No |
| Edit a rep's name and phone | Any | Own team's reps | Self only |
| Edit a team admin's name and phone | Any | Self only | No |
| Change a member's email or slug | Yes | No | No |
| Promote a rep to team admin (confirmed DA only) | Yes | No | No |
| Demote a team admin to rep | Yes | No | No |
| Deactivate or reactivate a rep | Any | Own team's reps | No |
| Deactivate or reactivate a team admin | Yes | No | No |
| **Rates** | | | |
| Set or see the wholesale CPM | Set and see | See (own team) | Never |
| Set the team default rep share | Yes | Own team | No |
| Set a member's rep share override (reps and TAs) | Yes | Own team | No |
| See the default share and every member's share | All | Own team | No |
| See own effective rate ("20% of each payment") | n/a | Yes | Yes |
| **Clients** | | | |
| See clients | All | Team | Own |
| Contact info, targeting, commercial, billing status | Yes | Team | Own |
| Campaign status (read only in portal) | Edit | Read | Read |
| Stripe ids and dashboard links | Yes | No | No |
| Mark live, launch date, campaign status, cancellations | Yes | No | No |
| Add a note | Internal or team note | Team note, team clients | Team note, own clients |
| Read notes | All | Team notes on team clients | Team notes on own clients |
| Read history | All | Team clients | Own clients |
| Reassign between members of a team | Any team | Own team | No |
| Reassign across teams, House into a team, team back to House | Yes | No | No |
| Clients CSV | All columns | Team, no Stripe columns | No |
| **Selling** | | | |
| Rep link and QR code | Can view any | Own, and view team's | Own |
| Send client a link (invite) | No | As themselves | As themselves |
| See invites | All | Team | Own |
| Sign up with client now (draft) | No | As themselves | As themselves |
| **Messages** | | | |
| See contact messages | All | Attributed to team | Attributed to self |
| Mark read (portal read state) | n/a | Team messages | Own messages |
| **Money (display only)** | | | |
| Book (active clients, monthly plan value) | All, by team and rep | Team, by member | Own |
| Team commission, team net, team totals | All teams | Own team | Never |
| Rep earnings | All | Every member of own team | Own only |
| Monthly statement with breakdown by client and payment | All teams | Own team | Own earnings only |
| Commission CSV | Yes | Own team | No |
| **Admin only** | | | |
| `/admin/admins`, `/admin/messages` (all), overview | Yes | No | No |

Money never moves in the software, so there is no "mark paid", "record
payment" or "unpaid" action for anyone.

### 2.2 How scoping is enforced

1. **One session object, never ids from the browser.** `getPortalSession()`
   returns `{ memberId, teamId, role, email, displayName, teamName }`, loaded
   fresh on every request (section 3). Scope comes only from this object.

2. **One data module for the portal.** Every portal read and write goes
   through `lib/portal/data.ts` (reads) and `app/portal/_actions/*` (writes).
   Every function takes the session first and starts from a scoped query:

   ```ts
   // lib/portal/scope.ts
   export function scopeSignups<Q>(query: Q, s: PortalSession): Q {
     query = query.eq("team_id", s.teamId);
     return s.role === "rep" ? query.eq("rep_id", s.memberId) : query;
   }
   ```

   The same helper exists for messages, invites, drafts and payments. Detail
   reads put the id and the scope in the same query, so an out-of-scope id
   returns nothing and the page shows the normal 404 (never 403, so it doesn't
   confirm the id exists).

3. **Money has its own, stricter path.** Commission data for the portal comes
   from two separate functions with separate return types:

   - `getMyEarnings(session, month)` returns `MyEarningsView`: only
     `beneficiary = 'rep'` entries with `rep_id = session.memberId`, and for
     each payment only: date, client name, amount paid, my amount, and my
     effective rate. The view type has no wholesale CPM, team commission, team
     net, margin or share fields, so they can't be rendered by accident. Used
     by reps, and by TAs for their own earnings card.
   - `getTeamStatement(session, month)` calls `requireTeamAdmin` itself and
     returns the full team statement. Never imported by a page a rep can open.

   Rep pages never receive the rep's share percentage either: the share times
   the effective rate would reveal the team's margin. Reps see only the
   effective rate, computed on the server (section 7.4).

4. **Explicit columns.** Portal client reads select a fixed column list
   (`PORTAL_CLIENT_COLUMNS`) without `stripe_customer_id`,
   `stripe_subscription_id`, `stripe_checkout_session_id`, `terms_accepted_ip`,
   `terms_accepted_user_agent`, or anything added later. Team reads select a
   fixed list too, and the rep version of the team (just its name) is a
   separate type.

5. **Writes re-check scope inside the update.** Example: a TA reassigning loads
   the client with the team scope and checks the target member with
   `.eq("team_id", s.teamId).eq("active", true)`. Member actions on another
   member check `role = 'rep'` for TA callers (TAs can't deactivate, demote or
   edit another TA). The composite foreign keys (`(rep_id, team_id)`) make it
   impossible at the database level to put a client on a member of another
   team.

6. **Lint rule.** `eslint.config.mjs` gets `no-restricted-imports`: files under
   `app/portal/**` and `components/portal/**` may not import
   `@/lib/supabase-admin` or `@/lib/admin/data`.

7. **Admin stays as it is.** `/admin` keeps `requireAdmin()` everywhere. A
   portal session can never pass it (different cookie, secret and audience).

8. **Notes and history.** Portal note reads add `.eq("visibility", "team")`.
   Portal history hides Stripe ids and shows any Dioshift admin as "Dioshift".
   Team activity (rate changes) is never shown to reps.

9. **Emails follow the same rules.** Rep emails are built from
   `MyEarningsView`-style data only; the monthly summary for a rep is rendered
   from a rep-only view type (section 8).

### 2.3 Tests that prove it

The project has no test runner today. Stage 1 adds **Vitest** (dev
dependency, `npm test`).

**Unit tests** (no database):

- `can(session, action, target)` matrix test: one table-driven test per matrix
  row for all three roles, including "TA of team A acting on team B", "rep
  acting on another rep's client in the same team", and the fix D cases: a TA
  trying to deactivate, demote, promote or edit another TA is refused; a TA
  inviting another TA is allowed.
- Session tokens: a portal cookie fails admin verification and the reverse;
  wrong audience, expired, tampered, missing secret.
- Attribution cookie: sign, verify, tamper, 60 day expiry, last link wins.
- Slug generation: rules, reserved words, collisions.
- Commission math (section 7): the worked examples, rounding half up, wholesale
  >= retail gives 0, no rep gives no rep entry, partial refunds that add up
  exactly, dispute reversal and reinstatement, rate lookup by `paid_at` with a
  wholesale change and a share change on either side of the payment, override
  added and removed, future-dated change not applied early.
- Effective rate display: 50% share at $25 retail and $15 wholesale shows 20%.

**Database scope tests** (integration). There is no separate test database:
they run against the current production Supabase project, built to be
harmless (section 9.6 has the safety rules). `npm run test:db`, only with
`ALLOW_DB_TESTS=true` set in the shell for that run. `npm test` never runs
them.

Stage 1 covers sessions, team and member scoping, and the permission rules
that exist so far. Stage 3 extends the seed and the checks to clients and
everything below.

- Seed (full, by stage 3): two teams (A, B), each with two TAs and two reps, House clients,
  clients per member, messages, notes (internal and team), invites, drafts,
  payments and commission entries (team and rep). Team A's wholesale CPM is a
  distinctive value (1537 cents) so it can be searched for.
- Every exported function in `lib/portal/data.ts`, called as each seeded
  member: every row is in scope and counts match the seed exactly.
- Every portal Server Action, called as rep A1 with ids of rep A2, team B and
  House: fails, nothing changes in the database.
- Every member action called by TA A1 on TA A2 (deactivate, demote, edit):
  fails, nothing changes.
- **Rep money visibility:** for every function a rep can reach, assert
  `JSON.stringify(result)` contains no `beneficiary":"team"` row, no key named
  `wholesale_cpm_cents`, `wholesaleCpm`, `teamCommission`, `teamNet`,
  `margin`, `repShareBps` or `default_rep_share_bps`, and neither `1537` nor
  `15.37`. Same check on the rendered rep monthly summary email (HTML and text)
  and on the rep version of every notification email.
- Rep has no CSV: `/api/portal/clients/export` and
  `/api/portal/commissions/export` return 404 for a rep session.
- Deactivated member and deactivated team: `getPortalSession()` returns null on
  the next call.
- No portal client read returns any `stripe_` or `terms_accepted_ip` key.
- Guard: every `app/portal/**/page.tsx`, `app/portal/_actions/*.ts` and
  `app/api/portal/**/route.ts` calls `requirePortal` or `requireTeamAdmin`
  (source scan).

---

## 3. Auth: shared /login and roles

### 3.1 What stays the same

- Hashed one-time tokens (`lib/admin/login.ts`: 32 random bytes, SHA-256 in
  the database, 15 minute life, single use via a conditional update).
- GET shows a button; only the POST signs in.
- Always answer "sent", with the lookup and email in `after()`, rate limited
  per IP (`adminLogin` limiter in `lib/rate-limit.ts`).
- Access re-checked on every request.
- The admin cookie `ds_admin`, `ADMIN_SESSION_SECRET`, its issuer and audience,
  `requireAdmin()` and `isAllowedAdmin()` don't change. The only path to a
  `ds_admin` cookie is still `isAllowedAdmin(email) === true` at confirm time.

### 3.2 What changes

1. **One sign-in page: `/login`** (new `app/login/page.tsx` and
   `app/login/confirm/page.tsx`, same centered card as
   `app/admin/(auth)/layout.tsx`). `LoginForm` and `ConfirmForm` move to
   `components/auth/`.

2. **Account lookup.** New `lib/auth/accounts.ts`:

   ```ts
   type Account =
     | { kind: "admin"; email: string }
     | { kind: "member"; email: string; member: MemberRow; team: TeamRow };
   export async function resolveAccount(email: string): Promise<Account | null>
   ```

   Admin first (`isAllowedAdmin`), then an active member in an active team. If
   an email is somehow both, admin wins and the server logs a warning.

3. **Sending the link.** `sendSignInLinkIfAdmin` becomes
   `sendSignInLinkIfAccount` in `lib/auth/login.ts`, same token code, same
   `admin_login_tokens` table. The link goes to `/login/confirm?token=...`.
   The email says "Sign in to the Dioshift admin" or "Sign in to Saga on
   Dioshift".

4. **Confirming.** `consumeSignInToken` as today, then `resolveAccount` again:
   admin gets `startAdminSession` (unchanged), any portal cookie is cleared,
   go to `/admin`. Member gets `startPortalSession`, any admin cookie is
   cleared, `last_sign_in_at` set, go to `/portal`. Neither gets the same
   "link is invalid" screen as today.

5. **Portal session cookie.** `lib/admin/session-token.ts` is generalized to
   `lib/auth/session-token.ts` with a realm parameter. The admin realm keeps
   today's name, secret, issuer and audience exactly.

   | | Admin (unchanged) | Portal (new) |
   | --- | --- | --- |
   | Cookie | `ds_admin` | `ds_portal` |
   | Secret | `ADMIN_SESSION_SECRET` | `PORTAL_SESSION_SECRET` (new, 32+ chars) |
   | Issuer / audience | `dioshift-admin` | `dioshift-portal` |
   | Claims | `email` | `email`, `mid` (member id) |
   | Lifetime | 30 days | 30 days |
   | Flags | httpOnly, secure, sameSite lax, path / | same |

6. **Every request re-checks.** `getPortalSession()` (React `cache()` per
   request, `connection()` first, like `getAdminSession`): verify the cookie,
   load the member by `mid`, require `active`, the same email as the token,
   and an active team. `requirePortal()` redirects to `/login`.
   `requireTeamAdmin()` also requires `role = 'team_admin'`, otherwise
   `notFound()`. Role is read from the database each request, so a DA demoting
   a TA takes effect on their next click.

7. **proxy.ts.** Matcher adds `/portal/:path*`, `/api/portal/:path*`,
   `/login`, `/login/:path*`, `/r/:path*`, `/i/:path*`. The portal gets the
   same first-layer gate as `adminGate` (signature check, redirect to `/login`,
   401 for API) with the same `X-Robots-Tag` and `Referrer-Policy` headers. The
   admin gate redirects to `/login` instead of `/admin/login`.

8. **Old admin URLs keep working.** `/admin/login` redirects to `/login`.
   `/admin/auth/confirm?token=...` redirects to `/login/confirm?token=...`.

9. **Signing out.** One `signOut` action clears both cookies.

---

## 4. Attribution

### 4.1 Rep link format and slug rules

- Links:
  - `https://dioshift.com/r/{slug}`: "Let the client choose". Lands on the
    **homepage** with the partner bar (4.5).
  - `https://dioshift.com/r/{slug}/{package}` (for example `/r/mike-smith/150k`):
    lands on `/signup?package=150k` with the plan selected.
- Slug rules: lowercase letters, digits and single hyphens, 3 to 40
  characters, starts and ends with a letter or digit. Generated once from the
  display name (`Mike O'Brien` becomes `mike-obrien`, accents stripped). Taken
  slugs get `-2`, `-3`. Reserved: `admin`, `portal`, `login`, `signup`, `api`,
  `team`, `dioshift`, `house`, `test`.
- The slug never changes when the name changes. A DA can correct it; the old
  slug goes to `reseller_slug_history` and keeps working.
- Slugs are global, so a link never needs the team in it.

### 4.2 The link route

`app/r/[slug]/[[...package]]/route.ts` (GET Route Handler):

1. Look up the slug (current slugs, then `reseller_slug_history`).
2. Active member in an active team: attribution to that member. Inactive
   member in an active team: attribution to the member, flagged inactive
   (4.7). Team inactive or slug unknown: no cookie, redirect only (House).
3. Set the cookie (4.3), overwriting any earlier one.
4. Redirect (307): valid package for the team's price book to
   `/signup?package={id}`; no package or an unknown one to `/`.
5. Headers: `Cache-Control: private, no-store`, `X-Robots-Tag: noindex`.

### 4.3 The attribution cookie

| | |
| --- | --- |
| Name | `ds_ref` |
| Value | Signed JWT (HS256), secret `REFERRAL_COOKIE_SECRET` (new) |
| Claims | `mid` (member id), `src` (`link` or `invite`), `iid` (invite id, invites only), `iat` |
| Lifetime | 60 days (`maxAge` and JWT `exp`) |
| Flags | httpOnly, secure in production, sameSite lax, path / |
| Rule | Last link wins: every `/r/...` or `/i/...` visit overwrites it. Nothing else clears or changes it. |

Ids only, no names or emails. Names are resolved on the server when shown, so a
renamed rep or team shows the new name. A tampered or expired cookie is
ignored (House). New `lib/attribution.ts`: `readAttribution(cookieValue)`
returns `{ member, team, invite, inactive } | null` after checking the
database.

The privacy policy gets a line about this cookie (answer 2 in section 11, go-live step 2 in 9.7).

### 4.4 Invites carry attribution across devices

Invite emails link to `https://dioshift.com/i/{token}` (32 random bytes,
base64url, only the SHA-256 stored). `app/i/[token]/route.ts`:

1. Unknown, canceled or expired: redirect to `/`, no cookie.
2. Record the click (`first_clicked_at`, `last_clicked_at`, `click_count`).
3. Set `ds_ref` with `src: invite` and `iid`.
4. Redirect to `/signup?package={suggested}` if there is a suggested package,
   otherwise to `/` (partner bar shows). When the client reaches `/signup`,
   name, business and email are prefilled on the server from the invite (via
   the cookie), so the email never sits in a URL.

**Fallback with no cookie.** If a signup has no valid `ds_ref` but its email
matches an open invite, it is credited to that invite's rep.

### 4.5 The partner bar on the public site

A slim bar at the top of every public page (`app/(site)/layout.tsx`), above
the navbar, shown while `ds_ref` is valid:

- Active rep: **"You're working with Mike Smith, Saga"**
- Team still named "Team": **"You're working with Mike Smith"**
- Inactive rep: **"Your team: Saga"**

How it renders without slowing the site: `PartnerBar` is an async Server
Component inside `<Suspense fallback={null}>`, so the static shell of every
page stays prerendered. It reads `cookies()`; with no `ds_ref` cookie it
returns null without touching the database. With one, it verifies the
signature and resolves names through a `use cache` function keyed by member id
(`cacheLife` of a few minutes), so a burst of page views doesn't query the
database each time. Because it streams in, the bar can appear a moment after
the page and push the content down slightly. It is short (about 32px) and at
the very top, which keeps that small. Stage 2 checks layout shift on a phone;
if it is noticeable, the bar moves to a fixed position that doesn't push
content (for example above `StickyMobileCta` at the bottom).

The `/signup` form also shows **"Your rep: Mike Smith, Saga"** above step 1 and
in the order summary (same naming rules).

### 4.6 How attribution flows through

1. **`POST /api/signup`** reads `ds_ref` from the request, resolves it, and
   inserts `team_id`, `rep_id`, `attribution_source`, `attributed_member_id`,
   `invite_id`, `terms_accepted_via = 'client_self'`, and the Terms record
   (section 5.1). The insert trigger opens the first assignment. A used invite
   gets `signup_id` and `signed_up_at`.
2. **Stripe stays plain Dioshift.** Checkout's product name, description and
   receipts don't change. `createCheckoutSession` in `lib/checkout.ts` adds
   only `team_id` and `rep_id` (empty string for House) to `metadata` and
   `subscription_data.metadata`, for reading in the Stripe dashboard. The
   webhook never uses them for commissions; `signup_assignments` is the truth.
3. **Emails.** The client confirmation names the rep and adds the partner line
   (section 8). Dioshift's signup notification gets a "Sold by" row.
4. **Contact form.** `POST /api/contact` saves `team_id` and `rep_id` on
   `contact_messages`; the rep and TAs get an email copy.

### 4.7 Deactivated rep's link

- The link still works; the partner bar and signup form show "Your team: Saga".
- A signup through it goes to the team with no rep (`rep_id = null`,
  `attribution_source = 'inactive_rep_link'`, `attributed_member_id` = the old
  rep).
- Every active TA gets an email: "Someone signed up through Mike Smith's old
  link. Assign them to a rep."
- The team overview shows "Clients with no rep".

---

## 5. Changes to signup, checkout, webhook and emails

### 5.1 Signup (`app/api/signup/route.ts`)

- Read and resolve attribution (4.6). Price still comes only from
  `lib/packages.ts`, now through `getPriceBook(team)` (returns `PACKAGES` and
  `CPM` for `'standard'`), which also sets the row's `cpm_cents`.
- Insert the new columns. Terms record for self-serve signups:
  `terms_accepted_via = 'client_self'`, `terms_accepted_ip` from
  `clientIp(request)` (`lib/rate-limit.ts`), `terms_accepted_user_agent` from
  the request (trimmed to 500 characters), `terms_accepted_name` = the full
  name the client typed. **The self-serve `/signup` review step also requires
  a typed full name** (2 to 100 characters, next to the Terms checkbox),
  stored in the same `terms_accepted_name` column. `signupSchema` gets the
  field. Built in stage 2 with the other signup changes.
- Log `signup_created` with `{ team, rep, source }`.
- In `after()`, email the rep and TAs "signup started". Failures logged only.

### 5.2 Rep-assisted signup

- Server Actions in `app/portal/_actions/drafts.ts` save, update and cancel
  drafts, validated with `signupSchema` minus `termsAccepted`.
- **On the rep's device:** "Client is ready to review" creates a review token
  (32 random bytes, hashed, 7 days) and navigates to `/signup/review/{token}`.
- **By email:** "Email it to the client" sends the same link (email 11).
- `/signup/review/{token}` is public, uses no portal session, and shows a banner
  "This step is for {client name}. Please read and accept the Terms yourself.",
  the full summary, the partner line, the Terms checkbox and a required
  **"Type your full name"** field.
- `POST /api/signup/review` (`signup` rate limiter): consumes the token,
  re-validates the draft with `signupSchema` including `termsAccepted: true`,
  requires a typed name of 2 to 100 characters, inserts the `streaming_signups`
  row with `attribution_source 'rep_assisted'`, `terms_accepted_at = now()`,
  `terms_version = TERMS_VERSION`, `terms_accepted_via` (`rep_device` or
  `client_email`), `terms_accepted_name`, `terms_accepted_ip`,
  `terms_accepted_user_agent`, `draft_id`; logs `terms_accepted`; marks the
  draft `accepted`; then calls `createCheckoutSession` exactly like today.
  Cancel from Stripe returns to `/signup/resume?id=...` as today. Opening the
  review link again after acceptance goes to payment for the same row (or says
  it's done), never a second row.

### 5.3 Terms and confirmation wording

Add to `content/legal/terms.md` and to the client confirmation email:

> You may sign up through an authorized Dioshift partner. Your agreement is
> with Dioshift LLC. Partners can't change these Terms or promise results.

This changes the Terms, so `LEGAL_VERSION_DATE` in `lib/legal.ts` must be
bumped (it drives `TERMS_VERSION` and the effective date on both legal pages).
**Needs attorney review before it ships.** The privacy policy gets an update in
the same attorney review and the same bump: the IP address and user agent
stored with the Terms record, and the 60 day `ds_ref` partner cookie. The code
never edits `content/legal/*` on its own; the approved wording goes in as is.
It is on the go-live checklist (9.7).

### 5.4 Webhook (`app/api/stripe/webhook/route.ts`)

**The software only reads Stripe.** For teams and commissions it receives
events and reads invoice payment details. It never creates transfers, payouts,
Connect accounts or anything else that moves money. (The existing checkout and
admin cancellation calls are unchanged.)

Changes:

1. **Mode guard** (first thing after `constructEvent`): compare
   `event.livemode` with the mode of `STRIPE_SECRET_KEY` (`sk_live_` or
   `rk_live_` is live; `sk_test_` or `rk_test_` is test). On a mismatch, log a
   warning with the event id and type and return 200 without processing. This
   stops a test-mode event from touching live data and the reverse.

2. **Record every paid invoice.** New `recordPayment(invoice)` runs at the top
   of `onInvoicePaid`, before the existing early return for
   `billing_reason === "subscription_create"`:
   - Skip if not ours (`ourInvoice`) or `amount_paid === 0`.
   - Find the signup by `signup_id` from the subscription metadata (works even
     if `invoice.paid` arrives before `checkout.session.completed`), falling
     back to `stripe_subscription_id`.
   - `paid_at` from `invoice.status_transitions.paid_at`. Owner = the
     `signup_assignments` row covering `paid_at` (none = House).
   - `tax_cents` = the invoice's total tax (sum of `invoice.total_taxes[].amount`
     in this API version; confirm the field against the installed `stripe@23`
     types). `base_cents = amount_paid - tax_cents`. Today no tax is collected,
     so tax is 0.
   - `retail_cpm_cents` = the signup row's `cpm_cents`.
   - Payment intent and charge from the invoice's payments
     (`stripe.invoicePayments.list({ invoice })` or `expand: ["payments"]`;
     confirm which the installed types support). Invoices no longer carry
     `charge` or `payment_intent` directly.
   - Insert into `signup_payments` with
     `upsert(..., { onConflict: "stripe_invoice_id", ignoreDuplicates: true })`.
     Only if a row was inserted: write the commission entries (section 7) and
     log `payment_received` for renewals. A retry inserts and writes nothing.
   - Throws on database errors so Stripe retries.

3. **New events** (add to the Stripe endpoint in test and live, and to the
   comment in `.env.example`): `charge.refunded`, `charge.dispute.created`,
   `charge.dispute.closed`. These carry no `metadata.source`, so "is it ours?"
   is answered by finding a `signup_payments` row with that payment intent or
   charge id. None: acknowledge and ignore.
   - `charge.refunded`: set `refunded_cents = charge.amount_refunded`, write
     reversals (7.2).
   - `charge.dispute.created`: set `dispute_status`, reverse.
   - `charge.dispute.closed`: set `dispute_status`; if `won`, reinstate.

4. **Rep emails right away.** `onCheckoutPaid` (first payment),
   `onPaymentFailed`, `onInvoicePaid` (recovered from past due) and
   `onSubscriptionDeleted` also send the rep version (section 8) after the
   Dioshift emails, each in its own try/catch. A rep email failure never
   changes what Dioshift receives and never causes a retry. Normal renewals
   send no email; they go in the monthly summary.

5. **Invites.** `onCheckoutPaid` sets `client_invites.paid_at` when the signup
   has an `invite_id`.

### 5.5 Pricing, later per team

`getPriceBook(team | null)` in `lib/packages.ts` returns the same `PACKAGES`
and `CPM` for `'standard'`. Signup, review, the link builder, invites and the
wholesale CPM validation all call it with the team. Commissions never read
`lib/packages.ts`; they use each client's stored `cpm_cents`, so a later price
change or a per-team price book can't change past or present commissions.

---

## 6. New pages and routes

Layouts copy the admin: desktop sidebar at `md` and up, phone top bar plus
bottom tab bar with safe area padding. `components/admin/AdminNav.tsx` becomes
a shared `PanelNav` that takes its items and wordmark label. Admin UI pieces
in `components/admin/ui.tsx`, `StatusBadge`, `CopyButton` and
`CollapsiblePanel` are reused.

### 6.1 Public

| Route | What |
| --- | --- |
| `/login`, `/login/confirm` | Shared sign-in. Copy: "Sign in to Dioshift", "Enter your email and we'll send you a sign-in link." |
| `/r/{slug}`, `/r/{slug}/{package}` | Rep link (Route Handler). |
| `/i/{token}` | Invite link (Route Handler). |
| `/signup/review/{token}` | Client reviews a rep-filled signup, types their name, accepts the Terms. noindex. |
| Every public page (changed) | Partner bar (4.5). |
| `/signup` (changed) | "Your rep" line, invite prefill. |
| `/signup/success` (changed) | "Your rep, Mike Smith, will be in touch" when attributed. |

### 6.2 Portal (`/portal`)

Wordmark label shows the role: "Saga Admin" or "Saga Rep" ("Team Admin" or
"Team Rep" with the default name).

**Default share banner.** While the team has no default rep share
(`default_rep_share_bps` is null), every portal page shows team admins a
banner: "Set your reps' default share so their earnings show correctly." It
links to the default share form on `/portal/team`. Reps never see it. In
stage 1 that form sets the share effective now; stage 5 adds future dates and
per-member overrides.

| Route | Who | What |
| --- | --- | --- |
| `/portal` | All | Overview. Rep: active clients, monthly plan value, my earnings this month, my effective rate, things to follow up (drafts waiting on the client, invites not clicked, pending payments). TA adds: team commission this month, team net, a by-member table (book and earnings), "Clients with no rep". |
| `/portal/clients` | All | List with search, billing filter and sort (`lib/admin/clients-query.ts` reused). TA adds a Member filter (including "No rep") and a CSV button (no Stripe columns). Phone: cards. |
| `/portal/clients/{id}` | All | Contact, business, plan, targeting, commercial, billing badge, campaign status (read only), team notes, history. TA: Reassign panel. No Stripe links. |
| `/portal/sell` | All | Hub: My link, Send client a link, Sign up with client now. |
| `/portal/sell/link` | All | Pick a package or "Let the client choose (homepage)", see the link and QR code, Copy link, Share (Web Share API on phones, copy fallback), Download QR (SVG, PNG). TA can view any member's link. |
| `/portal/sell/invites` | All | Send form (email required; name, business, suggested package optional) and list with status: Sent, Clicked, Signed up, Paid, Expired. Resend, Cancel. TA sees the team's, filterable by member. |
| `/portal/sell/new` | All | The signup form (reused from `components/signup/`), with the Terms step replaced by "Hand to client". Autosaves as a draft. |
| `/portal/sell/drafts/{id}` | All | Draft status. "Client is ready to review on this device", "Email it to the client", Edit, Cancel. |
| `/portal/messages` | All | Messages attributed to me (TA: team), read and unread. |
| `/portal/commissions` | All | Rep: my earnings by month (earned, reversed, net) and each payment (date, client, amount paid, my amount, effective rate). No CSV. TA: the team's monthly statement (same layout as the admin statement, own team only) with CSV, plus their own earnings. |
| `/portal/team` | TA | Members (name, role, link, active clients, share), Invite rep, Invite team admin, team name, wholesale CPM (read only), default rep share. |
| `/portal/team/{memberId}` | TA | For reps: edit name and phone, share override, deactivate (with "move their clients to"). For other TAs: view only, plus share override. Their clients. |
| `/portal/account` | All | Own name and phone, email (read only), sign out. |

Phone tab bar: Overview, Clients, Sell, Messages, More (Commissions, Team,
Account).

### 6.3 Admin changes

| Route | What |
| --- | --- |
| `/admin/teams` (new) | All teams: name, active, members, active clients, monthly plan value, team commission this month. "New team". |
| `/admin/teams/new` (new) | Team name (default "Team"), wholesale CPM (required, must be below the retail CPM), first TA's name and email. No default rep share: the team admin sets it (6.2 banner). Calls `create_team`, emails the TA. |
| `/admin/teams/{id}` (new) | Everything a TA sees, plus: payment contact email (DA only, any email, optional), change wholesale CPM (now or from a future date, with its history), promote, demote, deactivate or reactivate any member, change a member's email or slug, deactivate or reactivate the team (with "Move this team's clients to": House by default, or another team), team history. |
| `/admin/commissions` (new) | Monthly statement. Pick a month. One section per team: who to pay (the payment contact email if set, otherwise the team's active TAs), team commission earned, reversals, net. Expand to see every payment (date, client, amount paid, base, retail CPM, wholesale CPM, team commission, rep, rep share, rep amount, team net) and every reversal (date, client, reason, amounts). House revenue total at the bottom for reference. CSV export of the whole statement or one team. No paid or unpaid status. |
| `/admin/clients` (changed) | "Team" (any team or House) and "Rep" filters, a "Sold by" column, both in `parseClientsQuery` so CSV export matches. |
| `/admin/clients/{id}` (changed) | "Sold by" panel: team, rep, how they came in, ownership history, Terms record (via, typed name, IP, time, version), Reassign (any team and member, or House). Note form gets a "Visible to the team" checkbox, off by default. |
| `/admin/messages` (changed) | "Came through" line and a Team filter. |
| `/admin` overview (changed) | "By team" card: active clients, monthly plan value, team commission this month, per team and House. |
| Nav | Adds Teams and Commissions. Phone tab bar: Overview, Clients, Messages, Teams, More (Commissions, Admins). |

### 6.4 Reassignment rules

- TA: any active member of their team, or "No rep". Client must be in their
  team.
- DA: any active member of any active team, "Team, no rep", or "House".
- Always through `reassign_signup`. The new member gets an email. Past payments
  and commission entries don't move.
- History line: "Moved from Mike Smith (Saga) to Ana Ruiz (Saga) by jane@saga.com".

### 6.5 Cron route

`app/api/cron/monthly-summary/route.ts` (GET), called by Vercel Cron
(section 8.2). Requires `Authorization: Bearer ${CRON_SECRET}` (the header
Vercel Cron sends), otherwise 401. `vercel.json` (new) declares the schedule.

### 6.6 Dependencies

- `qrcode` (npm) for server-side SVG and PNG QR codes. The only new runtime
  dependency.
- `vitest` (dev).

---

## 7. Commissions (display only)

### 7.1 Calculation, per paid invoice of a team client

Inputs, all as of the invoice's `paid_at`:

- `base` = amount paid excluding tax (`signup_payments.base_cents`)
- `retail` = the client's stored `cpm_cents` (`signup_payments.retail_cpm_cents`)
- `wholesale` = the team's wholesale CPM in effect at `paid_at`
- `share` = the rep share in effect at `paid_at` for the client's member at
  that moment: their override if one is in effect, otherwise the team default

```
round(x / y) means round half up in integer math: floor((2x + y) / (2y))

team_commission = wholesale >= retail ? 0
                : round(base * (retail - wholesale) / retail)
rep_amount      = no rep ? (no entry)
                : round(team_commission * share / 10000)
team_net        = team_commission - rep_amount      (display only, not stored)
```

**Worked example** (put in the code comments and tests):

| | |
| --- | --- |
| Amount paid | $3,750.00 (no tax) |
| Retail CPM | $25.00 |
| Wholesale CPM | $15.00 |
| Team commission | $3,750 x ($25 - $15) / $25 = **$1,500.00** |
| Rep at 50% (team default) | **$750.00**, team net $750.00 |
| Senior rep at 55% (override) | **$825.00**, team net $675.00 |
| No rep on the client | no rep entry, team net $1,500.00 |

Entries written (each with its own idempotency key):

| beneficiary | When | Key |
| --- | --- | --- |
| `team` | Every paid invoice of a team client (even if 0) | `earned:team:{invoice_id}` |
| `rep` | Only when the client has a member at `paid_at` | `earned:rep:{invoice_id}` |

Both entries record `base_cents`, `retail_cpm_cents`, `wholesale_cpm_cents`
and (rep) `rep_share_bps`, so any number on a statement can be explained.
House clients write nothing. Failed payments never create a `signup_payments`
row, so they never earn.

**Rate lookup** (`lib/commissions/rates.ts`): for each kind, the latest
`reseller_rate_changes` row with `effective_at <= paid_at`:

1. Wholesale: team level, `kind = 'wholesale_cpm'`. Always found, because
   `create_team` dates the first row at the team's creation.
2. Share: the member's latest `rep_share` row; if it exists and its value is
   not null, use it. Otherwise the team's latest `rep_share`. That one is not
   always found: a team has no default share until its team admin sets one
   (answer 4). What a rep entry uses when no share is in effect at `paid_at`
   is open question 1 in section 11.2; decide it before stage 5.

### 7.2 Reversals

Reversals are new negative entries in the month they happen (7.3). They go to
the same team and member as the original entries, even if the client has moved
since, and use the original entries' amounts, never today's rates.

- **Refund** (`charge.refunded`, full or partial). For each of the payment's
  earned entries (team, and rep if any):
  `target = round(earned_amount * amount_refunded / amount_paid)`. Write
  `-(target - already reversed by refunds)` with key
  `refund:{beneficiary}:{charge_id}:{amount_refunded}`. A retry has the same
  key and is skipped; a second partial refund has a new key and adds only the
  difference. A full refund always lands exactly on the earned amount.
- **Dispute opened** (`charge.dispute.created`): reverse what is still standing
  on each entry, key `dispute:{beneficiary}:{dispute_id}`.
- **Dispute won** (`charge.dispute.closed`, `won`): reinstate exactly what the
  dispute reversed, key `dispute_won:{beneficiary}:{dispute_id}`.
- **Dispute lost:** nothing more.

Team and rep entries are reversed in the same proportion, so the team net
after a reversal is also proportionally right.

### 7.3 Which month an entry counts in

- Earned: the month of `paid_at` (New York).
- Reversal or reinstatement: the month the Stripe event was processed. A month
  shown last month never changes afterward, so a statement Dioshift already
  paid from stays the same; the reversal shows on the next statement as a
  negative line.

### 7.4 What each role sees

| | Rep | Team admin | Dioshift admin |
| --- | --- | --- | --- |
| Own earnings per payment and per month | Yes | Yes | Yes |
| Effective rate ("20% of each payment") | Own | Own and every member's | All |
| Share percentage (50%, 55%) | Never | Default and every member | All |
| Wholesale CPM | Never | Own team | All, editable |
| Team commission, team net, margin | Never | Own team | All |
| Other members' earnings | Never | Own team | All |

**Effective rate** for a rep = `share x (retail - wholesale) / retail`,
computed on the server from the rates in effect now and the team's price book
CPM, rendered as a percentage with at most one decimal ("20% of each
payment"). Only that number reaches the page. If the wholesale CPM or the
share changes (including a future-dated change once it takes effect), the
displayed effective rate follows, and new payments earn at the new rate. Past
entries keep what they earned. Per-payment lines show the actual amount
earned.

Reps can't see their share because share and effective rate together reveal
the team margin, and from it the wholesale CPM.

### 7.5 Reports

- **Rep** (`/portal/commissions`): per month earned, reversed and net; each
  payment and reversal on their clients; no CSV.
- **TA** (`/portal/commissions`): the team's monthly statement, the same as the
  admin one for their team, with CSV. Totals by member and "Team, no rep".
- **DA** (`/admin/commissions`): the monthly statement for every team
  (section 6.3), with CSV. Outside the software, Dioshift pays each team the
  month's full team commission less that month's reversals. Rep amounts are
  part of that figure: the team pays its reps from it.
- Book (not commission): active clients and the sum of `monthly_price_cents`,
  from `streaming_signups` (`status = 'active'`; past due shown separately).

---

## 8. Emails

All use `lib/emails/layout.ts`, escape every user value, and never block the
action that sends them (failures are logged). "TAs" means every active TA on
the team except the person who did the action. Dioshift admins keep getting
everything they get today. No email shows a rep the wholesale CPM, team
commission, team net, margin, share percentage or another member's numbers.

### 8.1 Event emails (sent right away)

| # | Email | Trigger | To | Summary |
| --- | --- | --- | --- | --- |
| 1 | Sign-in link (portal) | `/login` request by a member | Member | "Sign in to Saga on Dioshift", button, expires in 15 minutes. |
| 2 | You've been added | DA creates a team, or a TA or DA invites a member | New member | "Jane Doe added you to Saga on Dioshift as a Saga Rep. Sign in at dioshift.com/login." |
| 3 | Client started signup (confirmed: stays immediate) | Signup row created through the member | Rep, cc TAs | "Acme Plumbing started signing up for Growth. They haven't paid yet." |
| 4 | First payment | `checkout.session.completed` | Rep, cc TAs | "Acme Plumbing is signed up and paid: Growth, $3,750 a month." |
| 5 | Payment failed | First failure (`active` to `past_due`) | Rep, cc TAs | "Acme Plumbing's payment didn't go through. Their campaign is paused. You may want to reach out." |
| 6 | Payment recovered | `past_due` to `active` | Rep, cc TAs | "Acme Plumbing paid. Their campaign is back on." |
| 7 | Cancellation scheduled | DA schedules one | Rep, cc TAs | "Acme Plumbing is scheduled to cancel on January 5." |
| 8 | Client canceled | `customer.subscription.deleted` | Rep, cc TAs | "Acme Plumbing's plan has ended." |
| 9 | New message | Contact form from an attributed visitor | Rep, cc TAs | The message, reply-to the visitor. |
| 10 | Client invite | Rep sends a link | Client | "Mike Smith from Saga sent you a link to Dioshift Streaming TV." Button to `/i/{token}`. Reply-to the rep. |
| 11 | Review and pay | Rep chooses "Email it to the client" | Client | "Mike Smith filled out your signup. Please review it, accept the Terms and pay." Button to `/signup/review/{token}`. Reply-to the rep. |
| 12 | Signup through an inactive rep's link | Signup with `inactive_rep_link` | TAs | "Someone signed up through Mike Smith's old link. Assign them to a rep." |
| 13 | Client assigned to you | Reassignment | New member, cc TAs | "Acme Plumbing is now your client." |
| 14 | Team deactivated (team) | DA deactivates a team | The team's TAs | "Your Saga account on Dioshift is turned off. Contact Dioshift with questions." |
| 15 | Team deactivated (Dioshift) | DA deactivates a team | `SIGNUP_NOTIFY_EMAILS` | "Saga was deactivated by jane@dioshift.com. 14 clients moved to House." |

Emails 1, 2, 14 and 15 are built in stage 1.
| 16 | Client confirmation (changed) | Existing, first payment | Client | Adds "Your rep: Mike Smith, Saga, mike@saga.com, (614) 555-0142" and the partner line (5.3). Reply-to becomes the rep and Dioshift. |
| 17 | Admin signup notification (changed) | Existing | Dioshift | Adds "Sold by". |
| 18 | Admin payment and cancel notices (changed) | Existing | Dioshift | Add "Sold by". |
| 19 | Contact email to Dioshift (changed) | Existing | Dioshift | Adds "Came through". |

Event emails to reps carry no money beyond the client's plan price. Rep emails
link to `/portal`, never to Stripe.

Invite sending is rate limited per member (new `invite` limiter, 30 per hour).

### 8.2 Monthly summary (one per person per month)

Replaces per-renewal emails.

- **Schedule: 9 AM New York on the 2nd** (confirmed), for the previous month.
  Vercel Cron only knows UTC, so `vercel.json` lists two schedules, `0 13 2 * *`
  and `0 14 2 * *`, and the route does nothing unless the hour in New York is
  9 (13:00 UTC in daylight time, 14:00 UTC in standard time). The 2nd, not the
  1st, leaves a day for late webhook retries on invoices paid on the last day
  of the month. A manual run from `/admin/commissions` skips the hour check.
- **Recipients:** every active member with something to report for the month
  (a client, a payment or an entry). Others are recorded as `skipped`. The
  team's monthly statement email goes to the team's `payment_contact_email`
  when set (otherwise its active TAs).
- **Dioshift admins get one combined summary** of all teams (each team's book,
  team commission, reversals and net, plus House), sent once to every
  Dioshift admin (the owner and active `admin_users`). They do not get copies
  of the team or rep emails. Claimed the same way, so `monthly_summary_sends`
  in stage 5 gets a nullable `member_id`, an `admin_email` column, a check
  that exactly one of them is set, and a unique `(admin_email, period_month)`.
- **Rep version** (built from a rep-only view type): book (active clients,
  monthly plan value), renewals that month (client, amount paid), my earnings
  (earned, reversed, net), effective rate. Link to `/portal/commissions`.
- **TA version:** their own seller section as above, plus the team: book,
  team commission, reversals, team net, and a table by member (book, earnings).
  Link to `/portal/commissions`.
- **Idempotent per month:** for each recipient, claim the row first:
  `insert into monthly_summary_sends (member_id, period_month)` with
  `on conflict do nothing`. Only the caller that inserted (or a retry of a row
  in `failed` with `attempts < 3`, claimed with a conditional update) sends,
  then sets `sent` or `failed`. Running the cron twice, or Vercel retrying it,
  sends nobody a second copy. A row stuck in `sending` for over an hour is
  treated as failed on the next run.
- **Manual re-run:** a DA can call the route for a given month from
  `/admin/commissions` ("Send summaries for November"); it only sends to people
  who haven't had one.

---

## 9. Build stages, database tests and go-live

Five stages. Each is safe to deploy alone: run its SQL first in the Supabase
SQL Editor (production; there is no separate test project), then deploy the
code, then run the database scope tests (9.6). Nothing a client sees changes
until stage 2.

### 9.1 Stage 1: Teams, members and shared sign-in

**Included**
- SQL: `reseller_teams` (with `payment_contact_email`, and a nullable
  `default_rep_share_bps`), `reseller_members`, `reseller_slug_history`,
  `reseller_rate_changes`, `reseller_activity`, `set_commission_rate`,
  `create_team`, `deactivate_team`, `reactivate_team`, `change_member_slug`.
- `lib/auth/*`, `/login`, `/login/confirm`, old admin sign-in URLs redirect,
  `proxy.ts`. The `/r/...` and `/i/...` matcher entries come with their routes
  in stages 2 and 4.
- Portal shell: layout, nav, `/portal` (empty states), `/portal/account`,
  `/portal/team` and `/portal/team/{id}` (invite reps and TAs, edit and
  deactivate reps, rename team, default share effective now), and the default
  share banner (6.2).
- Admin: `/admin/teams`, `/admin/teams/new` (wholesale CPM required, no
  default share), `/admin/teams/{id}` (members, invite, promote, demote,
  deactivate any member, change a member's email or slug, default share
  effective now, payment contact email, wholesale CPM history read only,
  deactivate or reactivate the team with "Move this team's clients to", House
  by default, team history). Nav items.
- Emails 1, 2, 14 and 15.
- `addAdmin` refuses an email that is an active member.
- Vitest, unit tests, the guard test, lint rule, and the database scope test
  harness (9.6) covering sessions, team and member scoping, and the
  permission rules that exist so far.

**SQL**: `supabase/2026-12-04_teams_1_accounts.sql`.
**Env**: `PORTAL_SESSION_SECRET`.
**Test**
1. `npm test`, `npm run lint`, `npm run build`.
2. Run the SQL, deploy, then run the database scope tests (9.6).
3. Sign in as a DA at `/login`, land on `/admin`. `/admin/login` redirects.
4. Create a team with a wholesale CPM of $25: refused. With $15: created, and
   `reseller_rate_changes` has one `wholesale_cpm` row dated at the team's
   `created_at` and no `rep_share` row. Try to create one with no wholesale
   CPM: refused.
5. Sign in as the TA (a second inbox), land on `/portal`, see "Team Admin" and
   the default share banner. Rename to "Saga", see "Saga Admin". Set the
   default share to 50%: the banner goes away.
6. As the TA, invite a rep and another TA. Deactivate the rep: their next page
   load goes to `/login`. Try to deactivate or demote the other TA: no button,
   and the action refuses if called directly.
7. As the DA, demote and deactivate the second TA: works. Set a payment
   contact email.
8. Add an admin's email as a member, and a member's email as an admin: both
   refused.
9. As the DA, deactivate the team (House is the default): the TA's next page
   load goes to `/login`, the TAs get email 14, `SIGNUP_NOTIFY_EMAILS` gets
   email 15. Reactivate: the TA can sign in again; the rep deactivated in step
   6 stays off.

### 9.2 Stage 2: Rep links, attribution and payment records

**Included**
- SQL: `streaming_signups` columns (except `invite_id`, `draft_id`) and the
  assignment trigger, `signup_assignments`, `contact_messages` columns,
  `signup_payments`.
- `/r/...`, `ds_ref`, `lib/attribution.ts`, partner bar, signup "Your rep"
  line, signup route stamping and Terms record (IP, user agent, typed full
  name on the self-serve review step), Stripe metadata, success page line.
- `create or replace function deactivate_team` so it also moves the team's
  clients (same signature as stage 1, see 1.5).
- Contact form attribution, email 9.
- `/portal/sell`, `/portal/sell/link` with QR, copy, share.
- Webhook: mode guard, `recordPayment` for every paid invoice (from here on
  every payment is recorded, so stage 5 can compute commissions on them), rep
  emails 3 to 8 and 12, changed emails 16 to 19.
- Terms and privacy wording (5.3) and the `LEGAL_VERSION_DATE` bump, once the
  attorney has approved it. If approval isn't back yet, everything else in
  this stage can ship and the wording follows in a small separate deploy.
- Admin: Team and Rep filters, "Sold by" column and panel (read only).

**SQL**: `supabase/2026-12-xx_teams_2_attribution.sql`.
**Env**: `REFERRAL_COOKIE_SECRET`.
**Test**
1. As a rep, build a Growth link, open it in a private window: lands on
   `/signup` with Growth selected and "Your rep: Mike Smith, Saga". Build a "let
   the client choose" link: lands on the homepage with "You're working with
   Mike Smith, Saga", and the bar stays on every public page.
2. Complete a test payment. The row has team, rep, IP and user agent; Stripe
   metadata has the ids and the Checkout page shows nothing about the team;
   the client email names the rep and has the partner line; emails 3 and 4
   went to the rep and TA; Dioshift got its usual emails plus "Sold by".
3. Rep A's link, then rep B's link: rep B gets it.
4. No link: House, no partner bar, no rep emails.
5. Advance a Stripe test clock one month: one `signup_payments` row with
   `base_cents` and `retail_cpm_cents`; resend the event: still one row, no
   email to the rep.
6. With the test key configured, send a live-mode event to the local endpoint
   (or a fixture with `livemode: true`): logged and ignored, 200.
7. Deactivate the rep, open their old link: "Your team: Saga"; sign up: team
   gets it with no rep, TA gets email 12.
8. Contact form after a link: the message has the rep, the rep got email 9.

### 9.3 Stage 3: Clients in the portal and reassignment

**Included**
- SQL: `signup_notes` columns, `reassign_signup`, and `create or replace`
  of `deactivate_team` so moved clients get `signup_assignments` history rows.
- `/portal/clients`, `/portal/clients/{id}`, team notes, history,
  `/portal/messages`, client CSV for TAs only.
- Reassignment for TAs (in team) and DAs (anywhere, House into a team), email 13.
- Team deactivation itself (with the "Move clients to" choice, emails 14 and
  15) shipped in stage 1.
- Deactivating a rep asks where their clients go (default "Team, no rep").
- Admin note visibility checkbox; admin messages "Came through".
- Database scope tests extended to clients: the seed adds House and team
  clients with "ZZ TEST" business names and `@example.test` emails, messages,
  notes, and every portal client read and action is checked.

**SQL**: `supabase/2026-12-xx_teams_3_clients.sql`.
**Env**: none.
**Test**
1. Rep A sees only their clients. Rep B's client URL gives a 404. No CSV button
   for reps, and the export URL is a 404 for them.
2. TA reassigns a client from rep A to rep B. History shows it, rep B gets
   email 13, rep A no longer sees it. TA downloads the CSV: team only, no
   Stripe columns, no IP.
3. DA moves a House client into Saga and back.
4. DA deactivates Saga leaving the default: all its clients are House, TAs got
   email 14, Dioshift got email 15. Reactivate: access returns, clients stay
   House.
5. An internal note is hidden in the portal; a team note shows.
6. `npm run test:db` (with `ALLOW_DB_TESTS=true`, 9.6): all scope tests pass,
   and `npm run test:db:cleanup` (dry run) afterwards finds nothing left.

### 9.4 Stage 4: Invites and rep-assisted signups

**Included**
- SQL: `client_invites`, `rep_signup_drafts`, then `streaming_signups.invite_id`
  and `draft_id`.
- `/i/{token}`, invite form and list, statuses (clicks only), resend, cancel,
  email 10, `invite` rate limit, email-match fallback.
- `/portal/sell/new`, drafts, `/signup/review/{token}` with the typed name,
  `/api/signup/review`, email 11.

**SQL**: `supabase/2026-12-xx_teams_4_invites.sql`.
**Env**: none.
**Test**
1. Send an invite with no package to a second inbox, open it on a phone: status
   Clicked, lands on the homepage with the bar; go to sign up: prefilled. Pay:
   Signed up, then Paid.
2. Open the invite on the phone, sign up on a laptop with the same email and no
   link: still credited to the rep.
3. Forward the invite and sign up from the other inbox: credited to the rep;
   the invite shows the different email.
4. Fill a draft, "on this device", type the client's name, accept, pay:
   `terms_accepted_via = rep_device`, `terms_accepted_name`, IP and user agent
   saved, history has `terms_accepted`. Try to accept without a name: refused.
5. Another draft by email: `terms_accepted_via = client_email`.
6. Open the review link again after acceptance: no second row.

### 9.5 Stage 5: Commissions, statements and summaries

**Included**
- SQL: `commission_entries`, `monthly_summary_sends`.
- Commission writing in `recordPayment`; refund and dispute handlers; the new
  webhook events.
- Rate screens: DA wholesale CPM (now or future-dated) with history; TA
  default share and overrides.
- Backfill script `scripts/backfill-commissions.mjs` (dry run by default):
  writes entries for every `signup_payments` row since stage 2 that has none,
  using the rate history, then checks Stripe for refunds and disputes on those
  payments. Re-runnable (idempotency keys). Needed only if stage 5 ships after
  real payments exist; harmless otherwise.
- `/portal/commissions`, overview earnings numbers, `/admin/commissions`
  statement with CSV, monthly summary cron and `vercel.json`.
- `scripts/launch-reset.mjs` (9.7).

**SQL**: `supabase/2026-12-xx_teams_5_commissions.sql`.
**Env**: `CRON_SECRET` (new, set in Vercel; Vercel sends it automatically to
cron routes).
**Stripe**: add `charge.refunded`, `charge.dispute.created`,
`charge.dispute.closed` to the webhook endpoint (test and live).
**Test**
1. Saga: wholesale $15, default share 50%, rep B override 55%. Pay $3,750 for a
   rep A client: team entry $1,500, rep entry $750. For rep B: $1,500 and $825.
   For a "Team, no rep" client: team entry only.
2. As rep A: earnings show $750 and "20% of each payment". Search the page
   source for "15", "1,500", "50%" around the money: none. As the TA: wholesale
   CPM, team commission, team net, everyone's share and earnings.
3. Change rep B to 60%, then resend the earlier event: no new entries, still
   55%. Pay a new invoice: 60%.
4. Schedule wholesale $17 from the 1st of next month; a payment before then
   uses $15.
5. Partial refund of $1,000: team and rep entries reverse proportionally,
   once, in the current month. Refund the rest: the totals net to exactly 0.
6. Test dispute: both reversed. Win it: both reinstated.
7. `/admin/commissions` for the month: each team's lines, reversals, CSV opens
   in a spreadsheet and adds up. TA sees the same for their team only.
8. Trigger the cron route twice for last month: one summary each. The rep's
   email has no team numbers.
9. Run the backfill dry run, then for real, then again: the second real run
   writes nothing.

### 9.6 Database scope tests (against production)

There is no separate test database. The database scope tests run against the
current production Supabase project (`SUPABASE_URL` and `SUPABASE_SECRET_KEY`
from `.env.local`), and are built to be harmless there. Before go-live
`scripts/launch-reset.mjs` (9.7) wipes the client tables anyway; the test
harness cleans up after itself regardless.

**Running them**
- `npm test` runs unit tests only and never touches a database.
- `npm run test:db` runs `tests/db/**`. It refuses to start unless
  `ALLOW_DB_TESTS=true` is set in the shell for that one run. Never put it in
  `.env.local` or Vercel; the harness ignores it if it comes from a file.
  PowerShell:
  `$env:ALLOW_DB_TESTS="true"; npm run test:db; Remove-Item Env:ALLOW_DB_TESTS`
- Before each stage's tests, that stage's SQL must already be run.

**Safety rules the harness follows**
1. Every row it creates is clearly fake: team names start with `zz-test-`,
   emails start with `zz-test-` and end in `@example.test`, business names
   (stage 3) start with `ZZ TEST`. The harness records the id of every row it
   creates, including the rows the code under test creates inside its teams.
2. Before seeding, it checks that none of the slugs and emails it is about to
   use already exist, and stops if any do.
3. Teardown deletes only the recorded ids, child tables first, inside a
   `finally` block so it runs even when tests fail. Before deleting it re-checks
   each recorded team and member against the fake-name and email patterns, and
   skips (and reports) anything that doesn't match. Never truncate, never
   delete by pattern alone.
4. It only touches dioshift-web tables, never a SaaS (Prisma) table, and never
   `admin_users`. Tests that need an admin use an `@example.test` stand-in for
   `ADMIN_BOOTSTRAP_EMAIL` inside the test process only.
5. It never sends email (the Resend key is removed from the test process and
   tests call the code below the Server Actions, which is where emails are
   sent) and never calls Stripe.

**Leftovers from a crashed run:** `npm run test:db:cleanup` lists rows that
match **both** the fake-name pattern and the `@example.test` email (a team
qualifies only if its name starts with `zz-test-` and every member's email
matches), and their child rows. Dry run by default. With
`ALLOW_DB_TESTS=true` in the shell, `npm run test:db:cleanup -- --execute`
deletes exactly what the dry run listed.

### 9.7 Go-live

The database is wiped before go-live, so there is no test-data flag anywhere.
`scripts/launch-reset.mjs` does the wipe.

**What it does**
- Run with `node --env-file=.env.local scripts/launch-reset.mjs` (uses
  `SUPABASE_URL` and `SUPABASE_SECRET_KEY`).
- **Dry run by default:** prints the Supabase project it is connected to and,
  for each table, how many rows it would delete. Deletes nothing.
- `--execute` runs it for real, but first prints the same summary and asks you
  to type `delete everything on {project ref}`. Anything else stops it.
- Deletes, in this order (only tables that exist, so it works at any stage):
  `commission_entries`, `monthly_summary_sends`, `signup_payments`,
  `signup_assignments`, `signup_activity`, `signup_notes`,
  `streaming_signups`, `client_invites`, `rep_signup_drafts`,
  `contact_messages`. That is all clients and everything tied to them.
- Teams and members are **kept** by default. `--delete-teams` also deletes
  `reseller_activity`, `reseller_rate_changes`, `reseller_slug_history`,
  `reseller_members`, `reseller_teams`.
- **Never touches** `admin_users`, the `ADMIN_BOOTSTRAP_EMAIL` owner,
  `admin_login_tokens`, any Prisma (SaaS) table, or anything not on its
  hard-coded list. It has no "all tables" mode. (There is no site settings
  table today; if one is added it is not on the list.)
- Doesn't touch Stripe. Test-mode Stripe data stays in test mode; live mode is
  separate.
- Safe to run again if interrupted.

**Go-live steps**
1. All five stages deployed, SQL run in production, each stage's database
   scope tests passed.
2. Attorney review of the reseller line ("You may sign up through an
   authorized Dioshift partner...") in `content/legal/terms.md` section 1 and
   in the client confirmation email (`PARTNER_LINE` in
   `lib/emails/signup.ts`). Stage 2 put the plan's wording in as is and bumped
   `LEGAL_VERSION_DATE` to 2026-12-04; if the attorney changes it, update both
   places and bump the date again. Attorney-approved Terms and privacy wording
   live, `LEGAL_VERSION_DATE` bumped. The privacy policy update covers the IP address and user agent
   stored with the Terms record and the 60 day `ds_ref` partner cookie (same
   attorney review as the Terms partner line).
3. `npm run test:db:cleanup` (dry run): nothing left from test runs. If
   anything is listed, run it with `--execute` first.
4. `node --env-file=.env.local scripts/launch-reset.mjs` (dry run). Check the
   project ref and counts. This runs before go-live anyway, so anything a test
   left behind in the client tables goes with it.
5. Run it with `--execute` (add `--delete-teams` if the teams were only for
   testing), type the phrase.
6. Switch `STRIPE_SECRET_KEY` to the live key and `STRIPE_WEBHOOK_SECRET` to
   the live endpoint's secret in Vercel. The live endpoint lists all nine
   events (the six in `.env.example` plus the three refund and dispute events).
7. Check the mode guard: the deploy log shows no "mode mismatch" warnings after
   a live test payment, and a test-mode event sent to production is ignored.
8. Create the real teams (wholesale CPM; their TAs set the default share) and invite their
   TAs.
9. Make one real low-value purchase through a rep link, confirm the row, the
   emails and the commission entries, then refund it and confirm the
   reversals.

---

## 10. Risks and edge cases

| Case | What happens |
| --- | --- |
| **Rep leaves the company** | TA (or DA) deactivates them; they lose access on their next request. The deactivate screen asks where their clients go (another member, or "Team, no rep"). Their past entries stay on the statements. Their link keeps working and credits the team (4.7). |
| **Team admin leaves** | Only a DA can deactivate or demote a TA. If the TA is the team's last one, the DA should add or promote another first; the screen warns. |
| **Client switches reps** | Reassignment. Future payments use the new member and their share; past entries don't move. |
| **Client reassigned to a rep with a different share** | Payments before the move earned at the old member's share; payments after earn at the new member's share. Refunds of an old payment reverse the old member's entry. |
| **Two rep links clicked** | Last link wins. Disputes are settled by reassigning; only future payments follow. |
| **Rep link, then an invite from another rep (or the reverse)** | Same rule: last link clicked wins. |
| **Wholesale CPM renegotiated mid-month** | A DA saves the new CPM effective now or from a date. Payments before that moment use the old CPM, after it the new one, so one month's statement can show both; each line shows the CPM it used. To change cleanly at a month boundary, schedule it for the 1st. Reps see only their effective rate change. |
| **Wholesale CPM at or above retail** | Refused on save. A client with an older, lower stored retail CPM earns 0 team commission (floored, never negative). |
| **Retail price changes later, or per-team pricing** | Each client's stored `cpm_cents` (copied to each payment) is what counts, so existing clients keep earning on their own price. |
| **Plan changed directly in Stripe** | All packages share one CPM today, so an upgrade or downgrade doesn't change the CPM. If CPMs ever differ by package, a plan change made in Stripe would need to update `cpm_cents` too (note for later). |
| **Partial refunds** | Proportional reversal of both entries, once per refund event, adding up exactly to the earned amounts at a full refund. |
| **Share changed between payment and webhook retry** | Rates are looked up at `paid_at`, so the retry uses the share that was in effect when the client paid. |
| **Reassigned between payment and webhook processing** | Owner is looked up at `paid_at`. |
| **Refund after Dioshift already paid the team for that month** | The past month doesn't change; the reversal appears as a negative line on the current month's statement. Dioshift deducts it outside the software. |
| **Team renamed** | Names are never stored on clients or payments. Emails already sent keep the old name; everything shown from now on uses the new one. Links don't change. |
| **Team deactivated** | Members lose access. Links stop attributing (visitors are House). Clients move to House by default, or another team the DA picks, in the same step. Dioshift admins and the TAs are emailed. Past entries stay on past statements. |
| **Invite forwarded** | Credited to the rep. The invite shows "Signed up with a different email". Expires after 60 days. |
| **Rep fills the form but the client never pays** | Before Terms acceptance: a draft only, no client row; shown under "Waiting on the client". After acceptance but no payment: a normal `pending_payment` row that turns "Abandoned" after an hour like today; the rep can resend the review email, which now leads to payment for the same row. Drafts older than 30 days drop off the follow-up list. |
| **Rep types the client's name themselves on the review page** | The software can't prevent it. The page says the step is for the client, the record shows `rep_device`, the IP and the user agent, which makes it visible if questioned. The partner line in the Terms makes clear partners can't act for Dioshift. |
| **Payment before checkout completes** | `recordPayment` finds the signup by metadata `signup_id`. |
| **Shared Stripe account** | Refund and dispute events are matched by our own `signup_payments` rows; other charges are ignored. |
| **Test and live events** | Mode guard ignores events whose `livemode` doesn't match the key. |
| **Rep works out the wholesale CPM** | They see only their effective rate and their own amounts. Without their share percentage they can't separate margin from share. They could ask their TA; that's the team's call. |
| **Monthly summary runs twice or Vercel retries** | `monthly_summary_sends` claim row: nobody gets two. |
| **Cron doesn't run** | Nothing is lost: a DA can trigger the month from `/admin/commissions`, and it only sends to people who haven't had one. |
| **Partner bar makes public pages slower** | No cookie: no database call. With one: cached name lookup inside Suspense; the static shell is unchanged. |
| **Someone tampers with `ds_ref`** | Signature fails, ignored, House. |
| **Cookie blocked or cleared** | House, unless the email matches an open invite. A DA can reassign. |
| **Launch reset run against the wrong project** | Dry run first, project ref printed, typed phrase includes the project ref, fixed table list. |
| **Member's email changes** | DA only. Their session ends on the next request. |
| **Same person needs to be a Dioshift admin and a rep** | Not allowed (one email, one account). |
| **Portal data leaks through a new page** | Lint rule, session-only scope helpers, separate rep money view type, explicit columns, scope and guard tests. |

---

## 11. Decisions and open questions

### 11.1 Answered (2026-12-04)

1. **Typed name for self-serve signups:** required on the `/signup` review
   step too, stored in `terms_accepted_name`. Built in stage 2 (5.1).
2. **Privacy policy:** updated for the IP address, user agent and the 60 day
   partner cookie, in the same attorney review as the Terms. On the go-live
   checklist (9.7). The code doesn't edit the legal files.
3. **Payment contact:** `reseller_teams.payment_contact_email` (nullable), set
   only by Dioshift admins, any email. It receives the team's monthly
   statement email in stage 5 (8.2). Built in stage 1.
4. **Default rep share at creation:** not asked for. Until a team admin sets
   it, the portal shows team admins a banner (6.2). `default_rep_share_bps` is
   nullable and `create_team` writes no `rep_share` row (1.2, 1.5).
5. **Promoting reps:** Dioshift admins only. Confirmed.
6. **Monthly summary:** 9 AM New York on the 2nd. Dioshift admins get one
   combined summary of all teams, not copies of each email (8.2).
7. **"Client started signup" email (#3):** stays immediate.

### 11.2 Open

1. **Rep share not set when a payment comes in.** Because a team starts with
   no default share (answer 4), a rep's client could pay before the team admin
   sets one. Ledger entries are never rewritten, so the choice matters.
   Options: (a) write the rep entry at 0% and show "share not set" on the
   statement; (b) write no rep entry for that payment (all of it counts as team
   net); (c) hold the payment's entries until the share is set, then write them
   with the share in effect at that point. Decide before stage 5. Until then
   the banner keeps it unlikely.
