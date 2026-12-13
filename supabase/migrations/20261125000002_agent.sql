-- ════════════════════════════════════════════════════════════════
-- Agent layer: master/worker orchestration
--
--   agent_threads / agent_messages  conversation (context lives with the master)
--   agent_actions                   every write the agent wants to make:
--                                   pending → applied | rejected | failed → undone
--   agent_tool_policies             admin choice per tool (and optionally per role):
--                                   auto | confirm | disabled
--   agent_tasks                     the worker queue. A worker claims a task with a
--                                   lease, heartbeats to extend it, and writes a
--                                   checkpoint after every step. If it dies, the lease
--                                   expires, the reaper re-queues the task and the
--                                   next worker resumes from the checkpoint.
--   agent_task_events               step/heartbeat/log stream (realtime → task tray)
-- ════════════════════════════════════════════════════════════════

create table public.agent_threads (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null default auth.uid() references auth.users (id) on delete cascade,
  title       text not null default 'Nouvelle conversation',
  summary     text,                         -- rolling summary written by the master when the thread grows
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);
create index agent_threads_user_idx on public.agent_threads (user_id, updated_at desc);

create table public.agent_messages (
  id          uuid primary key default gen_random_uuid(),
  thread_id   uuid not null references public.agent_threads (id) on delete cascade,
  role        text not null check (role in ('user','assistant','tool')),
  content     jsonb not null,               -- OpenAI-compatible message (OpenRouter) incl. tool_calls
  ui          jsonb,                        -- display data: steps, artifacts, attachments, ui snapshot digest
  model       text,
  usage       jsonb,
  created_at  timestamptz not null default now()
);
create index agent_messages_thread_idx on public.agent_messages (thread_id, created_at);

create table public.agent_tool_policies (
  id          uuid primary key default gen_random_uuid(),
  role_id     uuid references public.roles (id) on delete cascade,   -- null = default for everyone
  tool        text not null,
  mode        text not null check (mode in ('auto','confirm','disabled')),
  updated_by  uuid default auth.uid(),
  updated_at  timestamptz not null default now()
);
create unique index agent_tool_policies_uq on public.agent_tool_policies (coalesce(role_id, '00000000-0000-0000-0000-000000000000'::uuid), tool);

create table public.agent_actions (
  id          uuid primary key default gen_random_uuid(),
  thread_id   uuid references public.agent_threads (id) on delete set null,
  task_id     uuid,
  user_id     uuid not null,                -- on whose behalf (permissions are checked for this user)
  tool        text not null,
  args        jsonb not null,
  title       text not null,                -- human summary: « Mettre à jour la cible du taux d’engagement »
  preview     jsonb not null default '{}',  -- {changes:[{table,label,field,before,after}]}
  mode        text not null check (mode in ('auto','confirm')),
  status      text not null default 'pending' check (status in ('pending','applied','rejected','failed','undone','expired')),
  result      jsonb,
  error       text,
  decided_by  uuid,
  decided_at  timestamptz,
  created_at  timestamptz not null default now()
);
create index agent_actions_thread_idx on public.agent_actions (thread_id, created_at);
create index agent_actions_pending_idx on public.agent_actions (user_id) where status = 'pending';

create table public.agent_tasks (
  id             uuid primary key default gen_random_uuid(),
  thread_id      uuid references public.agent_threads (id) on delete cascade,
  parent_id      uuid references public.agent_tasks (id) on delete cascade,
  user_id        uuid not null,
  title          text not null,
  goal           text not null,             -- self-contained brief written by the master
  tools          text[] not null,           -- allow-list handed to the worker
  input          jsonb not null default '{}',   -- context slice the master chose to pass
  status         text not null default 'queued'
                   check (status in ('queued','running','succeeded','failed','cancelled','dead')),
  priority       int not null default 0,
  attempts       int not null default 0,
  max_attempts   int not null default 4,
  worker_id      text,
  lease_until    timestamptz,
  heartbeat_at   timestamptz,
  checkpoint     jsonb,                      -- {step, messages, partial, notes}
  progress       numeric not null default 0 check (progress between 0 and 1),
  progress_label text,
  result         jsonb,
  error          text,
  run_after      timestamptz not null default now(),
  created_at     timestamptz not null default now(),
  started_at     timestamptz,
  finished_at    timestamptz
);
create index agent_tasks_ready_idx on public.agent_tasks (priority desc, created_at) where status = 'queued';
create index agent_tasks_thread_idx on public.agent_tasks (thread_id, created_at);
create index agent_tasks_lease_idx on public.agent_tasks (lease_until) where status = 'running';

create table public.agent_task_events (
  id         bigint generated always as identity primary key,
  task_id    uuid not null references public.agent_tasks (id) on delete cascade,
  at         timestamptz not null default now(),
  kind       text not null check (kind in ('claimed','heartbeat','step','checkpoint','retry','error','done','log')),
  data       jsonb not null default '{}'
);
create index agent_task_events_task_idx on public.agent_task_events (task_id, id);

-- ── Queue primitives (called by the worker with the service role) ─
-- Claim the next ready task, or resume a specific one. SKIP LOCKED makes
-- concurrent workers safe; the lease is the crash detector.
create or replace function public.claim_task(p_worker text, p_lease_seconds int default 90, p_task uuid default null)
returns public.agent_tasks
language plpgsql security definer set search_path = public as $$
declare t public.agent_tasks;
begin
  select * into t from public.agent_tasks
   where status = 'queued' and run_after <= now() and (p_task is null or id = p_task)
   order by priority desc, created_at
   for update skip locked limit 1;
  if t.id is null then return null; end if;

  update public.agent_tasks
     set status = 'running', worker_id = p_worker, attempts = attempts + 1,
         lease_until = now() + make_interval(secs => p_lease_seconds), heartbeat_at = now(),
         started_at = coalesce(started_at, now())
   where id = t.id returning * into t;
  insert into public.agent_task_events (task_id, kind, data)
  values (t.id, 'claimed', jsonb_build_object('worker', p_worker, 'attempt', t.attempts, 'resume_step', t.checkpoint->'step'));
  return t;
end $$;

-- Heartbeat: extends the lease only if this worker still owns the task.
-- Returns false when the task was cancelled or stolen, so the worker stops.
create or replace function public.task_heartbeat(p_task uuid, p_worker text, p_progress numeric default null, p_label text default null, p_lease_seconds int default 90)
returns boolean
language plpgsql security definer set search_path = public as $$
declare ok boolean;
begin
  update public.agent_tasks
     set heartbeat_at = now(), lease_until = now() + make_interval(secs => p_lease_seconds),
         progress = coalesce(p_progress, progress), progress_label = coalesce(p_label, progress_label)
   where id = p_task and worker_id = p_worker and status = 'running'
  returning true into ok;
  if coalesce(ok, false) then
    insert into public.agent_task_events (task_id, kind, data) values (p_task, 'heartbeat', jsonb_build_object('progress', p_progress, 'label', p_label));
  end if;
  return coalesce(ok, false);
end $$;

-- Checkpoint: the worker's buffer. Written after every completed step so a
-- crash loses at most the step in flight.
create or replace function public.task_checkpoint(p_task uuid, p_worker text, p_checkpoint jsonb, p_progress numeric default null, p_label text default null)
returns boolean
language plpgsql security definer set search_path = public as $$
declare ok boolean;
begin
  update public.agent_tasks
     set checkpoint = p_checkpoint, heartbeat_at = now(), lease_until = greatest(lease_until, now() + interval '60 seconds'),
         progress = coalesce(p_progress, progress), progress_label = coalesce(p_label, progress_label)
   where id = p_task and worker_id = p_worker and status = 'running'
  returning true into ok;
  if coalesce(ok, false) then
    insert into public.agent_task_events (task_id, kind, data) values (p_task, 'checkpoint', jsonb_build_object('step', p_checkpoint->'step', 'label', p_label));
  end if;
  return coalesce(ok, false);
end $$;

-- Yield: the worker hit its time budget; put the task back with its checkpoint
-- so the next invocation continues where it left off (does not burn an attempt).
create or replace function public.task_yield(p_task uuid, p_worker text) returns void
language plpgsql security definer set search_path = public as $$
begin
  update public.agent_tasks set status = 'queued', worker_id = null, lease_until = null, attempts = greatest(attempts - 1, 0)
   where id = p_task and worker_id = p_worker and status = 'running';
end $$;

create or replace function public.task_finish(p_task uuid, p_worker text, p_status text, p_result jsonb default null, p_error text default null)
returns void
language plpgsql security definer set search_path = public as $$
declare t public.agent_tasks;
begin
  select * into t from public.agent_tasks where id = p_task for update;
  if t.worker_id is distinct from p_worker or t.status <> 'running' then return; end if;

  if p_status = 'failed' and t.attempts < t.max_attempts then
    -- transient failure: back off and retry from the checkpoint
    update public.agent_tasks set status = 'queued', worker_id = null, lease_until = null, error = p_error,
           run_after = now() + make_interval(secs => least(300, 5 * power(2, t.attempts)::int))
     where id = p_task;
    insert into public.agent_task_events (task_id, kind, data) values (p_task, 'retry', jsonb_build_object('error', p_error, 'attempt', t.attempts));
  else
    update public.agent_tasks
       set status = case when p_status = 'failed' then 'dead' else p_status end,
           result = p_result, error = p_error, progress = case when p_status = 'succeeded' then 1 else progress end,
           finished_at = now(), lease_until = null
     where id = p_task;
    insert into public.agent_task_events (task_id, kind, data) values (p_task, 'done', jsonb_build_object('status', p_status, 'error', p_error));
  end if;
end $$;

-- Reaper: tasks whose lease expired (worker crashed / timed out) go back to the
-- queue with their checkpoint intact, or die after max_attempts.
create or replace function public.reap_tasks() returns int
language plpgsql security definer set search_path = public as $$
declare n int := 0; t record;
begin
  for t in select id, attempts, max_attempts from public.agent_tasks where status = 'running' and lease_until < now() for update skip locked loop
    if t.attempts >= t.max_attempts then
      update public.agent_tasks set status = 'dead', error = coalesce(error, 'worker lost (lease expired)'), finished_at = now() where id = t.id;
      insert into public.agent_task_events (task_id, kind, data) values (t.id, 'done', '{"status":"dead","reason":"lease expired"}');
    else
      update public.agent_tasks set status = 'queued', worker_id = null, lease_until = null where id = t.id;
      insert into public.agent_task_events (task_id, kind, data) values (t.id, 'retry', '{"reason":"lease expired"}');
    end if;
    n := n + 1;
  end loop;
  return n;
end $$;

revoke execute on function public.claim_task(text, int, uuid), public.task_heartbeat(uuid, text, numeric, text, int),
  public.task_checkpoint(uuid, text, jsonb, numeric, text), public.task_yield(uuid, text),
  public.task_finish(uuid, text, text, jsonb, text), public.reap_tasks() from public, anon, authenticated;

-- User-facing: cancel / retry own tasks
create or replace function public.cancel_task(p_task uuid) returns void
language sql security definer set search_path = public as $$
  update public.agent_tasks set status = 'cancelled', finished_at = now(), lease_until = null
   where id = p_task and user_id = auth.uid() and status in ('queued','running');
$$;
create or replace function public.retry_task(p_task uuid) returns void
language sql security definer set search_path = public as $$
  update public.agent_tasks set status = 'queued', attempts = 0, error = null, run_after = now(), finished_at = null
   where id = p_task and user_id = auth.uid() and status in ('failed','dead','cancelled');
$$;

-- Undo every change an applied agent action made (reverse order).
create or replace function public.undo_action(p_action uuid) returns int
language plpgsql security definer set search_path = public as $$
declare a public.agent_actions; c record; n int := 0;
begin
  select * into a from public.agent_actions where id = p_action for update;
  if a.id is null then raise exception 'action not found'; end if;
  if a.status <> 'applied' then raise exception 'action is %, not applied', a.status; end if;
  if not (a.user_id = auth.uid() or public.has_perm('*')) then raise exception 'not allowed'; end if;
  for c in select id from public.change_log where action_id = p_action and undone_at is null order by id desc loop
    perform public.revert_change(c.id); n := n + 1;
  end loop;
  update public.agent_actions set status = 'undone', decided_by = auth.uid(), decided_at = now() where id = p_action;
  return n;
end $$;

-- ── RLS ─────────────────────────────────────────────────────────
alter table public.agent_threads enable row level security;
alter table public.agent_messages enable row level security;
alter table public.agent_tool_policies enable row level security;
alter table public.agent_actions enable row level security;
alter table public.agent_tasks enable row level security;
alter table public.agent_task_events enable row level security;

create policy threads_own on public.agent_threads for all to authenticated using (user_id = auth.uid()) with check (user_id = auth.uid());
create policy messages_own on public.agent_messages for select to authenticated
  using (exists (select 1 from public.agent_threads t where t.id = thread_id and t.user_id = auth.uid()));
create policy policies_read on public.agent_tool_policies for select to authenticated using (true);
create policy policies_write on public.agent_tool_policies for all to authenticated using (public.has_perm('agent.policy')) with check (public.has_perm('agent.policy'));
create policy actions_own on public.agent_actions for select to authenticated using (user_id = auth.uid() or public.has_perm('*'));
create policy tasks_own on public.agent_tasks for select to authenticated using (user_id = auth.uid());
create policy task_events_own on public.agent_task_events for select to authenticated
  using (exists (select 1 from public.agent_tasks t where t.id = task_id and t.user_id = auth.uid()));

alter publication supabase_realtime add table public.agent_actions, public.agent_tasks, public.agent_task_events;

-- Defaults: reads are free (no policy needed); writes need confirmation unless an admin flips them.
insert into public.agent_tool_policies (role_id, tool, mode) values
  (null, 'records_upsert', 'confirm'), (null, 'records_delete', 'confirm'), (null, 'records_bulk_upsert', 'confirm'),
  (null, 'targets_set', 'confirm'), (null, 'member_targets_set', 'confirm'),
  (null, 'members_upsert', 'confirm'), (null, 'entities_upsert', 'confirm'),
  (null, 'report_section_update', 'auto'), (null, 'report_version_save', 'confirm'),
  (null, 'report_schedule_set', 'confirm'), (null, 'report_share_create', 'confirm'),
  (null, 'settings_update', 'confirm');
