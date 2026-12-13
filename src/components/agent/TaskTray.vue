<script setup>
// Background worker tasks: live status, heartbeat, retries, checkpoints, results.
import { ref, computed, onMounted, onBeforeUnmount } from 'vue'
import { marked } from 'marked'
import DOMPurify from 'dompurify'
import Icon from '@/components/ui/Icon.vue'
import { useUI } from '@/stores/ui.js'
import { useAgent } from '@/stores/agent.js'
import { supabase } from '@/lib/supabase.js'

const ui = useUI(), agent = useAgent()
const now = ref(Date.now()), openId = ref(null), events = ref([])
let t = null
onMounted(() => { t = setInterval(() => (now.value = Date.now()), 1000) })
onBeforeUnmount(() => clearInterval(t))

const ST = { queued: ['info', 'En file'], running: ['accent', 'En cours'], succeeded: ['ok', 'Terminé'], failed: ['bad', 'Échec'], dead: ['bad', 'Abandonné'], cancelled: ['', 'Annulé'] }
const ago = (iso) => { if (!iso) return '—'; const s = Math.max(0, Math.round((now.value - new Date(iso)) / 1000)); return s < 60 ? `${s} s` : `${Math.round(s / 60)} min` }
const stale = (task) => task.status === 'running' && task.heartbeat_at && now.value - new Date(task.heartbeat_at) > 45000
const md = (s) => DOMPurify.sanitize(marked.parse(s ?? ''))
const list = computed(() => agent.tasks.slice(0, 20))

async function toggle(task) {
  openId.value = openId.value === task.id ? null : task.id
  events.value = []
  if (openId.value && supabase) {
    const { data } = await supabase.from('agent_task_events').select('id,at,kind,data').eq('task_id', task.id).neq('kind', 'heartbeat').order('id').limit(60)
    events.value = data ?? []
  }
}
</script>

<template>
  <transition name="tray">
    <section v-if="ui.trayOpen" class="tray" aria-label="Tâches de l’agent">
      <header class="tray__head">
        <p>Tâches de l’agent</p>
        <span class="dim" style="font-size: var(--t-xs)">{{ agent.activeTasks.length }} active(s)</span>
        <span class="spacer" />
        <button class="btn btn--ghost btn--icon btn--sm" aria-label="Rafraîchir" @click="agent.loadTasks()"><Icon name="refresh" /></button>
        <button class="btn btn--ghost btn--icon btn--sm" aria-label="Fermer" @click="ui.trayOpen = false"><Icon name="x" /></button>
      </header>
      <div class="tray__list">
        <p v-if="!list.length" class="muted tray__empty">Aucune tâche. Quand l’agent délègue un travail long (rapport complet, audit de toutes les entités), il apparaît ici avec sa progression.</p>
        <article v-for="task in list" :key="task.id" class="tk" :class="`is-${task.status}`">
          <button class="tk__row" @click="toggle(task)">
            <span class="mark" :class="{ 'mark--accent': task.status === 'running', 'mark--ok': task.status === 'succeeded', 'mark--bad': ['failed', 'dead'].includes(task.status) }" />
            <div class="tk__main">
              <p class="truncate">{{ task.title }}</p>
              <p class="tk__meta">
                <span class="pill" :class="ST[task.status]?.[0] && `pill--${ST[task.status][0]}`" :data-live="task.status === 'running'">{{ ST[task.status]?.[1] ?? task.status }}</span>
                <span v-if="task.status === 'running'" :class="stale(task) ? 'tk__stale' : 'dim'">♥ {{ ago(task.heartbeat_at) }}</span>
                <span v-if="task.attempts > 1" class="dim">tentative {{ task.attempts }}/{{ task.max_attempts ?? 4 }}</span>
                <span v-if="task.progress_label && task.status === 'running'" class="dim truncate">{{ task.progress_label }}</span>
              </p>
              <div v-if="['queued', 'running'].includes(task.status)" class="meter" style="height: 4px; margin-top: 8px">
                <div class="meter__fill meter__fill--hatch" :style="{ width: Math.max(4, (task.progress ?? 0) * 100) + '%' }" />
              </div>
            </div>
            <Icon :name="openId === task.id ? 'chevronDown' : 'chevronRight'" class="dim" />
          </button>
          <div v-if="openId === task.id" class="tk__detail">
            <div v-if="task.result?.summary" class="tk__result md" v-html="md(task.result.summary)" />
            <p v-if="task.error" class="tk__err">{{ task.error }}</p>
            <ol v-if="events.length" class="tk__events">
              <li v-for="e in events" :key="e.id"><span class="num dim">{{ new Date(e.at).toLocaleTimeString('fr-FR') }}</span>
                <span>{{ e.kind === 'step' ? e.data.label : e.kind === 'checkpoint' ? `point de reprise · étape ${e.data.step}` : e.kind === 'claimed' ? `pris en charge (tentative ${e.data.attempt})` : e.kind === 'retry' ? `nouvelle tentative : ${e.data.reason ?? e.data.error ?? ''}` : e.kind === 'done' ? `fin : ${e.data.status}` : e.data.message ?? e.kind }}</span>
              </li>
            </ol>
            <div class="row">
              <button v-if="['queued', 'running'].includes(task.status)" class="btn btn--sm btn--danger" @click="agent.cancelTask(task.id)">Annuler la tâche</button>
              <button v-if="['failed', 'dead', 'cancelled'].includes(task.status)" class="btn btn--sm" @click="agent.retryTask(task.id)"><Icon name="refresh" /> Relancer (reprend au dernier point)</button>
            </div>
          </div>
        </article>
      </div>
    </section>
  </transition>
</template>

<style scoped>
.tray { position: fixed; z-index: var(--z-pop); top: 72px; right: 24px; width: min(420px, calc(100vw - 32px)); max-height: calc(100vh - 100px); display: flex; flex-direction: column; background: var(--surface); border: 1px solid var(--line-2); border-radius: var(--r-lg); }
.tray__head { display: flex; align-items: center; gap: 8px; padding: 12px 10px 12px 16px; border-bottom: 1px solid var(--line); font-size: var(--t-sm); }
.tray__list { overflow-y: auto; padding: 8px; display: flex; flex-direction: column; gap: 6px; }
.tray__empty { padding: 16px; font-size: var(--t-label); }
.tk { border: 1px solid var(--line); border-radius: var(--r-md); }
.tk__row { width: 100%; display: flex; gap: 10px; align-items: center; padding: 10px 12px; text-align: left; }
.tk__main { flex: 1; min-width: 0; font-size: var(--t-sm); }
.tk__meta { display: flex; gap: 8px; align-items: center; margin-top: 4px; font-size: var(--t-xs); flex-wrap: wrap; }
.tk__stale { color: var(--warn); }
.tk__detail { padding: 0 12px 12px; display: flex; flex-direction: column; gap: 10px; }
.tk__result { font-size: var(--t-label); background: var(--surface-2); border-radius: var(--r-sm); padding: 10px 12px; max-height: 240px; overflow: auto; }
.tk__err { font-size: var(--t-xs); color: var(--bad); }
.tk__events { margin: 0; padding: 0; list-style: none; font-size: var(--t-xs); display: flex; flex-direction: column; gap: 4px; color: var(--text-2); }
.tk__events li { display: flex; gap: 8px; }
.tray-enter-active, .tray-leave-active { transition: opacity var(--d-2), transform var(--d-2) var(--ease); }
.tray-enter-from, .tray-leave-to { opacity: 0; transform: translateY(-6px); }
</style>
