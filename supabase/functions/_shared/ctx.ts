// Request context: Supabase clients, caller identity, permissions, tool policies.
import { createClient, type SupabaseClient } from 'npm:@supabase/supabase-js@2';

export const SUPABASE_URL = Deno.env.get('SUPABASE_URL')!;
const ANON = Deno.env.get('SUPABASE_ANON_KEY')!;
const SERVICE = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;

export const admin = (): SupabaseClient =>
  createClient(SUPABASE_URL, SERVICE, { auth: { persistSession: false, autoRefreshToken: false } });

/** Client that acts as the calling user: every query goes through RLS. */
export const asUser = (jwt: string): SupabaseClient =>
  createClient(SUPABASE_URL, ANON, {
    global: { headers: { Authorization: `Bearer ${jwt}` } },
    auth: { persistSession: false, autoRefreshToken: false },
  });

export type Mode = 'auto' | 'confirm' | 'disabled';

export interface AgentCtx {
  userId: string;
  email: string;
  name: string;
  roleName: string;
  perms: string[];
  entityScope: string[] | null;
  /** client used for data access: user-scoped (master) or service (worker, perms enforced in code) */
  db: SupabaseClient;
  /** service client for agent bookkeeping tables */
  sys: SupabaseClient;
  policies: Record<string, Mode>;
  threadId: string | null;
  taskId: string | null;
  /** 'master' or 'worker' */
  actor: 'master' | 'worker';
}

export const can = (ctx: Pick<AgentCtx, 'perms'>, perm: string | null | undefined) =>
  !perm || ctx.perms.includes('*') || ctx.perms.includes(perm);

/** Loads identity, role, permissions and effective tool policies for a user id. */
export async function loadUser(sys: SupabaseClient, userId: string) {
  const { data: p, error } = await sys
    .from('profiles').select('id,email,full_name,role_id,roles(name,permissions,entity_scope)').eq('id', userId).single();
  if (error || !p) throw new HttpError(403, 'Profil introuvable');
  const role: any = (p as any).roles ?? {};
  const { data: pol } = await sys.from('agent_tool_policies').select('role_id,tool,mode');
  const policies: Record<string, Mode> = {};
  for (const r of pol ?? []) if (!r.role_id) policies[r.tool] = r.mode;            // defaults
  for (const r of pol ?? []) if (r.role_id && r.role_id === p.role_id) policies[r.tool] = r.mode;   // role overrides win
  return {
    userId, email: p.email, name: p.full_name || p.email, roleName: role.name ?? '—',
    perms: role.permissions ?? [], entityScope: role.entity_scope ?? null, policies,
  };
}

/** Validates the bearer token of an incoming request. */
export async function authenticate(req: Request) {
  const jwt = (req.headers.get('Authorization') ?? '').replace(/^Bearer\s+/i, '');
  if (!jwt) throw new HttpError(401, 'Authentification requise');
  const sys = admin();
  const { data, error } = await sys.auth.getUser(jwt);
  if (error || !data.user) throw new HttpError(401, 'Session expirée, reconnectez-vous');
  return { jwt, sys, user: data.user };
}

export class HttpError extends Error {
  constructor(public status: number, message: string) { super(message); }
}

export const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type, x-kibo-cron',
  'Access-Control-Allow-Methods': 'POST, GET, OPTIONS',
};

export const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...CORS, 'Content-Type': 'application/json' } });

export function handle(fn: (req: Request) => Promise<Response>) {
  return async (req: Request) => {
    if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS });
    try { return await fn(req); }
    catch (e) {
      const status = e instanceof HttpError ? e.status : 500;
      console.error(e);
      return json({ error: (e as Error).message }, status);
    }
  };
}
