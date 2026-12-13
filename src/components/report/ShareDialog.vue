<script setup>
// Public read-only links to a frozen version (/s/:token): create with expiry, copy, revoke.
import { ref, computed, watch } from 'vue'
import { isCloud } from '@/lib/supabase.js'
import { useReport } from '@/stores/report.js'
import { useToasts } from '@/stores/toasts.js'
import RpDialog from './RpDialog.vue'

const props = defineProps({ open: { type: Boolean, default: false }, versionId: { type: String, default: null } })
const emit = defineEmits(['close'])
const rep = useReport()
const toasts = useToasts()

const selected = ref(null)
const days = ref(30)
const busy = ref(false)
const created = ref(null)

watch(() => props.open, async (o) => {
  if (!o) return
  created.value = null
  await Promise.all([rep.listVersions(), rep.listShares()])
  selected.value = props.versionId || rep.versions.find((v) => v.status === 'final')?.id || rep.versions[0]?.id || null
}, { immediate: true })

async function freeze() {
  busy.value = true
  const v = await rep.saveVersion('Version partagée', 'final')
  busy.value = false
  if (v) selected.value = v.id
}
async function create() {
  if (!selected.value) return
  busy.value = true
  const s = await rep.createShare(selected.value, +days.value)
  busy.value = false
  if (s) { created.value = s; copy(s.url) }
}
async function copy(url) {
  try { await navigator.clipboard.writeText(url); toasts.push({ tone: 'ok', title: 'Lien copié', body: url }) } catch { toasts.push({ tone: 'warn', title: 'Copie impossible', body: url }) }
}
async function revoke(s) { if (window.confirm('Révoquer ce lien ? Il ne sera plus accessible.')) await rep.revokeShare(s.token) }
const state = (s) => (s.revoked_at ? ['pill--bad', 'Révoqué'] : s.expires_at && new Date(s.expires_at) < new Date() ? ['pill--warn', 'Expiré'] : ['pill--ok', 'Actif'])
const fmtDate = (d) => (d ? new Date(d).toLocaleDateString('fr-FR', { dateStyle: 'medium' }) : 'jamais')
const versionsOpts = computed(() => rep.versions.map((v) => ({ id: v.id, label: `v${v.version} · ${v.label || 'Sans libellé'}${v.status === 'draft' ? ' (brouillon)' : ''}` })))
</script>

<template>
  <RpDialog :open="open" title="Partager le rapport" sub="Lien public en lecture seule vers une version figée." width="600px" @close="emit('close')">
    <p v-if="!isCloud" class="sd__note">Mode local : le lien ne fonctionne que dans ce navigateur.</p>

    <div v-if="!rep.versions.length" class="sd__empty">
      <p class="muted">Un lien partage toujours une version figée. Aucune version n’existe encore pour cette période.</p>
      <button v-if="rep.canWrite" class="btn btn--primary btn--sm" type="button" :aria-busy="busy" @click="freeze">Figer une version maintenant</button>
    </div>

    <form v-else class="sd__form" @submit.prevent="create">
      <label class="field">
        <span class="field__label">Version</span>
        <select v-model="selected" class="select">
          <option v-for="o in versionsOpts" :key="o.id" :value="o.id">{{ o.label }}</option>
        </select>
      </label>
      <label class="field sd__exp">
        <span class="field__label">Expiration</span>
        <select v-model="days" class="select">
          <option :value="7">7 jours</option>
          <option :value="30">30 jours</option>
          <option :value="90">90 jours</option>
          <option :value="0">Jamais</option>
        </select>
      </label>
      <button class="btn btn--primary" type="submit" :aria-busy="busy" :disabled="!selected">Créer le lien</button>
    </form>

    <div v-if="created" class="sd__created">
      <input class="input input--sm sd__url" :value="created.url" readonly @focus="$event.target.select()">
      <button class="btn btn--sm" type="button" @click="copy(created.url)">Copier</button>
    </div>

    <h4 class="sd__h">Liens existants</h4>
    <p v-if="!rep.shares.length" class="muted sd__none">Aucun lien pour cette période.</p>
    <div v-else class="table-wrap">
      <table class="table">
        <thead><tr><th>Version</th><th>Expire</th><th class="r">Vues</th><th>État</th><th /></tr></thead>
        <tbody>
          <tr v-for="s in rep.shares" :key="s.token">
            <td class="truncate">v{{ s.version }} <span class="muted">{{ s.version_label }}</span></td>
            <td>{{ fmtDate(s.expires_at) }}</td>
            <td class="r num">{{ s.views ?? 0 }}</td>
            <td><span class="pill" :class="state(s)[0]">{{ state(s)[1] }}</span></td>
            <td class="r sd__acts">
              <button class="btn btn--sm btn--ghost" type="button" @click="copy(s.url)">Copier</button>
              <button v-if="!s.revoked_at" class="btn btn--sm btn--danger" type="button" @click="revoke(s)">Révoquer</button>
            </td>
          </tr>
        </tbody>
      </table>
    </div>
  </RpDialog>
</template>

<style scoped>
.sd__note { font-size: var(--t-label); color: var(--warn); background: var(--warn-soft); border-radius: var(--r-sm); padding: 8px 12px; margin-bottom: var(--sp-4); }
.sd__empty { display: flex; flex-direction: column; gap: var(--sp-3); align-items: flex-start; padding: var(--sp-4); border: 1px solid var(--line); border-radius: var(--r-md); background: var(--surface-2); }
.sd__form { display: grid; grid-template-columns: 1fr 140px auto; gap: var(--sp-3); align-items: end; }
.sd__created { display: flex; gap: var(--sp-2); margin-top: var(--sp-3); }
.sd__url { font-family: var(--mono); font-size: var(--t-xs); }
.sd__h { margin: var(--sp-6) 0 var(--sp-2); font-size: var(--t-sm); color: var(--text-2); }
.sd__none { font-size: var(--t-sm); }
.sd__acts { white-space: nowrap; }
@media (max-width: 560px) { .sd__form { grid-template-columns: 1fr; } }
</style>
