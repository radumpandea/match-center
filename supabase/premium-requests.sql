-- Gata de meci: the premium ("deep") pack is asked for with its own button. Idempotent.
-- Applied by .github/workflows/supabase-sql.yml, after docs/supabase.sql, supabase/guests.sql and
-- supabase/public-launch.sql (re-running any of those brings the old "a favourite starts a build" rule back, so run
-- this one again after them).
--
-- A favourite is only a bookmark, with no limit. A premium pack is one row in mc_premium_requests: signed-in e-mail
-- accounts only, at most 4 per user per calendar week (Monday to Sunday, Europe/Bucharest), no way to take it back.

do $$
begin
  if to_regclass('public.mc_premium_requests') is null then
    create table public.mc_premium_requests (
      user_id    uuid not null references auth.users(id) on delete cascade,
      match_slug text not null check (char_length(match_slug) between 1 and 160),
      week       date not null,                     -- the Monday of the week it was asked
      at         timestamptz not null default now(),
      primary key (user_id, match_slug)
    );
    -- once, at creation: what is a favourite now was a request under the old rule and stays one
    insert into public.mc_premium_requests (user_id, match_slug, week, at)
    select l.user_id, l.match_slug, l.week, l.at
    from public.mc_favourite_log l
    join public.mc_favourites f on f.user_id = l.user_id and f.match_slug = l.match_slug;
  end if;
end
$$;

alter table public.mc_premium_requests enable row level security;
drop policy if exists "own premium requests: read" on public.mc_premium_requests;
create policy "own premium requests: read" on public.mc_premium_requests for select to authenticated using (auth.uid() = user_id);
drop policy if exists "own premium requests: insert" on public.mc_premium_requests;
create policy "own premium requests: insert" on public.mc_premium_requests for insert to authenticated with check (auth.uid() = user_id);

create or replace function public.mc_enforce_premium_cap()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  this_week constant date := date_trunc('week', now() at time zone 'Europe/Bucharest')::date;
begin
  if coalesce((auth.jwt() ->> 'is_anonymous')::boolean, false) then
    raise exception 'Cererea Premium cere conectare cu email.' using errcode = 'P0001';
  end if;
  perform pg_advisory_xact_lock(hashtext('mc_premium:' || new.user_id::text));   -- two clicks at once cannot both pass
  if exists (select 1 from public.mc_premium_requests where user_id = new.user_id and match_slug = new.match_slug) then
    return null;                                    -- asked already: nothing to add, nothing to count
  end if;
  if (select count(*) from public.mc_premium_requests where user_id = new.user_id and week = this_week) >= 4 then
    raise exception 'Ai cerut deja 4 pachete Premium săptămâna aceasta. De luni poți cere altele.'
      using errcode = 'P0001', hint = 'weekly_limit';
  end if;
  new.week := this_week;                            -- whatever the browser sent
  new.at := now();
  return new;
end;
$$;

drop trigger if exists mc_premium_cap on public.mc_premium_requests;
create trigger mc_premium_cap
  before insert on public.mc_premium_requests
  for each row execute function public.mc_enforce_premium_cap();

-- the build starts with the request now (the function is the one in docs/supabase.sql), not with the favourite
drop trigger if exists mc_premium_trigger_deep_build on public.mc_premium_requests;
create trigger mc_premium_trigger_deep_build
  after insert on public.mc_premium_requests
  for each row execute function public.mc_trigger_favourite_deep_build();

drop trigger if exists mc_favourites_trigger_deep_build on public.mc_favourites;
drop trigger if exists mc_favourites_cap on public.mc_favourites;

-- what the build jobs read: which matches were asked for, never by whom
create or replace function public.mc_premium_slugs()
returns table(match_slug text)
language sql
security definer
set search_path = public
as $$
  select match_slug from public.mc_premium_requests group by match_slug;
$$;
grant execute on function public.mc_premium_slugs() to anon, authenticated;

drop function if exists public.mc_favourite_slugs();
