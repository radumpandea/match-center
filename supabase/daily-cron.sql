-- Match Center: the two morning jobs started on time: Refresh Fixtures at 07:10 and Prefetch Preview Data (which
-- reads that list) at 07:30, Romanian time. GitHub ran their schedules around noon or later.
-- Idempotent. Applied by .github/workflows/supabase-sql.yml ("test" rolls it back, with
-- supabase/tests/daily_cron_test.sql). Needs supabase/delegations.sql (mc_dispatch_log) and the Vault secret
-- 'github_actions_pat'.
--
-- pg_cron counts in UTC, so each job is tried at 04:xx and at 05:xx and the function lets through only the one that
-- is 07:xx in Bucharest (summer and winter time), once a day.

create extension if not exists pg_net;

create or replace function public.mc_dispatch_daily(p_kind text, p_now timestamptz default now())
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  gh_token text;
  wf text := case p_kind when 'fixtures' then 'refresh-fixtures.yml' when 'prefetch' then 'prefetch-preview.yml' end;
  here timestamp := p_now at time zone 'Europe/Bucharest';
begin
  if wf is null then return jsonb_build_object('ok', false, 'reason', 'bad_kind'); end if;
  if extract(hour from here) <> 7 then return jsonb_build_object('ok', false, 'reason', 'wrong_hour'); end if;
  if exists (select 1 from public.mc_dispatch_log
             where kind = 'daily-' || p_kind and (at at time zone 'Europe/Bucharest')::date = here::date) then
    return jsonb_build_object('ok', false, 'reason', 'already');
  end if;
  select decrypted_secret into gh_token from vault.decrypted_secrets where name = 'github_actions_pat' limit 1;
  if gh_token is null then return jsonb_build_object('ok', false, 'reason', 'not_configured'); end if;

  perform net.http_post(
    url := 'https://api.github.com/repos/radumpandea/match-center/actions/workflows/' || wf || '/dispatches',
    headers := jsonb_build_object(
      'Authorization', 'Bearer ' || gh_token,
      'Accept', 'application/vnd.github+json',
      'Content-Type', 'application/json',
      'User-Agent', 'match-center',
      'X-GitHub-Api-Version', '2022-11-28'
    ),
    body := jsonb_build_object('ref', 'main')
  );
  insert into public.mc_dispatch_log (kind, at) values ('daily-' || p_kind, p_now);
  delete from public.mc_dispatch_log where kind like 'daily-%' and at < p_now - interval '30 days';
  return jsonb_build_object('ok', true);
end;
$$;

-- only the database's own scheduler
revoke all on function public.mc_dispatch_daily(text, timestamptz) from public, anon, authenticated;

select cron.unschedule(jobname) from cron.job where jobname in ('mc-daily-fixtures', 'mc-daily-prefetch');

select cron.schedule('mc-daily-fixtures', '10 4,5 * * *', $job$ select public.mc_dispatch_daily('fixtures'); $job$);
select cron.schedule('mc-daily-prefetch', '30 4,5 * * *', $job$ select public.mc_dispatch_daily('prefetch'); $job$);
