import { createClient } from "@supabase/supabase-js";
import { env, hasSupabaseConfig } from "./env";

export const supabase = hasSupabaseConfig()
  ? createClient(env.supabaseUrl!, env.supabaseAnonKey!, {
      auth: {
        persistSession: true,
        autoRefreshToken: true,
        detectSessionInUrl: true,
        flowType: "pkce"
      }
    })
  : null;

export function requireSupabase() {
  if (!supabase) {
    throw new Error("Supabase nao configurado. Preencha .env a partir do .env.example.");
  }
  return supabase;
}
