-- AI usage ledger: one row per Claude call made through OpenRouter (agent, workers, thread summaries).
-- Cost = OpenRouter credits charged (cost_usd) + what the provider billed on the BYOK key (upstream_cost_usd).
create table public.agent_usage (
  id                 bigint generated always as identity primary key,
  created_at         timestamptz not null default now(),
  user_id            uuid references auth.users (id) on delete set null,
  thread_id          uuid references public.agent_threads (id) on delete set null,
  task_id            uuid references public.agent_tasks (id) on delete set null,
  source             text not null check (source in ('master','worker','summary')),
  model              text not null,
  generation_id      text,
  prompt_tokens      int not null default 0,
  completion_tokens  int not null default 0,
  cached_tokens      int not null default 0,
  cache_write_tokens int not null default 0,
  reasoning_tokens   int not null default 0,
  cost_usd           numeric(14,8),          -- OpenRouter credits (0 for BYOK calls within the free quota)
  upstream_cost_usd  numeric(14,8),          -- billed by Anthropic on the BYOK key
  byok               boolean not null default false
);
create index agent_usage_created_idx on public.agent_usage (created_at desc);
create index agent_usage_user_idx on public.agent_usage (user_id, created_at desc);

alter table public.agent_usage enable row level security;
-- everyone sees their own consumption; admins (settings.write) see the whole workspace
create policy agent_usage_read on public.agent_usage for select to authenticated
  using (user_id = auth.uid() or public.has_perm('settings.write'));
grant select on public.agent_usage to authenticated;
grant all on public.agent_usage to service_role;

-- History before the ledger: replies of the agent that kept their (summed) token counts; cost unknown.
insert into public.agent_usage (created_at, user_id, thread_id, source, model, prompt_tokens, completion_tokens, cost_usd)
select m.created_at, t.user_id, m.thread_id, 'master', coalesce(m.model, 'anthropic/claude-opus-5.5'),
       coalesce((m.usage->>'prompt_tokens')::numeric, 0)::int, coalesce((m.usage->>'completion_tokens')::numeric, 0)::int, null
from public.agent_messages m join public.agent_threads t on t.id = m.thread_id
where m.usage ? 'prompt_tokens';

-- Aggregates for the "Consommation IA" settings tab (security invoker: RLS decides which rows count).
create or replace function public.agent_usage_stats(p_days int default 30)
returns jsonb language sql stable security invoker set search_path = public as $$
  with u as (
    select a.*, coalesce(a.cost_usd, 0) + coalesce(a.upstream_cost_usd, 0) as total_cost,
           (a.cost_usd is null and a.upstream_cost_usd is null) as unpriced
    from public.agent_usage a
    where p_days is null or a.created_at >= now() - make_interval(days => p_days)
  )
  select jsonb_build_object(
    'totals', (select jsonb_build_object(
        'calls', count(*), 'prompt', coalesce(sum(prompt_tokens), 0), 'completion', coalesce(sum(completion_tokens), 0),
        'cached', coalesce(sum(cached_tokens), 0), 'reasoning', coalesce(sum(reasoning_tokens), 0),
        'cost', coalesce(sum(total_cost), 0), 'openrouter', coalesce(sum(cost_usd), 0), 'upstream', coalesce(sum(upstream_cost_usd), 0),
        'unpriced', count(*) filter (where unpriced), 'threads', count(distinct thread_id), 'tasks', count(distinct task_id)) from u),
    'by_day', coalesce((select jsonb_agg(d order by d->>'day') from (
        select jsonb_build_object('day', to_char(date_trunc('day', created_at at time zone 'Europe/Paris'), 'YYYY-MM-DD'),
          'cost', sum(total_cost), 'prompt', sum(prompt_tokens), 'completion', sum(completion_tokens), 'calls', count(*)) d
        from u group by date_trunc('day', created_at at time zone 'Europe/Paris')) x), '[]'::jsonb),
    'by_model', coalesce((select jsonb_agg(d order by (d->>'cost')::numeric desc) from (
        select jsonb_build_object('model', model, 'calls', count(*), 'prompt', sum(prompt_tokens), 'completion', sum(completion_tokens),
          'cached', sum(cached_tokens), 'cost', sum(total_cost)) d from u group by model) x), '[]'::jsonb),
    'by_source', coalesce((select jsonb_agg(d order by (d->>'cost')::numeric desc) from (
        select jsonb_build_object('source', source, 'calls', count(*), 'prompt', sum(prompt_tokens), 'completion', sum(completion_tokens),
          'cost', sum(total_cost)) d from u group by source) x), '[]'::jsonb),
    'by_user', coalesce((select jsonb_agg(d order by (d->>'cost')::numeric desc) from (
        select jsonb_build_object('user_id', u.user_id, 'name', coalesce(nullif(p.full_name, ''), p.email, 'Utilisateur supprimé'), 'calls', count(*),
          'tokens', sum(u.prompt_tokens + u.completion_tokens), 'cost', sum(u.total_cost)) d
        from u left join public.profiles p on p.id = u.user_id group by u.user_id, p.full_name, p.email) x), '[]'::jsonb)
  )
$$;
grant execute on function public.agent_usage_stats(int) to authenticated;
