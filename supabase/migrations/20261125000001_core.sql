-- ════════════════════════════════════════════════════════════════
-- KIBO KPI Studio — core schema
-- Normalised data model (replaces the single kpi_state JSON row),
-- admin-defined roles with permission sets, audit log + undo.
-- ════════════════════════════════════════════════════════════════

create extension if not exists pgcrypto;

-- ── Roles & profiles ─────────────────────────────────────────────
-- Permissions are plain strings; '*' means everything.
--   data.read data.write data.delete data.import
--   targets.write team.write entities.write settings.write roles.manage
--   report.read report.write report.publish report.schedule
--   agent.use agent.write agent.policy connectors.manage
create table public.roles (
  id          uuid primary key default gen_random_uuid(),
  name        text not null unique,
  description text not null default '',
  permissions text[] not null default '{}',
  is_system   boolean not null default false,
  -- optional restriction of the role to some entities (null = all)
  entity_scope text[],
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);

insert into public.roles (name, description, permissions, is_system) values
  ('Administrateur', 'Accès complet, gère les rôles et la politique de l’agent', array['*'], true),
  ('Éditeur', 'Saisie, import, rapports et agent', array['data.read','data.write','data.import','report.read','report.write','agent.use','agent.write'], true),
  ('Lecteur', 'Lecture des tableaux de bord et des rapports, agent en lecture seule', array['data.read','report.read','agent.use'], true);

create table public.profiles (
  id          uuid primary key references auth.users (id) on delete cascade,
  email       text not null,
  full_name   text not null default '',
  role_id     uuid references public.roles (id) on delete set null,
  member_id   text,                       -- links a login to a team member row
  avatar_url  text,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);

-- First user to sign up becomes admin; the next ones get "Lecteur" until an admin changes it.
create or replace function public.handle_new_user() returns trigger
language plpgsql security definer set search_path = public as $$
declare v_role uuid;
begin
  if not exists (select 1 from public.profiles) then
    select id into v_role from public.roles where name = 'Administrateur';
  else
    select id into v_role from public.roles where name = 'Lecteur';
  end if;
  insert into public.profiles (id, email, full_name, role_id)
  values (new.id, new.email, coalesce(new.raw_user_meta_data->>'full_name', split_part(new.email, '@', 1)), v_role)
  on conflict (id) do nothing;
  return new;
end $$;

create trigger on_auth_user_created after insert on auth.users
  for each row execute function public.handle_new_user();

-- Permission helpers (security definer so RLS policies can call them cheaply)
create or replace function public.perms_of(p_user uuid) returns text[]
language sql stable security definer set search_path = public as $$
  select coalesce(r.permissions, '{}') from public.profiles p left join public.roles r on r.id = p.role_id where p.id = p_user
$$;

create or replace function public.has_perm_for(p_user uuid, p_perm text) returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce('*' = any(public.perms_of(p_user)) or p_perm = any(public.perms_of(p_user)), false)
$$;

create or replace function public.has_perm(p_perm text) returns boolean
language sql stable security definer set search_path = public as $$
  select public.has_perm_for(auth.uid(), p_perm)
$$;

create or replace function public.entity_allowed(p_entity text) returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce(r.entity_scope is null or p_entity = any(r.entity_scope), true)
  from public.profiles p left join public.roles r on r.id = p.role_id where p.id = auth.uid()
$$;

-- ── Reference data ───────────────────────────────────────────────
create table public.members (
  id          text primary key,
  name        text not null,
  role_label  text not null default '',
  active      boolean not null default true,
  sort        int not null default 0,
  updated_by  uuid default auth.uid(),
  updated_via uuid,                       -- agent_actions.id when written by the agent
  updated_at  timestamptz not null default now()
);

create table public.entities (
  id          text primary key,           -- canonical name, e.g. 'CFAC Group'
  name        text not null,
  active      boolean not null default true,
  sort        int not null default 0,
  updated_by  uuid default auth.uid(),
  updated_via uuid,
  updated_at  timestamptz not null default now()
);

create table public.networks (
  id          text primary key,           -- 'LinkedIn' | 'Facebook' | 'Instagram' | 'TikTok' | …
  name        text not null,
  active      boolean not null default true,
  sort        int not null default 0,
  updated_by  uuid default auth.uid(),
  updated_via uuid,
  updated_at  timestamptz not null default now()
);
insert into public.networks (id, name, sort) values ('LinkedIn','LinkedIn',1),('Facebook','Facebook',2),('Instagram','Instagram',3),('TikTok','TikTok',4);

create table public.targets (
  kpi_key     text primary key,
  op          text not null check (op in ('min','max','range','up','info')),
  a           numeric,
  b           numeric,
  updated_by  uuid default auth.uid(),
  updated_via uuid,
  updated_at  timestamptz not null default now()
);

create table public.member_targets (
  member_id   text not null references public.members (id) on delete cascade,
  kpi_key     text not null,
  op          text not null check (op in ('min','max','range','up','info')),
  a           numeric,
  b           numeric,
  updated_by  uuid default auth.uid(),
  updated_via uuid,
  updated_at  timestamptz not null default now(),
  primary key (member_id, kpi_key)
);

create table public.settings (
  key         text primary key,
  value       jsonb not null,
  updated_by  uuid default auth.uid(),
  updated_via uuid,
  updated_at  timestamptz not null default now()
);
insert into public.settings (key, value) values ('company', '"KIBO"'), ('accent', '"#97865c"');

-- ── Records (one row per month × entity × network × member) ──────
create table public.records (
  id           uuid primary key default gen_random_uuid(),
  type         text not null check (type in ('social','design')),
  month        text not null,             -- 'YYYY-MM'
  entity       text not null,
  network      text,                      -- social only
  member       text,                      -- member display name (as in the legacy data)
  f            jsonb not null default '{}',   -- raw field values (see src/domain/fields.js)
  notes        text not null default '',
  deliverables text not null default '',
  source       text not null default 'manual',  -- manual | import | agent | connector:<provider>
  created_by   uuid default auth.uid(),
  updated_by   uuid default auth.uid(),
  updated_via  uuid,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now(),
  deleted_at   timestamptz,
  constraint records_network_ck check ((type = 'social') = (network is not null))
);
create unique index records_slot_uq on public.records (type, month, entity, coalesce(network, ''), coalesce(member, '')) where deleted_at is null;
create index records_month_idx on public.records (month) where deleted_at is null;
create index records_entity_idx on public.records (entity) where deleted_at is null;

-- ── Connectors (future social APIs) ──────────────────────────────
create table public.connectors (
  id           uuid primary key default gen_random_uuid(),
  provider     text not null,             -- meta | linkedin | tiktok | …
  entity       text references public.entities (id) on delete cascade,
  status       text not null default 'disconnected',
  config       jsonb not null default '{}',   -- never secrets; tokens live in Vault
  last_sync_at timestamptz,
  created_at   timestamptz not null default now()
);

-- ── updated_at maintenance ───────────────────────────────────────
create or replace function public.touch_updated() returns trigger language plpgsql as $$
begin
  new.updated_at := now();
  if auth.uid() is not null then new.updated_by := auth.uid(); end if;
  return new;
end $$;

do $$ declare t text; begin
  foreach t in array array['roles','profiles','members','entities','networks','targets','member_targets','settings','records'] loop
    execute format('create trigger %I_touch before update on public.%I for each row execute function public.touch_updated()', t, t);
  end loop;
end $$;
-- roles/profiles have no updated_by column: give them a lighter trigger
drop trigger roles_touch on public.roles;
drop trigger profiles_touch on public.profiles;
create or replace function public.touch_at() returns trigger language plpgsql as $$ begin new.updated_at := now(); return new; end $$;
create trigger roles_touch before update on public.roles for each row execute function public.touch_at();
create trigger profiles_touch before update on public.profiles for each row execute function public.touch_at();

-- ════════════════════════════════════════════════════════════════
-- Audit log + undo
-- Every write on data tables lands in change_log with before/after
-- images. Agent writes carry updated_via = agent_actions.id, so an
-- entire agent action can be undone in one call.
-- ════════════════════════════════════════════════════════════════
create table public.change_log (
  id          bigint generated always as identity primary key,
  at          timestamptz not null default now(),
  actor       uuid,
  action_id   uuid,                       -- agent_actions.id (null = manual edit)
  table_name  text not null,
  row_pk      jsonb not null,             -- {"id": …} or composite
  op          text not null check (op in ('INSERT','UPDATE','DELETE')),
  before      jsonb,
  after       jsonb,
  undone_at   timestamptz,
  undone_by   uuid
);
create index change_log_action_idx on public.change_log (action_id) where action_id is not null;
create index change_log_at_idx on public.change_log (at desc);

create or replace function public.pk_of(p_table text, p_row jsonb) returns jsonb language sql immutable as $$
  select case p_table
    when 'member_targets' then jsonb_build_object('member_id', p_row->'member_id', 'kpi_key', p_row->'kpi_key')
    when 'targets' then jsonb_build_object('kpi_key', p_row->'kpi_key')
    when 'settings' then jsonb_build_object('key', p_row->'key')
    else jsonb_build_object('id', p_row->'id') end
$$;

create or replace function public.audit_row() returns trigger
language plpgsql security definer set search_path = public as $$
declare v_old jsonb; v_new jsonb; v_row jsonb;
begin
  if current_setting('kibo.skip_audit', true) = 'on' then return coalesce(new, old); end if;
  v_old := case when tg_op <> 'INSERT' then to_jsonb(old) end;
  v_new := case when tg_op <> 'DELETE' then to_jsonb(new) end;
  v_row := coalesce(v_new, v_old);
  -- ignore no-op updates
  if tg_op = 'UPDATE' and (v_old - 'updated_at' - 'updated_by' - 'updated_via') = (v_new - 'updated_at' - 'updated_by' - 'updated_via') then
    return new;
  end if;
  insert into public.change_log (actor, action_id, table_name, row_pk, op, before, after)
  values (coalesce(auth.uid(), (v_row->>'updated_by')::uuid), (v_new->>'updated_via')::uuid, tg_table_name, public.pk_of(tg_table_name, v_row), tg_op, v_old, v_new);
  return coalesce(new, old);
end $$;

do $$ declare t text; begin
  foreach t in array array['members','entities','networks','targets','member_targets','settings','records'] loop
    execute format('create trigger %I_audit after insert or update or delete on public.%I for each row execute function public.audit_row()', t, t);
  end loop;
end $$;

-- Restore one change (generic over the audited tables).
create or replace function public.revert_change(p_change bigint) returns void
language plpgsql security definer set search_path = public as $$
declare c public.change_log; v_where text; v_cols text; k text;
begin
  select * into c from public.change_log where id = p_change for update;
  if c.id is null or c.undone_at is not null then return; end if;

  select string_agg(format('%I = %L', key, value #>> '{}'), ' and ') into v_where from jsonb_each(c.row_pk);

  perform set_config('kibo.skip_audit', 'on', true);
  if c.op = 'INSERT' then
    execute format('delete from public.%I where %s', c.table_name, v_where);
  elsif c.op = 'DELETE' then
    execute format('insert into public.%I select * from jsonb_populate_record(null::public.%I, %L)', c.table_name, c.table_name, c.before);
  else
    select string_agg(format('%I = r.%I', key, key), ', ') into v_cols
      from jsonb_object_keys(c.before) as key where key not in (select jsonb_object_keys(c.row_pk));
    execute format('update public.%I t set %s from jsonb_populate_record(null::public.%I, %L) r where %s',
      c.table_name, v_cols, c.table_name, c.before,
      (select string_agg(format('t.%I = %L', key, value #>> '{}'), ' and ') from jsonb_each(c.row_pk)));
  end if;
  perform set_config('kibo.skip_audit', 'off', true);

  update public.change_log set undone_at = now(), undone_by = auth.uid() where id = p_change;
end $$;

-- Undo a manual change (caller must be allowed to write that table).
create or replace function public.undo_change(p_change bigint) returns void
language plpgsql security definer set search_path = public as $$
declare c public.change_log;
begin
  select * into c from public.change_log where id = p_change;
  if c.id is null then raise exception 'change % not found', p_change; end if;
  if not (public.has_perm('data.write') and (c.actor = auth.uid() or public.has_perm('*'))) then
    raise exception 'not allowed to undo this change';
  end if;
  perform public.revert_change(p_change);
end $$;

-- ── Row level security ──────────────────────────────────────────
alter table public.roles enable row level security;
alter table public.profiles enable row level security;
alter table public.members enable row level security;
alter table public.entities enable row level security;
alter table public.networks enable row level security;
alter table public.targets enable row level security;
alter table public.member_targets enable row level security;
alter table public.settings enable row level security;
alter table public.records enable row level security;
alter table public.connectors enable row level security;
alter table public.change_log enable row level security;

create policy roles_read on public.roles for select to authenticated using (true);
create policy roles_write on public.roles for all to authenticated using (public.has_perm('roles.manage')) with check (public.has_perm('roles.manage'));

create policy profiles_read on public.profiles for select to authenticated using (true);
create policy profiles_self on public.profiles for update to authenticated
  using (id = auth.uid()) with check (id = auth.uid() and role_id is not distinct from (select role_id from public.profiles where id = auth.uid()));
create policy profiles_admin on public.profiles for all to authenticated using (public.has_perm('roles.manage')) with check (public.has_perm('roles.manage'));

create policy members_read on public.members for select to authenticated using (public.has_perm('data.read'));
create policy members_write on public.members for all to authenticated using (public.has_perm('team.write')) with check (public.has_perm('team.write'));
create policy entities_read on public.entities for select to authenticated using (public.has_perm('data.read') and public.entity_allowed(id));
create policy entities_write on public.entities for all to authenticated using (public.has_perm('entities.write')) with check (public.has_perm('entities.write'));
create policy networks_read on public.networks for select to authenticated using (public.has_perm('data.read'));
create policy networks_write on public.networks for all to authenticated using (public.has_perm('entities.write')) with check (public.has_perm('entities.write'));
create policy targets_read on public.targets for select to authenticated using (public.has_perm('data.read'));
create policy targets_write on public.targets for all to authenticated using (public.has_perm('targets.write')) with check (public.has_perm('targets.write'));
create policy mtargets_read on public.member_targets for select to authenticated using (public.has_perm('data.read'));
create policy mtargets_write on public.member_targets for all to authenticated using (public.has_perm('targets.write')) with check (public.has_perm('targets.write'));
create policy settings_read on public.settings for select to authenticated using (true);
create policy settings_write on public.settings for all to authenticated using (public.has_perm('settings.write')) with check (public.has_perm('settings.write'));

create policy records_read on public.records for select to authenticated
  using (public.has_perm('data.read') and public.entity_allowed(entity));
create policy records_insert on public.records for insert to authenticated
  with check (public.has_perm('data.write') and public.entity_allowed(entity));
create policy records_update on public.records for update to authenticated
  using (public.has_perm('data.write') and public.entity_allowed(entity))
  with check (public.has_perm('data.write') and public.entity_allowed(entity) and (deleted_at is null or public.has_perm('data.delete')));
create policy records_delete on public.records for delete to authenticated using (public.has_perm('data.delete'));

create policy connectors_read on public.connectors for select to authenticated using (public.has_perm('data.read'));
create policy connectors_write on public.connectors for all to authenticated using (public.has_perm('connectors.manage')) with check (public.has_perm('connectors.manage'));

create policy change_log_read on public.change_log for select to authenticated using (actor = auth.uid() or public.has_perm('*'));

-- ── Realtime ────────────────────────────────────────────────────
alter publication supabase_realtime add table public.records, public.members, public.entities, public.targets, public.member_targets, public.settings;

-- ── One-time migration from the legacy kpi_state JSON blob ──────
-- Usage (SQL editor, as service role): select public.import_legacy_state('<json>'::jsonb);
create or replace function public.import_legacy_state(p jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare r jsonb; n_rec int := 0; m jsonb; e text; k text;
begin
  for m in select * from jsonb_array_elements(coalesce(p->'members', '[]')) loop
    insert into public.members (id, name, role_label) values (m->>'id', m->>'name', coalesce(m->>'role', ''))
    on conflict (id) do update set name = excluded.name, role_label = excluded.role_label;
  end loop;
  for e in select * from jsonb_array_elements_text(coalesce(p->'entities', '[]')) loop
    insert into public.entities (id, name) values (e, e) on conflict (id) do nothing;
  end loop;
  for k in select * from jsonb_object_keys(coalesce(p->'targets', '{}')) loop
    insert into public.targets (kpi_key, op, a, b) values (k, p->'targets'->k->>'op', (p->'targets'->k->>'a')::numeric, (p->'targets'->k->>'b')::numeric)
    on conflict (kpi_key) do update set op = excluded.op, a = excluded.a, b = excluded.b;
  end loop;
  for r in select * from jsonb_array_elements(coalesce(p->'social', '[]') || coalesce(p->'design', '[]')) loop
    insert into public.records (type, month, entity, network, member, f, notes, deliverables, source)
    values (coalesce(r->>'type', case when r ? 'network' then 'social' else 'design' end), r->>'month', r->>'entity',
            nullif(r->>'network', ''), nullif(r->>'member', ''), coalesce(r->'f', '{}'), coalesce(r->>'notes', ''),
            coalesce(r->>'deliverables', ''), 'import')
    on conflict do nothing;
    n_rec := n_rec + 1;
  end loop;
  return jsonb_build_object('records', n_rec);
end $$;
revoke execute on function public.import_legacy_state(jsonb) from public, anon, authenticated;
