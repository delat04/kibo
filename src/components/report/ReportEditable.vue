<script setup>
// One editable text section of a slide (contenteditable) + its "IA" button.
// The DOM is managed by hand (not v-html) so live updates never reset the caret while typing.
import { ref, computed, watch, onMounted } from 'vue'
import { htmlToText } from '@/domain/report.js'
import { sanitizeSectionHtml } from '@/stores/report.js'

const props = defineProps({
  section: { type: Object, required: true },   // {key, title, defaultHtml, cls, tag, ai, topic}
  html: { type: String, default: null },       // override (null = generated text)
  readOnly: { type: Boolean, default: false },
  rev: { type: Number, default: 0 },           // bump to re-sync from props (remote edits)
  numbers: { type: Object, default: null },    // key figures sent to the agent
  allowAi: { type: Boolean, default: true },
  placeholder: { type: String, default: null },  // shown while empty (editing only)
  mark: { type: Boolean, default: true },        // gold dot on overridden texts
})
const emit = defineEmits(['change'])

const el = ref(null)
const focused = ref(false)
let lastSet = ''

const inline = computed(() => props.section.tag === 'span' || props.section.tag === 'b')
const outerTag = computed(() => (inline.value ? props.section.tag : 'div'))
const innerTag = computed(() => (inline.value ? 'span' : 'div'))
const overridden = computed(() => props.html != null)
const effective = computed(() => sanitizeSectionHtml(props.html != null ? props.html : props.section.defaultHtml))

function paint() {
  if (!el.value || focused.value) return
  el.value.innerHTML = effective.value
  lastSet = el.value.innerHTML
}
onMounted(paint)
watch([effective, () => props.rev], paint)

/** Browser-normalised form of an HTML string (so "unchanged" compares reliably). */
function normalised(html) {
  const t = document.createElement(innerTag.value)
  t.innerHTML = sanitizeSectionHtml(html)
  return t.innerHTML.trim()
}
function onBlur() {
  focused.value = false
  if (!el.value || props.readOnly) return
  const h = el.value.innerHTML
  if (h === lastSet) return
  lastSet = h
  emit('change', props.section.key, h.trim() === normalised(props.section.defaultHtml) ? null : h)
}
function onPaste(e) {
  e.preventDefault()
  const txt = e.clipboardData?.getData('text/plain') ?? ''
  document.execCommand('insertText', false, txt)
}
function onKey(e) {
  if (e.key === 'Escape') { e.preventDefault(); el.value?.blur() }
  if (inline.value && e.key === 'Enter') { e.preventDefault(); el.value?.blur() }
}
function ask() {
  const text = (el.value?.innerText || htmlToText(effective.value)).trim()
  window.dispatchEvent(new CustomEvent('kibo:ask-agent', {
    detail: { kind: 'report_section', id: props.section.key, title: props.section.title, data: { text, numbers: props.numbers } },
  }))
}
</script>

<template>
  <component
    :is="outerTag"
    class="rp-sec"
    :class="[section.cls, { 'is-ro': readOnly, 'is-overridden': overridden }]"
    :data-skey="section.key"
  >
    <component
      :is="innerTag"
      ref="el"
      class="rp-edit"
      :contenteditable="readOnly ? 'false' : 'true'"
      spellcheck="false"
      :title="readOnly ? null : 'Cliquer pour modifier'"
      :data-ph="readOnly ? null : placeholder"
      @focus="focused = true"
      @blur="onBlur"
      @paste="onPaste"
      @keydown="onKey"
    />
    <i v-if="mark && overridden && !inline && !readOnly" class="rp-ed-dot" title="Texte modifié" />
    <button
      v-if="allowAi && section.ai && !inline"
      class="rp-ia"
      type="button"
      :title="`Demander à l’agent : ${section.title}`"
      @mousedown.prevent
      @click="ask"
    >IA</button>
  </component>
</template>
