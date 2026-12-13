// Agent client state: threads, streaming messages, step traces, proposed actions,
// background worker tasks. The orchestrator (master) lives server-side; this store
// streams its events, executes UI tools locally and keeps the master informed of
// the live UI state (see lib/agentContext.js).
import { defineStore } from 'pinia'
import { ref, computed } from 'vue'
import { supabase, functionsUrl, isCloud } from '@/lib/supabase.js'
import { postSSE } from '@/lib/sse.js'
import { buildUiSnapshot } from '@/lib/agentContext.js'
import { runUiTool } from '@/lib/uiTools.js'
import { useAuth } from './auth.js'
import { useData } from './data.js'
import { useToasts } from './toasts.js'

let seq = 0
const lid = () => `l${++seq}`

export const useAgent = defineStore('agent', () => {
  const threads = ref([])
  const threadId = ref(null)
  const messages = ref([])          // [{id, role, text, steps[], actions[], artifacts[], attachments[], status, error}]
  const streaming = ref(false)
  const attachments = ref([])       // dragged charts / records / report sections for the next message
  const actions = ref(new Map())    // id → action (pending/applied/…)
  const tasks = ref([])
  const mode = ref('fast')          // fast | deep (deep lets the master delegate more)
  let abort = null

  const available = computed(() => isCloud && !!functionsUrl)
  const pendingActions = computed(() => [...actions.value.values()].filter((a) => a.status === 'pending'))
  const activeTasks = computed(() => tasks.value.filter((t) => ['queued', 'running'].includes(t.status)))

  // ── Attachments (drag & drop + "Insight IA") ─────────────────────
  function attach(a) {
    if (!attachments.value.some((x) => x.kind === a.kind && x.id === a.id)) attachments.value = [...attachments.value, a]
  }
  const detach = (a) => { attachments.value = attachments.value.filter((x) => !(x.kind === a.kind && x.id === a.id)) }

  function upsertAction(a) {
    const m = new Map(actions.value); m.set(a.id, { ...(m.get(a.id) ?? {}), ...a }); actions.value = m
  }

  // ── Send ─────────────────────────────────────────────────────────
  async function send(text, { origin = 'dock' } = {}) {
    text = text.trim()
    if (!text || streaming.value) return
    const auth = useAuth()
    const sent = attachments.value
    const user = { id: lid(), role: 'user', text, attachments: sent, origin }
    const reply = { id: lid(), role: 'assistant', text: '', steps: [], actionIds: [], taskIds: [], artifacts: [], status: 'streaming' }
    messages.value.push(user, reply)
    attachments.value = []
    if (!available.value) {
      reply.status = 'error'
      reply.error = 'L’agent nécessite la connexion Supabase et la clé OpenRouter. Renseignez le fichier .env puis déployez les fonctions.'
      return
    }
    streaming.value = true
    abort = new AbortController()
    const r = () => messages.value.find((m) => m.id === reply.id)
    try {
      await postSSE(`${functionsUrl}/agent-master`, {
        headers: { Authorization: `Bearer ${auth.token()}` },
        signal: abort.signal,
        body: { thread_id: threadId.value, message: text, attachments: sent, ui: buildUiSnapshot(), mode: mode.value },
        onEvent: (ev, d) => onEvent(ev, d, r()),
      })
      if (r().status === 'streaming') r().status = 'done'
    } catch (e) {
      const m = r()
      if (e.name === 'AbortError') { m.status = 'stopped' } else { m.status = 'error'; m.error = e.message }
    } finally {
      streaming.value = false; abort = null
    }
  }

  function onEvent(ev, d, m) {
    switch (ev) {
      case 'thread': threadId.value = d.id; if (d.title) upsertThread(d); break
      case 'text': m.text += d.delta; break
      case 'step': {
        const s = m.steps.find((x) => x.id === d.id)
        if (s) Object.assign(s, d); else m.steps.push({ status: 'running', ...d })
        break
      }
      case 'action': upsertAction(d); if (!m.actionIds.includes(d.id)) m.actionIds.push(d.id); if (d.status === 'applied') useData().load(); break
      case 'task': upsertTask(d); if (!m.taskIds.includes(d.id)) m.taskIds.push(d.id); break
      case 'artifact': m.artifacts.push(d); break
      case 'ui': runUiTool(d.tool, d.args).catch((e) => console.warn('ui tool failed', e)); break
      case 'error': m.status = 'error'; m.error = d.message; break
      case 'done': m.status = 'done'; m.usage = d.usage; break
    }
  }

  const stop = () => abort?.abort()

  // ── Actions: apply / reject / undo ───────────────────────────────
  async function decide(actionId, decision) {
    const a = actions.value.get(actionId)
    if (a?.example) {   // example cards (local mode): simulate the decision, touch nothing
      upsertAction({ id: actionId, status: { apply: 'applied', reject: 'rejected', undo: 'undone' }[decision] })
      useToasts().push({ tone: 'info', title: 'Exemple', body: 'Aucune donnée modifiée : ceci est une démonstration.' })
      return
    }
    upsertAction({ id: actionId, busy: true })
    try {
      const res = await fetch(`${functionsUrl}/agent-actions`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${useAuth().token()}` },
        body: JSON.stringify({ action_id: actionId, decision }),
      })
      const out = await res.json()
      if (!res.ok) throw new Error(out.error ?? `HTTP ${res.status}`)
      upsertAction({ ...out.action, busy: false })
      if (decision !== 'reject') await useData().load()
      useToasts().push({
        tone: decision === 'reject' ? 'info' : 'ok',
        title: decision === 'apply' ? 'Action appliquée' : decision === 'undo' ? 'Action annulée' : 'Action rejetée',
        body: a?.title ?? '',
        action: decision === 'apply' ? { label: 'Annuler', run: () => decide(actionId, 'undo') } : null,
      })
    } catch (e) {
      upsertAction({ id: actionId, busy: false })
      useToasts().push({ tone: 'bad', title: 'Échec', body: e.message })
    }
  }
  const applyAll = async () => { for (const a of pendingActions.value) await decide(a.id, 'apply') }

  // ── Threads ──────────────────────────────────────────────────────
  function upsertThread(t) {
    const i = threads.value.findIndex((x) => x.id === t.id)
    if (i >= 0) threads.value[i] = { ...threads.value[i], ...t }; else threads.value.unshift(t)
  }
  async function loadThreads() {
    if (!available.value) return
    const { data } = await supabase.from('agent_threads').select('id,title,updated_at').order('updated_at', { ascending: false }).limit(30)
    threads.value = data ?? []
  }
  async function openThread(id) {
    threadId.value = id
    const { data } = await supabase.from('agent_messages').select('id,role,content,ui,created_at').eq('thread_id', id).order('created_at')
    messages.value = (data ?? []).filter((m) => m.role !== 'tool' && (m.role === 'user' || m.content?.content)).map((m) => ({
      id: m.id, role: m.role, text: typeof m.content.content === 'string' ? m.content.content : '',
      steps: m.ui?.steps ?? [], actionIds: m.ui?.actionIds ?? [], taskIds: m.ui?.taskIds ?? [], artifacts: m.ui?.artifacts ?? [],
      attachments: m.ui?.attachments ?? [], status: 'done',
    }))
    const { data: acts } = await supabase.from('agent_actions').select('*').eq('thread_id', id)
    for (const a of acts ?? []) upsertAction(a)
  }
  /** Labelled example (local mode) so the agent UI can be reviewed before the backend is connected. */
  function loadExample() {
    const ex = { example: true }
    upsertAction({ id: 'ex-a1', ...ex, title: 'Modifier la cible « Taux d’engagement moyen »', mode: 'confirm', status: 'pending', preview: { changes: [{ target: 'Taux d’engagement moyen', field: 'Cible', before: '≥ 2 %', after: '≥ 6 %' }] } })
    upsertAction({ id: 'ex-a2', ...ex, title: 'Réécrire « Conclusion » du rapport d’octobre', mode: 'auto', status: 'applied', preview: { changes: [{ target: 'Conclusion', field: 'Texte', before: 'Le mois d’octobre…', after: 'Octobre confirme la dynamique : +13 % de portée…' }] } })
    tasks.value = [{ id: 'ex-t1', ...ex, title: 'Rédiger les analyses du rapport d’octobre', status: 'running', progress: 0.45, progress_label: 'kpi_compare, report_get', heartbeat_at: new Date().toISOString(), attempts: 2, max_attempts: 4 }, ...tasks.value]
    messages.value = [
      { id: 'ex-u1', role: 'user', text: 'Pourquoi la viralité est sous la cible ? Et monte la cible d’engagement à 6 %.', attachments: [{ kind: 'chart', id: 'ov-eng-entity', title: 'Engagement par entité' }] },
      { id: 'ex-r1', role: 'assistant', status: 'done', example: true, steps: [
        { id: 's1', area: 'kpi', kind: 'read', label: 'Calculer virality, shares, reach par entité', status: 'succeeded', summary: 'ventilation par entité' },
        { id: 's2', area: 'kpi', kind: 'read', label: 'Comparer octobre à septembre', status: 'succeeded', summary: '2 KPI' },
        { id: 's3', area: 'settings', kind: 'write', label: 'Changer la cible engagement', status: 'awaiting_confirmation', summary: 'en attente de votre validation' },
        { id: 's4', area: 'task', kind: 'orchestrate', label: 'Déléguer : rédiger les analyses du rapport', status: 'succeeded', summary: 'en file' },
        { id: 's5', area: 'ui', kind: 'ui', label: 'Filtrer l’écran sur octobre', status: 'succeeded', summary: 'fait' } ],
        text: [
          'La viralité est à **0,3 %** pour une cible de **1 %**. L’écart vient surtout de :', '',
          '- **TTP** et **EMBC** : très peu de partages par personne atteinte',
          '- **Instagram** : la portée progresse (+13 %) mais les partages stagnent', '',
          '| Entité | Viralité | Variation |', '|---|---|---|', '| KIBO | 0,5 % | +0,1 pt |', '| TTP | 0,1 % | −0,2 pt |', '',
          'La nouvelle cible d’engagement est prête ci-dessous, et un worker rédige les analyses du rapport.',
        ].join('\n'),
        actionIds: ['ex-a1', 'ex-a2'], taskIds: ['ex-t1'], artifacts: [] },
    ]
  }
  function newThread() { threadId.value = null; messages.value = []; attachments.value = [] }

  // ── Worker tasks (task tray) ─────────────────────────────────────
  function upsertTask(t) {
    const i = tasks.value.findIndex((x) => x.id === t.id)
    if (i >= 0) tasks.value[i] = { ...tasks.value[i], ...t }; else tasks.value.unshift(t)
  }
  async function loadTasks() {
    if (!available.value) return
    const since = new Date(Date.now() - 3 * 864e5).toISOString()
    const { data } = await supabase.from('agent_tasks').select('id,title,status,progress,progress_label,attempts,max_attempts,heartbeat_at,error,result,created_at,finished_at,thread_id').gte('created_at', since).order('created_at', { ascending: false })
    tasks.value = data ?? []
    const { data: acts } = await supabase.from('agent_actions').select('*').eq('status', 'pending')
    for (const a of acts ?? []) upsertAction(a)
  }
  // Awaited on purpose: Supabase builders send nothing until awaited.
  async function taskRpc(fn, id, okMsg) {
    const { error } = await supabase.rpc(fn, { p_task: id })
    if (error) return useToasts().push({ tone: 'bad', title: 'Action impossible', body: error.message })
    useToasts().push({ tone: 'info', title: okMsg })
    await loadTasks()
  }
  const cancelTask = (id) => taskRpc('cancel_task', id, 'Tâche annulée')
  const retryTask = (id) => taskRpc('retry_task', id, 'Tâche relancée : reprise au dernier point de sauvegarde')

  let channel = null
  function live() {
    if (!available.value || channel) return
    const uid = useAuth().user?.id
    channel = supabase.channel('kibo-agent')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'agent_tasks', filter: `user_id=eq.${uid}` }, (p) => p.new && upsertTask(p.new))
      .on('postgres_changes', { event: '*', schema: 'public', table: 'agent_actions', filter: `user_id=eq.${uid}` }, (p) => p.new && upsertAction(p.new))
      .subscribe()
    loadTasks(); loadThreads()
  }

  return {
    threads, threadId, messages, streaming, attachments, actions, tasks, mode, available, pendingActions, activeTasks,
    attach, detach, send, stop, decide, loadExample, applyAll, loadThreads, openThread, newThread, loadTasks, cancelTask, retryTask, live,
  }
})
