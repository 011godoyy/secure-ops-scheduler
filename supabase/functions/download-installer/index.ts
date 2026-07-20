import { serve } from "https://deno.land/std@0.224.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.106.0";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type"
};

serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method === "GET") return htmlPage();
  if (req.method !== "POST") return json({ error: "Metodo nao permitido" }, 405);

  const authHeader = req.headers.get("Authorization");
  if (!authHeader) return json({ error: "Login obrigatorio" }, 401);

  const supabaseUrl = Deno.env.get("SUPABASE_URL")!;
  const anonKey = Deno.env.get("SUPABASE_ANON_KEY")!;
  const serviceRole = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
  const version = Deno.env.get("APP_VERSION") ?? "0.2.15";
  const callerClient = createClient(supabaseUrl, anonKey, { global: { headers: { Authorization: authHeader } } });
  const adminClient = createClient(supabaseUrl, serviceRole);

  const { data: caller, error: userError } = await callerClient.auth.getUser();
  if (userError || !caller.user) return json({ error: "Sessao invalida" }, 401);

  const { data: profile, error: profileError } = await callerClient
    .from("profiles")
    .select("display_name, role, active")
    .eq("user_id", caller.user.id)
    .single();
  if (profileError || !profile?.active) return json({ error: "Usuario nao autorizado ou inativo" }, 403);

  const bucket = adminClient.storage.from("agenda-tecnica-installers");
  const portableZip = await bucket.createSignedUrl("windows/latest/secure-ops-scheduler-portatil.zip", 60 * 60);
  if (portableZip.error) {
    return json({ error: "Pacote do aplicativo ainda nao publicado no bucket privado" }, 500);
  }

  await adminClient.from("audit_log").insert({
    actor_user_id: caller.user.id,
    action: "INSTALLER_DOWNLOAD_LINK",
    table_name: "storage.objects",
    record_id: "agenda-tecnica-installers/windows/latest",
    new_values: { version, role: profile.role }
  });

  return json({
    version,
    expires_in_minutes: 60,
    profile: { name: profile.display_name, role: profile.role },
    files: {
      portable_zip: portableZip.data.signedUrl
    }
  });
});

function htmlPage() {
  const supabaseUrl = Deno.env.get("SUPABASE_URL")!;
  const anonKey = Deno.env.get("SUPABASE_ANON_KEY")!;
  const html = `<!doctype html>
<html lang="pt-BR">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>Secure Ops Scheduler - Download</title>
  <style>
    body { margin: 0; font-family: Inter, Segoe UI, Arial, sans-serif; background: #eef3f7; color: #16202a; }
    main { width: min(720px, calc(100% - 32px)); margin: 40px auto; background: white; border: 1px solid #d5e0e8; border-radius: 8px; padding: 24px; box-shadow: 0 18px 45px rgba(23,37,52,.12); }
    h1 { margin: 0 0 8px; }
    p { color: #526575; }
    label { display: grid; gap: 6px; margin: 14px 0; font-weight: 650; }
    input { padding: 11px; border: 1px solid #c9d5df; border-radius: 6px; font: inherit; }
    button, a.download { display: inline-flex; align-items: center; justify-content: center; gap: 8px; border: 0; border-radius: 6px; padding: 11px 14px; background: #164e63; color: white; font: inherit; text-decoration: none; cursor: pointer; }
    .secondary { background: #e8f0f4; color: #153b49; }
    .alert { margin-top: 16px; border: 1px solid #e4b764; background: #fff7e8; color: #6b4300; padding: 12px; border-radius: 6px; }
    .downloads { display: grid; gap: 10px; margin-top: 18px; }
    small { color: #607381; }
  </style>
</head>
<body>
  <main>
    <h1>Secure Ops Scheduler</h1>
    <p>Download controlado para usuarios autorizados. Entre com sua conta individual para gerar um link temporario.</p>
    <label>E-mail<input id="email" type="email" autocomplete="username" /></label>
    <label>Senha<input id="password" type="password" autocomplete="current-password" /></label>
    <button id="login">Gerar link seguro</button>
    <div id="message" class="alert" hidden></div>
    <div id="downloads" class="downloads"></div>
    <small>O link gerado expira em 60 minutos. O instalador nao contem dados internos nem credenciais administrativas.</small>
  </main>
  <script type="module">
    import { createClient } from "https://esm.sh/@supabase/supabase-js@2.106.0";
    const supabase = createClient(${JSON.stringify(supabaseUrl)}, ${JSON.stringify(anonKey)});
    const message = document.getElementById("message");
    const downloads = document.getElementById("downloads");
    document.getElementById("login").addEventListener("click", async () => {
      message.hidden = true;
      downloads.innerHTML = "";
      const email = document.getElementById("email").value.trim();
      const password = document.getElementById("password").value;
      const signedIn = await supabase.auth.signInWithPassword({ email, password });
      if (signedIn.error) return show(signedIn.error.message);
      const token = signedIn.data.session?.access_token;
      const response = await fetch(location.href, { method: "POST", headers: { Authorization: "Bearer " + token } });
      const data = await response.json();
      if (!response.ok) return show(data.error || "Nao foi possivel gerar o link.");
      downloads.innerHTML =
        '<a class="download" href="' + data.files.portable_zip + '">Baixar Secure Ops Scheduler ' + data.version + '</a>' +
        '<small>Depois de baixar, extraia a pasta e abra o arquivo ABRIR AGENDA TECNICA SEGURA.exe.</small>';
      show("Link gerado para " + data.profile.name + ". Expira em " + data.expires_in_minutes + " minutos.");
    });
    function show(text) {
      message.textContent = text;
      message.hidden = false;
    }
  </script>
</body>
</html>`;
  return new Response(html, { headers: { ...corsHeaders, "Content-Type": "text/html; charset=utf-8" } });
}

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" }
  });
}
