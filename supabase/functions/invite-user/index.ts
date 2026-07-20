import { serve } from "https://deno.land/std@0.224.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.106.0";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type"
};

serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  const authHeader = req.headers.get("Authorization");
  if (!authHeader) return json({ error: "Nao autenticado" }, 401);

  const supabaseUrl = Deno.env.get("SUPABASE_URL")!;
  const anonKey = Deno.env.get("SUPABASE_ANON_KEY")!;
  const serviceRole = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
  const callerClient = createClient(supabaseUrl, anonKey, { global: { headers: { Authorization: authHeader } } });
  const adminClient = createClient(supabaseUrl, serviceRole);

  const { data: caller, error: userError } = await callerClient.auth.getUser();
  if (userError || !caller.user) return json({ error: "Sessao invalida" }, 401);

  const { data: profile, error: profileError } = await callerClient
    .from("profiles")
    .select("role, active")
    .eq("user_id", caller.user.id)
    .single();
  if (profileError || !profile?.active || profile.role !== "admin") return json({ error: "Acesso negado" }, 403);

  const { email, display_name, role } = await req.json();
  if (!email || !display_name || !["admin", "coordenacao", "tecnico", "leitura"].includes(role)) {
    return json({ error: "Dados invalidos" }, 400);
  }

  const temporaryPassword = generateTemporaryPassword();
  const normalizedEmail = String(email).trim().toLowerCase();
  const normalizedName = String(display_name).trim();

  let created = true;
  let userId = "";
  const createdUser = await adminClient.auth.admin.createUser({
    email: normalizedEmail,
    password: temporaryPassword,
    email_confirm: true,
    user_metadata: { display_name: normalizedName }
  });

  if (createdUser.error) {
    const existing = await findUserByEmail(adminClient, normalizedEmail);
    if (!existing) return json({ error: createdUser.error.message }, 400);
    created = false;
    userId = existing.id;
    const updated = await adminClient.auth.admin.updateUserById(userId, {
      password: temporaryPassword,
      email_confirm: true,
      user_metadata: { display_name: normalizedName }
    });
    if (updated.error) return json({ error: updated.error.message }, 400);
  } else {
    userId = createdUser.data.user?.id ?? "";
  }

  if (userId) {
    const { error: upsertError } = await adminClient.from("profiles").upsert({
      user_id: userId,
      display_name: normalizedName,
      role,
      active: true,
      mfa_required: false,
      must_change_password: true
    });
    if (upsertError) return json({ error: upsertError.message }, 400);
  }

  await adminClient.from("audit_log").insert({
    actor_user_id: caller.user.id,
    action: created ? "USER_CREATED_WITH_TEMP_PASSWORD" : "USER_TEMP_PASSWORD_RESET",
    table_name: "profiles",
    record_id: userId,
    new_values: { email: normalizedEmail, role, created }
  });

  return json({
    ok: true,
    email: normalizedEmail,
    created,
    temporary_password: temporaryPassword,
    download_url: `${supabaseUrl}/functions/v1/download-installer`
  });
});

async function findUserByEmail(adminClient: ReturnType<typeof createClient>, email: string) {
  for (let page = 1; page <= 20; page += 1) {
    const { data, error } = await adminClient.auth.admin.listUsers({ page, perPage: 100 });
    if (error) return null;
    const found = data.users.find((user) => user.email?.toLowerCase() === email);
    if (found) return found;
    if (data.users.length < 100) break;
  }
  return null;
}

function generateTemporaryPassword() {
  const bytes = new Uint8Array(12);
  crypto.getRandomValues(bytes);
  const token = Array.from(bytes, (byte) => byte.toString(36).padStart(2, "0")).join("").slice(0, 14);
  return `Ag#${token}7a`;
}

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" }
  });
}
