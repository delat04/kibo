<script setup>
import { ref, computed, onMounted } from 'vue'
import * as XLSX from 'xlsx'
import Icon from '@/components/ui/Icon.vue'
import EmptyState from '@/components/ui/EmptyState.vue'
import { useData } from '@/stores/data.js'
import { useAuth } from '@/stores/auth.js'
import { useToasts } from '@/stores/toasts.js'
import { repo } from '@/lib/repo.js'
import { parseImportFile, mergeImport, buildWorkbook, jsonBackupFileName } from '@/domain/excel.js'
import { completeness, mLabel } from '@/domain/fields.js'
import { uid } from '@/domain/utils.js'

const data = useData(), auth = useAuth(), toasts = useToasts()
const fileIn = ref(null), drag = ref(false), busy = ref(false)
const pending = ref(null)          // {name, res, merged, mode}
const mode = ref('merge')
const q = ref(''), typeF = ref('all'), page = ref(0), selected = ref(new Set())
const changes = ref([])

async function pick(file) {
  if (!file) return
  busy.value = true
  try {
    const buf = await file.arrayBuffer()
    const res = parseImportFile(XLSX, { name: file.name, data: buf, text: file.name.endsWith('.json') ? new TextDecoder().decode(buf) : undefined })
    pending.value = { name: file.name, res }
    preview()
  } catch (e) { toasts.push({ tone: 'bad', title: 'Fichier illisible', body: e.message }) }
  finally { busy.value = false }
}
function preview() {
  const p = pending.value; if (!p) return
  p.merged = mergeImport({ social: data.social, design: data.design, members: data.members, entities: data.entities }, p.res, mode.value, { makeId: uid })
}
async function confirmImport() {
  const p = pending.value; busy.value = true
  try {
    const m = p.merged
    for (const mem of m.members) if (!data.members.some((x) => x.name === mem.name)) await data.upsertMember({ ...mem, active: true })
    for (const e of m.entities) if (!data.entities.includes(e)) await data.upsertEntity(e)
    if (m.deletedIds.length) await data.deleteRecords(m.deletedIds, { silent: true })
    const before = new Map(data.records.map((r) => [r.id, r]))
    const changed = [...m.social, ...m.design].filter((r) => before.get(r.id) !== r && JSON.stringify(before.get(r.id)?.f) !== JSON.stringify(r.f))
    await data.upsertRecords(changed.map((r) => ({ ...r, source: 'import' })), `Import ${p.name}`)
    toasts.push({ tone: 'ok', title: 'Import terminé', body: `${m.added} ajoutée(s), ${m.updated} mise(s) à jour` })
    pending.value = null
  } catch (e) { toasts.push({ tone: 'bad', title: 'Import interrompu', body: e.message }) }
  finally { busy.value = false; loadChanges() }
}
function download(blob, name) { const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 2000) }
function exportXlsx(template = false) {
  const { wb, fileName } = buildWorkbook(XLSX, { social: data.social, design: data.design, template, targetCtx: data.targetCtx })
  XLSX.writeFile(wb, fileName)
}
function exportJson() {
  const st = { v: 2, settings: data.settings, members: data.members, entities: data.entities, networks: data.networks, targets: data.targets, memberTargets: data.memberTargets, social: data.social, design: data.design }
  download(new Blob([JSON.stringify(st, null, 1)], { type: 'application/json' }), jsonBackupFileName())
}

const rows = computed(() => {
  const s = q.value.toLowerCase()
  return data.records.filter((r) => (typeF.value === 'all' || r.type === typeF.value) && (!s || [r.entity, r.member, r.network, mLabel(r.month)].join(' ').toLowerCase().includes(s)))
    .sort((a, b) => b.month.localeCompare(a.month) || a.entity.localeCompare(b.entity))
})
const PAGE = 25
const shown = computed(() => rows.value.slice(page.value * PAGE, page.value * PAGE + PAGE))
const toggleSel = (id) => { const s = new Set(selected.value); s.has(id) ? s.delete(id) : s.add(id); selected.value = s }
async function removeSel() { await data.deleteRecords([...selected.value]); selected.value = new Set(); loadChanges() }

async function loadChanges() { try { changes.value = (await repo.recentChanges(25)) ?? [] } catch { changes.value = [] } }
async function undo(c) { await repo.undoChange(c.id); await data.load(); loadChanges() }
const describe = (c) => {
  const r = c.after ?? c.before ?? {}
  if (c.table_name === 'records') return [r.entity, r.network, r.member, r.month && mLabel(r.month)].filter(Boolean).join(' · ')
  return c.table_name + ' ' + (r.kpi_key ?? r.name ?? r.key ?? '')
}
const OP = { INSERT: 'Ajout', UPDATE: 'Modification', DELETE: 'Suppression' }
onMounted(loadChanges)
</script>

<template>
  <div class="dp">
    <div class="dp__top">
      <section class="card dp__import" :class="{ 'is-drop-target': drag }" @dragover.prevent="drag = true" @dragleave="drag = false" @drop.prevent="drag = false; pick($event.dataTransfer.files[0])">
        <header class="card__head"><div><h3 class="card__title">Importer</h3><p class="card__sub">Classeur KIBO existant, export de l’application (.xlsx) ou sauvegarde .json</p></div></header>
        <div v-if="!pending" class="dp__drop">
          <Icon name="upload" :size="22" />
          <p>Déposez un fichier ici ou</p>
          <button class="btn btn--primary" :aria-busy="busy" :disabled="!auth.can('data.import')" @click="fileIn.click()">Choisir un fichier</button>
          <input ref="fileIn" type="file" accept=".xlsx,.xls,.json" hidden @change="pick($event.target.files[0]); $event.target.value = ''" />
          <p v-if="!auth.can('data.import')" class="dim" style="font-size: var(--t-xs)">Votre rôle ne permet pas l’import.</p>
        </div>
        <div v-else class="dp__preview">
          <p><Icon name="data" :size="14" style="display:inline" /> {{ pending.name }}</p>
          <div class="seg" v-glide>
            <button :class="{ 'is-on': mode === 'merge' }" @click="mode = 'merge'; preview()">Fusionner</button>
            <button :class="{ 'is-on': mode === 'replace' }" @click="mode = 'replace'; preview()">Remplacer tout</button>
          </div>
          <div class="dp__counts">
            <div><span class="kpi-value kpi-value--sm">{{ pending.merged?.added ?? 0 }}</span><span class="label">fiches ajoutées</span></div>
            <div><span class="kpi-value kpi-value--sm">{{ pending.merged?.updated ?? 0 }}</span><span class="label">mises à jour</span></div>
            <div><span class="kpi-value kpi-value--sm">{{ pending.merged?.deletedIds.length ?? 0 }}</span><span class="label">supprimées</span></div>
          </div>
          <p v-if="pending.res.warnings?.length" class="dim" style="font-size: var(--t-xs)">{{ pending.res.warnings.slice(0, 3).join(' · ') }}</p>
          <div class="row">
            <button class="btn btn--primary" :aria-busy="busy" @click="confirmImport"><Icon name="check" /> Importer</button>
            <button class="btn btn--ghost" @click="pending = null">Annuler</button>
          </div>
        </div>
      </section>
      <section class="card dp__export">
        <header class="card__head"><div><h3 class="card__title">Exporter</h3><p class="card__sub">Toujours depuis les données à jour</p></div></header>
        <button class="dp__exp" @click="exportXlsx(false)"><Icon name="download" /><span><span>Classeur Excel complet</span><span class="dim">Fiches, KPI calculés, synthèse mensuelle, objectifs</span></span></button>
        <button class="dp__exp" @click="exportXlsx(true)"><Icon name="download" /><span><span>Modèle de saisie vierge</span><span class="dim">À remplir hors ligne puis réimporter</span></span></button>
        <button class="dp__exp" @click="exportJson"><Icon name="download" /><span><span>Sauvegarde JSON</span><span class="dim">Toutes les données et réglages</span></span></button>
      </section>
    </div>

    <section class="card" style="padding: 0">
      <header class="card__head dp__th">
        <div><h3 class="card__title">Fiches</h3><p class="card__sub">{{ rows.length }} fiche(s)</p></div>
        <div class="card__actions">
          <input v-model="q" class="input input--sm" placeholder="Rechercher entité, membre, mois…" style="width: 240px" @input="page = 0" />
          <div class="seg" v-glide>
            <button :class="{ 'is-on': typeF === 'all' }" @click="typeF = 'all'; page = 0">Toutes</button>
            <button :class="{ 'is-on': typeF === 'social' }" @click="typeF = 'social'; page = 0">Réseaux</button>
            <button :class="{ 'is-on': typeF === 'design' }" @click="typeF = 'design'; page = 0">Graphisme</button>
          </div>
          <button v-if="selected.size" class="btn btn--sm btn--danger" :disabled="!auth.can('data.delete')" @click="removeSel"><Icon name="trash" /> Supprimer ({{ selected.size }})</button>
        </div>
      </header>
      <EmptyState v-if="!rows.length" icon="data" title="Aucune fiche" text="Importez un classeur ou saisissez une fiche." style="margin: 0 20px 20px" />
      <div v-else class="table-wrap" style="border: 0; border-radius: 0">
        <table class="table">
          <thead><tr><th style="width: 36px"></th><th>Mois</th><th>Type</th><th>Entité</th><th>Réseau</th><th>Membre</th><th class="r">Complétude</th><th>Source</th></tr></thead>
          <tbody>
            <tr v-for="r in shown" :key="r.id" :data-focus-id="r.id">
              <td><input type="checkbox" :checked="selected.has(r.id)" :aria-label="`Sélectionner ${r.entity}`" @change="toggleSel(r.id)" /></td>
              <td>
                <router-link :to="{ name: 'entry', query: { type: r.type, month: r.month, entity: r.entity, network: r.network, member: r.member } }" class="dp__link">{{ mLabel(r.month) }}</router-link>
              </td>
              <td><span class="pill pill--nodot">{{ r.type === 'social' ? 'Réseaux' : 'Graphisme' }}</span></td>
              <td>{{ r.entity }}</td><td>{{ r.network ?? '—' }}</td><td>{{ r.member || '—' }}</td>
              <td class="r num">{{ Math.round(completeness(r) * 100) }} %</td>
              <td class="dim" style="font-size: var(--t-xs)">{{ r.source ?? 'manuel' }}</td>
            </tr>
          </tbody>
        </table>
      </div>
      <footer v-if="rows.length > PAGE" class="dp__pager">
        <button class="btn btn--sm" :disabled="!page" @click="page--"><Icon name="chevronLeft" /></button>
        <span class="num dim">{{ page + 1 }} / {{ Math.ceil(rows.length / PAGE) }}</span>
        <button class="btn btn--sm" :disabled="(page + 1) * PAGE >= rows.length" @click="page++"><Icon name="chevronRight" /></button>
      </footer>
    </section>

    <section class="card">
      <header class="card__head"><div><h3 class="card__title">Historique des modifications</h3><p class="card__sub">Manuelles et par l’agent, annulables</p></div>
        <div class="card__actions"><button class="btn btn--sm btn--ghost" @click="loadChanges"><Icon name="refresh" /></button></div></header>
      <ul class="dp__log">
        <li v-for="c in changes" :key="c.id" :class="{ 'is-undone': c.undone_at || c.undone }">
          <span class="pill pill--nodot" :class="c.action_id ? 'pill--accent' : ''">{{ c.action_id ? 'Agent' : 'Manuel' }}</span>
          <span class="dp__what"><span>{{ OP[c.op] }} · {{ describe(c) }}</span><span class="dim num">{{ new Date(c.at).toLocaleString('fr-FR') }}</span></span>
          <button v-if="!(c.undone_at || c.undone)" class="btn btn--sm btn--ghost" @click="undo(c)"><Icon name="undo" /> Annuler</button>
          <span v-else class="dim" style="font-size: var(--t-xs)">annulé</span>
        </li>
        <li v-if="!changes.length" class="muted" style="font-size: var(--t-label)">Aucune modification récente.</li>
      </ul>
    </section>
  </div>
</template>

<style scoped>
.dp { display: flex; flex-direction: column; gap: var(--sp-4); }
.dp__top { display: grid; grid-template-columns: 3fr 2fr; gap: var(--sp-4); }
.dp__drop { display: flex; flex-direction: column; align-items: center; gap: 10px; padding: var(--sp-8); border: 1px dashed var(--line-3); border-radius: var(--r-md); background: var(--surface-2); color: var(--text-3); text-align: center; }
.dp__preview { display: flex; flex-direction: column; gap: var(--sp-3); }
.dp__counts { display: grid; grid-template-columns: repeat(3, 1fr); gap: var(--sp-3); }
.dp__counts > div { display: flex; flex-direction: column; gap: 6px; padding: var(--sp-3); border: 1px solid var(--line); border-radius: var(--r-md); }
.dp__export { display: flex; flex-direction: column; gap: 6px; }
.dp__exp { display: flex; gap: 12px; align-items: flex-start; padding: 12px; border-radius: var(--r-md); text-align: left; border: 1px solid transparent; }
.dp__exp:hover { background: var(--surface-2); border-color: var(--line); }
.dp__exp > span { display: flex; flex-direction: column; font-size: var(--t-sm); }
.dp__exp .dim { font-size: var(--t-xs); }
.dp__th { padding: var(--sp-5) var(--sp-5) 0; flex-wrap: wrap; }
.dp__link { text-decoration: underline; text-decoration-color: var(--line-3); text-underline-offset: 3px; }
.dp__pager { display: flex; justify-content: flex-end; align-items: center; gap: 10px; padding: 12px 16px; border-top: 1px solid var(--line); }
.dp__log { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; }
.dp__log li { display: flex; align-items: center; gap: 12px; padding: 10px 0; border-top: 1px solid var(--line); }
.dp__log li:first-child { border-top: 0; }
.dp__log li.is-undone { opacity: .55; }
.dp__what { flex: 1; display: flex; flex-direction: column; font-size: var(--t-sm); line-height: 1.35; }
.dp__what .dim { font-size: var(--t-xs); }
@container main (max-width: 680px) { .dp__top { grid-template-columns: 1fr; } }
</style>
