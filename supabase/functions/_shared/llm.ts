// Claude through OpenRouter (OpenAI-compatible chat completions).
// Only Anthropic models are allowed (product constraint).

export type ChatMessage =
  | { role: 'system' | 'user'; content: string | ContentPart[] }
  | { role: 'assistant'; content: string | null; tool_calls?: ToolCall[] }
  | { role: 'tool'; tool_call_id: string; content: string };

export type ContentPart =
  | { type: 'text'; text: string; cache_control?: { type: 'ephemeral' } }
  | { type: 'image_url'; image_url: { url: string } };

export interface ToolCall { id: string; type: 'function'; function: { name: string; arguments: string } }
export interface ToolSpec { type: 'function'; function: { name: string; description: string; parameters: Record<string, unknown> } }

const BASE = Deno.env.get('OPENROUTER_BASE_URL') ?? 'https://openrouter.ai/api/v1';
const KEY = () => {
  const k = Deno.env.get('OPENROUTER_API_KEY');
  if (!k) throw new Error('OPENROUTER_API_KEY is not set (supabase secrets set OPENROUTER_API_KEY=…)');
  return k;
};
export const MASTER_MODEL = Deno.env.get('AGENT_MASTER_MODEL') ?? 'anthropic/claude-opus-5.5';
export const WORKER_MODEL = Deno.env.get('AGENT_WORKER_MODEL') ?? 'anthropic/claude-sonnet-5.5';

function assertClaude(model: string) {
  if (!model.startsWith('anthropic/')) throw new Error(`Only Claude models are allowed, got ${model}`);
}

function body(model: string, messages: ChatMessage[], tools: ToolSpec[], stream: boolean, maxTokens: number) {
  assertClaude(model);
  return JSON.stringify({
    model,
    messages,
    tools: tools.length ? tools : undefined,
    tool_choice: tools.length ? 'auto' : undefined,
    parallel_tool_calls: true,
    max_tokens: maxTokens,
    temperature: 0.2,
    stream,
    usage: { include: true },
    // keep requests on Anthropic itself, never a fallback model
    provider: { order: ['Anthropic'], allow_fallbacks: false },
  });
}

async function post(payload: string, signal?: AbortSignal) {
  let last: Error | null = null;
  for (let i = 0; i < 3; i++) {
    const res = await fetch(`${BASE}/chat/completions`, {
      method: 'POST',
      signal,
      headers: {
        Authorization: `Bearer ${KEY()}`,
        'Content-Type': 'application/json',
        'HTTP-Referer': Deno.env.get('APP_PUBLIC_URL') ?? 'https://kibo-kpi-studio.pages.dev',
        'X-Title': 'KIBO KPI Studio',
      },
      body: payload,
    });
    if (res.ok) return res;
    const text = await res.text();
    last = new Error(`OpenRouter ${res.status}: ${text.slice(0, 400)}`);
    if (![408, 429, 500, 502, 503, 504, 529].includes(res.status)) break;
    await new Promise((r) => setTimeout(r, 800 * 2 ** i));
  }
  throw last ?? new Error('OpenRouter request failed');
}

/** usage = OpenRouter usage accounting (tokens, cost, cost_details.upstream_inference_cost for BYOK keys…). id = generation id. */
export interface Completion { content: string; tool_calls: ToolCall[]; finish_reason: string; usage?: Record<string, any>; id?: string }

/** Non-streaming call (workers). */
export async function complete(model: string, messages: ChatMessage[], tools: ToolSpec[], maxTokens = 4096, signal?: AbortSignal): Promise<Completion> {
  const res = await post(body(model, messages, tools, false, maxTokens), signal);
  const json = await res.json();
  const choice = json.choices?.[0] ?? {};
  return {
    content: choice.message?.content ?? '',
    tool_calls: choice.message?.tool_calls ?? [],
    finish_reason: choice.finish_reason ?? 'stop',
    usage: json.usage,
    id: json.id,
  };
}

/** Streaming call (master). Calls onText for every text delta, returns the assembled completion. */
export async function stream(
  model: string, messages: ChatMessage[], tools: ToolSpec[],
  onText: (delta: string) => void, maxTokens = 4096, signal?: AbortSignal,
): Promise<Completion> {
  const res = await post(body(model, messages, tools, true, maxTokens), signal);
  const reader = res.body!.pipeThrough(new TextDecoderStream()).getReader();
  let buf = '', content = '', finish = 'stop';
  let usage: Record<string, any> | undefined;
  let genId: string | undefined;
  const calls: Record<number, ToolCall> = {};
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    buf += value;
    let nl: number;
    while ((nl = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, nl).trim();
      buf = buf.slice(nl + 1);
      if (!line.startsWith('data:')) continue;           // ": OPENROUTER PROCESSING" keep-alives
      const data = line.slice(5).trim();
      if (data === '[DONE]') continue;
      let ev: any;
      try { ev = JSON.parse(data); } catch { continue; }
      if (ev.error) throw new Error(`OpenRouter stream error: ${ev.error.message ?? JSON.stringify(ev.error)}`);
      if (ev.usage) usage = ev.usage;
      if (ev.id && !genId) genId = ev.id;
      const ch = ev.choices?.[0];
      if (!ch) continue;
      if (ch.finish_reason) finish = ch.finish_reason;
      const d = ch.delta ?? {};
      if (d.content) { content += d.content; onText(d.content); }
      for (const tc of d.tool_calls ?? []) {
        const c = (calls[tc.index] ??= { id: '', type: 'function', function: { name: '', arguments: '' } });
        if (tc.id) c.id = tc.id;
        if (tc.function?.name) c.function.name += tc.function.name;
        if (tc.function?.arguments) c.function.arguments += tc.function.arguments;
      }
    }
  }
  return { content, tool_calls: Object.values(calls), finish_reason: finish, usage, id: genId };
}
