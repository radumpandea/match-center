-- Run by .github/workflows/supabase-sql.yml in "test" mode, after supabase/public-launch.sql, inside a transaction
-- that is rolled back. Acts as two made-up users through the same role and row level security the site uses.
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

  -- A saves a match; B saves the same one; each sees and changes only their own
  perform set_config('request.jwt.claims', json_build_object('sub', a, 'role', 'authenticated')::text, true);
  insert into public.mc_match_state (match_slug, state, updated_by) values ('test-slug', '{"events":"a"}', a);
  perform set_config('request.jwt.claims', json_build_object('sub', b, 'role', 'authenticated')::text, true);
  insert into public.mc_match_state (match_slug, state, updated_by) values ('test-slug', '{"events":"b"}', b);
  select count(*) into n from public.mc_match_state where match_slug = 'test-slug';
  if n <> 1 then raise exception 'B must see only their own row, sees %', n; end if;
  update public.mc_match_state set state = '{"events":"changed by b"}' where match_slug = 'test-slug';
  get diagnostics n = row_count;
  if n <> 1 then raise exception 'B must change only their own row, changed %', n; end if;
  perform set_config('request.jwt.claims', json_build_object('sub', a, 'role', 'authenticated')::text, true);
  if (select state ->> 'events' from public.mc_match_state where match_slug = 'test-slug') <> 'a' then
    raise exception 'A''s match data was changed by B';
  end if;
  refused := false;
  begin
    insert into public.mc_match_state (match_slug, state, updated_by) values ('other-slug', '{}', b);
  exception when insufficient_privilege then refused := true;
  end;
  if not refused then raise exception 'A must not write a row in B''s name'; end if;

  -- corrections shared by everybody: refused for an ordinary account
  refused := false;
  begin
    insert into public.mc_entities (kind, entity_key, overrides, updated_by) values ('coach', 'af:test', '{"name":"x"}', a);
  exception when insufficient_privilege then refused := true;
  end;
  if not refused then raise exception 'an ordinary account must not write shared corrections'; end if;

  -- four new favourites a week; removing one does not give the place back; putting the same one back is free
  for n in 1..4 loop
    insert into public.mc_favourites (user_id, match_slug) values (a, 'test-fav-' || n);
  end loop;
  delete from public.mc_favourites where user_id = a and match_slug = 'test-fav-1';
  refused := false;
  begin
    insert into public.mc_favourites (user_id, match_slug) values (a, 'test-fav-5');
  exception when others then
    refused := sqlerrm like 'Ai ales deja 4 meciuri%';
    if not refused then raise exception 'fifth favourite failed for another reason: %', sqlerrm; end if;
  end;
  if not refused then raise exception 'a fifth new match in the week must be refused'; end if;
  insert into public.mc_favourites (user_id, match_slug) values (a, 'test-fav-1');
  update public.mc_favourites set match_slug = 'test-fav-9' where user_id = a and match_slug = 'test-fav-1';
  get diagnostics n = row_count;
  if n <> 0 then raise exception 'a favourite must not be renamed to another match'; end if;
  refused := false;
  begin
    delete from public.mc_favourite_log where user_id = a;
    get diagnostics n = row_count;
    refused := n = 0;
  exception when insufficient_privilege then refused := true;
  end;
  if not refused then raise exception 'a user must not clear their own weekly count'; end if;

  -- an administrator can still correct what everybody sees
  execute 'reset role';
  insert into public.mc_admins (user_id) values (b);
  execute 'set local role authenticated';
  perform set_config('request.jwt.claims', json_build_object('sub', b, 'role', 'authenticated')::text, true);
  insert into public.mc_entities (kind, entity_key, overrides, updated_by) values ('coach', 'af:test', '{"name":"x"}', b);
  execute 'reset role';
end
$$;

select 'ALL ACCESS TESTS PASSED' as result;
