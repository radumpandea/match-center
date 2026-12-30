-- Run by .github/workflows/supabase-sql.yml in "test" mode, after supabase/prematch-cron.sql, inside a transaction
-- that is rolled back (so the HTTP request queued here is never sent). The workflow looks for the phrase at the end.
do $$
begin
  if has_function_privilege('anon', 'public.mc_dispatch_prematch(timestamptz)', 'execute')
     or has_function_privilege('authenticated', 'public.mc_dispatch_prematch(timestamptz)', 'execute') then
    raise exception 'the API roles must not execute mc_dispatch_prematch';
  end if;
  delete from public.mc_dispatch_log where kind = 'prematch';
  if (public.mc_dispatch_prematch('2027-01-10 10:02+00')->>'ok') <> 'true' then
    raise exception 'the first call must dispatch';
  end if;
  if (public.mc_dispatch_prematch('2027-01-10 10:30+00')->>'reason') <> 'already' then
    raise exception 'not twice within the hour';
  end if;
  if (public.mc_dispatch_prematch('2027-01-10 11:02+00')->>'ok') <> 'true' then
    raise exception 'the next hour must dispatch';
  end if;
  if (select count(*) from cron.job where jobname = 'mc-prematch-refresh') <> 1 then
    raise exception 'the job must be scheduled once';
  end if;
end
$$;

select 'ALL ACCESS TESTS PASSED' as result;
