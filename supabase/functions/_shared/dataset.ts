// Loads the platform dataset for a user and adapts it to the domain engine.
import type { AgentCtx } from './ctx.ts';
import { defaultTargets, normalizeRecord } from './domain/index.js';

export interface Dataset {
  records: any[];
  members: { id: string; name: string; role: string; active: boolean }[];
  entities: string[];
  networks: string[];
  targets: Record<string, any>;
  memberTargets: Record<string, Record<string, any>>;
  settings: Record<string, unknown>;
  targetCtx: { targets: Record<string, any>; memberTargets: Record<string, any>; members: any[] };
}

const num = (v: unknown) => (v === null || v === undefined ? undefined : Number(v));

export async function loadDataset(ctx: AgentCtx): Promise<Dataset> {
  const db = ctx.db;
  const scope = ctx.entityScope;
  let rq = db.from('records').select('*').is('deleted_at', null);
  if (scope) rq = rq.in('entity', scope);
  const [rec, mem, ent, net, tg, mt, st] = await Promise.all([
    rq, db.from('members').select('*').order('sort'), db.from('entities').select('*').order('sort'),
    db.from('networks').select('*').order('sort'), db.from('targets').select('*'), db.from('member_targets').select('*'),
    db.from('settings').select('*'),
  ]);
  for (const r of [rec, mem, ent, net, tg, mt, st]) if (r.error) throw new Error(r.error.message);
  const targets = { ...defaultTargets(), ...Object.fromEntries(tg.data!.map((t: any) => [t.kpi_key, { op: t.op, a: num(t.a) }])) };
  const memberTargets: Record<string, Record<string, any>> = {};
  for (const t of mt.data!) (memberTargets[t.member_id] ??= {})[t.kpi_key] = { op: t.op, a: num(t.a) };
  const members = mem.data!.map((m: any) => ({ id: m.id, name: m.name, role: m.role_label, active: m.active }));
  return {
    records: rec.data!.map((r: any) => normalizeRecord({
      id: r.id, type: r.type, month: r.month, entity: r.entity, network: r.network ?? undefined, member: r.member ?? '',
      f: r.f ?? {}, notes: r.notes ?? '', deliverables: r.deliverables ?? '', updated_at: r.updated_at,
    })),
    members,
    entities: ent.data!.filter((e: any) => e.active && (!scope || scope.includes(e.id))).map((e: any) => e.id),
    networks: net.data!.filter((n: any) => n.active).map((n: any) => n.id),
    targets, memberTargets,
    settings: Object.fromEntries(st.data!.map((s: any) => [s.key, s.value])),
    targetCtx: { targets, memberTargets, members },
  };
}
