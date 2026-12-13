import { defineStore } from 'pinia'
import { ref, computed } from 'vue'
import { supabase, isCloud } from '@/lib/supabase.js'

export const useAuth = defineStore('auth', () => {
  const session = ref(null)
  const profile = ref(null)
  const role = ref(null)
  const ready = ref(false)

  const user = computed(() => session.value?.user ?? null)
  const name = computed(() => profile.value?.full_name || user.value?.email || (isCloud ? '' : 'Mode local'))
  const roleName = computed(() => role.value?.name ?? (isCloud ? '—' : 'Administrateur'))
  const perms = computed(() => (isCloud ? role.value?.permissions ?? [] : ['*']))
  const can = (p) => perms.value.includes('*') || perms.value.includes(p)
  const signedIn = computed(() => !isCloud || !!session.value)

  async function loadProfile() {
    if (!session.value) { profile.value = null; role.value = null; return }
    const { data } = await supabase.from('profiles').select('*, roles(*)').eq('id', session.value.user.id).maybeSingle()
    profile.value = data
    role.value = data?.roles ?? null
  }

  async function init() {
    if (!isCloud) { ready.value = true; return }
    const { data } = await supabase.auth.getSession()
    session.value = data.session
    await loadProfile()
    supabase.auth.onAuthStateChange(async (_e, s) => { session.value = s; await loadProfile() })
    ready.value = true
  }

  async function signIn(email, password) {
    const { error } = await supabase.auth.signInWithPassword({ email, password })
    if (error) throw new Error(frErr(error.message))
  }
  async function signUp(email, password, fullName) {
    const { error } = await supabase.auth.signUp({ email, password, options: { data: { full_name: fullName }, emailRedirectTo: window.location.origin } })
    if (error) throw new Error(frErr(error.message))
  }
  async function signOut() { if (isCloud) await supabase.auth.signOut() }
  const token = () => session.value?.access_token

  return { session, profile, role, ready, user, name, roleName, perms, can, signedIn, init, signIn, signUp, signOut, token, loadProfile }
})

const frErr = (m) => /invalid login/i.test(m) ? 'E-mail ou mot de passe incorrect.'
  : /email not confirmed/i.test(m) ? 'Cet e-mail n’est pas encore confirmé.'
  : /network|fetch/i.test(m) ? 'Connexion internet indisponible.'
  : /already registered/i.test(m) ? 'Un compte existe déjà avec cet e-mail.'
  : m
