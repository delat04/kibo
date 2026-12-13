<script setup>
// One turn: user bubble, or agent reply = step trace + markdown + action cards + task chips.
import { computed, ref } from 'vue'
import { marked } from 'marked'
import DOMPurify from 'dompurify'
import Icon from '@/components/ui/Icon.vue'
import ActionCard from './ActionCard.vue'
import { useAgent } from '@/stores/agent.js'
import { useUI } from '@/stores/ui.js'

const props = defineProps({ message: { type: Object, required: true } })
const agent = useAgent(), ui = useUI()
const stepsOpen = ref(false)
marked.setOptions({ breaks: true, gfm: true })

const html = computed(() => DOMPurify.sanitize(marked.parse(props.message.text || '')))
const live = computed(() => props.message.status === 'streaming')
const actions = computed(() => (props.message.actionIds ?? []).map((id) => agent.actions.get(id)).filter(Boolean))
const tasks = computed(() => (props.message.taskIds ?? []).map((id) => agent.tasks.find((t) => t.id === id)).filter(Boolean))
const steps = computed(() => props.message.steps ?? [])
const showSteps = computed(() => live.value || stepsOpen.value || steps.value.length <= 3 || steps.value.some((s) => ['failed', 'awaiting_confirmation', 'running'].includes(s.status)))
const AREA = { data: 'data', kpi: 'chart', report: 'report', team: 'team', settings: 'settings', ui: 'eye', task: 'task' }
</script>

<template>
  <div v-if="message.role === 'user'" class="msg msg--user">
    <div class="msg__bubble">
      <div v-if="message.attachments?.length" class="msg__att">
        <span v-for="a in message.attachments" :key="a.id" class="pill pill--accent pill--nodot"><Icon name="paperclip" :size="11" /> {{ a.title }}</span>
      </div>
      {{ message.text }}
    </div>
  </div>

  <div v-else class="msg msg--agent">
    <span class="msg__orb" :class="{ 'is-live': live }" aria-hidden="true">k</span>
    <div class="msg__main">
      <ol v-if="steps.length && showSteps" class="trace" aria-label="Étapes de l’agent">
        <li v-for="s in steps" :key="s.id" class="step" :class="`is-${s.status}`">
          <span class="step__node">
            <span v-if="s.status === 'running'" class="spinner" />
            <Icon v-else-if="s.status === 'awaiting_confirmation'" name="lock" :size="11" />
            <Icon v-else-if="s.status === 'succeeded'" name="check" :size="11" />
            <Icon v-else-if="s.status === 'failed'" name="x" :size="11" />
            <Icon v-else :name="AREA[s.area] ?? 'info'" :size="11" />
          </span>
          <div class="step__main">
            <span class="step__label"><Icon :name="AREA[s.area] ?? 'info'" :size="12" class="dim" /> {{ s.label }}
              <span v-if="s.kind === 'write'" class="pill pill--nodot" :class="s.status === 'awaiting_confirmation' ? 'pill--warn' : 'pill--outline'" style="height:18px;font-size:10px">écriture</span>
            </span>
            <span v-if="s.summary && s.status !== 'running'" class="step__sum">{{ s.summary }}</span>
          </div>
        </li>
      </ol>
      <button v-else-if="steps.length" class="trace__toggle" @click="stepsOpen = true">{{ steps.length }} étapes <Icon name="chevronDown" :size="12" /></button>

      <div v-if="message.text" class="md" :class="{ 'is-live': live }" v-html="html" />
      <div v-else-if="live && !steps.length" class="thinking"><span /><span /><span /></div>

      <div v-if="actions.length" class="msg__actions">
        <div v-if="actions.filter((a) => a.status === 'pending').length > 1" class="row">
          <button class="btn btn--sm btn--primary" @click="agent.applyAll()"><Icon name="check" /> Tout appliquer ({{ actions.filter((a) => a.status === 'pending').length }})</button>
        </div>
        <ActionCard v-for="a in actions" :key="a.id" :action="a" />
      </div>

      <div v-if="tasks.length" class="msg__tasks">
        <button v-for="t in tasks" :key="t.id" class="task-chip" @click="ui.trayOpen = true">
          <span v-if="['queued', 'running'].includes(t.status)" class="spinner" />
          <Icon v-else :name="t.status === 'succeeded' ? 'check' : 'alert'" :size="13" />
          <span class="truncate">{{ t.title }}</span>
          <span class="num dim">{{ Math.round((t.progress ?? 0) * 100) }}%</span>
        </button>
      </div>

      <p v-if="message.status === 'error'" class="msg__err"><Icon name="alert" :size="13" /> {{ message.error }}</p>
      <p v-if="message.status === 'stopped'" class="dim msg__note">Réponse interrompue.</p>
    </div>
  </div>
</template>

<style scoped>
.msg { display: flex; gap: 10px; animation: fade-up var(--d-3) var(--ease); }
.msg--user { justify-content: flex-end; }
.msg__bubble { max-width: min(88%, 520px); padding: 9px 13px; border-radius: 16px 16px 4px 16px; background: var(--surface-2); font-size: var(--t-sm); white-space: pre-wrap; }
.msg__att { display: flex; flex-wrap: wrap; gap: 4px; margin-bottom: 6px; }
.msg__orb { width: 26px; height: 26px; border-radius: 50%; display: grid; place-items: center; flex: none; background: var(--ink); color: var(--oak); font-size: 13px; }
.msg__orb.is-live { animation: pulse 1.4s infinite; }
.msg__main { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 10px; }

.trace { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 2px; }
.step { position: relative; display: grid; grid-template-columns: 18px minmax(0, 1fr); gap: 9px; padding: 3px 0; }
.step:not(:last-child)::after { content: ''; position: absolute; top: 23px; bottom: -3px; left: 8.5px; width: 1px; background: var(--line-2); }
.step__node { width: 18px; height: 18px; border-radius: 50%; display: grid; place-items: center; border: 1px solid var(--line-3); background: var(--surface); color: var(--text-3); }
.step__node .spinner { width: 10px; height: 10px; }
.is-succeeded .step__node { border-color: var(--line-3); color: var(--ok); }
.is-failed .step__node { border-color: color-mix(in oklab, var(--bad) 40%, white); color: var(--bad); }
.is-awaiting_confirmation .step__node { border-color: color-mix(in oklab, var(--warn) 40%, white); background: var(--warn-soft); color: var(--warn); }
.step__main { display: flex; flex-direction: column; min-width: 0; padding-top: 1px; }
.step__label { display: flex; align-items: center; gap: 6px; font-size: var(--t-label); color: var(--text-2); flex-wrap: wrap; }
.step__sum { font-size: var(--t-xs); color: var(--text-4); }
.is-failed .step__sum { color: var(--bad); }
.trace__toggle { align-self: flex-start; display: inline-flex; gap: 4px; align-items: center; height: 24px; padding: 0 10px; border-radius: var(--r-pill); border: 1px solid var(--line-2); font-size: var(--t-xs); color: var(--text-3); }

.md { font-size: var(--t-sm); line-height: 1.62; color: var(--text); overflow-wrap: anywhere; }
.md :deep(p) { margin: 0 0 .6em; }
.md :deep(p:last-child) { margin-bottom: 0; }
.md :deep(ul), .md :deep(ol) { margin: .3em 0 .7em; padding-left: 1.2em; }
.md :deep(li) { margin: .15em 0; }
.md :deep(strong) { color: var(--ink); }
.md :deep(h1), .md :deep(h2), .md :deep(h3) { font-size: var(--t-md); margin: .6em 0 .3em; }
.md :deep(code) { font-family: var(--mono); font-size: .9em; background: var(--surface-2); padding: 1px 5px; border-radius: 5px; }
.md :deep(table) { font-size: var(--t-label); margin: .4em 0 .8em; }
.md :deep(th), .md :deep(td) { padding: 6px 8px; border-bottom: 1px solid var(--line); text-align: left; }
.md :deep(th) { color: var(--text-3); }
.md :deep(td) { font-family: var(--mono); font-weight: 300; }
.md :deep(td:first-child) { font-family: var(--font); font-weight: 400; }
.md.is-live > :deep(:last-child)::after { content: ''; display: inline-block; width: 7px; height: 1em; margin-left: 2px; vertical-align: -2px; border-radius: 1px; background: var(--accent); animation: pulse 1s infinite; }
.thinking { display: flex; gap: 4px; padding: 8px 0; }
.thinking span { width: 6px; height: 6px; border-radius: 50%; background: var(--accent); animation: pulse 1.2s infinite; }
.thinking span:nth-child(2) { animation-delay: .2s; } .thinking span:nth-child(3) { animation-delay: .4s; }
.msg__actions, .msg__tasks { display: flex; flex-direction: column; gap: 8px; }
.task-chip { display: flex; align-items: center; gap: 8px; padding: 8px 12px; border: 1px solid var(--line); border-radius: var(--r-pill); background: var(--surface); font-size: var(--t-label); text-align: left; }
.task-chip:hover { border-color: var(--line-3); }
.task-chip .spinner { width: 12px; height: 12px; }
.msg__err { display: flex; gap: 6px; align-items: flex-start; font-size: var(--t-label); color: var(--bad); background: var(--bad-soft); padding: 8px 10px; border-radius: var(--r-sm); }
.msg__note { font-size: var(--t-xs); }
</style>
