/**
 * ADRAB / SADIE Frontend — Supabase Browser Client
 *
 * Initializes the client-side Supabase instance using browser-safe credentials:
 * - VITE_SUPABASE_URL
 * - VITE_SUPABASE_ANON_KEY
 *
 * CRITICAL SECURITY INVARIANT:
 * NEVER import or expose server-side service keys or database credentials here.
 * Only the public anon key is safe for client-side browser execution.
 */

import { createClient, SupabaseClient } from '@supabase/supabase-js';

// Safe cross-environment lookup for Vite / Node test runners
const getEnvVar = (key: string): string | undefined => {
  if (typeof import.meta !== 'undefined' && import.meta.env) {
    const val = (import.meta.env as Record<string, any>)[key];
    if (typeof val === 'string') return val.trim();
  }
  const g = globalThis as Record<string, any>;
  if (typeof g.process !== 'undefined' && g.process.env) {
    const val = g.process.env[key];
    if (typeof val === 'string') return val.trim();
  }
  return undefined;
};

const supabaseUrl = getEnvVar('VITE_SUPABASE_URL') || getEnvVar('SUPABASE_URL');
const supabaseAnonKey = getEnvVar('VITE_SUPABASE_ANON_KEY') || getEnvVar('SUPABASE_ANON_KEY');

export const isSupabaseConfigured = Boolean(
  supabaseUrl &&
  supabaseAnonKey &&
  supabaseUrl.startsWith('http') &&
  supabaseAnonKey.length >= 20 &&
  !supabaseUrl.includes('your-project-id')
);

// Fallback dummy URL/key for offline development if not configured, to prevent initialization crash
const effectiveUrl = isSupabaseConfigured ? supabaseUrl! : 'https://placeholder-offline.supabase.co';
const effectiveKey = isSupabaseConfigured ? supabaseAnonKey! : 'placeholder-anon-key-offline-mode-minimum-length-20';

export const supabase: SupabaseClient = createClient(effectiveUrl, effectiveKey, {
  auth: {
    persistSession: true,
    autoRefreshToken: true,
    detectSessionInUrl: true,
    storage: typeof window !== 'undefined' ? window.localStorage : undefined,
  },
});
