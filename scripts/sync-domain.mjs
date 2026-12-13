// Edge Functions import the same KPI engine as the frontend: copy src/domain into the
// functions bundle (Supabase bundles only files under supabase/functions).
import { cpSync, rmSync } from 'node:fs'
const dst = 'supabase/functions/_shared/domain'
rmSync(dst, { recursive: true, force: true })
cpSync('src/domain', dst, { recursive: true })
console.log('domain synced →', dst)
