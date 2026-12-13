<script setup>
import { computed } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import Icon from '@/components/ui/Icon.vue'
import { PAGES } from '@/router/index.js'
import { useUI } from '@/stores/ui.js'
import { useAuth } from '@/stores/auth.js'
import { useData } from '@/stores/data.js'
import { useAgent } from '@/stores/agent.js'
import { isCloud } from '@/lib/supabase.js'
import { initials } from '@/domain/utils.js'

const route = useRoute(), router = useRouter()
const ui = useUI(), auth = useAuth(), data = useData(), agent = useAgent()

const groups = computed(() => {
  const out = []
  for (const p of PAGES) {
    if (p.perm && !auth.can(p.perm)) continue
    if (p.sec || !out.length) out.push({ sec: p.sec, items: [] })
    out[out.length - 1].items.push(p)
  }
  return out
})
const badge = (name) => (name === 'entry' ? null : null)
async function logout() { await auth.signOut(); router.push('/login') }
</script>

<template>
  <aside class="sb" :class="{ 'is-min': ui.sidebarCollapsed }">
    <div class="sb__top">
      <router-link to="/" class="sb__brand" aria-label="KIBO KPI Studio, accueil">
        <span class="sb__logo">kibō</span>
        <span class="sb__product">KPI Studio</span>
      </router-link>
      <button class="btn btn--ghost btn--icon btn--sm sb__collapse" :aria-label="ui.sidebarCollapsed ? 'Déplier le menu' : 'Replier le menu'" @click="ui.sidebarCollapsed = !ui.sidebarCollapsed">
        <Icon name="sidebar" />
      </button>
    </div>

    <button class="sb__search" @click="ui.cmdkOpen = true">
      <Icon name="search" /><span class="sb__label">Rechercher, agir…</span><span class="kbd sb__label">Ctrl K</span>
    </button>

    <nav class="sb__nav" aria-label="Navigation principale">
      <div v-for="(g, i) in groups" :key="i" class="sb__group">
        <p v-if="g.sec" class="sb__sec">{{ g.sec }}</p>
        <router-link v-for="p in g.items" :key="p.name" :to="p.path.replace('/:name?', '').replace('/:tab?', '')"
          class="sb__item" :class="{ 'is-on': route.name === p.name }" :title="ui.sidebarCollapsed ? p.label : undefined">
          <Icon :name="p.icon" :size="17" />
          <span class="sb__label">{{ p.label }}</span>
          <span v-if="badge(p.name)" class="sb__badge num">{{ badge(p.name) }}</span>
        </router-link>
      </div>
    </nav>

    <div class="sb__foot">
      <button v-if="agent.pendingActions.length" class="sb__pending" @click="ui.dockOpen = true">
        <span class="sb__dot" /><span class="sb__label">{{ agent.pendingActions.length }} proposition(s) de l’agent</span>
      </button>
      <div class="sb__user">
        <span class="sb__avatar">{{ initials(auth.name) }}</span>
        <div class="sb__label sb__who">
          <span class="truncate">{{ auth.name }}</span>
          <span class="sb__role">{{ auth.roleName }}<template v-if="!isCloud"> · local</template></span>
        </div>
        <button v-if="isCloud" class="btn btn--ghost btn--icon btn--sm sb__label" aria-label="Se déconnecter" @click="logout"><Icon name="logout" /></button>
      </div>
      <p class="sb__save sb__label">
        <span v-if="data.saving" class="spinner" />
        <span v-else class="pill pill--ok pill--nodot" style="height:18px;padding:0 8px">enregistré</span>
        <span class="dim">{{ data.records.length }} fiches</span>
      </p>
    </div>
  </aside>
</template>

<style scoped>
.sb {
  position: sticky; top: 0; height: 100vh; display: flex; flex-direction: column; gap: var(--sp-3);
  padding: var(--sp-4) var(--sp-3); background: var(--surface); border-right: 1px solid var(--line); overflow: hidden;
}
.sb__top { display: flex; align-items: center; justify-content: space-between; padding: 2px 6px 6px; min-height: 40px; }
.sb__brand { display: flex; align-items: baseline; gap: 8px; white-space: nowrap; }
.sb__logo { font-size: var(--t-lg); letter-spacing: -0.02em; color: var(--ink); padding-left: 10px; border-left: 1px solid var(--accent); line-height: 1; }
.sb__product { font-size: var(--t-label); color: var(--accent-ink); }
.sb__search {
  display: flex; align-items: center; gap: 10px; height: var(--h-md); padding: 0 10px 0 12px;
  border: 1px solid var(--line); border-radius: var(--r-pill); background: var(--surface-2); color: var(--text-3); font-size: var(--t-label);
}
.sb__search:hover { border-color: var(--line-3); color: var(--text-2); }
.sb__search .kbd { margin-left: auto; }
.sb__nav { flex: 1; overflow-y: auto; display: flex; flex-direction: column; gap: var(--sp-3); margin: 0 -4px; padding: 0 4px; }
.sb__sec { font-size: var(--t-xs); color: var(--text-4); padding: 4px 12px 6px; text-transform: uppercase; letter-spacing: .08em; white-space: nowrap; }
.sb__item {
  position: relative; display: flex; align-items: center; gap: 11px; height: 38px; padding: 0 12px; border-radius: var(--r-pill);
  color: var(--text-2); font-size: var(--t-sm); white-space: nowrap; transition: background var(--d-2), color var(--d-2);
}
.sb__item:hover { background: var(--surface-2); color: var(--text); }
.sb__item.is-on { background: var(--ink); color: var(--text-on-ink); }
.sb__item.is-on :deep(.ic) { color: var(--oak); }
.sb__badge { margin-left: auto; font-size: var(--t-xs); padding: 1px 7px; border-radius: var(--r-pill); background: var(--accent-soft); color: var(--accent-ink); }
.sb__foot { display: flex; flex-direction: column; gap: var(--sp-2); padding-top: var(--sp-3); border-top: 1px solid var(--line); }
.sb__pending { display: flex; align-items: center; gap: 10px; padding: 8px 12px; border-radius: var(--r-md); background: var(--accent-soft); color: var(--accent-ink); font-size: var(--t-label); text-align: left; }
.sb__dot { width: 7px; height: 7px; border-radius: 50%; background: var(--accent); animation: pulse 1.6s infinite; flex: none; }
.sb__user { display: flex; align-items: center; gap: 10px; padding: 6px; border-radius: var(--r-md); }
.sb__avatar { width: 34px; height: 34px; border-radius: 50%; display: grid; place-items: center; flex: none; background: var(--linen); color: var(--ink); font-size: var(--t-label); }
.sb__who { display: flex; flex-direction: column; min-width: 0; flex: 1; font-size: var(--t-sm); line-height: 1.3; }
.sb__role { font-size: var(--t-xs); color: var(--text-3); }
.sb__save { display: flex; align-items: center; gap: 8px; padding: 0 8px; font-size: var(--t-xs); }

.sb.is-min .sb__label, .sb.is-min .sb__product, .sb.is-min .sb__sec { display: none; }
.sb.is-min .sb__top { flex-direction: column; gap: 8px; }
.sb.is-min .sb__logo { border: 0; padding: 0; font-size: var(--t-md); }
.sb.is-min .sb__search, .sb.is-min .sb__item { justify-content: center; padding: 0; }
.sb.is-min .sb__user { justify-content: center; }
@media (max-width: 1100px) {
  .sb .sb__label, .sb .sb__product, .sb .sb__sec { display: none; }
  .sb__search, .sb__item { justify-content: center; padding: 0; }
  .sb__collapse { display: none; }
  .sb__logo { border: 0; padding: 0; font-size: var(--t-md); }
}
@media (max-width: 720px) {
  .sb { position: fixed; z-index: var(--z-dock); bottom: 0; top: auto; left: 0; right: 0; height: 64px; flex-direction: row; padding: 8px; border-right: 0; border-top: 1px solid var(--line); }
  .sb__top, .sb__search, .sb__foot, .sb__sec { display: none; }
  .sb__nav { flex-direction: row; overflow-x: auto; gap: 0; }
  .sb__group { display: contents; }
  .sb__item { min-width: 48px; height: 46px; }
}
</style>
