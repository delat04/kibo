import { createClient } from '@supabase/supabase-js'

const url = import.meta.env.VITE_SUPABASE_URL
const key = import.meta.env.VITE_SUPABASE_ANON_KEY

/** null when the app runs without a backend (local demo mode, data in this browser). */
export const supabase = url && key
  ? createClient(url, key, { auth: { persistSession: true, autoRefreshToken: true }, realtime: { params: { eventsPerSecond: 10 } } })
  : null

export const isCloud = !!supabase
export const functionsUrl = url ? `${url}/functions/v1` : null
