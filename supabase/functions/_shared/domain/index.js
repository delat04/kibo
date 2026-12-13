/**
 * KIBO KPI Studio — domain layer entry point.
 * Pure ES modules shared by the Vue/Pinia frontend and the Supabase Edge Functions (Deno).
 * Month keys are 'YYYY-MM'. See fields.js for the KpiRecord shape.
 */
export * from './utils.js';
export * from './fields.js';
export * from './kpis.js';
export * from './aggregate.js';
export * from './trends.js';
export * from './excel.js';
export * from './seed.js';
