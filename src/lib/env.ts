export const env = {
  supabaseUrl: import.meta.env.VITE_SUPABASE_URL as string | undefined,
  supabaseAnonKey: import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined,
  appEnv: (import.meta.env.VITE_APP_ENV as string | undefined) ?? "development",
  realtime: import.meta.env.VITE_ENABLE_REALTIME !== "false"
};

export function hasSupabaseConfig() {
  return Boolean(env.supabaseUrl && env.supabaseAnonKey && !env.supabaseUrl.includes("seu-projeto"));
}
