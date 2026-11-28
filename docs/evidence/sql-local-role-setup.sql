do $$ begin create role tester login password 'test'; exception when duplicate_object then null; end $$;
grant authenticated to tester;
grant usage on schema public to authenticated;
grant usage on schema auth to authenticated;
