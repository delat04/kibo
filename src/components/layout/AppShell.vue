<script setup>
import { computed } from 'vue'
import { useRoute } from 'vue-router'
import Sidebar from './Sidebar.vue'
import Topbar from './Topbar.vue'
import AgentDock from '@/components/agent/AgentDock.vue'
import CommandPalette from './CommandPalette.vue'
import TaskTray from '@/components/agent/TaskTray.vue'
import { useUI } from '@/stores/ui.js'
import { useData } from '@/stores/data.js'

const route = useRoute()
const ui = useUI(), data = useData()
const page = computed(() => route.meta.page ?? {})
</script>

<template>
  <div class="shell" :class="{ 'is-collapsed': ui.sidebarCollapsed, 'has-dock': ui.dockOpen }">
    <Sidebar />
    <div class="shell__main">
      <Topbar :page="page" />
      <main class="shell__content" id="main">
        <div v-if="data.status === 'loading' && !data.records.length" class="boot">
          <div class="skel" style="height: 120px" /><div class="grid grid--3"><div class="skel" style="height: 180px" v-for="i in 3" :key="i" /></div>
        </div>
        <router-view v-else v-slot="{ Component }">
          <transition name="page" mode="out-in"><component :is="Component" :key="route.name" /></transition>
        </router-view>
      </main>
    </div>
    <AgentDock />
    <TaskTray />
    <CommandPalette />
  </div>
</template>

<style scoped>
.shell {
  display: grid;
  grid-template-columns: var(--sidebar) minmax(0, 1fr) 0;
  min-height: 100vh;
  transition: grid-template-columns var(--d-4) var(--ease);
}
.shell.is-collapsed { grid-template-columns: var(--sidebar-min) minmax(0, 1fr) 0; }
.shell.has-dock { grid-template-columns: var(--sidebar) minmax(0, 1fr) var(--dock); }
.shell.is-collapsed.has-dock { grid-template-columns: var(--sidebar-min) minmax(0, 1fr) var(--dock); }
.shell__main { min-width: 0; display: flex; flex-direction: column; }
.shell__content { container: main / inline-size; flex: 1; padding: var(--sp-2) var(--sp-8) var(--sp-16); width: 100%; max-width: var(--content-max); margin: 0 auto; }
.boot { display: grid; gap: var(--sp-4); }
.page-enter-active { animation: fade-up var(--d-3) var(--ease); }
.page-leave-active { transition: opacity var(--d-1); }
.page-leave-to { opacity: 0; }
@media (max-width: 1100px) {
  .shell, .shell.has-dock { grid-template-columns: var(--sidebar-min) minmax(0, 1fr) 0; }
}
@media (max-width: 720px) {
  .shell, .shell.has-dock, .shell.is-collapsed { grid-template-columns: minmax(0, 1fr); }
  .shell__content { padding: var(--sp-2) var(--sp-4) 96px; }
}
</style>
