// AI usage ledger (public.agent_usage): one row per Claude call, written with the service role.
// Never throws: a metering failure must not break the agent.
import type { Completion } from './llm.ts';

export interface UsageMeta { userId: string | null; threadId?: string | null; taskId?: string | null; source: 'master' | 'worker' | 'summary' }

const n = (v: unknown) => (typeof v === 'number' && isFinite(v) ? v : 0);
const money = (v: unknown) => (typeof v === 'number' && isFinite(v) ? v : null);

export async function recordUsage(sys: any, meta: UsageMeta, model: string, c: Completion | null | undefined) {
  const u = c?.usage;
  if (!u) return;
  const row = {
    user_id: meta.userId, thread_id: meta.threadId ?? null, task_id: meta.taskId ?? null, source: meta.source, model,
    generation_id: c?.id ?? null,
    prompt_tokens: n(u.prompt_tokens), completion_tokens: n(u.completion_tokens),
    cached_tokens: n(u.prompt_tokens_details?.cached_tokens), cache_write_tokens: n(u.prompt_tokens_details?.cache_write_tokens),
    reasoning_tokens: n(u.completion_tokens_details?.reasoning_tokens),
    cost_usd: money(u.cost), upstream_cost_usd: money(u.cost_details?.upstream_inference_cost), byok: u.is_byok === true,
  };
  try {
    const { error } = await sys.from('agent_usage').insert(row);
    if (error) console.error('usage not recorded', error.message);
  } catch (e) { console.error('usage not recorded', (e as Error).message); }
}

/** Sums two OpenRouter usage objects (numbers, nested details included). */
export function addUsage(a: Record<string, any> = {}, b: Record<string, any> = {}): Record<string, any> {
  const out: Record<string, any> = { ...a };
  for (const [k, v] of Object.entries(b ?? {})) {
    if (typeof v === 'number') out[k] = (typeof out[k] === 'number' ? out[k] : 0) + v;
    else if (v && typeof v === 'object' && !Array.isArray(v)) out[k] = addUsage(out[k] ?? {}, v);
    else if (!(k in out)) out[k] = v;
  }
  return out;
}
