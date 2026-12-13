<script setup>
import { ref, onMounted, onBeforeUnmount } from 'vue'
import Icon from '@/components/ui/Icon.vue'
import { useUI } from '@/stores/ui.js'
import { useData } from '@/stores/data.js'
import { useAgent } from '@/stores/agent.js'

defineProps({ page: { type: Object, default: () => ({}) } })
const ui = useUI(), data = useData(), agent = useAgent()
// Publish the bar height so sticky page elements can pin right under it.
const el = ref(null)
let ro = null
onMounted(() => { ro = new ResizeObserver(() => document.documentElement.style.setProperty('--tb-h', el.value.offsetHeight + 'px')); ro.observe(el.value) })
onBeforeUnmount(() => ro?.disconnect())
</script>

<template>
  <header ref="el" class="tb">
    <div class="tb__title">
      <h1>{{ page.title }}</h1>
      <p class="tb__sub">{{ page.sub }}</p>
    </div>
    <div class="tb__actions no-print">
      <button v-if="data.undoStack.length" class="btn btn--sm btn--ghost" :title="`Annuler : ${data.undoStack[0].label} (Ctrl Z)`" @click="data.undo()">
        <Icon name="undo" /> <span class="tb__hide">Annuler</span>
      </button>
      <button class="btn btn--sm" :class="{ 'is-on': ui.trayOpen }" @click="ui.trayOpen = !ui.trayOpen" aria-label="Tâches de l’agent">
        <Icon name="task" />
        <span class="tb__hide">Tâches</span>
        <span v-if="agent.activeTasks.length" class="tb__count num">{{ agent.activeTasks.length }}</span>
      </button>
      <button class="btn btn--sm btn--ai" :class="{ 'is-on': ui.dockOpen }" @click="ui.dockOpen = !ui.dockOpen" aria-label="Assistant IA (Ctrl J)">
        <Icon name="sparkle" /> IA
        <span v-if="agent.pendingActions.length" class="tb__count tb__count--accent num">{{ agent.pendingActions.length }}</span>
      </button>
    </div>
  </header>
</template>

<style scoped>
.tb {
  position: sticky; top: 0; z-index: var(--z-sticky);
  display: flex; align-items: flex-end; gap: var(--sp-4);
  padding: var(--sp-6) var(--sp-8) var(--sp-5);
  max-width: var(--content-max); width: 100%; margin: 0 auto;
  background: var(--bg);
}
.tb__title { min-width: 0; flex: 1; }
.tb__title h1 { font-size: var(--t-xl); letter-spacing: -0.025em; }
.tb__sub { margin-top: 4px; font-size: var(--t-label); color: var(--text-3); }
.tb__actions { display: flex; gap: var(--sp-2); align-items: center; }
.tb__count { min-width: 18px; height: 18px; padding: 0 5px; display: inline-grid; place-items: center; border-radius: var(--r-pill); background: var(--ink); color: var(--text-on-ink); font-size: 10.5px; }
.tb__count--accent { background: var(--accent); }
.btn.is-on:not(.btn--ai) { background: var(--surface-2); border-color: var(--line-3); }
@media (max-width: 720px) { .tb { padding: var(--sp-4); } .tb__hide, .tb__sub { display: none; } .tb__title h1 { font-size: var(--t-lg); } }
</style>
