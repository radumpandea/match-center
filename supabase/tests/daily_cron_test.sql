-- Run by .github/workflows/supabase-sql.yml in "test" mode, after supabase/daily-cron.sql, inside a transaction that
-- is rolled back (so the HTTP requests queued here are never sent). The workflow looks for the phrase at the end.
do $$
begin
  if has_function_privilege('anon', 'public.mc_dispatch_daily(text, timestamptz)', 'execute')
     or has_function_privilege('authenticated', 'public.mc_dispatch_daily(text, timestamptz)', 'execute') then
    raise exception 'the API roles must not execute mc_dispatch_daily';
  end if;
  delete from public.mc_dispatch_log where kind like 'daily-%';
  -- winter: 07:30 in Bucharest is 05:30 UTC
  if (public.mc_dispatch_daily('prefetch', '2027-01-10 04:30+00')->>'reason') <> 'wrong_hour' then
    raise exception 'winter 04:30 UTC is 06:30, too early';
  end if;
  if (public.mc_dispatch_daily('prefetch', '2027-01-10 05:30+00')->>'ok') <> 'true' then
    raise exception 'winter 05:30 UTC must dispatch';
  end if;
  if (public.mc_dispatch_daily('prefetch', '2027-01-10 05:31+00')->>'reason') <> 'already' then
    raise exception 'once a day';
  end if;
  if (public.mc_dispatch_daily('fixtures', '2027-01-10 05:10+00')->>'ok') <> 'true' then
    raise exception 'the two jobs are counted apart';
  end if;
  -- summer: 07:30 in Bucharest is 04:30 UTC
  if (public.mc_dispatch_daily('prefetch', '2027-07-10 04:30+00')->>'ok') <> 'true' then
    raise exception 'summer 04:30 UTC must dispatch';
  end if;
  if (public.mc_dispatch_daily('prefetch', '2027-07-11 05:30+00')->>'reason') <> 'wrong_hour' then
    raise exception 'summer 05:30 UTC is 08:30';
  end if;
  if (public.mc_dispatch_daily('other', '2027-01-10 05:30+00')->>'reason') <> 'bad_kind' then
    raise exception 'unknown job';
  end if;
  if (select count(*) from cron.job where jobname in ('mc-daily-fixtures', 'mc-daily-prefetch')) <> 2 then
    raise exception 'both jobs must be scheduled once';
  end if;
end
$$;

select 'ALL ACCESS TESTS PASSED' as result;
