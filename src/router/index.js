import { createRouter, createWebHistory } from 'vue-router'
import { useAuth } from '@/stores/auth.js'

export const PAGES = [
  { name: 'overview', path: '/', sec: 'Piloter', label: 'Tableau de bord', icon: 'dashboard', title: 'Tableau de bord', sub: 'Vue consolidée de la performance marketing et graphique', component: () => import('@/pages/OverviewPage.vue') },
  { name: 'report', path: '/rapport', label: 'Rapport', icon: 'report', title: 'Rapport', sub: 'Rapport au gabarit KIBO, mis à jour depuis vos données', component: () => import('@/pages/ReportPage.vue'), perm: 'report.read' },
  { name: 'entry', path: '/saisie', sec: 'Saisir', label: 'Saisie', icon: 'edit', title: 'Saisie des données', sub: 'Chiffres bruts : chaque KPI se calcule automatiquement', component: () => import('@/pages/EntryPage.vue'), perm: 'data.write' },
  { name: 'data', path: '/donnees', label: 'Import / export', icon: 'data', title: 'Données', sub: 'Import Excel, export, sauvegardes et historique', component: () => import('@/pages/DataPage.vue') },
  { name: 'social', path: '/reseaux', sec: 'Analyser', label: 'Réseaux sociaux', icon: 'social', title: 'Réseaux sociaux', sub: 'Audience, visibilité, engagement, vidéo, communauté', component: () => import('@/pages/SocialPage.vue') },
  { name: 'design', path: '/graphisme', label: 'Production graphique', icon: 'design', title: 'Production graphique', sub: 'Volume, qualité, délais et créativité', component: () => import('@/pages/DesignPage.vue') },
  { name: 'team', path: '/equipe', label: 'Équipe', icon: 'team', title: 'Équipe', sub: 'Charge, qualité et objectifs par membre', component: () => import('@/pages/TeamPage.vue') },
  { name: 'entity', path: '/entite/:name?', label: 'Fiche entité', icon: 'entity', title: 'Fiche entité', sub: 'Toute la performance d’une marque', component: () => import('@/pages/EntityPage.vue') },
  { name: 'trends', path: '/tendances', label: 'Tendances', icon: 'trend', title: 'Tendances & prévisions', sub: 'Projections, corrélations, variations', component: () => import('@/pages/TrendsPage.vue') },
  { name: 'settings', path: '/reglages/:tab?', sec: 'Configurer', label: 'Réglages', icon: 'settings', title: 'Objectifs & réglages', sub: 'Cibles, équipe, entités, rôles et agent', component: () => import('@/pages/SettingsPage.vue') },
]

const routes = [
  ...PAGES.map((p) => ({ path: p.path, name: p.name, component: p.component, meta: { page: p } })),
  { path: '/login', name: 'login', component: () => import('@/pages/LoginPage.vue'), meta: { bare: true, public: true } },
  { path: '/s/:token', name: 'shared', component: () => import('@/pages/SharedReportPage.vue'), meta: { bare: true, public: true } },
  { path: '/:pathMatch(.*)*', redirect: '/' },
]

export const router = createRouter({ history: createWebHistory(), routes, scrollBehavior: () => ({ top: 0 }) })

router.beforeEach(async (to) => {
  const auth = useAuth()
  if (!auth.ready) await auth.init()
  if (!to.meta.public && !auth.signedIn) return { name: 'login', query: { next: to.fullPath } }
})
