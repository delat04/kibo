<script setup>
// Flowing hairlines inspired by the KIBO brand guideline covers (gold lines on Ink Black).
// Pure SVG strokes: no gradients, no blur.
defineProps({ density: { type: Number, default: 9 } })
</script>

<template>
  <svg class="bl" viewBox="0 0 400 300" preserveAspectRatio="xMidYMid slice" aria-hidden="true">
    <g fill="none" stroke-linecap="round">
      <path v-for="i in density" :key="'a' + i"
        :d="`M ${-40 + i * 6} ${300 - i * 4} C ${90 + i * 8} ${210 - i * 9}, ${170 - i * 3} ${40 + i * 6}, ${440} ${-10 + i * 11}`"
        :stroke="i % 3 === 0 ? 'var(--oak)' : 'var(--taupe)'" :stroke-opacity="0.24 + (i % 4) * 0.09" stroke-width="0.9" />
      <path v-for="i in Math.round(density / 2)" :key="'b' + i"
        :d="`M ${180 + i * 10} 320 C ${230 + i * 6} ${220 - i * 8}, ${330 - i * 4} ${180 + i * 3}, 430 ${120 - i * 9}`"
        stroke="var(--oak)" :stroke-opacity="0.18 + i * 0.04" stroke-width="0.8" />
    </g>
  </svg>
</template>

<style scoped>
.bl { position: absolute; inset: 0; width: 100%; height: 100%; pointer-events: none; }
</style>
