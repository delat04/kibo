<script setup>
import { ref, computed, watch, nextTick } from 'vue'
import Icon from '@/components/ui/Icon.vue'
import AgentComposer from './AgentComposer.vue'
import AgentMessage from './AgentMessage.vue'
import { useUI } from '@/stores/ui.js'
import { useAgent } from '@/stores/agent.js'
import { useFilters } from '@/stores/filters.js'
import { mShort } from '@/domain/fields.js'

const ui = useUI(), agent = useAgent(), filters = useFilters()
const log = ref(null), composer = ref(null), showThreads = ref(false), drop = ref(false)

// What the agent currently sees — shown so the user trusts the context.
const seen = computed(() => {
  const f = filters
  const parts = [ui.route.title || 'Tableau de bord']
  if (f.months.length) parts.push(f.months.length === 1 ? mShort(f.months[0]) : `${f.months.length} mois`)
  if (f.entities.length) parts.push(f.entities.length === 1 ? f.entities[0] : `${f.entities.length} entités`)
  if (f.networks.length) parts.push(f.networks.join(', '))
  if (f.members.length) parts.push(f.members.length === 1 ? f.members[0] : `${f.members.length} membres`)
  return parts.join(' · ')
})
const suggestions = computed(() => {
  const page = ui.route.name
  const base = {
    overview: ['Résume la performance du dernier mois', 'Quels KPI sont sous leur cible et pourquoi ?'],
    social: ['Quel réseau progresse le plus ?', 'Compare l’engagement par entité'],
    design: ['Les délais de livraison se dégradent-ils ?', 'Qui a le plus de retouches ?'],
    team: ['Répartition de la charge par membre', 'Qui est sous ses objectifs individuels ?'],
    entry: ['Copie les fiches du mois dernier pour ce mois', 'Quelles fiches manquent ce mois-ci ?'],
    report: ['Rédige les analyses du rapport', 'Vérifie que les textes correspondent aux chiffres'],
    trends: ['Atteindrons-nous la cible d’abonnés dans 3 mois ?', 'Quelle corrélation entre publications et portée ?'],
  }
  return base[page] ?? base.overview
})

watch(() => [agent.messages.length, agent.messages.at(-1)?.text?.length, agent.messages.at(-1)?.steps?.length], async () => {
  await nextTick(); log.value?.scrollTo({ top: log.value.scrollHeight, behavior: 'smooth' })
})
watch(() => ui.dockOpen, async (o) => { if (o) { await nextTick(); composer.value?.focus(); agent.loadThreads() } })
function onDrop(e) {
  drop.value = false
  const raw = e.dataTransfer.getData('application/x-kibo')
  if (raw) try { agent.attach(JSON.parse(raw)); composer.value?.focus() } catch { /* ignore */ }
}
</script>

<template>
  <aside class="dock" :class="{ 'is-open': ui.dockOpen, 'is-drop': drop }" aria-label="Assistant IA"
         @dragover.prevent="drop = true" @dragleave.self="drop = false" @drop.prevent="onDrop">
    <template v-if="ui.dockOpen">
      <header class="dock__head">
        <span class="dock__orb">k</span>
        <div class="dock__title">
          <p>Assistant KIBO</p>
          <p class="dock__seen" :title="'Contexte transmis à l’agent : ' + seen"><Icon name="eye" :size="12" /> {{ seen }}</p>
        </div>
        <button class="btn btn--ghost btn--icon btn--sm" aria-label="Historique" :class="{ 'is-on': showThreads }" @click="showThreads = !showThreads"><Icon name="history" /></button>
        <button class="btn btn--ghost btn--icon btn--sm" aria-label="Nouvelle conversation" @click="agent.newThread(); showThreads = false"><Icon name="plus" /></button>
        <button class="btn btn--ghost btn--icon btn--sm" aria-label="Fermer" @click="ui.dockOpen = false"><Icon name="x" /></button>
      </header>

      <div v-if="showThreads" class="dock__threads">
        <p class="eyebrow" style="padding: 4px 8px">Conversations</p>
        <button v-for="t in agent.threads" :key="t.id" class="pop__item" :class="{ 'is-active': t.id === agent.threadId }" @click="agent.openThread(t.id); showThreads = false">
          <Icon name="sparkle" /><span class="truncate">{{ t.title }}</span>
        </button>
        <p v-if="!agent.threads.length" class="dim" style="padding: 8px; font-size: var(--t-label)">Aucune conversation enregistrée.</p>
      </div>

      <div ref="log" class="dock__log" role="log" aria-live="polite">
        <div v-if="!agent.messages.length" class="dock__empty">
          <p class="dock__hello">Que voulez-vous savoir ou faire ?</p>
          <p class="muted" style="font-size: var(--t-label)">Je lis vos données, calcule les KPI, prépare les modifications et le rapport. Les écritures vous sont soumises avant d’être appliquées.</p>
          <div class="dock__sugg">
            <button v-for="s in suggestions" :key="s" class="dock__s" @click="agent.send(s)"><span>{{ s }}</span><Icon name="arrowUpRight" :size="14" /></button>
          </div>
          <template v-if="!agent.available">
            <p class="pill pill--warn" style="height:auto;padding:8px 12px;white-space:normal;line-height:1.4">Mode local : connectez Supabase et OpenRouter pour activer l’agent.</p>
            <button class="btn btn--sm" style="align-self:flex-start" @click="agent.loadExample()"><Icon name="eye" /> Voir un exemple de conversation</button>
          </template>
        </div>
        <AgentMessage v-for="m in agent.messages" :key="m.id" :message="m" />
      </div>

      <div class="dock__foot">
        <AgentComposer ref="composer" variant="dock" />
      </div>
      <div v-if="drop" class="dock__drop"><Icon name="chart" :size="22" /> Déposez pour joindre au message</div>
    </template>
  </aside>
</template>

<style scoped>
.dock { position: sticky; top: 0; height: 100vh; min-width: 0; overflow: hidden; background: var(--surface); border-left: 1px solid var(--line); display: flex; flex-direction: column; }
.dock:not(.is-open) { border-left: 0; }
.dock__head { display: flex; align-items: center; gap: 8px; padding: 14px 12px 12px 16px; border-bottom: 1px solid var(--line); }
.dock__orb { width: 32px; height: 32px; border-radius: 50%; display: grid; place-items: center; flex: none; background: var(--ink); color: var(--oak); font-size: var(--t-md); }
.dock__title { flex: 1; min-width: 0; font-size: var(--t-sm); }
.dock__seen { display: flex; align-items: center; gap: 5px; font-size: var(--t-xs); color: var(--text-3); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.dock__threads { border-bottom: 1px solid var(--line); padding: 8px; max-height: 260px; overflow-y: auto; }
.dock__log { flex: 1; overflow-y: auto; padding: 18px 16px; display: flex; flex-direction: column; gap: 18px; }
.dock__empty { display: flex; flex-direction: column; gap: 12px; margin-top: 8vh; }
.dock__hello { font-size: var(--t-lg); letter-spacing: -0.01em; }
.dock__sugg { display: flex; flex-direction: column; gap: 6px; margin-top: 6px; }
.dock__s { display: flex; align-items: center; justify-content: space-between; gap: 10px; padding: 11px 14px; border: 1px solid var(--line); border-radius: var(--r-md); background: var(--surface); font-size: var(--t-label); text-align: left; color: var(--text-2); transition: border-color var(--d-2), color var(--d-2); }
.dock__s:hover { border-color: var(--accent-line); color: var(--text); }
.dock__s:hover :deep(.ic) { color: var(--accent); }
.dock__foot { padding: 10px 12px 14px; border-top: 1px solid var(--line); }
.dock__drop { position: absolute; inset: 8px; border: 1.5px dashed var(--accent); border-radius: var(--r-lg); background: color-mix(in oklab, var(--accent-soft) 85%, transparent); display: grid; place-content: center; justify-items: center; gap: 8px; color: var(--accent-ink); pointer-events: none; }
@media (max-width: 1100px) {
  .dock.is-open { position: fixed; right: 0; top: 0; z-index: var(--z-dock); width: min(var(--dock), 100vw); border-left: 1px solid var(--line); }
}
</style>
