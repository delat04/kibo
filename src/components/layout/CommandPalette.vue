<script setup>
// Ctrl K: navigate, act, or hand a free-text request to the agent.
import { ref, computed, watch, nextTick } from 'vue'
import { useRouter } from 'vue-router'
import Icon from '@/components/ui/Icon.vue'
import { PAGES } from '@/router/index.js'
import { useUI } from '@/stores/ui.js'
import { useAgent } from '@/stores/agent.js'
import { useData } from '@/stores/data.js'
import { useFilters } from '@/stores/filters.js'
import { useAuth } from '@/stores/auth.js'

const ui = useUI(), agent = useAgent(), data = useData(), filters = useFilters(), auth = useAuth()
const router = useRouter()
const q = ref(''), idx = ref(0), input = ref(null)

const items = computed(() => {
  const s = q.value.trim().toLowerCase()
  const match = (t) => !s || t.toLowerCase().includes(s)
  const out = []
  if (s) out.push({ group: 'Agent', icon: 'sparkle', label: `Demander à l’agent : « ${q.value.trim()} »`, run: () => { ui.dockOpen = true; agent.send(q.value.trim(), { origin: 'cmdk' }) } })
  for (const a of agent.pendingActions) if (match(a.title)) out.push({ group: 'Votre décision', icon: 'lock', label: a.title, run: () => { ui.dockOpen = true } })
  for (const p of PAGES) if ((!p.perm || auth.can(p.perm)) && match(p.label + ' ' + p.title)) out.push({ group: 'Pages', icon: p.icon, label: p.title, run: () => router.push({ name: p.name }) })
  for (const e of data.entities) if (s && match(e)) out.push({ group: 'Entités', icon: 'entity', label: e, run: () => router.push({ name: 'entity', params: { name: e } }) })
  const acts = [
    { label: 'Nouvelle saisie', icon: 'plus', run: () => router.push({ name: 'entry' }), perm: 'data.write' },
    { label: 'Dernier mois', icon: 'calendar', run: () => filters.applyPreset('last') },
    { label: '3 derniers mois', icon: 'calendar', run: () => filters.applyPreset('q') },
    { label: 'Effacer les filtres', icon: 'filter', run: () => filters.clear() },
    { label: 'Annuler la dernière modification', icon: 'undo', run: () => data.undo() },
    { label: 'Ouvrir les tâches de l’agent', icon: 'task', run: () => { ui.trayOpen = true } },
  ]
  for (const a of acts) if ((!a.perm || auth.can(a.perm)) && match(a.label)) out.push({ group: 'Actions', ...a })
  const ideas = ['Résume la performance du dernier mois', 'Quelles entités sont sous leur cible d’engagement ?', 'Prépare les textes du rapport mensuel', 'Vérifie la qualité des données du mois']
  if (!s) for (const i of ideas) out.push({ group: 'Suggestions', icon: 'sparkle', label: i, run: () => { ui.dockOpen = true; agent.send(i, { origin: 'cmdk' }) } })
  return out
})
const grouped = computed(() => {
  const g = new Map()
  items.value.forEach((it, i) => { if (!g.has(it.group)) g.set(it.group, []); g.get(it.group).push({ ...it, i }) })
  return [...g.entries()]
})
watch(() => ui.cmdkOpen, async (o) => { if (o) { q.value = ''; idx.value = 0; await nextTick(); input.value?.focus() } })
watch(q, () => { idx.value = 0 })
function key(e) {
  if (e.key === 'ArrowDown') { e.preventDefault(); idx.value = Math.min(idx.value + 1, items.value.length - 1) }
  else if (e.key === 'ArrowUp') { e.preventDefault(); idx.value = Math.max(idx.value - 1, 0) }
  else if (e.key === 'Enter') { e.preventDefault(); pick(items.value[idx.value]) }
  else if (e.key === 'Escape') ui.cmdkOpen = false
}
function pick(it) { if (!it) return; ui.cmdkOpen = false; it.run() }
</script>

<template>
  <teleport to="body">
    <transition name="cmdk">
      <div v-if="ui.cmdkOpen" class="cmdk-bg" @mousedown.self="ui.cmdkOpen = false">
        <div class="cmdk" role="dialog" aria-label="Palette de commandes" @keydown="key">
          <div class="cmdk__in">
            <Icon name="search" :size="18" />
            <input ref="input" v-model="q" placeholder="Aller à une page, une entité, ou demander à l’agent…" aria-label="Rechercher" />
            <span class="kbd">Échap</span>
          </div>
          <div class="cmdk__list" role="listbox">
            <div v-for="[g, list] in grouped" :key="g">
              <p class="cmdk__g">{{ g }}</p>
              <button v-for="it in list" :key="it.i" class="pop__item" :class="{ 'is-active': it.i === idx }" role="option" :aria-selected="it.i === idx"
                @mousemove="idx = it.i" @click="pick(it)">
                <Icon :name="it.icon" /><span class="truncate">{{ it.label }}</span>
                <Icon v-if="it.i === idx" name="arrowRight" class="cmdk__go" />
              </button>
            </div>
            <p v-if="!items.length" class="muted" style="padding: 16px">Aucun résultat.</p>
          </div>
        </div>
      </div>
    </transition>
  </teleport>
</template>

<style scoped>
.cmdk-bg { position: fixed; inset: 0; z-index: var(--z-modal); background: color-mix(in oklab, var(--ink) 22%, transparent); display: grid; justify-items: center; align-items: start; padding-top: 12vh; }
.cmdk { width: min(620px, calc(100vw - 32px)); background: var(--surface); border: 1px solid var(--line-2); border-radius: var(--r-lg); overflow: hidden; }
.cmdk__in { display: flex; align-items: center; gap: 12px; padding: 0 16px; height: 56px; border-bottom: 1px solid var(--line); color: var(--text-3); }
.cmdk__in input { flex: 1; border: 0; background: transparent; font-size: var(--t-md); color: var(--text); outline: none; }
.cmdk__list { max-height: 420px; overflow-y: auto; padding: 6px; }
.cmdk__g { font-size: var(--t-xs); color: var(--text-4); padding: 10px 10px 4px; text-transform: uppercase; letter-spacing: .08em; }
.cmdk__go { margin-left: auto; color: var(--text-3); }
.cmdk-enter-active, .cmdk-leave-active { transition: opacity var(--d-2); }
.cmdk-enter-from, .cmdk-leave-to { opacity: 0; }
</style>
