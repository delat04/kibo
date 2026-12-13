// Frontend mirror of the agent tool registry (supabase/functions/_shared/tools.ts),
// used by the admin policy screen. Keep names in sync.
export const PERMISSIONS = [
  ['data.read', 'Lire les données et tableaux de bord'],
  ['data.write', 'Saisir et modifier des fiches'],
  ['data.delete', 'Supprimer des fiches'],
  ['data.import', 'Importer des fichiers'],
  ['targets.write', 'Modifier les cibles'],
  ['team.write', 'Gérer l’équipe'],
  ['entities.write', 'Gérer les entités et réseaux'],
  ['settings.write', 'Modifier les réglages'],
  ['report.read', 'Lire les rapports'],
  ['report.write', 'Modifier les rapports et versions'],
  ['report.publish', 'Partager les rapports (liens publics)'],
  ['report.schedule', 'Planifier les rapports'],
  ['agent.use', 'Utiliser l’agent IA'],
  ['agent.write', 'Laisser l’agent proposer des modifications'],
  ['agent.policy', 'Régler la politique de l’agent'],
  ['roles.manage', 'Gérer les rôles et les utilisateurs'],
  ['connectors.manage', 'Gérer les connecteurs (API sociales)'],
]

export const WRITE_TOOLS = [
  ['records_upsert', 'Créer ou modifier une fiche', 'data.write'],
  ['records_bulk_upsert', 'Créer ou modifier plusieurs fiches', 'data.import'],
  ['records_delete', 'Supprimer des fiches', 'data.delete'],
  ['targets_set', 'Modifier une cible d’équipe', 'targets.write'],
  ['member_targets_set', 'Modifier une cible individuelle', 'targets.write'],
  ['members_upsert', 'Ajouter ou modifier un membre', 'team.write'],
  ['entities_upsert', 'Ajouter ou désactiver une entité', 'entities.write'],
  ['settings_update', 'Modifier les réglages', 'settings.write'],
  ['report_section_update', 'Réécrire un texte du rapport', 'report.write'],
  ['report_post_update', 'Modifier un « meilleur post » du rapport', 'report.write'],
  ['report_version_save', 'Enregistrer une version du rapport', 'report.write'],
  ['report_schedule_set', 'Planifier un rapport', 'report.schedule'],
  ['report_share_create', 'Créer un lien de partage', 'report.publish'],
]

export const READ_TOOLS = [
  ['kpi_catalog', 'Catalogue des KPI'], ['kpi_query', 'Calcul des KPI'], ['kpi_compare', 'Comparaison de périodes'],
  ['kpi_trend', 'Tendances et projections'], ['records_find', 'Recherche de fiches'], ['data_quality_check', 'Contrôle qualité'],
  ['team_overview', 'Vue équipe'], ['report_get', 'Lecture du rapport'], ['activity_log', 'Historique'],
]
export const UI_TOOLS = [['ui_navigate', 'Navigation'], ['ui_set_filters', 'Filtres'], ['ui_focus', 'Mise en évidence'], ['ui_open_entry', 'Saisie pré-remplie'], ['ui_open_report', 'Ouverture du rapport'], ['ui_dashboard_configure', 'Personnalisation du tableau de bord']]
