-- Match Center: what one user keeps for himself at a match (notes, line-up corrections, bench, formation, names).
-- Idempotent. One row per user and match; only its owner can read or write it, so two users on the same match never
-- see each other's notes, and each user finds his own on every device he signs in on.
-- Applied by .github/workflows/supabase-sql.yml (or the SQL editor).
create table if not exists public.mc_user_state (
  user_id    uuid not null references auth.users(id) on delete cascade,
  match_slug text not null,
  state      jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now(),
  primary key (user_id, match_slug),
  constraint mc_user_state_size check (pg_column_size(state) < 800000)
);

alter table public.mc_user_state enable row level security;
revoke all on public.mc_user_state from anon;

drop policy if exists "own state: read" on public.mc_user_state;
create policy "own state: read" on public.mc_user_state for select to authenticated using (auth.uid() = user_id);
drop policy if exists "own state: insert" on public.mc_user_state;
create policy "own state: insert" on public.mc_user_state for insert to authenticated with check (auth.uid() = user_id);
drop policy if exists "own state: update" on public.mc_user_state;
create policy "own state: update" on public.mc_user_state for update to authenticated using (auth.uid() = user_id) with check (auth.uid() = user_id);
drop policy if exists "own state: delete" on public.mc_user_state;
create policy "own state: delete" on public.mc_user_state for delete to authenticated using (auth.uid() = user_id);

-- the user's other open devices hear about a change at once (Realtime only sends rows the policies let the user read)
do $$
begin
  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'mc_user_state'
  ) then
    alter publication supabase_realtime add table public.mc_user_state;
  end if;
end $$;
