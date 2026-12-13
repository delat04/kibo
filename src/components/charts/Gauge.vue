<script setup>
import { computed } from 'vue'
const props = defineProps({ value: { type: Number, default: null }, max: { type: Number, default: 100 }, label: { type: String, default: '' }, sub: { type: String, default: '' } })
const R = 80, C = Math.PI * R
const pct = computed(() => (props.value == null ? 0 : Math.max(0, Math.min(1, props.value / props.max))))
const knob = computed(() => { const a = Math.PI * (1 - pct.value); return { x: 100 + R * Math.cos(a), y: 100 - R * Math.sin(a) } })
</script>

<template>
  <div class="gauge">
    <svg viewBox="0 0 200 112" role="img" :aria-label="`${label} ${value ?? '—'} sur ${max}`">
      <defs>
        <linearGradient id="g-kibo" x1="0" x2="1">
          <stop offset="0" stop-color="#d6cdb2" /><stop offset=".55" stop-color="#97865c" /><stop offset="1" stop-color="#040b21" />
        </linearGradient>
      </defs>
      <path :d="`M ${100 - R} 100 A ${R} ${R} 0 0 1 ${100 + R} 100`" fill="none" stroke="#efeee9" stroke-width="14" stroke-linecap="round" />
      <path :d="`M ${100 - R} 100 A ${R} ${R} 0 0 1 ${100 + R} 100`" fill="none" stroke="url(#g-kibo)" stroke-width="14" stroke-linecap="round"
            :stroke-dasharray="`${C * pct} ${C}`" class="gauge__arc" />
      <path :d="`M ${100 - R + 18} 100 A ${R - 18} ${R - 18} 0 0 1 ${100 + R - 18} 100`" fill="none" stroke="#d4d1c6" stroke-width="1" stroke-dasharray="1 5" />
      <circle v-if="value != null" :cx="knob.x" :cy="knob.y" r="8" fill="#fff" stroke="#040b21" stroke-width="1.5" />
    </svg>
    <div class="gauge__c">
      <span class="kpi-value">{{ value ?? '—' }}<span class="kpi-unit">/{{ max }}</span></span>
      <span v-if="label" class="gauge__l">{{ label }}</span>
    </div>
  </div>
</template>

<style scoped>
.gauge { position: relative; width: 100%; max-width: 260px; margin: 0 auto; }
.gauge svg { width: 100%; height: auto; overflow: visible; }
.gauge__arc { transition: stroke-dasharray var(--d-4) var(--ease); }
.gauge__c { position: absolute; left: 0; right: 0; bottom: 4px; display: flex; flex-direction: column; align-items: center; gap: 4px; }
.gauge__l { font-size: var(--t-xs); color: var(--text-3); padding: 3px 10px; border: 1px solid var(--line); border-radius: var(--r-pill); background: var(--surface); }
</style>
