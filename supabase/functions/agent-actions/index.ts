// agent-actions — user decisions on agent proposals.
// POST { action_id, decision: 'apply' | 'reject' | 'undo' }
// POST { op: 'openrouter_balance' } → OpenRouter credits and API-key spend (admins only; the key never leaves the server)
// Apply runs with the caller's JWT, so RLS enforces the same rights as a manual edit.
import { authenticate, asUser, loadUser, handle, json, HttpError, type AgentCtx } from '../_shared/ctx.ts';
import { applyAction } from '../_shared/engine.ts';

Deno.serve(handle(async (req) => {
  const { jwt, sys, user } = await authenticate(req);
  const payload = await req.json();
  if (payload?.op === 'openrouter_balance') return json(await openrouterBalance(sys, user.id));
  const { action_id, decision } = payload;
  if (!['apply', 'reject', 'undo'].includes(decision)) throw new HttpError(400, 'decision must be apply | reject | undo');

  const { data: action } = await sys.from('agent_actions').select('*').eq('id', action_id).maybeSingle();
  if (!action) throw new HttpError(404, 'Action introuvable');
  const u = await loadUser(sys, user.id);
  if (action.user_id !== user.id && !u.perms.includes('*')) throw new HttpError(403, 'Cette action appartient à un autre utilisateur');

  const db = asUser(jwt);
  if (decision === 'reject') {
    if (action.status !== 'pending') throw new HttpError(409, `Action déjà ${action.status}`);
    const { data } = await sys.from('agent_actions').update({ status: 'rejected', decided_by: user.id, decided_at: new Date().toISOString() }).eq('id', action_id).select('*').single();
    return json({ action: data });
  }
  if (decision === 'undo') {
    const { error } = await db.rpc('undo_action', { p_action: action_id });
    if (error) throw new HttpError(400, error.message);
    const { data } = await sys.from('agent_actions').select('*').eq('id', action_id).single();
    return json({ action: data });
  }
  if (action.status !== 'pending') throw new HttpError(409, `Action déjà ${action.status}`);
  const ctx: AgentCtx = { ...u, db, sys, threadId: action.thread_id, taskId: action.task_id, actor: 'master' };
  const applied = await applyAction(ctx, action);
  if (applied.status !== 'applied') throw new HttpError(400, applied.error ?? 'Échec de l’application');
  return json({ action: applied });
}));

/** OpenRouter account credits + spend of the API key used by the agent (BYOK spend included). */
async function openrouterBalance(sys: any, userId: string) {
  const u = await loadUser(sys, userId);
  if (!u.perms.includes('*') && !u.perms.includes('settings.write')) throw new HttpError(403, 'Réservé aux administrateurs');
  const key = Deno.env.get('OPENROUTER_API_KEY');
  if (!key) throw new HttpError(500, 'OPENROUTER_API_KEY manquant');
  const base = Deno.env.get('OPENROUTER_BASE_URL') ?? 'https://openrouter.ai/api/v1';
  const get = async (path: string) => {
    try { const r = await fetch(`${base}${path}`, { headers: { Authorization: `Bearer ${key}` } }); return r.ok ? (await r.json()).data ?? null : null } catch { return null }
  };
  const [k, c] = await Promise.all([get('/key'), get('/credits')]);
  const pick = (o: any, ks: string[]) => (o ? Object.fromEntries(ks.map((x) => [x, o[x] ?? null])) : null);
  return {
    key: pick(k, ['usage', 'usage_daily', 'usage_weekly', 'usage_monthly', 'limit', 'limit_remaining', 'limit_reset', 'byok_usage', 'byok_usage_daily', 'byok_usage_weekly', 'byok_usage_monthly', 'is_free_tier']),
    credits: pick(c, ['total_credits', 'total_usage']),
    fetched_at: new Date().toISOString(),
  };
}
