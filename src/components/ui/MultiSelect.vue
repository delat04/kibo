<script setup>
import { ref, computed, onMounted, onBeforeUnmount } from 'vue'
import Icon from './Icon.vue'

const props = defineProps({
  modelValue: { type: Array, default: () => [] },
  options: { type: Array, default: () => [] },     // strings or {value,label}
  label: { type: String, required: true },
  icon: { type: String, default: 'filter' },
  searchable: { type: Boolean, default: false },
  single: { type: Boolean, default: false },
})
const emit = defineEmits(['update:modelValue'])
const open = ref(false), q = ref(''), root = ref(null)
const opts = computed(() => props.options.map((o) => (typeof o === 'string' ? { value: o, label: o } : o)))
const shown = computed(() => opts.value.filter((o) => !q.value || o.label.toLowerCase().includes(q.value.toLowerCase())))
const summary = computed(() => {
  const n = props.modelValue.length
  if (!n) return props.label
  if (n === 1) return opts.value.find((o) => o.value === props.modelValue[0])?.label ?? props.modelValue[0]
  return props.label
})
function toggle(v) {
  if (props.single) { emit('update:modelValue', props.modelValue[0] === v ? [] : [v]); open.value = false; return }
  emit('update:modelValue', props.modelValue.includes(v) ? props.modelValue.filter((x) => x !== v) : [...props.modelValue, v])
}
const outside = (e) => { if (root.value && !root.value.contains(e.target)) open.value = false }
onMounted(() => document.addEventListener('mousedown', outside))
onBeforeUnmount(() => document.removeEventListener('mousedown', outside))
</script>

<template>
  <div ref="root" class="ms">
    <button class="chip" :class="{ 'is-on': modelValue.length }" :aria-expanded="open" aria-haspopup="listbox" @click="open = !open" @keydown.esc="open = false">
      <Icon :name="icon" :size="14" />
      <span class="truncate" style="max-width: 160px">{{ summary }}</span>
      <span v-if="modelValue.length > 1" class="chip__count">{{ modelValue.length }}</span>
      <Icon name="chevronDown" :size="13" />
    </button>
    <div v-if="open" class="pop ms__pop" role="listbox" :aria-label="label" aria-multiselectable="true">
      <input v-if="searchable || opts.length > 10" v-model="q" class="input input--sm" placeholder="Rechercher…" style="margin-bottom: 6px" />
      <div class="ms__list">
        <button v-for="o in shown" :key="o.value" class="pop__item" role="option" :aria-selected="modelValue.includes(o.value)" @click="toggle(o.value)">
          <span class="ms__box" :class="{ 'is-on': modelValue.includes(o.value) }"><Icon v-if="modelValue.includes(o.value)" name="check" :size="11" /></span>
          <span class="truncate">{{ o.label }}</span>
        </button>
        <p v-if="!shown.length" class="dim" style="padding: 8px; font-size: var(--t-label)">Aucune option</p>
      </div>
      <div v-if="modelValue.length" class="pop__sep" />
      <button v-if="modelValue.length" class="pop__item" @click="emit('update:modelValue', []); open = false"><Icon name="x" /> Tout afficher</button>
    </div>
  </div>
</template>

<style scoped>
.ms { position: relative; }
.ms__pop { top: calc(100% + 6px); left: 0; }
.ms__list { max-height: 300px; overflow-y: auto; }
.ms__box { width: 16px; height: 16px; border-radius: 5px; border: 1px solid var(--line-3); display: grid; place-items: center; flex: none; }
.ms__box.is-on { background: var(--ink); border-color: var(--ink); color: white; }
</style>
