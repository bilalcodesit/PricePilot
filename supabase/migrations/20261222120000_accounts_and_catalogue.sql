-- PricePilot: accounts, saved products and the live price catalogue.
--
-- Paste this whole file into the Supabase SQL Editor and run it once. It runs
-- as one step: if anything fails, nothing is changed.
--
-- Two layers protect the data, and both must allow a request:
--   1. Grants: which tables and columns each kind of visitor may touch.
--   2. Row Level Security: which rows. A signed-in person only gets their own.
-- Some Supabase projects grant everything on new tables automatically and some
-- grant nothing, so every table below starts from "revoke all".
--
--   anon          = signed-out visitor using the public key
--   authenticated = signed-in shopper
--   service_role  = PricePilot's own server jobs (skips Row Level Security)

grant usage on schema public to anon, authenticated, service_role;

-- ── Profiles ────────────────────────────────────────────────────────────────

create table public.profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  subscription_status text not null default 'free',
  created_at timestamptz not null default now()
);

alter table public.profiles enable row level security;
revoke all on public.profiles from public, anon, authenticated;
grant select on public.profiles to authenticated;
grant all on public.profiles to service_role;

-- Read only: otherwise people could upgrade themselves to a paid plan.
create policy "Read own profile" on public.profiles
  for select to authenticated using (id = (select auth.uid()));

-- Security definer, because the sign-up service can't write to this table.
create function public.create_profile_for_new_user() returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  insert into public.profiles (id) values (new.id) on conflict (id) do nothing;
  return new;
end;
$$;

revoke all on function public.create_profile_for_new_user() from public, anon, authenticated;

create trigger pricepilot_create_profile
  after insert on auth.users
  for each row execute function public.create_profile_for_new_user();

-- Anyone who signed up before this file was run.
insert into public.profiles (id) select id from auth.users on conflict (id) do nothing;

-- ── Watchlist and price alerts ──────────────────────────────────────────────

create table public.watchlist_items (
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  -- No link to public.products: this can also be a sample product, or a real
  -- one the shopper saved from a page that isn't in the catalogue.
  product_id text not null check (product_id ~ '^[a-z0-9][a-z0-9-]{0,99}$'),
  added_at timestamptz not null default now(),
  target_price integer check (target_price between 1 and 5000000),
  alert_active boolean not null default false,
  last_notified_at timestamptz,
  last_notified_price integer check (last_notified_price > 0),
  detected jsonb check (jsonb_typeof(detected) = 'object' and octet_length(detected::text) <= 4096),
  primary key (user_id, product_id),
  constraint alert_needs_target check (not alert_active or target_price is not null)
);

create index watchlist_items_active_alerts on public.watchlist_items (product_id) where alert_active;

alter table public.watchlist_items enable row level security;
revoke all on public.watchlist_items from public, anon, authenticated;
grant select, delete on public.watchlist_items to authenticated;
-- An upsert sets every column it is given, so the key columns need update too.
-- The policy below still refuses any user_id except the caller's own.
grant insert (user_id, product_id, added_at, target_price, alert_active, detected),
      update (user_id, product_id, added_at, target_price, alert_active, detected)
  on public.watchlist_items to authenticated;
grant all on public.watchlist_items to service_role;

create policy "Own watchlist" on public.watchlist_items
  for all to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));

-- Checked after inserting, so re-saving a product when the list is full still
-- works. The lock stops two devices saving at once from both slipping past.
create function public.enforce_watchlist_limit() returns trigger
language plpgsql set search_path = ''
as $$
declare
  owner_id uuid;
begin
  for owner_id in select distinct user_id from new_rows order by user_id loop
    perform pg_advisory_xact_lock(hashtextextended('watchlist:' || owner_id::text, 0));
    if (select count(*) from public.watchlist_items where user_id = owner_id) > 100 then
      raise exception 'watchlist_limit: up to 100 products can be saved' using errcode = 'check_violation';
    end if;
  end loop;
  return null;
end;
$$;

revoke all on function public.enforce_watchlist_limit() from public, anon, authenticated;

create trigger enforce_watchlist_limit
  after insert on public.watchlist_items
  referencing new table as new_rows
  for each statement execute function public.enforce_watchlist_limit();

-- A new target is a new alert, so forget what was sent for the old one.
create function public.reset_notified_on_new_target() returns trigger
language plpgsql set search_path = ''
as $$
begin
  new.last_notified_at := null;
  new.last_notified_price := null;
  return new;
end;
$$;

revoke all on function public.reset_notified_on_new_target() from public, anon, authenticated;

create trigger reset_notified_on_new_target
  before update on public.watchlist_items
  for each row when (old.target_price is distinct from new.target_price)
  execute function public.reset_notified_on_new_target();

-- ── Comparison history ──────────────────────────────────────────────────────

create table public.comparison_history (
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  product_id text not null check (product_id ~ '^[a-z0-9][a-z0-9-]{0,99}$'),
  viewed_at timestamptz not null default now(),
  primary key (user_id, product_id)
);

alter table public.comparison_history enable row level security;
revoke all on public.comparison_history from public, anon, authenticated;
grant select, insert, update, delete on public.comparison_history to authenticated;
grant all on public.comparison_history to service_role;

create policy "Own comparison history" on public.comparison_history
  for all to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));

-- Keep each person's newest 50.
create function public.trim_comparison_history() returns trigger
language plpgsql set search_path = ''
as $$
begin
  delete from public.comparison_history h
  using (
    select user_id, product_id,
           row_number() over (partition by user_id order by viewed_at desc, product_id) as position
    from public.comparison_history
    where user_id in (select user_id from new_rows)
  ) ranked
  where ranked.position > 50 and h.user_id = ranked.user_id and h.product_id = ranked.product_id;
  return null;
end;
$$;

revoke all on function public.trim_comparison_history() from public, anon, authenticated;

create trigger trim_comparison_history
  after insert on public.comparison_history
  referencing new table as new_rows
  for each statement execute function public.trim_comparison_history();

-- ── Notification preferences ────────────────────────────────────────────────

create table public.notification_preferences (
  user_id uuid primary key default auth.uid() references auth.users (id) on delete cascade,
  browser boolean not null default true,
  email boolean not null default false
);

alter table public.notification_preferences enable row level security;
revoke all on public.notification_preferences from public, anon, authenticated;
grant select, insert, update, delete on public.notification_preferences to authenticated;
grant all on public.notification_preferences to service_role;

create policy "Own notification preferences" on public.notification_preferences
  for all to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));

-- ── Deleting an account ─────────────────────────────────────────────────────

-- Security definer, because shoppers can't touch auth.users themselves. It
-- takes no arguments, so it can only ever delete the person calling it.
create function public.delete_my_account() returns void
language plpgsql security definer set search_path = ''
as $$
begin
  if auth.uid() is null then
    raise exception 'not_signed_in' using errcode = 'insufficient_privilege';
  end if;
  delete from auth.users where id = auth.uid();
end;
$$;

revoke all on function public.delete_my_account() from public, anon, authenticated, service_role;
grant execute on function public.delete_my_account() to authenticated;

-- ── Live catalogue ──────────────────────────────────────────────────────────
-- Same shapes as packages/shared/src/types.ts. Everyone can read, only server
-- jobs can write, and only 'live' prices are accepted: sample prices and prices
-- seen on a shopper's page never belong here.

create table public.products (
  id text primary key check (id ~ '^[a-z0-9][a-z0-9-]{0,99}$'),
  name text not null check (name <> ''),
  brand text not null check (brand <> ''),
  model_number text,
  category text not null check (category in ('headphones', 'monitors', 'pc_components')),
  image_url text check (image_url like 'https://%'),
  created_at timestamptz not null default now()
);

-- A retailer's own product code isn't here: it only means something at that
-- retailer, so it lives on the listing.
create table public.product_identifiers (
  product_id text not null references public.products (id) on delete cascade,
  kind text not null check (kind in ('gtin', 'mpn', 'asin')),
  value text not null check (value <> ''),
  primary key (product_id, kind, value),
  constraint gtin_format check (kind <> 'gtin' or value ~ '^([0-9]{8}|[0-9]{12,14})$')
);

-- A barcode or Amazon code belongs to exactly one product. Two brands can share
-- a part number, so those may repeat.
create unique index product_identifiers_unique_code on public.product_identifiers (kind, value)
  where kind in ('gtin', 'asin');
create index product_identifiers_mpn on public.product_identifiers (value) where kind = 'mpn';

-- Listings and observations have no "on delete cascade": recorded price history
-- can't be collected again, so it must never vanish as a side effect.
create table public.retailer_listings (
  id text primary key check (id <> ''),
  product_id text not null references public.products (id),
  retailer text not null check (retailer in ('amazon_uk', 'currys', 'argos', 'scan', 'overclockers')),
  retailer_sku text,
  url text not null check (url like 'https://%'),
  price integer not null check (price > 0),
  -- Null means unknown, not free.
  delivery_cost integer check (delivery_cost >= 0),
  currency text not null default 'GBP' check (currency = 'GBP'),
  availability text not null default 'unknown'
    check (availability in ('in_stock', 'limited_stock', 'out_of_stock', 'preorder', 'unknown')),
  source text not null default 'live' check (source = 'live'),
  last_verified_at timestamptz not null,
  unique (retailer, url)
);

create index retailer_listings_product on public.retailer_listings (product_id);

create table public.price_observations (
  id uuid primary key default gen_random_uuid(),
  listing_id text not null references public.retailer_listings (id),
  price integer not null check (price > 0),
  currency text not null default 'GBP' check (currency = 'GBP'),
  availability text not null default 'unknown'
    check (availability in ('in_stock', 'limited_stock', 'out_of_stock', 'preorder', 'unknown')),
  source text not null default 'live' check (source = 'live'),
  observed_at timestamptz not null default now()
);

create index price_observations_history on public.price_observations (listing_id, observed_at desc);

alter table public.products enable row level security;
alter table public.product_identifiers enable row level security;
alter table public.retailer_listings enable row level security;
alter table public.price_observations enable row level security;

revoke all on public.products, public.product_identifiers, public.retailer_listings, public.price_observations
  from public, anon, authenticated;
grant select on public.products, public.product_identifiers, public.retailer_listings, public.price_observations
  to anon, authenticated;
grant all on public.products, public.product_identifiers, public.retailer_listings, public.price_observations
  to service_role;

create policy "Anyone can read" on public.products for select to anon, authenticated using (true);
create policy "Anyone can read" on public.product_identifiers for select to anon, authenticated using (true);
create policy "Anyone can read" on public.retailer_listings for select to anon, authenticated using (true);
create policy "Anyone can read" on public.price_observations for select to anon, authenticated using (true);
