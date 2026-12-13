<script setup>
import Icon from './Icon.vue'
import { useToasts } from '@/stores/toasts.js'
const t = useToasts()
</script>

<template>
  <div class="toasts" role="status" aria-live="polite">
    <transition-group name="toast">
      <div v-for="x in t.items" :key="x.id" class="toast" :class="`toast--${x.tone}`">
        <span class="toast__dot" />
        <div class="toast__body">
          <p>{{ x.title }}</p>
          <p v-if="x.body" class="toast__text">{{ x.body }}</p>
        </div>
        <button v-if="x.action" class="toast__act" @click="x.action.run(); t.dismiss(x.id)">{{ x.action.label }}</button>
        <button class="toast__x" aria-label="Fermer" @click="t.dismiss(x.id)"><Icon name="x" :size="14" /></button>
      </div>
    </transition-group>
  </div>
</template>

<style scoped>
.toasts { position: fixed; z-index: var(--z-toast); right: 20px; bottom: 20px; display: flex; flex-direction: column; gap: 8px; width: min(360px, calc(100vw - 32px)); }
.toast { display: flex; align-items: flex-start; gap: 10px; padding: 12px 12px 12px 14px; border-radius: var(--r-md); background: var(--surface-ink); color: var(--text-on-ink); font-size: var(--t-sm); }
.toast__dot { width: 7px; height: 7px; margin-top: 7px; border-radius: 50%; background: var(--oak); flex: none; }
.toast--ok .toast__dot { background: #7fc4a0; } .toast--bad .toast__dot { background: #e38a9b; } .toast--warn .toast__dot { background: #e0b56a; }
.toast__body { flex: 1; min-width: 0; }
.toast__text { color: color-mix(in oklab, var(--text-on-ink) 60%, var(--ink)); font-size: var(--t-label); margin-top: 2px; }
.toast__act { color: var(--oak); font-size: var(--t-label); padding: 2px 6px; border-radius: 6px; }
.toast__act:hover { background: rgba(255,255,255,.08); }
.toast__x { color: color-mix(in oklab, var(--text-on-ink) 50%, var(--ink)); padding: 2px; }
.toast-enter-active { animation: fade-up var(--d-3) var(--ease); }
.toast-leave-active { transition: opacity var(--d-2), transform var(--d-2); }
.toast-leave-to { opacity: 0; transform: translateX(12px); }
@media (max-width: 720px) { .toasts { bottom: 76px; right: 16px; } }
</style>
