-- Match Center: rules for opening the site to people the owner does not know.
-- Idempotent. Apply after docs/supabase.sql (re-running that file would bring the old shared rules back, so run
-- this one again after it).
--
--  1. Match data (goals, cards, substitutions, shirt numbers, manual referee/venue/coach) is one row per user and
--     match: nobody reads or changes what another user sees.
--  2. A user can pick at most 4 NEW favourite matches per week (Monday to Sunday, Europe/Bucharest); every
--     favourite can start a premium build on the owner's subscription. Putting back a match already counted is free.
--  3. The corrections shared by everybody (mc_entities.overrides) can be written only by the accounts in mc_admins.
--     Rows are added to mc_admins by hand (no id is kept in this public file):
--       insert into public.mc_admins (user_id) values ('<id from Authentication -> Users>');

-- ---------------------------------------------------------------------------------------------------------------
-- 1. match data, per user. `updated_by` is now the owner of the row (the name is kept so that pages already open or
--    cached keep working: row level security limits their queries to their own rows).
do $$
begin
  if (select count(*) from pg_index i join pg_attribute a on a.attrelid = i.indrelid and a.attnum = any(i.indkey)
      where i.indrelid = 'public.mc_match_state'::regclass and i.indisprimary) = 1 then
    alter table public.mc_match_state drop constraint mc_match_state_pkey;
    alter table public.mc_match_state alter column updated_by set not null;
    alter table public.mc_match_state add constraint mc_match_state_pkey primary key (match_slug, updated_by);
    -- everyone who has an e-mail account keeps seeing what they saw until now
    insert into public.mc_match_state (match_slug, state, updated_by, updated_by_name, updated_at)
    select s.match_slug, s.state, u.id, s.updated_by_name, s.updated_at
    from public.mc_match_state s cross join auth.users u
    where u.email is not null and not coalesce(u.is_anonymous, false)
    on conflict do nothing;
  end if;
end $$;

alter table public.mc_match_state drop constraint if exists mc_match_state_size;
alter table public.mc_match_state add constraint mc_match_state_size check (pg_column_size(state) < 800000);

drop policy if exists "authenticated users read shared match state" on public.mc_match_state;
drop policy if exists "authenticated users write shared match state" on public.mc_match_state;
drop policy if exists "authenticated users update shared match state" on public.mc_match_state;
drop policy if exists "own match state: read" on public.mc_match_state;
create policy "own match state: read" on public.mc_match_state for select to authenticated using (auth.uid() = updated_by);
drop policy if exists "own match state: insert" on public.mc_match_state;
create policy "own match state: insert" on public.mc_match_state for insert to authenticated with check (auth.uid() = updated_by);
drop policy if exists "own match state: update" on public.mc_match_state;
create policy "own match state: update" on public.mc_match_state for update to authenticated using (auth.uid() = updated_by) with check (auth.uid() = updated_by);

drop policy if exists "authenticated users read change log" on public.mc_match_changes;
drop policy if exists "own change log: read" on public.mc_match_changes;
create policy "own change log: read" on public.mc_match_changes for select to authenticated using (auth.uid() = user_id);

-- ---------------------------------------------------------------------------------------------------------------
-- 2. four new favourites per week
create table if not exists public.mc_favourite_log (
  user_id    uuid not null references auth.users(id) on delete cascade,
  match_slug text not null,
  week       date not null,                       -- the Monday of the week the match was first picked
  at         timestamptz not null default now(),
  primary key (user_id, match_slug)
);
alter table public.mc_favourite_log enable row level security;   -- written only by the trigger below
drop policy if exists "own favourite log: read" on public.mc_favourite_log;
create policy "own favourite log: read" on public.mc_favourite_log for select to authenticated using (auth.uid() = user_id);

insert into public.mc_favourite_log (user_id, match_slug, week, at)
select user_id, match_slug, date_trunc('week', created_at at time zone 'Europe/Bucharest')::date, created_at
from public.mc_favourites
on conflict do nothing;

create or replace function public.mc_enforce_favourite_cap()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  this_week constant date := date_trunc('week', now() at time zone 'Europe/Bucharest')::date;
begin
  perform pg_advisory_xact_lock(hashtext('mc_fav:' || new.user_id::text));   -- two clicks at once cannot both pass
  if (select count(*) from public.mc_favourites where user_id = new.user_id) >= 4 then
    raise exception 'Poți avea cel mult 4 meciuri favorite.' using errcode = 'P0001';
  end if;
  if not exists (select 1 from public.mc_favourite_log where user_id = new.user_id and match_slug = new.match_slug) then
    if (select count(*) from public.mc_favourite_log where user_id = new.user_id and week = this_week) >= 4 then
      raise exception 'Ai ales deja 4 meciuri săptămâna aceasta. De luni poți alege altele.'
        using errcode = 'P0001', hint = 'weekly_limit';
    end if;
    insert into public.mc_favourite_log (user_id, match_slug, week) values (new.user_id, new.match_slug, this_week);
  end if;
  return new;
end;
$$;

-- a favourite must not be turned into another match afterwards (that would skip the count above)
drop policy if exists "users manage own favourites" on public.mc_favourites;
drop policy if exists "own favourites: read" on public.mc_favourites;
create policy "own favourites: read" on public.mc_favourites for select to authenticated using (auth.uid() = user_id);
drop policy if exists "own favourites: insert" on public.mc_favourites;
create policy "own favourites: insert" on public.mc_favourites for insert to authenticated with check (auth.uid() = user_id);
drop policy if exists "own favourites: delete" on public.mc_favourites;
create policy "own favourites: delete" on public.mc_favourites for delete to authenticated using (auth.uid() = user_id);

-- ---------------------------------------------------------------------------------------------------------------
-- 3. what everybody sees is corrected only by the administrators
create table if not exists public.mc_admins (
  user_id uuid primary key references auth.users(id) on delete cascade
);
alter table public.mc_admins enable row level security;          -- no policies: not readable or writable through the API

create or replace function public.mc_is_admin()
returns boolean
language sql
stable
security definer
set search_path = public
as $$ select exists (select 1 from public.mc_admins where user_id = auth.uid()) $$;

drop policy if exists "authenticated users edit entities" on public.mc_entities;
drop policy if exists "admins edit entities" on public.mc_entities;
create policy "admins edit entities" on public.mc_entities for update to authenticated using (public.mc_is_admin()) with check (public.mc_is_admin() and auth.uid() = updated_by);
drop policy if exists "authenticated users add entities" on public.mc_entities;
drop policy if exists "admins add entities" on public.mc_entities;
create policy "admins add entities" on public.mc_entities for insert to authenticated with check (public.mc_is_admin());

drop policy if exists "anyone reads entity change log" on public.mc_entity_changes;   -- it holds the editors' names
drop policy if exists "admins read entity change log" on public.mc_entity_changes;
create policy "admins read entity change log" on public.mc_entity_changes for select to authenticated using (public.mc_is_admin());
drop policy if exists "authors add entity change log entries" on public.mc_entity_changes;
drop policy if exists "admins add entity change log entries" on public.mc_entity_changes;
create policy "admins add entity change log entries" on public.mc_entity_changes for insert to authenticated with check (public.mc_is_admin() and auth.uid() = user_id);
