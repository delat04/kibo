// UI state that the agent must also be aware of: page, selection, charts on screen,
// dragged attachments, panel state.
import { defineStore } from 'pinia'
import { ref, computed } from 'vue'

export const useUI = defineStore('ui', () => {
  const sidebarCollapsed = ref(false)
  const dockOpen = ref(false)
  const cmdkOpen = ref(false)
  const trayOpen = ref(false)
  const route = ref({ name: 'overview', params: {}, title: '' })
  /** Charts currently mounted on screen: id → {id, title, kind, page, summary()} */
  const charts = ref(new Map())
  /** Current selection (record ids, entity, member…) set by pages. */
  const selection = ref(null)
  /** Highlight requested by the agent (chart id or record id). */
  const highlight = ref(null)
  const dragging = ref(null)

  const registerChart = (c) => { const m = new Map(charts.value); m.set(c.id, c); charts.value = m }
  const unregisterChart = (id) => { const m = new Map(charts.value); m.delete(id); charts.value = m }
  const visibleCharts = computed(() => [...charts.value.values()])
  function flash(id) { highlight.value = id; setTimeout(() => { if (highlight.value === id) highlight.value = null }, 2600) }

  return { sidebarCollapsed, dockOpen, cmdkOpen, trayOpen, route, charts, selection, highlight, dragging, registerChart, unregisterChart, visibleCharts, flash }
})
