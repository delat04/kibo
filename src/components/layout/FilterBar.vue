<script setup>
// Global slicers: period presets + multi-select dimensions. Shared with the agent.
import { computed, ref } from 'vue'
import Icon from '@/components/ui/Icon.vue'
import MultiSelect from '@/components/ui/MultiSelect.vue'
import { useFilters } from '@/stores/filters.js'
import { useData } from '@/stores/data.js'
import { mLabel } from '@/domain/fields.js'

const props = defineProps({ dims: { type: Array, default: () => ['months', 'entities', 'networks', 'members'] } })
const f = useFilters(), data = useData()
const presets = [['all', 'Tout'], ['last', 'Dernier mois'], ['q', '3 mois'], ['year', 'Année']]
const monthOpts = computed(() => [...data.months].reverse().map((m) => ({ value: m, label: mLabel(m) })))
const has = (d) => props.dims.includes(d)
</script>

<template>
  <div class="fb no-print">
    <div class="seg" v-glide role="radiogroup" aria-label="Période">
      <button v-for="[id, l] in presets" :key="id" :class="{ 'is-on': f.preset === id }" role="radio" :aria-checked="f.preset === id" @click="f.applyPreset(id)">{{ l }}</button>
    </div>
    <MultiSelect v-if="has('months')" label="Mois" icon="calendar" :options="monthOpts" :model-value="f.months" @update:model-value="f.set({ months: $event })" />
    <MultiSelect v-if="has('entities')" label="Entités" icon="entity" :options="data.entities" :model-value="f.entities" @update:model-value="f.set({ entities: $event })" searchable />
    <MultiSelect v-if="has('networks')" label="Réseaux" icon="social" :options="data.networks" :model-value="f.networks" @update:model-value="f.set({ networks: $event })" />
    <MultiSelect v-if="has('members')" label="Membres" icon="team" :options="data.memberList" :model-value="f.members" @update:model-value="f.set({ members: $event })" />
    <button v-if="f.active" class="btn btn--sm btn--ghost" @click="f.clear()"><Icon name="x" /> Effacer</button>
    <span class="spacer" />
    <slot />
  </div>
</template>

<style scoped>
.fb { display: flex; align-items: center; gap: var(--sp-2); flex-wrap: wrap; margin-bottom: var(--sp-5); }
</style>
