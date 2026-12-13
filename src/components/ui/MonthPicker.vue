<script setup>
// Month picker: a popover with a year header and a 4 × 3 grid of month pills (replaces the native
// <select>). v-model is a 'YYYY-MM' key; `status` maps month → 'full' | 'partial' (or { st }) and is
// shown as a dot. Keyboard: arrows move, PageUp/PageDown change year, Home/End, Enter picks, Esc closes.
import { ref, computed, nextTick, onMounted, onBeforeUnmount } from 'vue'
import Icon from './Icon.vue'
import { MONTHS_SHORT, MONTHS_FR, mLabel, mNow, mKey, isMonthKey } from '@/domain/fields.js'

const props = defineProps({
  modelValue: { type: String, default: '' },
  status: { type: Object, default: () => ({}) },
  placeholder: { type: String, default: 'Choisir un mois' },
  align: { type: String, default: 'left' },        // 'left' | 'right' — popover edge
  label: { type: String, default: '' },             // trigger text override (e.g. "Aller à…")
})
const emit = defineEmits(['update:modelValue'])

const now = mNow()
const open = ref(false)
const root = ref(null), trigger = ref(null), gridEl = ref(null)
const base = () => (isMonthKey(props.modelValue) ? props.modelValue : now)
const year = ref(+base().slice(0, 4))
const focusI = ref(+base().slice(5, 7))            // 1..12, roving tabindex

const stOf = (m) => { const s = props.status?.[m]; return typeof s === 'string' ? s : s?.st ?? '' }
const cells = computed(() => MONTHS_SHORT.map((lab, i) => {
  const m = mKey(year.value, i + 1), st = stOf(m)
  return { m, i: i + 1, lab, st, on: m === props.modelValue, today: m === now,
    aria: `${MONTHS_FR[i]} ${year.value}${st === 'full' ? ', complet' : st === 'partial' ? ', en cours' : ''}` }
}))
const filled = computed(() => cells.value.filter((c) => c.st).length)

function show() {
  const v = base(); year.value = +v.slice(0, 4); focusI.value = +v.slice(5, 7)
  open.value = true
  nextTick(focusCell)
}
function hide(refocus = true) { open.value = false; if (refocus) trigger.value?.focus() }
function toggle() { open.value ? hide() : show() }
function focusCell() { gridEl.value?.querySelector(`[data-i="${focusI.value}"]`)?.focus() }
function pick(m) { emit('update:modelValue', m); hide() }
function move(d) {
  let i = focusI.value + d, y = year.value
  while (i < 1) { i += 12; y-- }
  while (i > 12) { i -= 12; y++ }
  year.value = y; focusI.value = i
  nextTick(focusCell)
}
function onKey(e) {
  if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); hide(); return }
  if (!e.target.closest?.('.mp__grid')) return
  const step = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -4, ArrowDown: 4, PageUp: -12, PageDown: 12 }[e.key]
  if (step) { e.preventDefault(); move(step) }
  else if (e.key === 'Home') { e.preventDefault(); move(1 - focusI.value) }
  else if (e.key === 'End') { e.preventDefault(); move(12 - focusI.value) }
}
const outside = (e) => { if (open.value && root.value && !root.value.contains(e.target)) hide(false) }
onMounted(() => document.addEventListener('mousedown', outside))
onBeforeUnmount(() => document.removeEventListener('mousedown', outside))
</script>

<template>
  <div ref="root" class="mp" :class="`mp--${align}`">
    <button ref="trigger" type="button" class="btn btn--sm mp__trigger" aria-haspopup="dialog" :aria-expanded="open"
            @click="toggle" @keydown.down.prevent="show">
      <Icon name="calendar" :size="14" />
      <span>{{ label || (modelValue ? mLabel(modelValue) : placeholder) }}</span>
      <Icon name="chevronDown" :size="13" class="mp__chev" />
    </button>

    <div v-if="open" class="pop mp__pop" role="dialog" aria-label="Choisir un mois" @keydown="onKey">
      <div class="mp__head">
        <button type="button" class="btn btn--ghost btn--icon btn--sm" aria-label="Année précédente" @click="year--"><Icon name="chevronLeft" :size="15" /></button>
        <div class="mp__y">
          <span class="num" aria-live="polite">{{ year }}</span>
          <span class="mp__yc">{{ filled ? `${filled} mois saisi${filled > 1 ? 's' : ''}` : 'Aucune fiche' }}</span>
        </div>
        <button type="button" class="btn btn--ghost btn--icon btn--sm" aria-label="Année suivante" @click="year++"><Icon name="chevronRight" :size="15" /></button>
      </div>

      <div ref="gridEl" class="mp__grid" role="group" :aria-label="`Mois de ${year}`">
        <button v-for="c in cells" :key="c.m" type="button" class="mp__m"
                :class="{ 'is-on': c.on, 'is-today': c.today, [`is-${c.st}`]: !!c.st }"
                :data-i="c.i" :tabindex="c.i === focusI ? 0 : -1" :aria-pressed="c.on" :aria-label="c.aria"
                @click="pick(c.m)" @focus="focusI = c.i">
          <span class="mp__l">{{ c.lab }}</span>
          <span class="mp__dot" />
        </button>
      </div>

      <div class="mp__foot">
        <span class="mp__lg"><i class="mp__dot mp__dot--full" />Complet</span>
        <span class="mp__lg"><i class="mp__dot mp__dot--partial" />En cours</span>
        <span class="spacer" />
        <button type="button" class="btn btn--ghost btn--sm" @click="pick(now)">Ce mois-ci</button>
      </div>
    </div>
  </div>
</template>

<style scoped>
.mp { position: relative; display: inline-flex; }
.mp__trigger { gap: 7px; }
.mp__chev { color: var(--text-4); transition: transform var(--d-2) var(--ease); }
.mp__trigger[aria-expanded='true'] .mp__chev { transform: rotate(180deg); }
.mp__pop { top: calc(100% + 6px); width: 280px; padding: var(--sp-2); }
.mp--left .mp__pop { left: 0; }
.mp--right .mp__pop { right: 0; }

.mp__head { display: flex; align-items: center; gap: var(--sp-2); padding: 2px 2px var(--sp-2); }
.mp__y { flex: 1; display: flex; flex-direction: column; align-items: center; line-height: 1.2; }
.mp__y .num { font-size: var(--t-md); }
.mp__yc { font-size: var(--t-xs); color: var(--text-4); }

.mp__grid { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 4px; }
.mp__m {
  position: relative; height: 38px; border-radius: var(--r-pill); border: 1px solid transparent;
  display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 3px;
  font-size: var(--t-label); color: var(--text-2); text-transform: capitalize;
  transition: background var(--d-1), border-color var(--d-1), color var(--d-1);
}
.mp__m:hover { background: var(--surface-2); color: var(--text); }
.mp__m:focus-visible { outline: 1.5px solid var(--accent); outline-offset: 1px; }
.mp__m.is-today { border-color: var(--line-3); }
.mp__m.is-on { background: var(--ink); border-color: var(--ink); color: var(--text-on-ink); }
.mp__l { line-height: 1; }

.mp__dot { width: 5px; height: 5px; border-radius: 50%; background: transparent; flex: none; }
.mp__m.is-full .mp__dot, .mp__dot--full { background: var(--ink); }
.mp__m.is-partial .mp__dot, .mp__dot--partial { background: var(--accent); }
.mp__m.is-on.is-full .mp__dot { background: var(--oak); }
.mp__m.is-on.is-partial .mp__dot { background: var(--accent-line); }

.mp__foot { display: flex; align-items: center; gap: var(--sp-3); margin-top: var(--sp-2); padding: var(--sp-2) 4px 0; border-top: 1px solid var(--line); }
.mp__lg { display: inline-flex; align-items: center; gap: 6px; font-size: var(--t-xs); color: var(--text-3); }
.mp__lg .mp__dot { display: inline-block; }
</style>
