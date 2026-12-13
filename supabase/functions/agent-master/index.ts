// ════════════════════════════════════════════════════════════════
// agent-master — the orchestrator (Claude Opus via OpenRouter)
// POST { thread_id?, message, attachments?, ui, mode } → text/event-stream
// Events: thread · text · step · action · task · ui · artifact · error · done
// ════════════════════════════════════════════════════════════════
import { authenticate, asUser, loadUser, handle, CORS, HttpError, type AgentCtx } from '../_shared/ctx.ts';
import { stream, MASTER_MODEL, type ChatMessage, type ToolCall } from '../_shared/llm.ts';
import { toolsFor, specs } from '../_shared/tools.ts';
import { runTool, type StepResult } from '../_shared/engine.ts';
import { masterSystem } from '../_shared/prompts.ts';
import { recordUsage, addUsage } from '../_shared/usage.ts';

const MAX_TURNS = 10;
const HISTORY = 30;               // messages kept verbatim; older ones are summarised
const WAIT_MS = 90_000;

Deno.serve(handle(async (req) => {
  if (req.method !== 'POST') throw new HttpError(405, 'POST only');
  const { jwt, sys, user } = await authenticate(req);
  const body = await req.json();
  const text = String(body.message ?? '').trim();
  if (!text) throw new HttpError(400, 'Message vide');

  const u = await loadUser(sys, user.id);
  if (!u.perms.includes('*') && !u.perms.includes('agent.use')) throw new HttpError(403, 'Votre rôle n’a pas accès à l’agent.');

  // Thread
  let threadId: string | null = body.thread_id ?? null;
  let summary: string | null = null;
  if (threadId) {
    const { data: t } = await sys.from('agent_threads').select('id,user_id,summary').eq('id', threadId).maybeSingle();
    if (!t || t.user_id !== user.id) threadId = null; else summary = t.summary;
  }
  let newThread = false;
  if (!threadId) {
    const { data: t, error } = await sys.from('agent_threads').insert({ user_id: user.id, title: text.slice(0, 70) }).select('id,title').single();
    if (error) throw error;
    threadId = t.id; newThread = true;
  }

  const ctx: AgentCtx = { ...u, db: asUser(jwt), sys, threadId, taskId: null, actor: 'master' };

  const enc = new TextEncoder();
  const ac = new AbortController();
  const out = new ReadableStream({
    async start(controller) {
      const emit = (event: string, data: unknown) => {
        try { controller.enqueue(enc.encode(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`)); } catch { /* client gone */ }
      };
      const ping = setInterval(() => { try { controller.enqueue(enc.encode(': ping\n\n')); } catch { /* closed */ } }, 15000);
      try {
        emit('thread', { id: threadId, title: newThread ? text.slice(0, 70) : undefined, updated_at: new Date().toISOString() });
        await converse(ctx, text, body, summary, emit, ac.signal);
      } catch (e) {
        console.error(e);
        emit('error', { message: (e as Error).message });
      } finally {
        clearInterval(ping);
        try { controller.close(); } catch { /* already closed */ }
      }
    },
    cancel() { ac.abort(); },
  });
  return new Response(out, { headers: { ...CORS, 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache', Connection: 'keep-alive' } });
}));

async function converse(ctx: AgentCtx, text: string, body: any, summary: string | null, emit: (e: string, d: unknown) => void, signal: AbortSignal) {
  const sys = ctx.sys;
  // History (only complete exchanges: start the window on a user message)
  const { data: rows } = await sys.from('agent_messages').select('role,content').eq('thread_id', ctx.threadId).order('created_at', { ascending: false }).limit(HISTORY);
  const hist = (rows ?? []).reverse().map((r: any) => r.content as ChatMessage);
  while (hist.length && hist[0].role !== 'user') hist.shift();

  const attachments = Array.isArray(body.attachments) ? body.attachments.slice(0, 8) : [];
  const userContent = attachments.length
    ? `${text}\n\n<attachments>\n${JSON.stringify(attachments).slice(0, 12000)}\n</attachments>`
    : text;
  const userMsg: ChatMessage = { role: 'user', content: userContent };
  await sys.from('agent_messages').insert({ thread_id: ctx.threadId, role: 'user', content: userMsg, ui: { attachments } });

  const tools = toolsFor(ctx);
  const messages: ChatMessage[] = [
    { role: 'system', content: masterSystem(ctx, body.ui, summary) },
    ...hist,
    userMsg,
  ];
  const ui = { steps: [] as any[], actionIds: [] as string[], taskIds: [] as string[], artifacts: [] as any[] };
  const trackedEmit = (event: string, data: any) => {
    if (event === 'step') { const s = ui.steps.find((x) => x.id === data.id); if (s) Object.assign(s, data); else ui.steps.push({ ...data }); }
    if (event === 'action' && !ui.actionIds.includes(data.id)) ui.actionIds.push(data.id);
    if (event === 'task' && !ui.taskIds.includes(data.id)) ui.taskIds.push(data.id);
    emit(event, data);
  };

  let usage: Record<string, any> = {};
  let finalText = '';
  for (let turn = 0; turn < MAX_TURNS; turn++) {
    const c = await stream(MASTER_MODEL, messages, specs(tools), (d) => emit('text', { delta: d }), body.mode === 'deep' ? 8000 : 4096, signal);
    usage = addUsage(usage, c.usage);
    await recordUsage(sys, { userId: ctx.userId, threadId: ctx.threadId, source: 'master' }, MASTER_MODEL, c);
    const assistant: ChatMessage = { role: 'assistant', content: c.content || null, tool_calls: c.tool_calls.length ? c.tool_calls : undefined };
    messages.push(assistant);
    finalText += c.content;

    if (!c.tool_calls.length) {
      await sys.from('agent_messages').insert({ thread_id: ctx.threadId, role: 'assistant', content: assistant, ui, model: MASTER_MODEL, usage });
      break;
    }
    await sys.from('agent_messages').insert({ thread_id: ctx.threadId, role: 'assistant', content: assistant, model: MASTER_MODEL });
    if (c.content) emit('text', { delta: '\n\n' });

    // Independent tool calls run in parallel
    const results = await Promise.all(c.tool_calls.map((call) => runTool(ctx, call, trackedEmit, { delegate: (a, call) => delegate(ctx, a, call, trackedEmit) })));
    for (let i = 0; i < c.tool_calls.length; i++) {
      const toolMsg: ChatMessage = { role: 'tool', tool_call_id: c.tool_calls[i].id, content: results[i].content };
      messages.push(toolMsg);
      await sys.from('agent_messages').insert({ thread_id: ctx.threadId, role: 'tool', content: toolMsg });
    }
    if (turn === MAX_TURNS - 1) emit('text', { delta: '\n\n_(Limite d’étapes atteinte : reformulez ou précisez la demande.)_' });
  }

  await sys.from('agent_threads').update({ updated_at: new Date().toISOString() }).eq('id', ctx.threadId);
  emit('done', { usage });
  // Keep long threads cheap: summarise in the background once they grow.
  if ((await sys.from('agent_messages').select('id', { count: 'exact', head: true }).eq('thread_id', ctx.threadId)).count! > HISTORY * 1.5 && finalText) {
    queueMicrotask(() => summarise(ctx).catch(console.error));
  }
}

/** tasks_delegate: enqueue a worker task; optionally wait for its result. */
async function delegate(ctx: AgentCtx, a: any, _call: ToolCall, emit: (e: string, d: unknown) => void): Promise<StepResult> {
  const allowed = toolsFor({ ...ctx, actor: 'worker' }, a.tools).map((t) => t.name);
  if (!allowed.length) return { content: JSON.stringify({ error: 'Aucun des outils demandés n’est autorisé pour ce worker.' }), ok: false, summary: 'aucun outil autorisé' };
  const { data: task, error } = await ctx.sys.from('agent_tasks').insert({
    thread_id: ctx.threadId, user_id: ctx.userId, title: a.title, goal: a.goal, tools: allowed, input: a.input ?? {},
  }).select('id,title,status,progress,created_at').single();
  if (error) throw new Error(error.message);
  emit('task', task);
  if (!a.wait) {
    return { content: JSON.stringify({ task_id: task.id, status: 'queued', note: 'Le worker travaille en arrière-plan ; l’utilisateur suit la progression dans le panneau des tâches.' }), ok: true, summary: 'en file', taskId: task.id };
  }
  const t0 = Date.now();
  let last: any = task;
  while (Date.now() - t0 < WAIT_MS) {
    await new Promise((r) => setTimeout(r, 2000));
    const { data } = await ctx.sys.from('agent_tasks').select('id,title,status,progress,progress_label,attempts,heartbeat_at,result,error').eq('id', task.id).single();
    if (data && (data.progress !== last.progress || data.status !== last.status)) emit('task', data);
    last = data;
    if (!data || ['succeeded', 'failed', 'dead', 'cancelled'].includes(data.status)) break;
  }
  const done = last.status === 'succeeded';
  return {
    content: JSON.stringify(done ? { task_id: task.id, status: 'succeeded', result: last.result } : { task_id: task.id, status: last.status, progress: last.progress, error: last.error, note: 'Pas encore terminé : le résultat arrivera dans le panneau des tâches.' }),
    ok: done || ['queued', 'running'].includes(last.status), summary: last.status, taskId: task.id,
  };
}

async function summarise(ctx: AgentCtx) {
  const { complete, WORKER_MODEL } = await import('../_shared/llm.ts');
  const { data } = await ctx.sys.from('agent_messages').select('role,content').eq('thread_id', ctx.threadId).in('role', ['user', 'assistant']).order('created_at').limit(80);
  const transcript = (data ?? []).map((m: any) => `${m.role}: ${typeof m.content.content === 'string' ? m.content.content : ''}`).filter((l) => l.length > 8).join('\n').slice(-30000);
  const c = await complete(WORKER_MODEL, [
    { role: 'system', content: 'Résume cette conversation en 10 lignes maximum : demandes, décisions, chiffres clés, actions appliquées ou en attente. Français.' },
    { role: 'user', content: transcript },
  ], [], 800);
  await recordUsage(ctx.sys, { userId: ctx.userId, threadId: ctx.threadId, source: 'summary' }, WORKER_MODEL, c);
  await ctx.sys.from('agent_threads').update({ summary: c.content }).eq('id', ctx.threadId);
}
