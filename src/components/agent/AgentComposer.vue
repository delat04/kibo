<script setup>
// The ask box: used as the dashboard hero and inside the dock.
// Attachments (dragged charts, report sections, records) show as chips.
import { ref, computed, nextTick } from 'vue'
import Icon from '@/components/ui/Icon.vue'
import { useAgent } from '@/stores/agent.js'

const props = defineProps({
  variant: { type: String, default: 'dock' },        // hero | dock
  placeholder: { type: String, default: 'Demandez une analyse, une correction, un rapport…' },
})
const agent = useAgent()
const text = ref(''), ta = ref(null), drop = ref(false), note = ref('')
const canSend = computed(() => text.value.trim().length > 0 && !agent.streaming)
const max = computed(() => (props.variant === 'hero' ? 200 : 160))

function grow() {
  const el = ta.value; if (!el) return
  el.style.height = 'auto'; el.style.height = Math.min(el.scrollHeight, max.value) + 'px'
}
async function submit() {
  if (agent.streaming) return
  if (!text.value.trim()) { note.value = 'Écrivez une demande.'; setTimeout(() => (note.value = ''), 2500); return }
  const t = text.value; text.value = ''; await nextTick(); grow()
  agent.send(t, { origin: props.variant })
}
function onDrop(e) {
  drop.value = false
  const raw = e.dataTransfer.getData('application/x-kibo')
  if (!raw) return
  try { agent.attach(JSON.parse(raw)) } catch { /* ignore */ }
  ta.value?.focus()
}
const focus = () => ta.value?.focus()
defineExpose({ focus, setText: (t) => { text.value = t; nextTick(grow); focus() } })
</script>

<template>
  <div class="cp" :class="[`cp--${variant}`, { 'is-streaming': agent.streaming, 'is-drop': drop }]"
       @dragover.prevent="drop = true" @dragleave="drop = false" @drop.prevent="onDrop">
    <span class="cp__glow" aria-hidden="true" />
    <div class="cp__rim" :class="{ 'is-live': !agent.streaming }">
      <div class="cp__box" @mousedown.self="focus">
        <div v-if="agent.attachments.length" class="cp__chips" role="group" aria-label="Joint au prochain message">
          <span v-for="a in agent.attachments" :key="a.kind + a.id" class="cp__chip">
            <Icon :name="a.kind === 'chart' ? 'chart' : a.kind === 'report_section' ? 'report' : 'paperclip'" :size="13" />
            <span class="truncate">{{ a.title }}</span>
            <button :aria-label="`Retirer ${a.title}`" @click="agent.detach(a)"><Icon name="x" :size="12" /></button>
          </span>
        </div>
        <textarea ref="ta" v-model="text" rows="1" class="cp__input" :placeholder="drop ? 'Déposez le graphique ici…' : placeholder"
          aria-label="Message à l’agent" @input="grow" @keydown.enter.exact.prevent="submit" @keydown.esc="agent.stop()" />
        <div class="cp__bar">
          <div class="seg" v-glide role="radiogroup" aria-label="Mode">
            <button :class="{ 'is-on': agent.mode === 'fast' }" @click="agent.mode = 'fast'" role="radio" :aria-checked="agent.mode === 'fast'">Rapide</button>
            <button :class="{ 'is-on': agent.mode === 'deep' }" @click="agent.mode = 'deep'" role="radio" :aria-checked="agent.mode === 'deep'">Approfondi</button>
          </div>
          <span class="cp__hint">Glissez un graphique ici</span>
          <span class="spacer" />
          <button v-if="agent.streaming" class="cp__send is-stop" aria-label="Arrêter la réponse" @click="agent.stop()"><Icon name="stop" :size="12" /></button>
          <button v-else class="cp__send" :aria-disabled="!canSend" aria-label="Envoyer" @click="submit"><Icon name="arrowUp" :size="16" /></button>
        </div>
      </div>
    </div>
    <p class="cp__foot" :class="{ 'is-error': note }">
      <template v-if="note">{{ note }}</template>
      <template v-else><span class="kbd">Entrée</span> envoyer · <span class="kbd">Maj Entrée</span> nouvelle ligne · <span class="kbd">Ctrl J</span> panneau</template>
    </p>
  </div>
</template>

<style scoped>
@property --trail { syntax: '<angle>'; inherits: false; initial-value: 0deg; }
@keyframes trail { to { --trail: 360deg; } }

.cp { position: relative; isolation: isolate; display: flex; flex-direction: column; gap: 6px; }
.cp__glow {
  position: absolute; inset: 12% 6% 34%; z-index: -1; border-radius: 24px; pointer-events: none;
  background: radial-gradient(60% 80% at 20% 0%, color-mix(in oklab, var(--taupe) 40%, transparent), transparent 70%),
              radial-gradient(50% 70% at 90% 100%, color-mix(in oklab, var(--bordeaux) 22%, transparent), transparent 70%);
  filter: blur(26px); opacity: .28; transition: opacity var(--d-3);
}
.cp:focus-within .cp__glow, .cp.is-streaming .cp__glow { opacity: .7; }
/* Travelling hairline border: 1px, brand gold band */
.cp__rim {
  --base: var(--line-2);
  padding: 1px; border-radius: 22px;
  background: conic-gradient(from var(--trail), var(--base) 0% 62%, color-mix(in oklab, var(--oak) 60%, var(--base)) 74%,
    var(--taupe) 82%, var(--bordeaux) 88%, var(--taupe) 92%, color-mix(in oklab, var(--oak) 60%, var(--base)) 96%, var(--base) 100%);
  animation: trail 4s linear infinite paused;
}
.cp__rim.is-live { animation-play-state: running; }
.cp:focus-within .cp__rim { --base: var(--accent-line); }
.cp.is-drop .cp__rim { --base: var(--accent); }
.cp__box { display: flex; flex-direction: column; gap: 10px; padding: 14px 14px 10px; border-radius: 21px; background: var(--surface); cursor: text; }
.cp--hero .cp__box { padding: 18px 18px 12px; }
.cp.is-drop .cp__box { background: var(--accent-soft); }
.cp__input { width: 100%; min-height: 24px; border: 0; background: transparent; resize: none; outline: none; font-size: var(--t-sm); line-height: 1.6; color: var(--text); }
.cp--hero .cp__input { font-size: var(--t-md); min-height: 30px; }
.cp__input::placeholder { color: var(--text-4); }
.cp__chips { display: flex; flex-wrap: wrap; gap: 6px; }
.cp__chip { display: inline-flex; align-items: center; gap: 6px; max-width: 260px; height: 28px; padding: 0 6px 0 10px; border-radius: var(--r-pill); background: var(--accent-soft); color: var(--accent-ink); font-size: var(--t-label); }
.cp__chip button { display: grid; place-items: center; width: 18px; height: 18px; border-radius: 50%; color: inherit; }
.cp__chip button:hover { background: color-mix(in oklab, var(--taupe) 22%, white); }
.cp__bar { display: flex; align-items: center; gap: 10px; }
.cp__bar .seg button { height: 24px; font-size: var(--t-xs); }
.cp__hint { font-size: var(--t-xs); color: var(--text-4); }
.cp__send { display: grid; place-items: center; width: 36px; height: 36px; border-radius: 50%; background: var(--ink); color: var(--text-on-ink); transition: transform var(--d-2) var(--ease), background var(--d-2); }
.cp__send:hover { transform: translateY(-1px); }
.cp__send:active { transform: scale(.95); }
.cp__send[aria-disabled='true'] { background: var(--surface-2); color: var(--text-4); transform: none; }
.cp__send.is-stop { background: var(--bordeaux); }
.cp__foot { font-size: var(--t-xs); color: var(--text-4); display: flex; gap: 6px; align-items: center; padding: 0 8px; flex-wrap: wrap; }
.cp__foot.is-error { color: var(--bad); }
.cp--dock .cp__foot, .cp--dock .cp__hint { display: none; }
@media (prefers-reduced-motion: reduce) { .cp__rim { animation: none; } }
@media (max-width: 720px) { .cp__hint, .cp__foot { display: none; } }
</style>
