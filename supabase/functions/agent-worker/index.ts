// ════════════════════════════════════════════════════════════════
// agent-worker — executes delegated tasks (Claude Sonnet via OpenRouter)
//
// Woken by: INSERT trigger on agent_tasks (pg_net), the 1-minute cron, or itself.
// Pipeline per invocation:
//   claim (lease 90 s) → restore checkpoint → loop { LLM step → tools → checkpoint }
//   heartbeat every 20 s extends the lease; if it returns false the task was
//   cancelled/stolen and the worker stops. When the time budget is spent the task
//   yields (back to queue, checkpoint intact) and the worker re-invokes itself.
//   A crash simply lets the lease expire: reap_tasks() re-queues it and the next
//   worker resumes from the last checkpoint, so finished steps are never redone.
// ════════════════════════════════════════════════════════════════
import { admin, loadUser, handle, json, HttpError, SUPABASE_URL, type AgentCtx } from '../_shared/ctx.ts';
import { complete, WORKER_MODEL, type ChatMessage } from '../_shared/llm.ts';
import { toolsFor, specs } from '../_shared/tools.ts';
import { runTool } from '../_shared/engine.ts';
import { workerSystem } from '../_shared/prompts.ts';
import { recordUsage } from '../_shared/usage.ts';

const BUDGET_MS = 110_000;     // stay well under the Edge Function wall clock
const LEASE_S = 90;
const HEARTBEAT_MS = 20_000;
const MAX_STEPS = 16;

Deno.serve(handle(async (req) => {
  const secret = Deno.env.get('CRON_SECRET');
  if (!secret || req.headers.get('x-kibo-cron') !== secret) throw new HttpError(401, 'unauthorised');
  const body = await req.json().catch(() => ({}));
  const sys = admin();
  const worker = `w-${crypto.randomUUID().slice(0, 8)}`;
  const started = Date.now();
  const done: string[] = [];

  // Process tasks until the budget runs low (a specific task first, if asked).
  let first = true;
  while (Date.now() - started < BUDGET_MS - 20_000) {
    const { data: task, error } = await sys.rpc('claim_task', { p_worker: worker, p_lease_seconds: LEASE_S, p_task: first ? body.task_id ?? null : null });
    first = false;
    if (error) throw error;
    if (!task?.id) break;
    const r = await runTask(sys, worker, task, started);
    done.push(`${task.id}:${r}`);
    if (r === 'yielded') { selfKick(task.id); break; }
  }
  return json({ worker, done });
}));

async function runTask(sys: ReturnType<typeof admin>, worker: string, task: any, started: number): Promise<string> {
  const ac = new AbortController();
  let lost = false;
  const hb = setInterval(async () => {
    const { data } = await sys.rpc('task_heartbeat', { p_task: task.id, p_worker: worker, p_lease_seconds: LEASE_S });
    if (data === false) { lost = true; ac.abort(); }
  }, HEARTBEAT_MS);

  // Supabase query builders are lazy: always await (or .then) them, or nothing is sent.
  const log = async (kind: string, data: unknown) => { const { error } = await sys.from('agent_task_events').insert({ task_id: task.id, kind, data }); if (error) console.error('event log failed', error.message); };
  try {
    const u = await loadUser(sys, task.user_id);
    const ctx: AgentCtx = { ...u, db: sys, sys, threadId: task.thread_id, taskId: task.id, actor: 'worker' };
    const tools = toolsFor(ctx, task.tools);
    if (!tools.length) { await sys.rpc('task_finish', { p_task: task.id, p_worker: worker, p_status: 'failed', p_error: 'Aucun outil autorisé pour cet utilisateur.' }); return 'failed'; }

    // Restore the buffer: completed steps are replayed from the checkpoint, not re-executed.
    const cp = task.checkpoint ?? { step: 0, messages: [] as ChatMessage[] };
    const messages: ChatMessage[] = cp.messages?.length ? cp.messages : [{ role: 'user', content: 'Commence la tâche.' }];
    let step: number = cp.step ?? 0;
    if (step > 0) await log('log', { message: `Reprise depuis l’étape ${step}` });

    while (step < MAX_STEPS) {
      if (Date.now() - started > BUDGET_MS) { await sys.rpc('task_yield', { p_task: task.id, p_worker: worker }); return 'yielded'; }
      if (lost) return 'lost';

      const c = await complete(WORKER_MODEL, [{ role: 'system', content: workerSystem(task) }, ...messages], specs(tools), 4096, ac.signal);
      await recordUsage(sys, { userId: task.user_id, threadId: task.thread_id, taskId: task.id, source: 'worker' }, WORKER_MODEL, c);
      const assistant: ChatMessage = { role: 'assistant', content: c.content || null, tool_calls: c.tool_calls.length ? c.tool_calls : undefined };
      messages.push(assistant);

      if (!c.tool_calls.length) {
        await sys.rpc('task_finish', { p_task: task.id, p_worker: worker, p_status: 'succeeded', p_result: { summary: c.content, steps: step } });
        return 'succeeded';
      }
      const emit = (event: string, data: any) => { if (event === 'step' && data.status !== 'running') log('step', { label: data.label, status: data.status, summary: data.summary, tool: data.tool }); };
      const results = await Promise.all(c.tool_calls.map((call) => runTool(ctx, call, emit)));
      c.tool_calls.forEach((call, i) => messages.push({ role: 'tool', tool_call_id: call.id, content: results[i].content }));
      step++;
      const label = c.tool_calls.map((t) => t.function.name).join(', ');
      // progress is an estimate: steps done over the soft cap
      const ok = await sys.rpc('task_checkpoint', { p_task: task.id, p_worker: worker, p_checkpoint: { step, messages }, p_progress: Math.min(0.95, step / 8), p_label: label });
      if (ok.data === false) return 'lost';
    }
    await sys.rpc('task_finish', { p_task: task.id, p_worker: worker, p_status: 'succeeded', p_result: { summary: 'Limite d’étapes atteinte ; résultat partiel dans les propositions créées.', steps: step, partial: true } });
    return 'succeeded';
  } catch (e) {
    if (lost) return 'lost';
    const msg = (e as Error).message;
    console.error('task failed', task.id, msg);
    await log('error', { message: msg });
    await sys.rpc('task_finish', { p_task: task.id, p_worker: worker, p_status: 'failed', p_error: msg });   // retried with backoff until max_attempts
    return 'failed';
  } finally {
    clearInterval(hb);
  }
}

function selfKick(taskId: string) {
  // Fire-and-forget: continue the yielded task in a fresh invocation.
  fetch(`${SUPABASE_URL}/functions/v1/agent-worker`, {
    method: 'POST', headers: { 'Content-Type': 'application/json', 'x-kibo-cron': Deno.env.get('CRON_SECRET')! },
    body: JSON.stringify({ task_id: taskId }),
  }).catch(() => { /* the cron will pick it up */ });
}
