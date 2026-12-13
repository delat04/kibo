// Projects live Pinia state into a compact, model-friendly snapshot that travels with
// every message. The master never has to guess what the user is looking at.
import { useUI } from '@/stores/ui.js'
import { useFilters } from '@/stores/filters.js'
import { useData } from '@/stores/data.js'
import { useAuth } from '@/stores/auth.js'
import { useAgent } from '@/stores/agent.js'
import { usePrefs } from '@/stores/prefs.js'

const cap = (arr, n) => (arr.length > n ? [...arr.slice(0, n), `… +${arr.length - n}`] : arr)

export function buildUiSnapshot() {
  const ui = useUI(), f = useFilters(), data = useData(), auth = useAuth(), agent = useAgent()
  return {
    now: new Date().toISOString(),
    page: { name: ui.route.name, title: ui.route.title, params: ui.route.params },
    filters: {
      months: f.months, entities: f.entities, networks: f.networks, members: f.members,
      scope_months: f.scopeMonths.length ? [f.scopeMonths[0], f.scopeMonths[f.scopeMonths.length - 1]] : [],
      previous_period: f.previous.length ? [f.previous[0], f.previous[f.previous.length - 1]] : [],
    },
    selection: ui.selection,
    visible_charts: ui.visibleCharts.map((c) => ({ id: c.id, title: c.title, kind: c.kind, kpis: c.kpis ?? [] })),
    attachments: agent.attachments.map((a) => ({ kind: a.kind, id: a.id, title: a.title, data: a.data })),
    data_coverage: {
      records: data.records.length,
      months: data.months.length ? [data.months[0], data.months[data.months.length - 1]] : [],
      entities: cap(data.entities, 20), networks: data.networks, members: cap(data.memberList, 20),
    },
    pending_actions: agent.pendingActions.map((a) => ({ id: a.id, title: a.title })),
    running_tasks: agent.tasks.filter((t) => ['queued', 'running'].includes(t.status)).map((t) => ({ id: t.id, title: t.title, progress: t.progress })),
    dashboard_layout: usePrefs().dashboard,
    user: { name: auth.name, role: auth.roleName },
  }
}
