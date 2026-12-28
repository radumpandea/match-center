-- Run by .github/workflows/supabase-sql.yml in "test" mode, after supabase/lineups-cron.sql, inside a transaction
-- that is rolled back (so the HTTP request queued here is never sent). The workflow looks for the phrase at the end.
do $$
begin
  if has_function_privilege('anon', 'public.mc_dispatch_lineups(text)', 'execute')
     or has_function_privilege('authenticated', 'public.mc_dispatch_lineups(text)', 'execute') then
    raise exception 'only the service role may execute mc_dispatch_lineups';
  end if;
  if not has_function_privilege('service_role', 'public.mc_dispatch_lineups(text)', 'execute') then
    raise exception 'service_role must execute mc_dispatch_lineups';
  end if;

  delete from public.mc_dispatch_log where kind = 'lineups';
  if (public.mc_dispatch_lineups('test-match')->>'ok') <> 'true' then
    raise exception 'the first call must dispatch (is the Vault secret github_actions_pat set?)';
  end if;
  if (public.mc_dispatch_lineups('test-match')->>'reason') <> 'too_soon' then
    raise exception 'a second call within 4 minutes must be refused';
  end if;

  if (select count(*) from cron.job where jobname = 'mc-lineups-tick' and schedule = '*/5 * * * *') <> 1 then
    raise exception 'the 5 minute job must be scheduled once';
  end if;
end
$$;

select 'ALL ACCESS TESTS PASSED' as result;
