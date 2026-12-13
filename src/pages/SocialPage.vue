<script setup>
import FilterBar from '@/components/layout/FilterBar.vue'
import KpiExplorer from '@/components/charts/KpiExplorer.vue'
</script>

<template>
  <div>
    <FilterBar />
    <KpiExplorer scope="social" :cats="['audience', 'visibility', 'engagement', 'video', 'community', 'conversion', 'editorial']" />
  </div>
</template>
