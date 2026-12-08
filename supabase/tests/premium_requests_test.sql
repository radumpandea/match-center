-- Run by .github/workflows/supabase-sql.yml in "test" mode, after supabase/premium-requests.sql, inside a transaction
-- that is rolled back (so the build dispatch queued by the trigger never leaves the database).
insert into auth.users (id, instance_id, aud, role, email) values
  ('00000000-0000-0000-0000-00000000a001', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'test-a@example.invalid'),
  ('00000000-0000-0000-0000-00000000b002', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'test-b@example.invalid');

do $$
declare
  a constant uuid := '00000000-0000-0000-0000-00000000a001';
  b constant uuid := '00000000-0000-0000-0000-00000000b002';
  n int;
  refused boolean;
begin
  execute 'set local role authenticated';
  perform set_config('request.jwt.claims', json_build_object('sub', a, 'role', 'authenticated')::text, true);

  -- favourites: bookmarks only, no limit
  for n in 1..6 loop
    insert into public.mc_favourites (user_id, match_slug) values (a, 'test-fav-' || n);
  end loop;
  select count(*) into n from public.mc_premium_requests;
  if n <> 0 then raise exception 'a favourite must not ask for a premium pack'; end if;

  -- four requests a week, whatever week the browser claims; asking twice costs nothing
  for n in 1..4 loop
    insert into public.mc_premium_requests (user_id, match_slug, week) values (a, 'test-req-' || n, date '2000-01-03');
  end loop;
  insert into public.mc_premium_requests (user_id, match_slug, week) values (a, 'test-req-1', date '2000-01-03');
  select count(*) into n from public.mc_premium_requests;
  if n <> 4 then raise exception 'expected 4 requests, found %', n; end if;
  refused := false;
  begin
    insert into public.mc_premium_requests (user_id, match_slug, week) values (a, 'test-req-5', date '2000-01-03');
  exception when others then
    refused := sqlerrm like 'Ai cerut deja 4%';
    if not refused then raise exception 'fifth request failed for another reason: %', sqlerrm; end if;
  end;
  if not refused then raise exception 'a fifth request in the week must be refused'; end if;

  -- a request cannot be taken back or turned into another match
  delete from public.mc_premium_requests where user_id = a;
  get diagnostics n = row_count;
  if n <> 0 then raise exception 'a request must not be deletable'; end if;
  update public.mc_premium_requests set match_slug = 'test-req-9' where user_id = a;
  get diagnostics n = row_count;
  if n <> 0 then raise exception 'a request must not be changeable'; end if;

  -- another user: sees only their own, cannot ask in somebody else's name
  perform set_config('request.jwt.claims', json_build_object('sub', b, 'role', 'authenticated')::text, true);
  select count(*) into n from public.mc_premium_requests;
  if n <> 0 then raise exception 'B must not see A''s requests'; end if;
  refused := false;
  begin
    insert into public.mc_premium_requests (user_id, match_slug, week) values (a, 'test-req-b', current_date);
  exception when others then refused := true;
  end;
  if not refused then raise exception 'B must not ask in A''s name'; end if;

  -- guests (anonymous sessions) cannot ask
  perform set_config('request.jwt.claims', json_build_object('sub', b, 'role', 'authenticated', 'is_anonymous', true)::text, true);
  refused := false;
  begin
    insert into public.mc_premium_requests (user_id, match_slug, week) values (b, 'test-req-guest', current_date);
  exception when others then refused := sqlerrm like 'Cererea Premium%';
  end;
  if not refused then raise exception 'a guest must not ask for a premium pack'; end if;

  -- the build jobs (no sign-in) get the slugs and nothing else
  execute 'set local role anon';
  perform set_config('request.jwt.claims', json_build_object('role', 'anon')::text, true);
  select count(*) into n from public.mc_premium_slugs() where match_slug like 'test-req-%';
  if n <> 4 then raise exception 'the build job should see the 4 requested slugs, sees %', n; end if;
  select count(*) into n from public.mc_premium_requests;
  if n <> 0 then raise exception 'the table must not be readable without signing in'; end if;
  execute 'reset role';

  if to_regprocedure('public.mc_favourite_slugs()') is not null then
    raise exception 'the old favourites list must be gone';
  end if;
end
$$;

select 'ALL ACCESS TESTS PASSED' as result;
