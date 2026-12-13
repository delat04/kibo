// Tool execution shared by master and workers: dispatch, write-policy gate,
// action bookkeeping, and emitted events for the UI.
import type { AgentCtx } from './ctx.ts';
import { can } from './ctx.ts';
import { TOOL, ToolError, truncate, invalidate, type ToolDef } from './tools.ts';
import type { ToolCall } from './llm.ts';

export type Emit = (event: string, data: unknown) => void;

export interface StepResult { content: string; ok: boolean; summary: string; actionId?: string; taskId?: string }

function parseArgs(call: ToolCall) {
  try { return call.function.arguments ? JSON.parse(call.function.arguments) : {}; }
  catch { throw new ToolError('Arguments JSON invalides. Renvoie un objet JSON valide conforme au schéma.'); }
}

/** Execute one tool call. Never throws: errors become tool results the model can act on. */
export async function runTool(ctx: AgentCtx, call: ToolCall, emit: Emit, hooks: { delegate?: (a: any, call: ToolCall) => Promise<StepResult> } = {}): Promise<StepResult> {
  const t: ToolDef | undefined = TOOL[call.function.name];
  const stepId = call.id;
  if (!t) return { content: `Outil inconnu « ${call.function.name} ».`, ok: false, summary: 'outil inconnu' };
  let args: any = {};
  try {
    args = parseArgs(call);
    emit('step', { id: stepId, tool: t.name, area: t.area, kind: t.kind, label: t.label(args), status: 'running' });
    if (!can(ctx, t.perm)) throw new ToolError(`Ton rôle (${ctx.roleName}) n’a pas la permission « ${t.perm} ». Explique-le à l’utilisateur.`);

    let out: StepResult;
    if (t.kind === 'read' || (t.kind === 'orchestrate' && t.run)) {
      const res = await t.run!(ctx, args);
      out = { content: truncate(res), ok: true, summary: summarize(res) };
    } else if (t.kind === 'ui') {
      emit('ui', { tool: t.name, args });
      out = { content: JSON.stringify({ ok: true, note: 'Exécuté dans le navigateur de l’utilisateur.' }), ok: true, summary: 'fait' };
    } else if (t.kind === 'orchestrate') {
      if (!hooks.delegate) throw new ToolError('Délégation indisponible ici.');
      out = await hooks.delegate(args, call);
    } else {
      out = await proposeWrite(ctx, t, args, emit);
    }
    emit('step', { id: stepId, status: out.ok ? (out.actionId && out.summary === 'en attente' ? 'awaiting_confirmation' : 'succeeded') : 'failed', summary: out.summary, action_id: out.actionId, task_id: out.taskId });
    return out;
  } catch (e) {
    const msg = e instanceof ToolError ? e.message : `Erreur interne : ${(e as Error).message}`;
    if (!(e instanceof ToolError)) console.error(t.name, e);
    emit('step', { id: stepId, tool: t.name, area: t.area, label: t.label(args), status: 'failed', summary: msg });
    return { content: JSON.stringify({ error: msg }), ok: false, summary: msg };
  }
}

/** Write tools: preview → agent_actions row → auto-apply or wait for the user. */
async function proposeWrite(ctx: AgentCtx, t: ToolDef, args: any, emit: Emit): Promise<StepResult> {
  if (!can(ctx, 'agent.write')) throw new ToolError('Ton rôle autorise l’agent en lecture seule : propose à l’utilisateur de faire la modification lui-même (ui_open_entry).');
  const mode = ctx.policies[t.name] ?? 'confirm';
  if (mode === 'disabled') throw new ToolError(`L’administrateur a désactivé l’outil ${t.name} pour l’agent.`);
  const preview = await t.preview!(ctx, args);
  if (!preview.changes.length) return { content: JSON.stringify({ ok: true, note: 'Aucun changement : les valeurs sont déjà celles demandées.' }), ok: true, summary: 'aucun changement' };

  const { data: action, error } = await ctx.sys.from('agent_actions').insert({
    thread_id: ctx.threadId, task_id: ctx.taskId, user_id: ctx.userId, tool: t.name, args,
    title: preview.title, preview, mode, status: 'pending',
  }).select('*').single();
  if (error) throw new Error(error.message);

  if (mode === 'auto') {
    const applied = await applyAction(ctx, action);
    emit('action', applied);
    return applied.status === 'applied'
      ? { content: JSON.stringify({ ok: true, applied: true, action_id: action.id, result: applied.result, note: 'Appliqué automatiquement (politique admin). L’utilisateur peut annuler.' }), ok: true, summary: 'appliqué', actionId: action.id }
      : { content: JSON.stringify({ error: applied.error }), ok: false, summary: applied.error ?? 'échec', actionId: action.id };
  }
  emit('action', action);
  return {
    content: JSON.stringify({ ok: true, applied: false, action_id: action.id, status: 'awaiting_user_approval', note: 'Proposition affichée à l’utilisateur avec Appliquer / Rejeter. Ne la reformule pas en double ; résume ce qui changera.' }),
    ok: true, summary: 'en attente', actionId: action.id,
  };
}

/** Apply a pending action (used for auto mode and by the agent-actions endpoint). */
export async function applyAction(ctx: AgentCtx, action: any) {
  const t = TOOL[action.tool];
  try {
    if (!t?.apply) throw new ToolError('Action non applicable.');
    if (!can(ctx, t.perm)) throw new ToolError(`Permission « ${t.perm} » requise.`);
    invalidate(ctx);
    const result = await t.apply(ctx, action.args, action.id);
    invalidate(ctx);
    const { data } = await ctx.sys.from('agent_actions').update({ status: 'applied', result, decided_by: ctx.userId, decided_at: new Date().toISOString() }).eq('id', action.id).select('*').single();
    return data;
  } catch (e) {
    const msg = (e as Error).message;
    const { data } = await ctx.sys.from('agent_actions').update({ status: 'failed', error: msg, decided_at: new Date().toISOString() }).eq('id', action.id).select('*').single();
    return data;
  }
}

function summarize(res: unknown): string {
  if (Array.isArray(res)) return `${res.length} élément(s)`;
  if (res && typeof res === 'object') {
    const o = res as Record<string, unknown>;
    if (Array.isArray(o.rows)) return `${o.rows.length} KPI`;
    if (Array.isArray(o.records)) return `${(o as any).total ?? o.records.length} fiche(s)`;
    if (o.groups) return `ventilation par ${o.group_by}`;
    if (Array.isArray(o.sections)) return `${o.sections.length} section(s)`;
    if (Array.isArray(o.members)) return `${o.members.length} membre(s)`;
    if (Array.isArray(o.kpis)) return `${o.kpis.length} KPI`;
    if (o.series) return `${(o.series as unknown[]).length} mois`;
  }
  return 'ok';
}
