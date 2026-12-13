<script setup>
import { ref } from 'vue'
import { useRouter, useRoute } from 'vue-router'
import { useAuth } from '@/stores/auth.js'
import { isCloud } from '@/lib/supabase.js'

const auth = useAuth(), router = useRouter(), route = useRoute()
const mode = ref('in'), email = ref(''), password = ref(''), name = ref(''), err = ref(''), busy = ref(false), info = ref('')
if (!isCloud) router.replace('/')

async function submit() {
  err.value = ''; info.value = ''; busy.value = true
  try {
    if (mode.value === 'in') { await auth.signIn(email.value.trim(), password.value); router.replace(route.query.next || '/') }
    else { await auth.signUp(email.value.trim(), password.value, name.value.trim()); info.value = 'Compte créé. Vérifiez votre e-mail si une confirmation est demandée, puis connectez-vous.'; mode.value = 'in' }
  } catch (e) { err.value = e.message } finally { busy.value = false }
}
</script>

<template>
  <div class="lg">
    <section class="lg__brand">
      <span class="lg__logo">kibō</span>
      <div>
        <p class="lg__h">KPI Studio</p>
        <p class="lg__p">Pilotage de la performance marketing et graphique du groupe, avec un agent qui lit vos données, prépare les modifications et rédige le rapport.</p>
      </div>
      <p class="lg__foot">Designed by Kibō Communication</p>
    </section>
    <section class="lg__form">
      <form class="lg__card" @submit.prevent="submit">
        <h1>{{ mode === 'in' ? 'Connexion' : 'Créer un compte' }}</h1>
        <label v-if="mode === 'up'" class="field"><span class="field__label">Nom complet</span><input v-model="name" class="input" autocomplete="name" required /></label>
        <label class="field"><span class="field__label">E-mail</span><input v-model="email" class="input" type="email" autocomplete="email" required /></label>
        <label class="field"><span class="field__label">Mot de passe</span><input v-model="password" class="input" type="password" :autocomplete="mode === 'in' ? 'current-password' : 'new-password'" minlength="8" required /></label>
        <p v-if="err" class="field__err" role="alert">{{ err }}</p>
        <p v-if="info" class="pill pill--ok" style="height: auto; padding: 8px 12px; white-space: normal">{{ info }}</p>
        <button class="btn btn--primary btn--lg" :aria-busy="busy">{{ mode === 'in' ? 'Se connecter' : 'Créer le compte' }}</button>
        <button type="button" class="btn btn--ghost btn--sm" @click="mode = mode === 'in' ? 'up' : 'in'">{{ mode === 'in' ? 'Pas encore de compte ? En créer un' : 'J’ai déjà un compte' }}</button>
      </form>
    </section>
  </div>
</template>

<style scoped>
.lg { min-height: 100vh; display: grid; grid-template-columns: 1fr 1fr; }
.lg__brand { background: var(--ink); color: var(--text-on-ink); padding: var(--sp-12); display: flex; flex-direction: column; justify-content: space-between; background-image: radial-gradient(90% 70% at 100% 0%, color-mix(in oklab, var(--taupe) 30%, var(--ink)) 0%, var(--ink) 65%); }
.lg__logo { font-size: var(--t-2xl); padding-left: 14px; border-left: 1px solid var(--taupe); color: var(--oak); line-height: 1; }
.lg__h { font-size: var(--t-4xl); letter-spacing: -0.03em; line-height: 1; }
.lg__p { max-width: 42ch; margin-top: var(--sp-5); color: color-mix(in oklab, var(--text-on-ink) 65%, var(--ink)); font-size: var(--t-md); line-height: 1.5; }
.lg__foot { font-size: var(--t-xs); color: color-mix(in oklab, var(--text-on-ink) 45%, var(--ink)); }
.lg__form { display: grid; place-items: center; padding: var(--sp-8); }
.lg__card { width: min(380px, 100%); display: flex; flex-direction: column; gap: var(--sp-4); }
.lg__card h1 { font-size: var(--t-xl); margin-bottom: var(--sp-2); }
@media (max-width: 860px) { .lg { grid-template-columns: 1fr; } .lg__brand { padding: var(--sp-8); gap: var(--sp-6); } .lg__h { font-size: var(--t-2xl); } }
</style>
