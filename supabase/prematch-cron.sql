-- Match Center: Pre-match Refresh started on time, every hour. Its windows are two and four hours wide, and
-- GitHub's own schedule ran hours late (30 Dec 2026: no run between 11:47 UTC and an evening round).
-- Idempotent. Applied by .github/workflows/supabase-sql.yml ("test" rolls it back, with
-- supabase/tests/prematch_cron_test.sql). Needs supabase/delegations.sql (mc_dispatch_log) and the Vault secret
-- 'github_actions_pat'.

create extension if not exists pg_net;

create or replace function public.mc_dispatch_prematch(p_now timestamptz default now())
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  gh_token text;
begin
  if exists (select 1 from public.mc_dispatch_log where kind = 'prematch' and at > p_now - interval '50 minutes') then
    return jsonb_build_object('ok', false, 'reason', 'already');
  end if;
  select decrypted_secret into gh_token from vault.decrypted_secrets where name = 'github_actions_pat' limit 1;
  if gh_token is null then return jsonb_build_object('ok', false, 'reason', 'not_configured'); end if;

  perform net.http_post(
    url := 'https://api.github.com/repos/radumpandea/match-center/actions/workflows/prematch-refresh.yml/dispatches',
    headers := jsonb_build_object(
      'Authorization', 'Bearer ' || gh_token,
      'Accept', 'application/vnd.github+json',
      'Content-Type', 'application/json',
      'User-Agent', 'match-center',
      'X-GitHub-Api-Version', '2022-11-28'
    ),
    body := jsonb_build_object('ref', 'main')
  );
  insert into public.mc_dispatch_log (kind, at) values ('prematch', p_now);
  delete from public.mc_dispatch_log where kind = 'prematch' and at < p_now - interval '14 days';
  return jsonb_build_object('ok', true);
end;
$$;

-- only the database's own scheduler
revoke all on function public.mc_dispatch_prematch(timestamptz) from public, anon, authenticated;

select cron.unschedule(jobname) from cron.job where jobname = 'mc-prematch-refresh';

select cron.schedule('mc-prematch-refresh', '2 * * * *', $job$ select public.mc_dispatch_prematch(); $job$);
