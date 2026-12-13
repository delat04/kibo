-- ════════════════════════════════════════════════════════════════
-- Reports (live WYSIWYG doc per period, frozen versions, schedules,
-- share links) + background plumbing (pg_cron, pg_net).
-- ════════════════════════════════════════════════════════════════

create table public.report_docs (
  id          uuid primary key default gen_random_uuid(),
  kind        text not null check (kind in ('month','quarter','year')),
  period_key  text not null,                 -- '2026-10' | '2026-Q3' | '2026'
  overrides   jsonb not null default '{}',   -- {sectionKey: html} user/agent text edits
  options     jsonb not null default '{}',   -- {hiddenSlides:[], posts:[…], order:[…]}
  updated_by  uuid default auth.uid(),
  updated_via uuid,
  updated_at  timestamptz not null default now(),
  unique (kind, period_key)
);

create table public.report_versions (
  id          uuid primary key default gen_random_uuid(),
  doc_id      uuid not null references public.report_docs (id) on delete cascade,
  version     int not null,
  label       text not null default '',
  status      text not null default 'final' check (status in ('draft','final')),
  source      text not null default 'manual' check (source in ('manual','schedule','agent')),
  overrides   jsonb not null,
  options     jsonb not null default '{}',
  snapshot    jsonb not null,                -- frozen computed data used to render this version
  created_by  uuid default auth.uid(),
  created_at  timestamptz not null default now(),
  unique (doc_id, version)
);

create table public.report_schedules (
  id          uuid primary key default gen_random_uuid(),
  kind        text not null check (kind in ('month','quarter','year')),
  day_of_month int not null default 2 check (day_of_month between 1 and 28),
  hour_utc    int not null default 6 check (hour_utc between 0 and 23),
  enabled     boolean not null default true,
  owner_id    uuid not null default auth.uid(),
  last_run_at timestamptz,
  created_at  timestamptz not null default now(),
  unique (kind)
);

create table public.report_shares (
  token       text primary key default translate(encode(extensions.gen_random_bytes(18), 'base64'), '+/', '-_'),
  version_id  uuid not null references public.report_versions (id) on delete cascade,
  expires_at  timestamptz,
  revoked_at  timestamptz,
  views       int not null default 0,
  created_by  uuid default auth.uid(),
  created_at  timestamptz not null default now()
);

create trigger report_docs_touch before update on public.report_docs for each row execute function public.touch_updated();
create trigger report_docs_audit after insert or update or delete on public.report_docs for each row execute function public.audit_row();

alter table public.report_docs enable row level security;
alter table public.report_versions enable row level security;
alter table public.report_schedules enable row level security;
alter table public.report_shares enable row level security;

create policy rdocs_read on public.report_docs for select to authenticated using (public.has_perm('report.read'));
create policy rdocs_write on public.report_docs for all to authenticated using (public.has_perm('report.write')) with check (public.has_perm('report.write'));
create policy rver_read on public.report_versions for select to authenticated using (public.has_perm('report.read'));
create policy rver_write on public.report_versions for insert to authenticated with check (public.has_perm('report.write'));
create policy rver_delete on public.report_versions for delete to authenticated using (public.has_perm('report.publish'));
create policy rsched_read on public.report_schedules for select to authenticated using (public.has_perm('report.read'));
create policy rsched_write on public.report_schedules for all to authenticated using (public.has_perm('report.schedule')) with check (public.has_perm('report.schedule'));
create policy rshare_read on public.report_shares for select to authenticated using (public.has_perm('report.read'));
create policy rshare_write on public.report_shares for all to authenticated using (public.has_perm('report.publish')) with check (public.has_perm('report.publish'));

-- Save a version atomically with the next version number.
create or replace function public.report_save_version(p_doc uuid, p_label text, p_snapshot jsonb, p_status text default 'final', p_source text default 'manual')
returns public.report_versions
language plpgsql security invoker set search_path = public as $$
declare d public.report_docs; v public.report_versions;
begin
  select * into d from public.report_docs where id = p_doc;
  if d.id is null then raise exception 'report doc not found'; end if;
  insert into public.report_versions (doc_id, version, label, status, source, overrides, options, snapshot)
  values (p_doc, coalesce((select max(version) from public.report_versions where doc_id = p_doc), 0) + 1,
          coalesce(p_label, ''), p_status, p_source, d.overrides, d.options, p_snapshot)
  returning * into v;
  return v;
end $$;

-- Public share link: anon can read exactly one frozen version through this.
create or replace function public.get_shared_report(p_token text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare s public.report_shares; v public.report_versions; d public.report_docs; company jsonb;
begin
  select * into s from public.report_shares where token = p_token;
  if s.token is null or s.revoked_at is not null or (s.expires_at is not null and s.expires_at < now()) then
    return null;
  end if;
  update public.report_shares set views = views + 1 where token = p_token;
  select * into v from public.report_versions where id = s.version_id;
  select * into d from public.report_docs where id = v.doc_id;
  select value into company from public.settings where key = 'company';
  return jsonb_build_object('kind', d.kind, 'period_key', d.period_key, 'version', v.version, 'label', v.label,
    'created_at', v.created_at, 'overrides', v.overrides, 'options', v.options, 'snapshot', v.snapshot, 'company', company);
end $$;
grant execute on function public.get_shared_report(text) to anon, authenticated;

-- ── Background plumbing ─────────────────────────────────────────
create extension if not exists pg_cron;
create extension if not exists pg_net;

-- Private config (not exposed through the API). Fill after deploy:
--   insert into private.config values ('functions_url','https://<ref>.supabase.co/functions/v1'),('cron_secret','<random>')
--   on conflict (key) do update set value = excluded.value;
create schema if not exists private;
create table if not exists private.config (key text primary key, value text not null);
revoke all on schema private from public, anon, authenticated;

create or replace function private.cfg(p_key text) returns text language sql stable security definer set search_path = private as $$
  select value from private.config where key = p_key
$$;

-- Wake a worker (fire-and-forget HTTP call to the agent-worker Edge Function).
create or replace function public.kick_worker(p_task uuid default null) returns void
language plpgsql security definer set search_path = public as $$
declare v_url text := private.cfg('functions_url'); v_secret text := private.cfg('cron_secret');
begin
  if v_url is null or v_secret is null then return; end if;
  perform net.http_post(
    url := v_url || '/agent-worker',
    headers := jsonb_build_object('Content-Type', 'application/json', 'x-kibo-cron', v_secret),
    body := jsonb_build_object('task_id', p_task),
    timeout_milliseconds := 2000);
end $$;
revoke execute on function public.kick_worker(uuid) from public, anon, authenticated;

-- New task → wake a worker immediately.
create or replace function public.on_task_queued() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.status = 'queued' and new.run_after <= now() then perform public.kick_worker(new.id); end if;
  return new;
end $$;
create trigger agent_tasks_kick after insert on public.agent_tasks for each row execute function public.on_task_queued();

-- Scheduled report drafts: enqueue a worker task per due schedule.
create or replace function public.run_report_schedules() returns int
language plpgsql security definer set search_path = public as $$
declare s public.report_schedules; n int := 0; v_period text; d date := (now() at time zone 'utc')::date;
begin
  for s in select * from public.report_schedules
            where enabled and extract(day from d) = day_of_month and extract(hour from now() at time zone 'utc') = hour_utc
              and (last_run_at is null or last_run_at < date_trunc('day', now())) loop
    v_period := case s.kind
      when 'month' then to_char(d - interval '1 month', 'YYYY-MM')
      when 'quarter' then to_char(d - interval '3 month', 'YYYY') || '-Q' || extract(quarter from d - interval '3 month')
      else to_char(d - interval '1 year', 'YYYY') end;
    -- only run quarter/year schedules at the start of the period
    continue when s.kind = 'quarter' and extract(month from d)::int not in (1, 4, 7, 10);
    continue when s.kind = 'year' and extract(month from d)::int <> 1;
    insert into public.agent_tasks (user_id, title, goal, tools, input, priority)
    values (s.owner_id, 'Brouillon du rapport ' || v_period,
            'Prépare le brouillon du rapport ' || s.kind || ' ' || v_period || ' : vérifie les données manquantes, rédige les analyses de chaque section à partir des chiffres, puis enregistre une version brouillon.',
            array['kpi_query','kpi_compare','kpi_trend','records_find','data_quality_check','report_get','report_section_update','report_version_save'],
            jsonb_build_object('kind', s.kind, 'period_key', v_period, 'source', 'schedule'), 1);
    update public.report_schedules set last_run_at = now() where id = s.id;
    n := n + 1;
  end loop;
  return n;
end $$;

-- Cron jobs: reap dead workers + wake idle queue every minute; schedules hourly.
select cron.schedule('kibo-reap-tasks', '* * * * *', $$
  select public.reap_tasks();
  select public.kick_worker(null) where exists (select 1 from public.agent_tasks where status = 'queued' and run_after <= now());
$$);
select cron.schedule('kibo-report-schedules', '5 * * * *', $$ select public.run_report_schedules(); $$);
select cron.schedule('kibo-expire-actions', '*/15 * * * *', $$
  update public.agent_actions set status = 'expired' where status = 'pending' and created_at < now() - interval '7 days';
$$);

-- Live report edits (agent → open report pages)
alter publication supabase_realtime add table public.report_docs;
