// Global slicers shared by every analysis page — and by the agent (it reads and sets them).
import { defineStore } from 'pinia'
import { ref, computed, watch } from 'vue'
import { useData } from './data.js'
import { presetMonths, presetState, prevPeriod } from '@/domain/aggregate.js'

const LS = 'kibo-kpi-studio:filters'
const read = () => { try { return JSON.parse(localStorage.getItem(LS) || 'null') } catch { return null } }

export const useFilters = defineStore('filters', () => {
  const saved = read() ?? {}
  const months = ref(saved.months ?? [])
  const entities = ref(saved.entities ?? [])
  const networks = ref(saved.networks ?? [])
  const members = ref(saved.members ?? [])

  const value = computed(() => ({ months: months.value, entities: entities.value, networks: networks.value, members: members.value }))
  const active = computed(() => months.value.length + entities.value.length + networks.value.length + members.value.length)
  const data = useData()
  /** Months actually in scope (all known months when none selected). */
  const scopeMonths = computed(() => (months.value.length ? [...months.value].sort() : data.months))
  const previous = computed(() => prevPeriod(months.value))
  const preset = computed(() => presetState(months.value, data.months))

  function set(patch) {
    for (const [k, v] of Object.entries(patch)) {
      if (k === 'months') months.value = v ?? []
      if (k === 'entities') entities.value = v ?? []
      if (k === 'networks') networks.value = v ?? []
      if (k === 'members') members.value = v ?? []
    }
  }
  const toggle = (dim, v) => {
    const r = { months, entities, networks, members }[dim]
    r.value = r.value.includes(v) ? r.value.filter((x) => x !== v) : [...r.value, v]
  }
  const applyPreset = (id) => { months.value = presetMonths(id, data.months) }
  const clear = () => set({ months: [], entities: [], networks: [], members: [] })

  watch(value, (v) => { try { localStorage.setItem(LS, JSON.stringify(v)) } catch { /* ignore */ } }, { deep: true })
  return { months, entities, networks, members, value, active, scopeMonths, previous, preset, set, toggle, applyPreset, clear }
})
