<script setup>
// "Meilleurs posts": screenshots of the most engaging Meta / LinkedIn posts of the period.
// Stored in report_docs.options.posts (image reduced to a ~560px JPEG data URL), so versions and
// share links carry them.
import { ref, computed } from 'vue'
import { postScore } from '@/domain/report.js'
import { useReport } from '@/stores/report.js'
import { useData } from '@/stores/data.js'
import { useToasts } from '@/stores/toasts.js'
import RpDialog from './RpDialog.vue'

const rep = useReport()
const dataStore = useData()
const toasts = useToasts()

const posts = computed(() => rep.doc.options?.posts ?? [])
const open = ref(false)
const busy = ref(false)
const form = ref(blank())
function blank() { return { platform: 'meta', entity: dataStore.entities[0] ?? '', file: null, likes: null, comments: null, shares: null, clicks: null, saves: null } }

function imgData(file, max = 560, q = 0.74) {
  return new Promise((res, rej) => {
    const fr = new FileReader()
    fr.onload = () => {
      const im = new Image()
      im.onload = () => {
        const s = Math.min(1, max / Math.max(im.width, im.height)), c = document.createElement('canvas')
        c.width = Math.round(im.width * s); c.height = Math.round(im.height * s)
        const x = c.getContext('2d'); x.fillStyle = '#fff'; x.fillRect(0, 0, c.width, c.height); x.drawImage(im, 0, 0, c.width, c.height)
        res(c.toDataURL('image/jpeg', q))
      }
      im.onerror = rej; im.src = fr.result
    }
    fr.onerror = rej; fr.readAsDataURL(file)
  })
}
const num = (v) => (v === '' || v == null || !isFinite(+v) ? null : Math.max(0, +v))

async function add() {
  const f = form.value
  if (!f.file) { toasts.push({ tone: 'warn', title: 'Choisissez l’image du post.' }); return }
  busy.value = true
  try {
    const img = await imgData(f.file)
    const p = { id: crypto.randomUUID ? crypto.randomUUID() : String(Date.now()), platform: f.platform, entity: f.entity, img, likes: num(f.likes), comments: num(f.comments), shares: num(f.shares), clicks: num(f.clicks), saves: num(f.saves), updatedAt: Date.now() }
    rep.setOptions({ posts: [...posts.value, p] })
    open.value = false; form.value = blank()
    toasts.push({ tone: 'ok', title: 'Post ajouté' })
  } catch { toasts.push({ tone: 'bad', title: 'Image illisible', body: 'Essayez un autre fichier.' }) } finally { busy.value = false }
}
function remove(p) { rep.setOptions({ posts: posts.value.filter((x) => x.id !== p.id) }) }
</script>

<template>
  <div class="pc card">
    <div class="pc__head">
      <div>
        <div class="pc__title">Meilleurs posts</div>
        <div class="pc__sub">Captures des posts les plus engageants (Meta et LinkedIn) : elles alimentent les pages « Meilleurs posts » du rapport.</div>
      </div>
      <button v-if="rep.canWrite && !rep.viewing" class="btn btn--sm" type="button" @click="open = true">Ajouter un post</button>
    </div>
    <div v-if="posts.length" class="pc__thumbs">
      <div v-for="p in posts" :key="p.id" class="pc__th">
        <img :src="p.img" alt="">
        <div class="pc__meta">
          <span class="truncate">{{ p.entity || '—' }}</span>
          <span class="pc__small">{{ p.platform === 'linkedin' ? 'LinkedIn' : 'Meta' }}<template v-if="postScore(p)"> · <span class="num">{{ postScore(p) }}</span></template></span>
        </div>
        <button v-if="rep.canWrite && !rep.viewing" class="btn btn--ghost btn--icon btn--sm" type="button" aria-label="Supprimer" @click="remove(p)">
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5"><path d="M4 7h16M9 7V4.5h6V7M6.5 7l1 13h9l1-13" /></svg>
        </button>
      </div>
    </div>

    <RpDialog :open="open" title="Ajouter un meilleur post" sub="Les posts sont classés par total d’interactions. L’image est réduite automatiquement." @close="open = false">
      <form class="pc__form" @submit.prevent="add">
        <label class="field"><span class="field__label">Plateforme</span>
          <select v-model="form.platform" class="select"><option value="meta">Meta (Facebook / Instagram)</option><option value="linkedin">LinkedIn</option></select>
        </label>
        <label class="field"><span class="field__label">Entité</span>
          <select v-model="form.entity" class="select"><option v-for="e in dataStore.entities" :key="e" :value="e">{{ e }}</option></select>
        </label>
        <label class="field pc__full"><span class="field__label">Capture du post (image)</span>
          <input class="input" type="file" accept="image/*" @change="form.file = $event.target.files[0] ?? null">
        </label>
        <label v-for="[k, l] in [['likes', 'Likes'], ['comments', 'Commentaires'], ['shares', 'Partages'], ['clicks', 'Clics'], ['saves', 'Sauvegardes']]" :key="k" class="field">
          <span class="field__label">{{ l }}</span>
          <input v-model="form[k]" class="input num" type="number" min="0" inputmode="numeric">
        </label>
      </form>
      <template #foot>
        <button class="btn" type="button" @click="open = false">Annuler</button>
        <button class="btn btn--primary" type="button" :aria-busy="busy" @click="add">Ajouter</button>
      </template>
    </RpDialog>
  </div>
</template>

<style scoped>
.pc { padding: var(--sp-3) var(--sp-4); }
.pc__head { display: flex; gap: var(--sp-3); align-items: center; justify-content: space-between; flex-wrap: wrap; }
.pc__title { font-size: var(--t-sm); }
.pc__sub { font-size: var(--t-label); color: var(--text-3); margin-top: 2px; }
.pc__thumbs { display: flex; flex-wrap: wrap; gap: var(--sp-2); margin-top: var(--sp-3); }
.pc__th { display: flex; gap: var(--sp-2); align-items: center; border: 1px solid var(--line-2); border-radius: var(--r-sm); padding: 6px 6px 6px 8px; background: var(--surface); max-width: 260px; }
.pc__th img { width: 42px; height: 52px; object-fit: cover; border-radius: var(--r-xs); flex: none; }
.pc__meta { display: flex; flex-direction: column; min-width: 0; font-size: var(--t-label); }
.pc__small { font-size: var(--t-xs); color: var(--text-3); }
.pc__form { display: grid; grid-template-columns: 1fr 1fr; gap: var(--sp-3); }
.pc__full { grid-column: 1 / -1; }
@media print { .pc { display: none !important; } }
</style>
