<script setup>
import Icon from './Icon.vue'
defineProps({ icon: { type: String, default: 'info' }, title: { type: String, required: true }, text: { type: String, default: '' } })
</script>

<template>
  <div class="es">
    <span class="es__ic"><Icon :name="icon" :size="22" /></span>
    <h3>{{ title }}</h3>
    <p v-if="text" class="muted">{{ text }}</p>
    <div class="es__act"><slot /></div>
  </div>
</template>

<style scoped>
.es { display: flex; flex-direction: column; align-items: center; text-align: center; gap: 10px; padding: var(--sp-12) var(--sp-6); border: 1px dashed var(--line-3); border-radius: var(--r-xl); background: var(--surface); }
.es__ic { width: 52px; height: 52px; border-radius: 16px; display: grid; place-items: center; background: var(--accent-soft); color: var(--accent-ink); margin-bottom: 4px; }
.es p { max-width: 460px; font-size: var(--t-sm); }
.es__act { display: flex; gap: 8px; margin-top: 8px; flex-wrap: wrap; justify-content: center; }
</style>
