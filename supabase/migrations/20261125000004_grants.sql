-- New Supabase projects do not expose migration-created tables to the API roles by default.
-- Grant table privileges explicitly; row level security (enabled on every table) still decides
-- which rows each user can read or write.

grant usage on schema public to authenticated, service_role;

grant select, insert, update, delete on all tables in schema public to authenticated;
grant all on all tables in schema public to service_role;
grant usage, select on all sequences in schema public to authenticated, service_role;

-- Functions: authenticated callers need the RLS helpers and the user-facing RPCs.
grant execute on function
  public.has_perm(text), public.has_perm_for(uuid, text), public.perms_of(uuid), public.entity_allowed(text),
  public.undo_change(bigint), public.undo_action(uuid), public.cancel_task(uuid), public.retry_task(uuid),
  public.report_save_version(uuid, text, jsonb, text, text), public.get_shared_report(text)
  to authenticated;
grant execute on all functions in schema public to service_role;

-- Keep future objects consistent.
alter default privileges in schema public grant select, insert, update, delete on tables to authenticated;
alter default privileges in schema public grant all on tables to service_role;
alter default privileges in schema public grant usage, select on sequences to authenticated, service_role;
