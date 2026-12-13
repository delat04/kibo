<script setup>
// One 1280×720 slide of the KIBO template, rendered from a slide model of reportSlides().
import { ref, computed, watch, nextTick, onMounted } from 'vue'
import { REP_H } from '@/domain/report.js'
import ReportEditable from './ReportEditable.vue'
import ReportPosts from './ReportPosts.vue'
import { chartSvg, svgWaves, svgArrow } from './charts.js'

const props = defineProps({
  slide: { type: Object, required: true },
  word: { type: String, default: '' },        // "Mensuel"
  label: { type: String, default: '' },       // "Octobre 2026"
  company: { type: String, default: 'KIBO' },
  logo: { type: String, default: null },      // logo URL (used as a gold mask); text wordmark otherwise
  overrides: { type: Object, default: () => ({}) },
  readOnly: { type: Boolean, default: false },
  rev: { type: Number, default: 0 },
  allowAi: { type: Boolean, default: true },
  numbersFor: { type: Function, default: () => null },
  period: { type: Object, default: null },    // data.period (best posts → agent context)
  entities: { type: Array, default: () => [] },
  networks: { type: Array, default: () => [] },
})
const emit = defineEmits(['change', 'post'])

const s = computed(() => props.slide)
const sec = computed(() => Object.fromEntries(s.value.sections.map((x) => [x.key, x])))
const colSecs = computed(() => s.value.sections.filter((x) => /\brp-col\b/.test(x.cls)))
const outSecs = computed(() => s.value.sections.filter((x) => !/\brp-col\b/.test(x.cls)))
const long = computed(() => (s.value.title || '').length > 42)
const svg = computed(() => chartSvg(s.value.chart))
const waves = svgWaves()
const vert = computed(() => `RAPPORT ${props.word.toUpperCase()} : ${props.label.toUpperCase()}`)
const logoStyle = computed(() => (props.logo ? { WebkitMaskImage: `url(${props.logo})`, maskImage: `url(${props.logo})` } : null))
// brand wordmark: KIBŌ (macron over the O, as in the KIBO logo); any other company name as typed, in capitals
const wordmark = computed(() => { const w = (props.company || 'KIBO').toUpperCase(); return w === 'KIBO' ? 'KIBŌ' : w })
const ov = (k) => (props.overrides[k] != null ? props.overrides[k] : null)
const onChange = (key, html) => emit('change', key, html)

/* Safety net for the estimated pagination: shrink the slide font until the columns fit (visual only). */
const root = ref(null)
const fit = ref(s.value.fontScale || 1)
async function refit() {
  if (s.value.kind !== 'analysis' || !root.value) return
  fit.value = s.value.fontScale || 1
  for (let i = 0; i < 6; i++) {
    await nextTick()
    if (!root.value) return
    const cols = [...root.value.querySelectorAll('.rp-cols > .rp-col')]
    if (!cols.some((c) => c.offsetHeight > REP_H + 1) || fit.value <= 0.72) break
    fit.value = Math.round((fit.value - 0.04) * 100) / 100
  }
}
const sectionSig = computed(() => s.value.sections.map((x) => x.key + (props.overrides[x.key] ?? x.defaultHtml).length).join('|'))
watch([sectionSig, () => props.rev], refit)
onMounted(() => { refit(); document.fonts?.ready?.then(refit) })
</script>

<template>
  <div class="rp-frame">
    <section ref="root" class="rp-slide" :class="s.cls" :data-i="s.index" :data-slide="s.id">
      <!-- cover -->
      <template v-if="s.kind === 'cover'">
        <div v-html="waves" />
        <div v-if="logo" class="rp-logo top" :style="logoStyle" />
        <div v-else class="rp-logo top is-text">{{ wordmark }}</div>
        <div class="rp-cover-t">
          <ReportEditable :section="sec['cover:dept']" :html="ov('cover:dept')" :read-only="readOnly" :rev="rev" :allow-ai="allowAi" @change="onChange" />
          <div class="rp-c2 rp-gold">Rapport {{ word }}</div>
          <div class="rp-c3">{{ label }}</div>
        </div>
        <span v-html="svgArrow" />
      </template>

      <!-- table of contents -->
      <template v-else-if="s.kind === 'toc'">
        <h2 class="rp-t">Sommaire</h2>
        <div class="rp-toclist">
          <div v-for="e in s.entries" :key="e.tKey" class="rp-ti">
            <ReportEditable :section="sec[e.tKey]" :html="ov(e.tKey)" :read-only="readOnly" :rev="rev" :allow-ai="false" @change="onChange" />
            <i />
            <ReportEditable :section="sec[e.nKey]" :html="ov(e.nKey)" :read-only="readOnly" :rev="rev" :allow-ai="false" @change="onChange" />
          </div>
        </div>
        <div class="rp-dots"><i /><i /><i /><i /><i /></div>
        <div class="rp-bar" />
      </template>

      <!-- introduction -->
      <template v-else-if="s.kind === 'intro'">
        <h2 class="rp-t">Introduction</h2>
        <div class="rp-box">
          <ReportEditable :section="sec['intro:t']" :html="ov('intro:t')" :read-only="readOnly" :rev="rev" :allow-ai="allowAi" :numbers="numbersFor('intro')" @change="onChange" />
        </div>
      </template>

      <!-- section divider -->
      <template v-else-if="s.kind === 'divider'">
        <div v-if="logo" class="rp-logo top" :style="logoStyle" />
        <div v-else class="rp-logo top is-text">{{ wordmark }}</div>
        <h1 class="rp-gold">{{ s.title }}</h1>
        <span v-html="svgArrow" />
      </template>

      <!-- chart -->
      <template v-else-if="s.kind === 'chart'">
        <h2 class="rp-t" :class="{ long }">{{ s.title }}</h2>
        <p v-if="s.subtitle" class="rp-st" :class="{ long }">{{ s.subtitle }}</p>
        <div class="rp-chart">
          <div class="rp-leg"><span v-for="l in s.legend" :key="l.name"><i :style="{ background: l.color }" />{{ l.name }}</span></div>
          <div v-html="svg" />
        </div>
      </template>

      <!-- analysis -->
      <template v-else-if="s.kind === 'analysis'">
        <h2 class="rp-t" :class="{ long }">{{ s.title }}</h2>
        <p v-if="s.subtitle" class="rp-st" :class="{ long }">{{ s.subtitle }}</p>
        <div class="rp-cols" :class="{ one: s.layout === 'one', lt: s.lt }" :style="{ '--f': fit }">
          <ReportEditable v-for="x in colSecs" :key="x.key" :section="x" :html="ov(x.key)" :read-only="readOnly" :rev="rev" :allow-ai="allowAi" :numbers="numbersFor(x.topic)" @change="onChange" />
        </div>
        <ReportEditable v-for="x in outSecs" :key="x.key" :section="x" :html="ov(x.key)" :read-only="readOnly" :rev="rev" :allow-ai="allowAi" :numbers="numbersFor(x.topic)" @change="onChange" />
      </template>

      <!-- best posts (edited in place) -->
      <template v-else-if="s.kind === 'posts'">
        <h2 class="rp-t" :class="{ long }">{{ s.title }}</h2>
        <p class="rp-st" :class="{ long }">{{ s.subtitle }}</p>
        <ReportPosts
          :slide="s"
          :read-only="readOnly"
          :allow-ai="allowAi"
          :rev="rev"
          :period="period"
          :entities="entities"
          :networks="networks"
          @post="(e) => emit('post', e)"
        />
      </template>

      <!-- design: grouped bars -->
      <template v-else-if="s.kind === 'design-chart'">
        <div v-if="logo" class="rp-logo foot0" :style="logoStyle" />
        <div v-else class="rp-logo foot0 is-text">{{ wordmark }}</div>
        <div class="rp-chart wide">
          <div class="rp-leg"><span v-for="l in s.legend" :key="l.name"><i :style="{ background: l.color }" />{{ l.name }}</span></div>
          <div v-html="svg" />
          <p class="rp-cap">{{ s.caption }}</p>
        </div>
        <ReportEditable :section="sec['des1:t']" :html="ov('des1:t')" :read-only="readOnly" :rev="rev" :allow-ai="allowAi" :numbers="numbersFor('design')" @change="onChange" />
      </template>

      <!-- design: pie + donut -->
      <template v-else-if="s.kind === 'design-pies'">
        <div class="rp-pie l">
          <div class="rp-leg"><span v-for="l in s.left.legend" :key="l.name"><i :style="{ background: l.color }" />{{ l.name }}</span></div>
          <div v-html="chartSvg(s.left.chart)" />
          <p class="rp-cap">{{ s.left.caption }}</p>
          <ReportEditable :section="sec['des2:l']" :html="ov('des2:l')" :read-only="readOnly" :rev="rev" :allow-ai="allowAi" :numbers="numbersFor('design')" @change="onChange" />
        </div>
        <div class="rp-pie r">
          <div class="rp-leg"><span v-for="l in s.right.legend" :key="l.name"><i :style="{ background: l.color }" />{{ l.name }}</span></div>
          <p class="rp-dt">{{ s.right.title }}</p>
          <div v-html="chartSvg(s.right.chart)" />
          <p class="rp-cap">{{ s.right.caption }}</p>
          <ReportEditable :section="sec['des2:r']" :html="ov('des2:r')" :read-only="readOnly" :rev="rev" :allow-ai="allowAi" :numbers="numbersFor('design')" @change="onChange" />
        </div>
      </template>

      <!-- footer of light slides -->
      <template v-if="!s.dark">
        <template v-if="s.kind !== 'design-chart'">
          <div v-if="logo" class="rp-logo foot" :style="logoStyle" />
          <div v-else class="rp-logo foot is-text">{{ wordmark }}</div>
        </template>
        <div class="rp-no">{{ s.number }}</div>
        <div class="rp-vert">{{ vert }}</div>
      </template>
    </section>
  </div>
</template>
