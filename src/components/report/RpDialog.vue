<script setup>
// Minimal modal / side drawer used by the report dialogs (teleported to <body>, Esc closes).
import { watch, onBeforeUnmount } from 'vue'

const props = defineProps({
  open: { type: Boolean, default: false },
  title: { type: String, default: '' },
  sub: { type: String, default: '' },
  variant: { type: String, default: 'modal' },  // 'modal' | 'drawer'
  width: { type: String, default: '520px' },
})
const emit = defineEmits(['close'])
const onKey = (e) => { if (e.key === 'Escape') emit('close') }
watch(() => props.open, (o) => { if (o) window.addEventListener('keydown', onKey); else window.removeEventListener('keydown', onKey) }, { immediate: true })
onBeforeUnmount(() => window.removeEventListener('keydown', onKey))
</script>

<template>
  <Teleport to="body">
    <div v-if="open" class="rpd" :class="`rpd--${variant}`" @mousedown.self="emit('close')">
      <section class="rpd__panel" role="dialog" aria-modal="true" :aria-label="title" :style="{ '--w': width }">
        <header class="rpd__head">
          <div>
            <h3 class="rpd__title">{{ title }}</h3>
            <p v-if="sub" class="rpd__sub">{{ sub }}</p>
          </div>
          <button class="btn btn--ghost btn--icon btn--sm" type="button" aria-label="Fermer" @click="emit('close')">
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6"><path d="M6 6l12 12M18 6 6 18" /></svg>
          </button>
        </header>
        <div class="rpd__body"><slot /></div>
        <footer v-if="$slots.foot" class="rpd__foot"><slot name="foot" /></footer>
      </section>
    </div>
  </Teleport>
</template>

<style scoped>
.rpd { position: fixed; inset: 0; z-index: var(--z-modal, 80); background: color-mix(in oklab, var(--ink) 28%, transparent); display: flex; align-items: center; justify-content: center; padding: var(--sp-6); animation: fade-up var(--d-2) var(--ease); }
.rpd__panel { width: min(var(--w), 100%); max-height: calc(100vh - 48px); display: flex; flex-direction: column; background: var(--surface); border: 1px solid var(--line-2); border-radius: var(--r-lg); overflow: hidden; }
.rpd--drawer { justify-content: flex-end; align-items: stretch; padding: 0; }
.rpd--drawer .rpd__panel { max-height: none; height: 100%; border-radius: 0; border-width: 0 0 0 1px; }
.rpd__head { display: flex; align-items: flex-start; gap: var(--sp-3); justify-content: space-between; padding: var(--sp-5) var(--sp-5) var(--sp-3); }
.rpd__title { font-size: var(--t-md); }
.rpd__sub { font-size: var(--t-label); color: var(--text-3); margin-top: 2px; }
.rpd__body { padding: 0 var(--sp-5) var(--sp-5); overflow: auto; flex: 1; }
.rpd__foot { display: flex; gap: var(--sp-2); justify-content: flex-end; padding: var(--sp-3) var(--sp-5); border-top: 1px solid var(--line); }
@media print { .rpd { display: none !important; } }
</style>
