-- Match Center: the confirmed line-ups job started on time.
-- Idempotent. Applied by .github/workflows/supabase-sql.yml ("test" rolls it back, with
-- supabase/tests/lineups_cron_test.sql; "apply" keeps it). Needs supabase/delegations.sql (mc_dispatch_log) and the
-- Vault secret 'github_actions_pat' (Actions: write on this repo only).
--
-- GitHub runs a */10 schedule hours late, which lost the line-ups. pg_cron calls the Edge Function lineups-tick every
-- 5 minutes; when a match is close and has no eleven yet, the function calls mc_dispatch_lineups() below.

create extension if not exists pg_net;

create or replace function public.mc_dispatch_lineups(p_slugs text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  gh_token text;
begin
  -- one run per tick at most, whoever calls
  if exists (select 1 from public.mc_dispatch_log where kind = 'lineups' and at > now() - interval '4 minutes') then
    return jsonb_build_object('ok', false, 'reason', 'too_soon');
  end if;
  select decrypted_secret into gh_token from vault.decrypted_secrets where name = 'github_actions_pat' limit 1;
  if gh_token is null then return jsonb_build_object('ok', false, 'reason', 'not_configured'); end if;

  perform net.http_post(
    url := 'https://api.github.com/repos/radumpandea/match-center/actions/workflows/fetch-confirmed-lineups.yml/dispatches',
    headers := jsonb_build_object(
      'Authorization', 'Bearer ' || gh_token,
      'Accept', 'application/vnd.github+json',
      'Content-Type', 'application/json',
      'User-Agent', 'match-center',
      'X-GitHub-Api-Version', '2022-11-28'
    ),
    body := jsonb_build_object('ref', 'main')
  );
  insert into public.mc_dispatch_log (kind, slug) values ('lineups', left(p_slugs, 500));
  delete from public.mc_dispatch_log where kind = 'lineups' and at < now() - interval '14 days';
  return jsonb_build_object('ok', true);
end;
$$;

-- only the Edge Function (service role) may start it
revoke all on function public.mc_dispatch_lineups(text) from public, anon, authenticated;
grant execute on function public.mc_dispatch_lineups(text) to service_role;

select cron.unschedule(jobname) from cron.job where jobname = 'mc-lineups-tick';

select cron.schedule('mc-lineups-tick', '*/5 * * * *', $job$
  select net.http_post(
    url := 'https://jcanxrqtlaemyklxnoit.supabase.co/functions/v1/lineups-tick',
    headers := '{"Content-Type":"application/json"}'::jsonb,
    body := '{}'::jsonb,
    timeout_milliseconds := 30000
  );
$job$);
