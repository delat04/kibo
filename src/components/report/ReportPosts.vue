<script setup>
// "Meilleurs posts" slots of one posts slide, edited in place (WYSIWYG): image, title, text, metrics,
// entity / network, drag and drop between slots and slides, add placeholder, delete, AI assistant.
// Pure view: every change is emitted as a `post` event ({op, …}) and applied by the report store.
import { ref, computed, onMounted, onBeforeUnmount, watch } from 'vue'
import { postNetworkName, imgPosStyle, cleanImgPos, cleanPostBox, POST_BOX } from '@/domain/report.js'
import { useToasts } from '@/stores/toasts.js'
import Icon from '@/components/ui/Icon.vue'
import ReportEditable from './ReportEditable.vue'
import { postMetricIcons } from './charts.js'
import { PHOTO_DT, dnd, isPhotoDrag, isFileDrag, imgData, POST_PROMPT, POST_SUGGESTIONS } from './posts.js'

const props = defineProps({
  slide: { type: Object, required: true },      // posts slide model of reportSlides()
  readOnly: { type: Boolean, default: false },
  allowAi: { type: Boolean, default: true },
  rev: { type: Number, default: 0 },
  period: { type: Object, default: null },      // data.period, sent to the agent
  entities: { type: Array, default: () => [] },
  networks: { type: Array, default: () => [] },
})
const emit = defineEmits(['post'])

const editing = computed(() => !props.readOnly)
const posts = computed(() => props.slide.posts || [])
const last = computed(() => posts.value.at(-1) ?? null)

/* ── free layout: a post with a `box` ({x,y,w,h} in 1280×720 slide px) is placed where the user put it ── */
const wrap = ref(null)
const off = ref({ l: 72, t: 196 })           // offset of .rp-posts inside the slide (slide px, unaffected by the deck scale)
onMounted(() => { if (wrap.value) off.value = { l: wrap.value.offsetLeft, t: wrap.value.offsetTop } })
const liveBox = ref({})                      // id → box while a move / resize is in progress (committed on release)
const boxOf = (p) => liveBox.value[p.id] || p.box || null
/** Font scale of a card from its width (text grows with the post, within limits). */
const kOf = (w) => Math.min(2, Math.max(0.85, w / POST_BOX.W))
const isFree = computed(() => posts.value.some((p) => boxOf(p)))
const moving = ref(null)
const guides = ref([])                       // alignment guides shown while moving: {v, at} (slide px)
function boxStyle(p) {
  const b = boxOf(p)
  if (!b) return null
  return { left: `${b.x - off.value.l}px`, top: `${b.y - off.value.t}px`, width: `${b.w}px`, '--ih': `${b.h}px`, '--k': kOf(b.w).toFixed(3) }
}
const guideStyle = (g) => (g.v
  ? { left: `${g.at - off.value.l}px`, top: `${-off.value.t}px`, height: '720px' }
  : { top: `${g.at - off.value.t}px`, left: `${-off.value.l}px`, width: '1280px' })
/** "Add post" button: last grid slot, or the bottom-right corner of the slide once the layout is free. */
// bottom centre of the slide (the logo is bottom-left, the page number bottom-right): [Disposition auto] [+ Ajouter un post]
const FOOT = { y: 720 - 24 - 40, auto: 640 - 167, add: 640 - 167 + 150 + 12 }
const addStyle = computed(() => (isFree.value ? { left: `${FOOT.add - off.value.l}px`, top: `${FOOT.y - off.value.t}px` } : null))
const autoStyle = computed(() => ({ left: `${FOOT.auto - off.value.l}px`, top: `${FOOT.y + 4 - off.value.t}px` }))

/** Grid posts: 5 slots on the first row, the rest (and the "add" placeholder while editing) on the second.
 *  Free posts are rendered in the first row too, but absolutely positioned (outside the flex flow). */
const rows = computed(() => {
  const grid = posts.value.filter((p) => !boxOf(p)).map((p) => ({ key: p.id, post: p }))
  const free = posts.value.filter((p) => boxOf(p)).map((p) => ({ key: p.id, post: p, free: true }))
  if (editing.value) (isFree.value ? free : grid).push({ key: '+add', add: true, free: isFree.value })
  return [[...grid.slice(0, 5), ...free], grid.slice(5)].filter((r, i) => i === 0 || r.length)
})
const addSub = computed(() => (!props.slide.full ? null : props.slide.page >= props.slide.pages - 1 ? 'sur une nouvelle page' : 'décale les posts suivants'))

const ICON_METRICS = ['likes', 'comments', 'shares', 'saves']
const MORE_METRICS = [['clicks', 'Clics'], ['reach', 'Portée']]
const LABEL = { likes: 'Likes', comments: 'Commentaires', shares: 'Partages', saves: 'Sauvegardes', clicks: 'Clics', reach: 'Portée' }
const fmt = (v) => Number(v).toLocaleString('fr-FR')
const chW = (v) => `${Math.max(2, String(v ?? '').length + 1)}ch`
const netName = (p) => postNetworkName(p)
const hasMore = (p) => MORE_METRICS.some(([k]) => p[k] != null)
const canLeft = (i) => props.slide.page > 0 || i > 0
const canRight = (i) => props.slide.page < props.slide.pages - 1 || i < posts.value.length - 1

const entityOptions = (p) => (p.entity && !props.entities.includes(p.entity) ? [p.entity, ...props.entities] : props.entities)
const networkOptions = (p) => (p.network && !props.networks.includes(p.network) ? [p.network, ...props.networks] : props.networks)

/* ── edits ── */
const update = (p, patch) => emit('post', { op: 'update', id: p.id, patch })
function setMetric(p, k, raw) {
  const v = raw === '' || raw == null ? null : Math.max(0, Math.round(+raw))
  if (v !== null && !Number.isFinite(v)) return
  if (v !== p[k]) update(p, { [k]: v })
}
function onText(p, field, html) { if ((html ?? '') !== (p[field] || '')) update(p, { [field]: html ?? '' }) }
const sec = (p, field) => field === 'title'
  ? { key: `post:${p.id}:title`, title: 'Titre du post', defaultHtml: '', cls: 'rp-pt', tag: 'span', ai: false, topic: 'posts' }
  : { key: `post:${p.id}:text`, title: 'Texte du post', defaultHtml: '', cls: 'rp-px', tag: 'div', ai: false, topic: 'posts' }
function remove(p) {
  menu.value = null
  if (window.confirm(`Supprimer ce post (${p.entity || 'sans entité'} · ${netName(p)}) du rapport ?`)) emit('post', { op: 'remove', id: p.id })
}
const shift = (p, delta) => emit('post', { op: 'shift', id: p.id, delta })
function add(img = null) {
  const l = last.value
  const post = { platform: props.slide.platform, network: l?.network ?? null }
  if (l?.entity) post.entity = l.entity
  if (img) post.img = img
  if (isFree.value) {
    // free layout: the new post appears above the "add" button, shifted if that spot is taken
    const b = { x: 640 - POST_BOX.W / 2, y: FOOT.y - 16 - 240, w: POST_BOX.W, h: POST_BOX.H }
    while (posts.value.some((p) => { const o = boxOf(p); return o && Math.abs(o.x - b.x) < 12 && Math.abs(o.y - b.y) < 12 }) && b.x > 40) { b.x -= 28; b.y -= 20 }
    post.box = cleanPostBox(b)
  }
  emit('post', { op: 'add', post, at: l ? l.index + 1 : undefined })
}

/* ── move / resize a post on the slide (pointer; Alt = no snapping, Shift while resizing = keep the photo ratio) ── */
const slideEl = () => wrap.value?.closest('.rp-slide')
const scaleOf = () => { const s = slideEl(); return s ? s.getBoundingClientRect().width / 1280 || 1 : 1 }
const figOf = (id) => wrap.value?.querySelector(`[data-post="${id}"]`)
/** Current box of every post of this slide (stored, or measured from the grid), plus each card's full height. */
function measureAll() {
  const s = slideEl(), boxes = {}, hs = {}
  if (!s) return { boxes, hs }
  const sr = s.getBoundingClientRect(), k = scaleOf()
  for (const p of posts.value) {
    const fig = figOf(p.id)
    if (!fig) continue
    const im = fig.querySelector('.rp-pimg'), b = boxOf(p)
    boxes[p.id] = b ? { ...b } : { x: Math.round((fig.getBoundingClientRect().left - sr.left) / k), y: Math.round((fig.getBoundingClientRect().top - sr.top) / k), w: fig.offsetWidth, h: im?.offsetHeight || POST_BOX.H }
    hs[p.id] = fig.offsetHeight
  }
  return { boxes, hs }
}
const SNAP = 5
function snapAxis(cands, targets) {
  let best = null
  for (const c of cands) for (const t of targets) { const d = t - c; if (Math.abs(d) <= SNAP && (!best || Math.abs(d) < Math.abs(best.d))) best = { d, at: t } }
  return best
}
const clampN = (v, lo, hi) => Math.min(Math.max(v, lo), Math.max(lo, hi))
let drag = null
function onBoxStart(e, p, mode) {
  if (!editing.value || e.button !== 0) return
  e.preventDefault(); e.stopPropagation()
  const { boxes, hs } = measureAll()
  if (!boxes[p.id]) return
  menu.value = null
  drag = { id: p.id, mode, sx: e.clientX, sy: e.clientY, k: scaleOf(), start: boxes[p.id], boxes, hs, extra: (hs[p.id] || 0) - boxes[p.id].h, moved: false }
  e.currentTarget.setPointerCapture?.(e.pointerId)
}
function onBoxMove(e) {
  if (!drag) return
  const dx = (e.clientX - drag.sx) / drag.k, dy = (e.clientY - drag.sy) / drag.k
  if (!drag.moved && Math.hypot(dx, dy) < 2) return
  if (!drag.moved) { drag.moved = true; liveBox.value = { ...drag.boxes }; moving.value = drag.id }
  const s = drag.start, b = { ...s }, snap = !e.altKey, g = []
  const others = Object.entries(drag.boxes).filter(([id]) => id !== drag.id).map(([id, o]) => ({ ...o, H: drag.hs[id] || o.h }))
  const xT = [72, 640, 1208, ...others.flatMap((o) => [o.x, o.x + o.w / 2, o.x + o.w])]
  const yT = [196, 360, ...others.flatMap((o) => [o.y, o.y + o.h, o.y + o.H])]
  if (drag.mode === 'move') {
    b.x = s.x + dx; b.y = s.y + dy
    const H = s.h + drag.extra
    if (snap) {
      const sx = snapAxis([b.x, b.x + b.w / 2, b.x + b.w], xT); if (sx) { b.x += sx.d; g.push({ v: true, at: sx.at }) }
      const sy = snapAxis([b.y, b.y + b.h, b.y + H], yT); if (sy) { b.y += sy.d; g.push({ v: false, at: sy.at }) }
    }
    b.x = clampN(b.x, 0, 1280 - b.w); b.y = clampN(b.y, 0, 720 - H)
  } else {
    if (drag.mode !== 's') b.w = s.w + dx
    if (drag.mode !== 'e') b.h = s.h + dy
    if (e.shiftKey && drag.mode === 'se') b.h = b.w * (s.h / s.w)
    if (snap) {
      if (drag.mode !== 's') { const sx = snapAxis([b.x + b.w], xT); if (sx) { b.w += sx.d; g.push({ v: true, at: sx.at }) } }
      if (drag.mode !== 'e' && !(e.shiftKey && drag.mode === 'se')) { const sy = snapAxis([b.y + b.h], yT); if (sy) { b.h += sy.d; g.push({ v: false, at: sy.at }) } }
    }
    b.w = clampN(b.w, POST_BOX.minW, Math.min(POST_BOX.maxW, 1280 - b.x))
    // the text under the photo grows with the card width (font scale --k): keep the whole card on the slide
    const extra = drag.extra * (kOf(b.w) / kOf(s.w))
    if (b.y + b.h + extra > 720) { b.h = 720 - b.y - extra; if (e.shiftKey && drag.mode === 'se') b.w = b.h * (s.w / s.h) }
    b.h = clampN(b.h, POST_BOX.minH, Math.min(POST_BOX.maxH, 720 - b.y - extra))
    b.w = clampN(b.w, POST_BOX.minW, Math.min(POST_BOX.maxW, 1280 - b.x))
  }
  liveBox.value = { ...liveBox.value, [drag.id]: { x: Math.round(b.x), y: Math.round(b.y), w: Math.round(b.w), h: Math.round(b.h) } }
  guides.value = g
}
function commitBoxes(boxes) {
  const out = {}
  for (const p of posts.value) if (boxes[p.id]) out[p.id] = cleanPostBox(boxes[p.id])
  emit('post', { op: 'boxes', boxes: out })
}
function onBoxEnd() {
  if (!drag) return
  const d = drag
  drag = null; moving.value = null; guides.value = []
  if (d.moved) commitBoxes(liveBox.value)   // freezes the whole slide: the other posts keep their place
  liveBox.value = {}
}
/** Keyboard on the move handle: arrows move (Shift = 10 px), Alt + arrows resize. */
function onBoxKey(e, p) {
  const dir = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key]
  if (!dir || !editing.value) return
  e.preventDefault()
  const { boxes, hs } = measureAll(), b = boxes[p.id], step = e.shiftKey ? 10 : 1
  if (!b) return
  const extra = (hs[p.id] || b.h) - b.h
  if (e.altKey) {
    b.w = clampN(b.w + dir[0] * step, POST_BOX.minW, Math.min(POST_BOX.maxW, 1280 - b.x))
    b.h = clampN(b.h + dir[1] * step, POST_BOX.minH, Math.min(POST_BOX.maxH, 720 - b.y - extra))
  } else {
    b.x = clampN(b.x + dir[0] * step, 0, 1280 - b.w)
    b.y = clampN(b.y + dir[1] * step, 0, 720 - b.h - extra)
  }
  commitBoxes(boxes)
}
/** Back to the automatic grid for every post of this slide. */
function autoLayout() {
  const out = {}
  for (const p of posts.value) out[p.id] = null
  emit('post', { op: 'boxes', boxes: out })
}

/* ── image ── */
const fileEl = ref(null)
let pickFor = null
function pick(p) {
  if (!editing.value) return
  pickFor = p.id
  if (fileEl.value) { fileEl.value.value = ''; fileEl.value.click() }
}
async function toImage(file) {
  try { return await imgData(file) } catch {
    useToasts().push({ tone: 'bad', title: 'Image illisible', body: 'Choisissez une image JPEG, PNG ou WebP.' })
    return null
  }
}
async function onFile(e) {
  const f = e.target.files?.[0], id = pickFor
  pickFor = null
  if (!f || !id) return
  const img = await toImage(f)
  if (img) emit('post', { op: 'update', id, patch: { img, imgPos: null } })
}

/* ── photo framing: drag inside the slot to pan, − / + to zoom (stored as post.imgPos) ── */
const live = ref({})              // post id → framing while a pan is in progress (committed on release)
const posOf = (p) => ({ x: 50, y: 0, z: 1, ...(live.value[p.id] || p.imgPos || {}) })
const imgStyle = (p) => imgPosStyle(posOf(p))
const panning = ref(null)
let pan = null
function onPanStart(e, p) {
  if (!editing.value || !p.img || e.button !== 0 || e.target.closest('.rp-pimg__bar')) return
  const box = e.currentTarget.getBoundingClientRect(), im = e.currentTarget.querySelector('img')
  const pos = posOf(p), nw = im?.naturalWidth || box.width, nh = im?.naturalHeight || box.height
  const s = Math.max(box.width / nw, box.height / nh)
  // hidden pixels on each axis (cover overflow + zoom): dragging that many px = 100 %
  pan = { id: p.id, post: p, sx: e.clientX, sy: e.clientY, pos, ox: nw * s * pos.z - box.width, oy: nh * s * pos.z - box.height, moved: false }
  e.currentTarget.setPointerCapture?.(e.pointerId)
}
function onPanMove(e) {
  if (!pan) return
  const dx = e.clientX - pan.sx, dy = e.clientY - pan.sy
  if (!pan.moved && Math.hypot(dx, dy) < 3) return
  pan.moved = true; panning.value = pan.id
  const x = pan.ox > 1 ? pan.pos.x - (dx / pan.ox) * 100 : pan.pos.x
  const y = pan.oy > 1 ? pan.pos.y - (dy / pan.oy) * 100 : pan.pos.y
  live.value = { ...live.value, [pan.id]: { ...pan.pos, x: Math.min(100, Math.max(0, x)), y: Math.min(100, Math.max(0, y)) } }
}
function onPanEnd() {
  if (!pan) return
  const { id, post, moved } = pan
  pan = null; panning.value = null
  if (moved && live.value[id]) update(post, { imgPos: cleanImgPos(live.value[id]) })
  const { [id]: _done, ...rest } = live.value
  live.value = rest
}
function setFrame(p, patch) { update(p, { imgPos: patch === null ? null : cleanImgPos({ ...posOf(p), ...patch }) }) }
const zoom = (p, d) => setFrame(p, { z: Math.round((posOf(p).z + d) * 100) / 100 })
const canZoom = (p, d) => (d > 0 ? posOf(p).z < 3 : posOf(p).z > 1)
const isFramed = (p) => !!p.imgPos
function onImgKey(e, p) {
  if (!editing.value) return
  if (!p.img) { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); pick(p) } return }
  const step = e.shiftKey ? 10 : 4, pos = posOf(p)
  const k = { ArrowLeft: { x: pos.x + step }, ArrowRight: { x: pos.x - step }, ArrowUp: { y: pos.y + step }, ArrowDown: { y: pos.y - step } }[e.key]
  if (k) { e.preventDefault(); setFrame(p, { x: Math.min(100, Math.max(0, k.x ?? pos.x)), y: Math.min(100, Math.max(0, k.y ?? pos.y)) }) }
  else if (e.key === '+' || e.key === '=') { e.preventDefault(); zoom(p, 0.25) }
  else if (e.key === '-') { e.preventDefault(); zoom(p, -0.25) }
  else if (e.key === 'Enter') { e.preventDefault(); pick(p) }
}

/* ── move a photo to another post (swap) ── */
function onPhotoStart(e, p) {
  if (!editing.value || !p.img) { e.preventDefault(); return }
  e.stopPropagation()
  e.dataTransfer.setData(PHOTO_DT, p.id)
  e.dataTransfer.effectAllowed = 'move'
  const im = e.currentTarget.closest('.rp-pimg')?.querySelector('img')
  if (im && e.dataTransfer.setDragImage) e.dataTransfer.setDragImage(im, 30, 30)
  menu.value = null
  dnd.photo = p.id
}
function onPhotoEnd() { dnd.photo = null; over.value = null }

/* ── drag and drop (native HTML5) ── */
const over = ref(null)            // {id, photo} | {id, file} | {add:true}
function onOver(e, p) {
  if (!editing.value) return
  if (isPhotoDrag(e)) {
    if (dnd.photo === p.id) return
    e.preventDefault(); e.dataTransfer.dropEffect = 'move'
    over.value = { id: p.id, photo: true }
  } else if (isFileDrag(e)) {
    e.preventDefault(); e.dataTransfer.dropEffect = 'copy'
    over.value = { id: p.id, file: true }
  }
}
function onLeave(e) { if (!e.currentTarget.contains(e.relatedTarget)) over.value = null }
async function onDrop(e, p) {
  if (!editing.value) return
  e.preventDefault()
  const file = e.dataTransfer.files?.[0]
  over.value = null
  if (isPhotoDrag(e)) {
    const id = e.dataTransfer.getData(PHOTO_DT) || dnd.photo
    dnd.photo = null
    if (id && id !== p.id) emit('post', { op: 'swapImg', id, refId: p.id })
    return
  }
  if (file) { const img = await toImage(file); if (img) update(p, { img, imgPos: null }) }
}
function onOverAdd(e) {
  if (!editing.value || !isFileDrag(e)) return
  e.preventDefault(); e.dataTransfer.dropEffect = 'copy'
  over.value = { add: true }
}
async function onDropAdd(e) {
  if (!editing.value) return
  e.preventDefault()
  over.value = null
  const file = e.dataTransfer.files?.[0]
  if (file) { const img = await toImage(file); if (img) add(img) }
}

/* ── AI assistant ── */
const menu = ref(null)            // id of the post whose "Suggestions IA" menu is open
function ask(p, prompt = POST_PROMPT) {
  menu.value = null
  const { img, index: _i, score, ...fields } = p
  const P = props.period || {}
  window.dispatchEvent(new CustomEvent('kibo:ask-agent', {
    detail: {
      kind: 'report_post',
      id: p.id,
      title: `Post · ${p.entity || '—'} · ${netName(p) || '—'}`,
      data: { ...fields, score, hasImage: !!img, slide: props.slide.id, period: { kind: P.kind, periodKey: P.periodKey, label: P.label, word: P.word } },
      prompt,
    },
  }))
}
function closeMenu(e) { if (e.type === 'keydown' ? e.key === 'Escape' : !e.target.closest?.('.rp-pe-tools')) menu.value = null }
watch(menu, (m) => {
  document.removeEventListener('pointerdown', closeMenu, true); document.removeEventListener('keydown', closeMenu, true)
  if (m) { document.addEventListener('pointerdown', closeMenu, true); document.addEventListener('keydown', closeMenu, true) }
})
watch(editing, (v) => { if (!v) menu.value = null })
onBeforeUnmount(() => { document.removeEventListener('pointerdown', closeMenu, true); document.removeEventListener('keydown', closeMenu, true) })
</script>

<template>
  <div ref="wrap" class="rp-posts" :class="{ 'is-edit': editing, 'is-free': isFree }">
    <div v-for="(row, ri) in rows" :key="ri" :class="ri ? 'r2' : 'r1'">
      <template v-for="cell in row" :key="cell.key">
        <figure
          v-if="cell.post"
          class="rp-post rp-pe"
          :class="{
            'is-edit': editing,
            'is-free': !!cell.free,
            'is-moving': moving === cell.post.id,
            'is-over-file': over && over.id === cell.post.id && over.file,
            'is-over-photo': over && over.id === cell.post.id && over.photo,
            'menu-open': menu === cell.post.id,
          }"
          :style="boxStyle(cell.post)"
          :data-post="cell.post.id"
          @dragover="onOver($event, cell.post)"
          @dragleave="onLeave"
          @drop="onDrop($event, cell.post)"
        >
          <!-- image: drag inside to reframe; bottom bar = move to another post, zoom, recentre, replace -->
          <div
            class="rp-pimg"
            :class="{ empty: !cell.post.img, 'is-panning': panning === cell.post.id }"
            :role="editing ? (cell.post.img ? 'group' : 'button') : null"
            :tabindex="editing ? 0 : null"
            :aria-label="editing ? (cell.post.img ? 'Photo du post : glisser ou flèches pour recadrer, + / − pour zoomer, Entrée pour remplacer' : 'Choisir l’image du post') : null"
            :title="editing ? (cell.post.img ? 'Glisser pour recadrer la photo' : 'Choisir l’image') : null"
            @click="!cell.post.img && pick(cell.post)"
            @keydown="onImgKey($event, cell.post)"
            @pointerdown="onPanStart($event, cell.post)"
            @pointermove="onPanMove"
            @pointerup="onPanEnd"
            @pointercancel="onPanEnd"
          >
            <img v-if="cell.post.img" :src="cell.post.img" alt="" draggable="false" :style="imgStyle(cell.post)">
            <span v-else-if="editing" class="rp-pimg__ph rp-noprint"><Icon name="upload" :size="16" />Choisir l’image</span>
            <span v-if="editing && over && over.id === cell.post.id && over.photo" class="rp-pimg__drop rp-noprint">
              <Icon name="refresh" :size="14" />{{ cell.post.img ? 'Échanger les photos' : 'Déposer la photo ici' }}
            </span>
            <div v-if="editing && cell.post.img" class="rp-pimg__bar rp-noprint" @click.stop @pointerdown.stop>
              <span
                class="rp-pimg__move"
                draggable="true"
                title="Glisser la photo sur un autre post (échange)"
                aria-label="Déplacer la photo vers un autre post"
                @dragstart="onPhotoStart($event, cell.post)"
                @dragend="onPhotoEnd"
              ><Icon name="grip" :size="12" /></span>
              <button type="button" :disabled="!canZoom(cell.post, -1)" title="Dézoomer" aria-label="Dézoomer" @click="zoom(cell.post, -0.25)"><Icon name="minus" :size="12" /></button>
              <button type="button" :disabled="!canZoom(cell.post, 1)" title="Zoomer" aria-label="Zoomer" @click="zoom(cell.post, 0.25)"><Icon name="plus" :size="12" /></button>
              <button v-if="isFramed(cell.post)" type="button" title="Recentrer la photo" aria-label="Recentrer la photo" @click="setFrame(cell.post, null)"><Icon name="undo" :size="12" /></button>
              <button type="button" title="Remplacer l’image" aria-label="Remplacer l’image" @click="pick(cell.post)"><Icon name="upload" :size="12" /></button>
            </div>
          </div>

          <!-- hover toolbar -->
          <div v-if="editing" class="rp-pe-tools rp-noprint" @click.stop>
            <button
              type="button"
              class="rp-pe-grip"
              title="Glisser pour placer le post où vous voulez (Alt : sans magnétisme)"
              aria-label="Déplacer le post : flèches pour déplacer, Alt + flèches pour redimensionner"
              @pointerdown="onBoxStart($event, cell.post, 'move')"
              @pointermove="onBoxMove"
              @pointerup="onBoxEnd"
              @pointercancel="onBoxEnd"
              @keydown="onBoxKey($event, cell.post)"
            ><Icon name="move" :size="13" /></button>
            <button type="button" :disabled="!canLeft(posts.indexOf(cell.post))" aria-label="Déplacer vers la gauche" title="Déplacer vers la gauche" @click="shift(cell.post, -1)"><Icon name="chevronLeft" :size="13" /></button>
            <button type="button" :disabled="!canRight(posts.indexOf(cell.post))" aria-label="Déplacer vers la droite" title="Déplacer vers la droite" @click="shift(cell.post, 1)"><Icon name="chevronRight" :size="13" /></button>
            <template v-if="allowAi">
              <button type="button" class="rp-pe-ia" title="Demander à l’agent une analyse de ce post" @click="ask(cell.post)">IA</button>
              <button
                type="button"
                aria-haspopup="menu"
                :aria-expanded="menu === cell.post.id"
                aria-label="Suggestions IA"
                title="Suggestions IA"
                @click="menu = menu === cell.post.id ? null : cell.post.id"
              ><Icon name="chevronDown" :size="13" /></button>
            </template>
            <button type="button" aria-label="Supprimer le post" title="Supprimer le post" @click="remove(cell.post)"><Icon name="trash" :size="13" /></button>
            <div v-if="menu === cell.post.id" class="pop rp-pe-menu" role="menu">
              <div class="rp-pe-menu__h">Suggestions IA</div>
              <button v-for="[l, pr] in POST_SUGGESTIONS" :key="l" type="button" class="pop__item" role="menuitem" @click="ask(cell.post, pr)">
                <Icon name="sparkle" :size="14" />{{ l }}
              </button>
            </div>
          </div>

          <!-- action row: likes, comments, shares … saves -->
          <div class="rp-ig">
            <span v-for="k in ICON_METRICS" :key="k" class="rp-m" :class="{ bk: k === 'saves' }">
              <i v-html="postMetricIcons[k]" />
              <input
                v-if="editing"
                class="rp-pnum"
                type="number"
                min="0"
                step="1"
                inputmode="numeric"
                placeholder="–"
                data-fmt="num"
                :value="cell.post[k] ?? ''"
                :style="{ width: chW(cell.post[k]) }"
                :aria-label="LABEL[k]"
                :title="LABEL[k]"
                @input="$event.target.style.width = chW($event.target.value)"
                @change="setMetric(cell.post, k, $event.target.value)"
                @keydown.enter="$event.target.blur()"
              >
              <span v-else-if="cell.post[k] != null" class="rp-mv">{{ fmt(cell.post[k]) }}</span>
            </span>
          </div>

          <ReportEditable
            v-if="editing || cell.post.title"
            :section="sec(cell.post, 'title')"
            :html="cell.post.title || null"
            :read-only="readOnly"
            :rev="rev"
            :allow-ai="false"
            :mark="false"
            placeholder="Titre du post"
            @change="(_k, h) => onText(cell.post, 'title', h)"
          />
          <ReportEditable
            v-if="editing || cell.post.text"
            :section="sec(cell.post, 'text')"
            :html="cell.post.text || null"
            :read-only="readOnly"
            :rev="rev"
            :allow-ai="false"
            :mark="false"
            placeholder="Texte ou analyse du post"
            @change="(_k, h) => onText(cell.post, 'text', h)"
          />

          <div v-if="editing || hasMore(cell.post)" class="rp-pm2">
            <template v-for="[k, l] in MORE_METRICS" :key="k">
              <span v-if="editing || cell.post[k] != null" class="rp-m2">
                {{ l }}
                <input
                  v-if="editing"
                  class="rp-pnum"
                  type="number"
                  min="0"
                  step="1"
                  inputmode="numeric"
                  placeholder="–"
                  data-fmt="num"
                  :value="cell.post[k] ?? ''"
                  :style="{ width: chW(cell.post[k]) }"
                  :aria-label="l"
                  @input="$event.target.style.width = chW($event.target.value)"
                  @change="setMetric(cell.post, k, $event.target.value)"
                  @keydown.enter="$event.target.blur()"
                >
                <span v-else class="rp-mv">{{ fmt(cell.post[k]) }}</span>
              </span>
            </template>
          </div>

          <figcaption>
            <template v-if="editing">
              <select class="rp-psel" :value="cell.post.entity" aria-label="Entité" title="Entité" @change="update(cell.post, { entity: $event.target.value })">
                <option v-if="!cell.post.entity" value="">Entité</option>
                <option v-for="e in entityOptions(cell.post)" :key="e" :value="e">{{ e }}</option>
              </select>
              <span class="rp-psep">·</span>
              <select class="rp-psel" :value="cell.post.network ?? ''" aria-label="Réseau" title="Réseau" @change="update(cell.post, { network: $event.target.value || null })">
                <option v-if="!cell.post.network" value="">{{ slide.platformName }}</option>
                <option v-for="n in networkOptions(cell.post)" :key="n" :value="n">{{ n }}</option>
              </select>
            </template>
            <template v-else>
              {{ cell.post.entity || '—' }} · {{ netName(cell.post) }}<template v-if="cell.post.score"> · <span class="num">{{ fmt(cell.post.score) }}</span> interactions</template>
            </template>
          </figcaption>

          <!-- resize: right edge = width, photo bottom = height, corner = both (Shift keeps the photo ratio) -->
          <template v-if="editing">
            <span
              v-for="m in ['e', 's', 'se']"
              :key="m"
              class="rp-rz rp-noprint"
              :class="'rp-rz--' + m"
              :title="m === 'se' ? 'Redimensionner (Maj : garder les proportions)' : m === 'e' ? 'Largeur' : 'Hauteur de la photo'"
              aria-hidden="true"
              @pointerdown="onBoxStart($event, cell.post, m)"
              @pointermove="onBoxMove"
              @pointerup="onBoxEnd"
              @pointercancel="onBoxEnd"
            />
          </template>
        </figure>

        <!-- "add post" placeholder in the free space of the slide -->
        <button
          v-else
          type="button"
          class="rp-pe-add rp-noprint"
          :class="{ 'is-over': over && over.add, 'is-free': cell.free }"
          :style="cell.free ? addStyle : null"
          @click="add()"
          @dragover="onOverAdd"
          @dragleave="onLeave"
          @drop="onDropAdd"
        >
          <span class="rp-pe-add__t"><Icon name="plus" :size="14" />Ajouter un post</span>
          <span v-if="addSub" class="rp-pe-add__s">{{ addSub }}</span>
        </button>
      </template>
    </div>
    <span v-for="(g, i) in guides" :key="i" class="rp-guide rp-noprint" :class="g.v ? 'v' : 'h'" :style="guideStyle(g)" />
    <button
      v-if="editing && isFree"
      type="button"
      class="rp-pe-auto rp-noprint"
      :style="autoStyle"
      title="Remettre les posts de cette page dans la grille automatique"
      @click="autoLayout"
    ><Icon name="grid" :size="13" />Disposition auto</button>
    <input v-if="editing" ref="fileEl" class="rp-noprint" type="file" accept="image/*" hidden @change="onFile">
  </div>
</template>
