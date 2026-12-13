// Client-side tools: the master asks, the browser executes (navigation, filters, focus).
// They never write data, so they need no approval.
import { router, PAGES } from '@/router/index.js'
import { useFilters } from '@/stores/filters.js'
import { useUI } from '@/stores/ui.js'
import { usePrefs } from '@/stores/prefs.js'

export async function runUiTool(tool, args = {}) {
  const ui = useUI()
  switch (tool) {
    case 'ui_navigate': {
      const p = PAGES.find((x) => x.name === args.page)
      if (!p) throw new Error(`unknown page ${args.page}`)
      await router.push({ name: p.name, params: args.params ?? {}, query: args.query ?? {} })
      return
    }
    case 'ui_set_filters': useFilters().set(args); return
    case 'ui_focus': {
      ui.flash(args.target)
      requestAnimationFrame(() => document.querySelector(`[data-focus-id="${CSS.escape(args.target)}"]`)?.scrollIntoView({ behavior: 'smooth', block: 'center' }))
      return
    }
    case 'ui_open_entry':
      await router.push({ name: 'entry', query: { type: args.type, month: args.month, entity: args.entity, network: args.network, member: args.member, prefill: args.f ? JSON.stringify(args.f) : undefined } })
      return
    case 'ui_open_report':
      await router.push({ name: 'report', query: { kind: args.kind, period: args.period_key } })
      return
    case 'ui_dashboard_configure': {
      const prefs = usePrefs()
      prefs.setDashboard({ ...(args.tiles ? { tiles: args.tiles } : {}), ...(args.strip ? { strip: args.strip } : {}), ...(args.charts ? { charts: args.charts } : {}) }, { reset: !!args.reset })
      if (router.currentRoute.value.name !== 'overview') await router.push({ name: 'overview' })
      return
    }
    default: throw new Error(`unknown ui tool ${tool}`)
  }
}
