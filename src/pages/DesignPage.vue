<script setup>
import FilterBar from '@/components/layout/FilterBar.vue'
import KpiExplorer from '@/components/charts/KpiExplorer.vue'
</script>

<template>
  <div>
    <FilterBar :dims="['months', 'entities', 'members']" />
    <KpiExplorer scope="design" :cats="['design']" />
  </div>
</template>
