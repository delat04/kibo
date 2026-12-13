<script setup>
import { onMounted, onBeforeUnmount, watch } from 'vue'
import { useRoute } from 'vue-router'
import AppShell from '@/components/layout/AppShell.vue'
import Toasts from '@/components/ui/Toasts.vue'
import { useUI } from '@/stores/ui.js'
import { useAgent } from '@/stores/agent.js'
import { useData } from '@/stores/data.js'
import { useAuth } from '@/stores/auth.js'
import { usePrefs } from '@/stores/prefs.js'

const route = useRoute()
const ui = useUI(), agent = useAgent(), data = useData(), auth = useAuth(), prefs = usePrefs()

watch(() => route.name, () => {
  const p = route.meta.page
  ui.route = { name: route.name, params: { ...route.params }, title: p?.title ?? '' }
  document.title = p ? `${p.title} · KIBO KPI Studio` : 'KIBO KPI Studio'
}, { immediate: true })

// Boot data once signed in
watch(() => auth.signedIn && auth.ready, (ok) => {
  if (ok && data.status === 'idle') { data.load(); data.live(); agent.live(); prefs.load() }
}, { immediate: true })

const typing = (e) => /^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName) || e.target.isContentEditable
function onKey(e) {
  const mod = e.ctrlKey || e.metaKey
  if (mod && e.key.toLowerCase() === 'k') { e.preventDefault(); ui.cmdkOpen = !ui.cmdkOpen }
  else if (mod && e.key.toLowerCase() === 'j') { e.preventDefault(); ui.dockOpen = !ui.dockOpen }
  else if (mod && e.key.toLowerCase() === 'z' && !e.shiftKey && !typing(e)) { e.preventDefault(); data.undo() }
}
// Any component can hand something to the agent: window.dispatchEvent(new CustomEvent('kibo:ask-agent', {detail}))
function onAsk(e) {
  const d = e.detail ?? {}
  agent.attach({ kind: d.kind ?? 'item', id: d.id ?? String(Date.now()), title: d.title ?? 'Élément', data: d.data ?? null })
  ui.dockOpen = true
  if (d.prompt) agent.send(d.prompt)
}
onMounted(() => { window.addEventListener('keydown', onKey); window.addEventListener('kibo:ask-agent', onAsk) })
onBeforeUnmount(() => { window.removeEventListener('keydown', onKey); window.removeEventListener('kibo:ask-agent', onAsk) })
</script>

<template>
  <router-view v-if="route.meta.bare" />
  <AppShell v-else />
  <Toasts />
</template>
