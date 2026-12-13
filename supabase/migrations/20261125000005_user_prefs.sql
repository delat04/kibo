-- Per-user preferences (dashboard layout: which KPI tiles and charts are shown).
create table public.user_prefs (
  user_id    uuid primary key references auth.users (id) on delete cascade default auth.uid(),
  dashboard  jsonb not null default '{}',
  updated_at timestamptz not null default now()
);
alter table public.user_prefs enable row level security;
create policy user_prefs_own on public.user_prefs for all to authenticated
  using (user_id = auth.uid()) with check (user_id = auth.uid());
grant select, insert, update, delete on public.user_prefs to authenticated;
grant all on public.user_prefs to service_role;

-- Agent policy default for the new post-editing tool (same as report text edits).
insert into public.agent_tool_policies (role_id, tool, mode) values (null, 'report_post_update', 'auto')
on conflict do nothing;
