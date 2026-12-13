<script setup>
import { ref, computed, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import Icon from '@/components/ui/Icon.vue'
import { useData } from '@/stores/data.js'
import { useAuth } from '@/stores/auth.js'
import { useToasts } from '@/stores/toasts.js'
import { supabase, isCloud } from '@/lib/supabase.js'
import { KPIS, CATS, targetText } from '@/domain/kpis.js'
import { PERMISSIONS, WRITE_TOOLS, READ_TOOLS, UI_TOOLS } from '@/lib/agentTools.js'
import { uid } from '@/domain/utils.js'
import AiUsage from '@/components/settings/AiUsage.vue'

const route = useRoute(), router = useRouter()
const data = useData(), auth = useAuth(), toasts = useToasts()
const TABS = [['targets', 'Cibles', 'data.read'], ['team', 'Équipe', 'data.read'], ['entities', 'Entités', 'data.read'], ['roles', 'Rôles & accès', 'roles.manage'], ['agent', 'Agent IA', 'agent.policy'], ['ia', 'Consommation IA', 'agent.use'], ['workspace', 'Espace', 'data.read']]
const tabs = computed(() => TABS.filter((t) => auth.can(t[2])))
const tab = computed(() => (tabs.value.some((t) => t[0] === route.params.tab) ? route.params.tab : 'targets'))
const go = (t) => router.replace({ name: 'settings', params: { tab: t } })

// ── Targets ──
const catF = ref('all')
const kpis = computed(() => KPIS.filter((k) => !k.stock && (catF.value === 'all' || k.cat === catF.value)))
const memberSel = ref('')
const memberObj = computed(() => data.members.find((m) => m.name === memberSel.value))
function tgtOf(k) { return memberObj.value ? data.memberTargets[memberObj.value.id]?.[k.key] ?? null : data.targets[k.key] ?? k.target }
async function setOp(k, op) {
  const cur = tgtOf(k) ?? k.target
  const t = { op, a: ['min', 'max'].includes(op) ? cur.a ?? k.target.a ?? 0 : undefined }
  memberObj.value ? await data.setMemberTarget(memberObj.value.id, k.key, t) : await data.setTarget(k.key, t)
}
async function setA(k, v) {
  const cur = tgtOf(k) ?? k.target, a = Number(String(v).replace(',', '.'))
  if (!Number.isFinite(a)) return
  memberObj.value ? await data.setMemberTarget(memberObj.value.id, k.key, { ...cur, a }) : await data.setTarget(k.key, { ...cur, a })
}
const clearMember = (k) => data.setMemberTarget(memberObj.value.id, k.key, null)

// ── Team & entities ──
const newMember = ref({ name: '', role: '' }), newEntity = ref('')
async function addMember() { if (!newMember.value.name.trim()) return; await data.upsertMember({ id: 'm-' + uid().slice(0, 8), name: newMember.value.name.trim(), role: newMember.value.role.trim(), active: true }); newMember.value = { name: '', role: '' } }
async function addEntity() { if (!newEntity.value.trim()) return; await data.upsertEntity(newEntity.value.trim()); newEntity.value = '' }

// ── Roles & users (cloud) ──
const roles = ref([]), profiles = ref([]), editRole = ref(null)
async function loadRoles() {
  if (!isCloud) return
  const [r, p] = await Promise.all([supabase.from('roles').select('*').order('created_at'), supabase.from('profiles').select('id,email,full_name,role_id,member_id').order('created_at')])
  roles.value = r.data ?? []; profiles.value = p.data ?? []
}
function newRole() { editRole.value = { name: 'Nouveau rôle', description: '', permissions: ['data.read', 'agent.use'], entity_scope: null } }
async function saveRole() {
  const r = editRole.value
  const { error } = r.id ? await supabase.from('roles').update({ name: r.name, description: r.description, permissions: r.permissions, entity_scope: r.entity_scope?.length ? r.entity_scope : null }).eq('id', r.id)
    : await supabase.from('roles').insert({ name: r.name, description: r.description, permissions: r.permissions, entity_scope: r.entity_scope?.length ? r.entity_scope : null })
  if (error) return toasts.push({ tone: 'bad', title: 'Rôle non enregistré', body: error.message })
  toasts.push({ tone: 'ok', title: 'Rôle enregistré' }); editRole.value = null; loadRoles()
}
const togglePerm = (p) => { const s = new Set(editRole.value.permissions); s.has(p) ? s.delete(p) : s.add(p); editRole.value.permissions = [...s] }
const toggleScope = (e) => { const s = new Set(editRole.value.entity_scope ?? []); s.has(e) ? s.delete(e) : s.add(e); editRole.value.entity_scope = [...s] }
async function assign(p, roleId) {
  const { error } = await supabase.from('profiles').update({ role_id: roleId }).eq('id', p.id)
  if (error) toasts.push({ tone: 'bad', title: 'Impossible', body: error.message }); else { p.role_id = roleId; toasts.push({ tone: 'ok', title: 'Rôle attribué', body: p.email }) }
}

// ── Agent policy (cloud) ──
const policies = ref([]), policyRole = ref(null)
async function loadPolicies() { if (!isCloud) return; const { data: d } = await supabase.from('agent_tool_policies').select('*'); policies.value = d ?? [] }
const modeOf = (tool) => (policies.value.find((p) => p.tool === tool && (p.role_id ?? null) === policyRole.value)?.mode) ?? (policyRole.value ? 'inherit' : 'confirm')
async function setMode(tool, mode) {
  const ex = policies.value.find((p) => p.tool === tool && (p.role_id ?? null) === policyRole.value)
  let error
  if (mode === 'inherit') ({ error } = await supabase.from('agent_tool_policies').delete().eq('id', ex.id))
  else if (ex) ({ error } = await supabase.from('agent_tool_policies').update({ mode }).eq('id', ex.id))
  else ({ error } = await supabase.from('agent_tool_policies').insert({ role_id: policyRole.value, tool, mode }))
  if (error) toasts.push({ tone: 'bad', title: 'Politique non enregistrée', body: error.message })
  loadPolicies()
}
watch(tab, (t) => { if (t === 'roles') loadRoles(); if (t === 'agent') { loadPolicies(); loadRoles() } }, { immediate: true })
const MODES = [['auto', 'Auto'], ['confirm', 'Validation'], ['disabled', 'Désactivé']]
</script>

<template>
  <div class="st">
    <div class="seg st__tabs" v-glide role="tablist">
      <button v-for="[id, l] in tabs" :key="id" :class="{ 'is-on': tab === id }" role="tab" :aria-selected="tab === id" @click="go(id)">{{ l }}</button>
    </div>

    <!-- Targets -->
    <section v-if="tab === 'targets'" class="card" style="padding: 0">
      <header class="card__head st__h">
        <div><h3 class="card__title">Cibles des KPI</h3><p class="card__sub">{{ memberObj ? `Cibles individuelles de ${memberObj.name} (remplacent celles de l’équipe quand ce membre est analysé seul)` : 'Cibles d’équipe' }}</p></div>
        <div class="card__actions">
          <select v-model="memberSel" class="select" style="width: 220px; height: 30px; font-size: var(--t-label)" aria-label="Portée des cibles">
            <option value="">Équipe</option><option v-for="m in data.members" :key="m.id" :value="m.name">{{ m.name }}</option>
          </select>
          <select v-model="catF" class="select" style="width: 180px; height: 30px; font-size: var(--t-label)" aria-label="Catégorie">
            <option value="all">Toutes catégories</option><option v-for="(l, c) in CATS" :key="c" :value="c">{{ l }}</option>
          </select>
        </div>
      </header>
      <div class="table-wrap" style="border: 0; border-radius: 0">
        <table class="table">
          <thead><tr><th>KPI</th><th>Catégorie</th><th>Règle</th><th class="r">Seuil</th><th>Actuel</th><th></th></tr></thead>
          <tbody>
            <tr v-for="k in kpis" :key="k.key">
              <td>{{ k.label }}<br /><span class="dim" style="font-size: var(--t-xs)">{{ k.formula }}</span></td>
              <td><span class="pill pill--nodot">{{ CATS[k.cat] }}</span></td>
              <td>
                <select class="select input--sm" style="width: 130px" :value="(tgtOf(k) ?? k.target).op" :disabled="!auth.can('targets.write')" @change="setOp(k, $event.target.value)">
                  <option value="min">Au moins</option><option value="max">Au plus</option><option value="up">En hausse</option><option value="info">Suivi</option>
                </select>
              </td>
              <td class="r"><input v-if="['min', 'max'].includes((tgtOf(k) ?? k.target).op)" class="input input--sm num" style="width: 100px" :value="(tgtOf(k) ?? k.target).a" :disabled="!auth.can('targets.write')" @change="setA(k, $event.target.value)" /></td>
              <td class="num">{{ targetText(tgtOf(k) ?? k.target, k.unit) }}<span v-if="memberObj && !data.memberTargets[memberObj.id]?.[k.key]" class="dim"> (équipe)</span></td>
              <td><button v-if="memberObj && data.memberTargets[memberObj.id]?.[k.key]" class="btn btn--ghost btn--sm" @click="clearMember(k)">Revenir à l’équipe</button></td>
            </tr>
          </tbody>
        </table>
      </div>
    </section>

    <!-- Team -->
    <section v-if="tab === 'team'" class="card">
      <header class="card__head"><div><h3 class="card__title">Équipe</h3><p class="card__sub">Les membres sont associés aux fiches et aux cibles individuelles</p></div></header>
      <ul class="st__list">
        <li v-for="m in data.members" :key="m.id">
          <input class="input input--sm" :value="m.name" :disabled="!auth.can('team.write')" @change="data.upsertMember({ ...m, name: $event.target.value })" aria-label="Nom" />
          <input class="input input--sm" :value="m.role" placeholder="Rôle" :disabled="!auth.can('team.write')" @change="data.upsertMember({ ...m, role: $event.target.value })" aria-label="Rôle" />
          <button class="btn btn--ghost btn--icon btn--sm" aria-label="Retirer" :disabled="!auth.can('team.write')" @click="data.removeMember(m.id)"><Icon name="trash" /></button>
        </li>
      </ul>
      <form v-if="auth.can('team.write')" class="st__add" @submit.prevent="addMember">
        <input v-model="newMember.name" class="input input--sm" placeholder="Nom complet" /><input v-model="newMember.role" class="input input--sm" placeholder="Rôle" />
        <button class="btn btn--sm btn--primary"><Icon name="plus" /> Ajouter</button>
      </form>
    </section>

    <!-- Entities -->
    <section v-if="tab === 'entities'" class="card">
      <header class="card__head"><div><h3 class="card__title">Entités du groupe</h3><p class="card__sub">{{ data.entities.length }} marque(s)</p></div></header>
      <div class="st__chips">
        <span v-for="e in data.entities" :key="e" class="chip">{{ e }}<button v-if="auth.can('entities.write')" :aria-label="`Désactiver ${e}`" @click="data.upsertEntity(e, false)"><Icon name="x" :size="12" /></button></span>
      </div>
      <form v-if="auth.can('entities.write')" class="st__add" @submit.prevent="addEntity">
        <input v-model="newEntity" class="input input--sm" placeholder="Nouvelle entité" /><button class="btn btn--sm btn--primary"><Icon name="plus" /> Ajouter</button>
      </form>
    </section>

    <!-- Roles -->
    <template v-if="tab === 'roles'">
      <p v-if="!isCloud" class="pill pill--warn" style="height: auto; padding: 10px 14px">Les rôles nécessitent la connexion Supabase.</p>
      <div v-else class="st__roles">
        <section class="card">
          <header class="card__head"><div><h3 class="card__title">Rôles</h3><p class="card__sub">Combinez librement les permissions</p></div>
            <div class="card__actions"><button class="btn btn--sm" @click="newRole"><Icon name="plus" /> Rôle</button></div></header>
          <ul class="st__rl">
            <li v-for="r in roles" :key="r.id"><button class="st__rb" @click="editRole = JSON.parse(JSON.stringify(r))">
              <span><span>{{ r.name }}</span><span class="dim">{{ r.permissions.includes('*') ? 'Toutes les permissions' : r.permissions.length + ' permission(s)' }}{{ r.entity_scope ? ' · ' + r.entity_scope.length + ' entité(s)' : '' }}</span></span>
              <Icon name="chevronRight" class="dim" /></button></li>
          </ul>
        </section>
        <section v-if="editRole" class="card">
          <header class="card__head"><div><h3 class="card__title">{{ editRole.id ? 'Modifier le rôle' : 'Nouveau rôle' }}</h3></div></header>
          <div class="stack" style="gap: 12px">
            <label class="field"><span class="field__label">Nom</span><input v-model="editRole.name" class="input" /></label>
            <label class="field"><span class="field__label">Description</span><input v-model="editRole.description" class="input" /></label>
            <p class="label">Permissions</p>
            <label class="st__perm"><span class="switch" :class="{ 'is-on': editRole.permissions.includes('*') }" @click.prevent="togglePerm('*')" /> Accès complet (administrateur)</label>
            <template v-if="!editRole.permissions.includes('*')">
              <label v-for="[p, l] in PERMISSIONS" :key="p" class="st__perm"><span class="switch" :class="{ 'is-on': editRole.permissions.includes(p) }" @click.prevent="togglePerm(p)" /> {{ l }} <span class="dim mono" style="font-size: 10.5px">{{ p }}</span></label>
            </template>
            <p class="label">Entités visibles <span class="dim">(aucune sélection = toutes)</span></p>
            <div class="st__chips"><button v-for="e in data.entities" :key="e" class="chip" :class="{ 'is-on': editRole.entity_scope?.includes(e) }" @click="toggleScope(e)">{{ e }}</button></div>
            <div class="row"><button class="btn btn--primary" @click="saveRole">Enregistrer</button><button class="btn btn--ghost" @click="editRole = null">Annuler</button></div>
          </div>
        </section>
        <section class="card st__users">
          <header class="card__head"><div><h3 class="card__title">Utilisateurs</h3><p class="card__sub">Le premier compte créé est administrateur ; les suivants sont lecteurs jusqu’à attribution</p></div></header>
          <table class="table"><tbody>
            <tr v-for="p in profiles" :key="p.id"><td>{{ p.full_name || p.email }}<br /><span class="dim" style="font-size: var(--t-xs)">{{ p.email }}</span></td>
              <td class="r"><select class="select input--sm" style="width: 200px" :value="p.role_id" @change="assign(p, $event.target.value)"><option v-for="r in roles" :key="r.id" :value="r.id">{{ r.name }}</option></select></td></tr>
          </tbody></table>
        </section>
      </div>
    </template>

    <!-- Agent policy -->
    <template v-if="tab === 'agent'">
      <p v-if="!isCloud" class="pill pill--warn" style="height: auto; padding: 10px 14px">La politique de l’agent nécessite la connexion Supabase.</p>
      <template v-else>
        <section class="card" style="padding: 0">
          <header class="card__head st__h">
            <div><h3 class="card__title">Écritures de l’agent</h3><p class="card__sub">Auto : appliqué directement (annulable). Validation : l’utilisateur clique « Appliquer ». Désactivé : l’agent ne peut pas l’utiliser.</p></div>
            <div class="card__actions">
              <select class="select" style="width: 220px; height: 30px; font-size: var(--t-label)" :value="policyRole ?? ''" @change="policyRole = $event.target.value || null" aria-label="Portée">
                <option value="">Par défaut (tous les rôles)</option><option v-for="r in roles" :key="r.id" :value="r.id">Rôle : {{ r.name }}</option>
              </select>
            </div>
          </header>
          <table class="table">
            <thead><tr><th>Outil</th><th>Permission requise</th><th>Mode</th></tr></thead>
            <tbody>
              <tr v-for="[t, l, p] in WRITE_TOOLS" :key="t">
                <td>{{ l }}<br /><span class="dim mono" style="font-size: 10.5px">{{ t }}</span></td>
                <td class="dim mono" style="font-size: var(--t-xs)">{{ p }}</td>
                <td>
                  <div class="seg" v-glide>
                    <button v-if="policyRole" :class="{ 'is-on': modeOf(t) === 'inherit' }" @click="setMode(t, 'inherit')">Hérité</button>
                    <button v-for="[m, ml] in MODES" :key="m" :class="{ 'is-on': modeOf(t) === m }" @click="setMode(t, m)">{{ ml }}</button>
                  </div>
                </td>
              </tr>
            </tbody>
          </table>
        </section>
        <section class="card">
          <header class="card__head"><div><h3 class="card__title">Lecture et interface</h3><p class="card__sub">Toujours libres : l’agent ne voit que ce que le rôle de l’utilisateur autorise</p></div></header>
          <div class="st__chips"><span v-for="[t, l] in [...READ_TOOLS, ...UI_TOOLS]" :key="t" class="pill pill--outline">{{ l }}</span></div>
        </section>
      </template>
    </template>

    <!-- Workspace -->
    <!-- AI consumption: tokens and cost -->
    <AiUsage v-if="tab === 'ia'" />

    <section v-if="tab === 'workspace'" class="card">
      <header class="card__head"><div><h3 class="card__title">Espace de travail</h3></div></header>
      <label class="field" style="max-width: 360px"><span class="field__label">Nom de l’organisation</span>
        <input class="input" :value="data.settings.company" :disabled="!auth.can('settings.write')" @change="data.setSetting('company', $event.target.value)" /></label>
      <p class="muted" style="margin-top: 16px; font-size: var(--t-label)">Mode : {{ isCloud ? 'cloud (Supabase)' : 'local (ce navigateur)' }} · {{ data.records.length }} fiches</p>
    </section>
  </div>
</template>

<style scoped>
.st { display: flex; flex-direction: column; gap: var(--sp-4); }
.st__tabs { align-self: flex-start; }
.st__h { padding: var(--sp-5) var(--sp-5) 0; flex-wrap: wrap; }
.st__list { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 8px; }
.st__list li { display: grid; grid-template-columns: 1fr 1fr auto; gap: 8px; }
.st__add { display: flex; gap: 8px; margin-top: var(--sp-4); max-width: 640px; }
.st__chips { display: flex; flex-wrap: wrap; gap: 6px; }
.st__chips .chip button { display: grid; place-items: center; margin-right: -4px; }
.st__roles { display: grid; grid-template-columns: 1fr 1.4fr; gap: var(--sp-4); align-items: start; }
.st__users { grid-column: 1 / -1; }
.st__rl { list-style: none; margin: 0; padding: 0; }
.st__rb { width: 100%; display: flex; align-items: center; justify-content: space-between; padding: 12px 0; border-top: 1px solid var(--line); text-align: left; }
.st__rl li:first-child .st__rb { border-top: 0; }
.st__rb > span { display: flex; flex-direction: column; font-size: var(--t-sm); }
.st__rb .dim { font-size: var(--t-xs); }
.st__perm { display: flex; align-items: center; gap: 10px; font-size: var(--t-sm); cursor: pointer; }
@container main (max-width: 680px) { .st__roles { grid-template-columns: 1fr; } }
</style>
