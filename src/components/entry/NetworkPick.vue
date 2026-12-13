<script setup>
// Network buttons with a status dot (complete / in progress / nothing) for the current entity and month.
defineProps({
  networks: { type: Array, default: () => [] },
  modelValue: { type: String, default: '' },
  status: { type: Object, default: () => ({}) },   // network → 'full' | 'partial'
})
const emit = defineEmits(['update:modelValue'])
const TXT = { full: 'complète', partial: 'en cours' }
</script>

<template>
  <div class="np" role="radiogroup" aria-label="Réseau">
    <button v-for="n in networks" :key="n" type="button" role="radio" class="np__b"
            :class="{ 'is-on': n === modelValue }" :aria-checked="n === modelValue"
            :title="status[n] ? `Fiche ${TXT[status[n]]}` : 'Aucune fiche ce mois'"
            @click="emit('update:modelValue', n)">
      <span class="np__st" :class="status[n] && `is-${status[n]}`" />{{ n }}
    </button>
  </div>
</template>

<style scoped>
.np { display: flex; gap: 6px; flex-wrap: wrap; }
.np__b {
  height: var(--h-md); padding: 0 14px 0 11px; display: inline-flex; align-items: center; gap: 8px;
  border: 1px solid var(--line-2); border-radius: var(--r-pill); background: var(--surface);
  font-size: var(--t-sm); color: var(--text-2);
  transition: background var(--d-1), border-color var(--d-1), color var(--d-1);
}
.np__b:hover { border-color: var(--line-3); color: var(--text); }
.np__b.is-on { background: var(--ink); border-color: var(--ink); color: var(--text-on-ink); }
.np__st { width: 8px; height: 8px; border-radius: 50%; background: var(--line-3); flex: none; }
.np__st.is-partial { background: var(--accent); }
.np__st.is-full { background: var(--ink); }
.np__b.is-on .np__st { background: color-mix(in oklab, var(--text-on-ink) 30%, var(--ink)); }
.np__b.is-on .np__st.is-partial { background: var(--accent); }
.np__b.is-on .np__st.is-full { background: var(--oak); }
</style>
