// Per-user preferences — currently the dashboard layout (which KPIs and charts are shown).
// Cloud: public.user_prefs (one row per user, RLS = own row). Local: localStorage.
// The agent changes it through the `ui_dashboard_configure` UI tool.
import { defineStore } from 'pinia'
import { ref, computed, watch } from 'vue'
import { supabase, isCloud } from '@/lib/supabase.js'
import { KPI } from '@/domain/kpis.js'
import { useAuth } from './auth.js'

export const DASHBOARD_CHARTS = [
  ['ov-reach', 'Portée et impressions'],
  ['ov-focus', 'Point d’attention'],
  ['ov-eng-entity', 'Engagement par entité'],
  ['ov-audience', 'Audience par réseau'],
  ['ov-design', 'Production graphique'],
]
export const DEFAULT_DASHBOARD = {
  tiles: ['followers', 'reach', 'engagement', 'd_visuals'],
  strip: ['growth', 'ctr', 'posts', 'responseRate', 'd_onTime', 'd_noRetouch'],
  charts: DASHBOARD_CHARTS.map((c) => c[0]),
}
const LS = 'kibo-kpi-studio:prefs'
const clean = (d) => ({
  tiles: (d.tiles ?? DEFAULT_DASHBOARD.tiles).filter((k) => KPI[k]).slice(0, 8),
  strip: (d.strip ?? DEFAULT_DASHBOARD.strip).filter((k) => KPI[k]).slice(0, 12),
  charts: (d.charts ?? DEFAULT_DASHBOARD.charts).filter((c) => DASHBOARD_CHARTS.some((x) => x[0] === c)),
})

export const usePrefs = defineStore('prefs', () => {
  const dashboard = ref({ ...DEFAULT_DASHBOARD })
  const loaded = ref(false)
  const isDefault = computed(() => JSON.stringify(dashboard.value) === JSON.stringify(DEFAULT_DASHBOARD))

  async function load() {
    try { const s = JSON.parse(localStorage.getItem(LS) || 'null'); if (s?.dashboard) dashboard.value = clean(s.dashboard) } catch { /* ignore */ }
    if (isCloud && useAuth().user) {
      const { data } = await supabase.from('user_prefs').select('dashboard').eq('user_id', useAuth().user.id).maybeSingle()
      if (data?.dashboard && Object.keys(data.dashboard).length) dashboard.value = clean(data.dashboard)
    }
    loaded.value = true
  }

  let t = null
  function persist() {
    try { localStorage.setItem(LS, JSON.stringify({ dashboard: dashboard.value })) } catch { /* ignore */ }
    if (!isCloud || !useAuth().user) return
    clearTimeout(t)
    // Supabase builders are lazy: .then() is what actually sends the request.
    t = setTimeout(() => supabase.from('user_prefs').upsert({ user_id: useAuth().user.id, dashboard: dashboard.value, updated_at: new Date().toISOString() })
      .then(({ error }) => { if (error) console.warn('prefs not saved', error.message) }), 400)
  }

  /** Patch the dashboard ({tiles?, strip?, charts?}); `reset` restores the default layout. */
  function setDashboard(patch = {}, { reset = false } = {}) {
    dashboard.value = reset ? { ...DEFAULT_DASHBOARD } : clean({ ...dashboard.value, ...patch })
  }
  const toggle = (zone, key) => {
    const cur = dashboard.value[zone]
    setDashboard({ [zone]: cur.includes(key) ? cur.filter((k) => k !== key) : [...cur, key] })
  }
  const move = (zone, key, dir) => {
    const a = [...dashboard.value[zone]], i = a.indexOf(key), j = i + dir
    if (i < 0 || j < 0 || j >= a.length) return
    ;[a[i], a[j]] = [a[j], a[i]]
    setDashboard({ [zone]: a })
  }
  watch(dashboard, () => { if (loaded.value) persist() }, { deep: true })

  return { dashboard, loaded, isDefault, load, setDashboard, toggle, move }
})
