<script setup>
// The deck: every slide scaled to the available width (16:9, 1280×720 base).
import { ref, onMounted, onBeforeUnmount } from 'vue'
import { postPlatformOf } from '@/domain/report.js'
import Icon from '@/components/ui/Icon.vue'
import ReportSlide from './ReportSlide.vue'
import './report.css'

const props = defineProps({
  slides: { type: Array, required: true },
  period: { type: Object, required: true },   // data.period ({word, label, …})
  company: { type: String, default: 'KIBO' },
  logo: { type: String, default: null },
  overrides: { type: Object, default: () => ({}) },
  readOnly: { type: Boolean, default: false },
  rev: { type: Number, default: 0 },
  allowAi: { type: Boolean, default: true },
  numbersFor: { type: Function, default: () => null },
  entities: { type: Array, default: () => [] },   // best posts: entity / network choices
  networks: { type: Array, default: () => [] },
})
const emit = defineEmits(['change', 'post'])

const el = ref(null)
let ro = null
function rescale() {
  if (!el.value) return
  el.value.style.setProperty('--rps', Math.min(1, (el.value.clientWidth || 1280) / 1282).toFixed(4))
}
onMounted(() => { rescale(); ro = new ResizeObserver(rescale); ro.observe(el.value) })
onBeforeUnmount(() => ro?.disconnect())
defineExpose({ el })

/** First post of a platform without posts slides: creates its first "Meilleurs posts" slide right here. */
function startPosts(platform) {
  const same = props.networks.filter((n) => postPlatformOf(n) === platform)
  emit('post', { op: 'add', post: { platform, network: same.length === 1 ? same[0] : null } })
}
</script>

<template>
  <div ref="el" class="rp-deck">
    <template v-for="s in slides" :key="s.id">
      <ReportSlide
        v-if="!s.hidden"
        :slide="s"
        :word="period.word"
        :label="period.label"
        :period="period"
        :company="company"
        :logo="logo"
        :overrides="overrides"
        :read-only="readOnly"
        :rev="rev"
        :allow-ai="allowAi"
        :numbers-for="numbersFor"
        :entities="entities"
        :networks="networks"
        @change="(k, h) => emit('change', k, h)"
        @post="(e) => emit('post', e)"
      />
      <div v-if="!readOnly && s.postsAdd && s.postsAdd.length" class="rp-insert no-print">
        <span class="rp-insert__t">Meilleurs posts</span>
        <button v-for="g in s.postsAdd" :key="g.platform" class="btn btn--sm" type="button" @click="startPosts(g.platform)">
          <Icon name="plus" :size="14" /> Ajouter un post {{ g.name }}
        </button>
      </div>
    </template>
  </div>
</template>
