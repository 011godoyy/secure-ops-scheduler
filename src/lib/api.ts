import { requireSupabase } from "./supabase";
import type { Appointment, AuditEntry, AppSettings, ImportPreviewRow, Profile, Technician } from "../types";

export interface ImportProgress {
  batch: number;
  totalBatches: number;
  sent: number;
  total: number;
  accepted: number;
  rejected: number;
}

interface ImportResult {
  accepted: number;
  rejected: number;
  total: number;
  batches: number;
  method: "funcao_banco" | "gravacao_direta";
  fallbackReason?: string;
}

export async function getCurrentProfile(): Promise<Profile | null> {
  const supabase = requireSupabase();
  const { data: authData, error: authError } = await supabase.auth.getUser();
  if (authError) throw authError;
  const userId = authData.user?.id;
  if (!userId) return null;
  const { data, error } = await supabase.from("profiles").select("*").eq("user_id", userId).maybeSingle();
  if (error) throw error;
  return data as Profile | null;
}

export async function signIn(email: string, password: string) {
  const supabase = requireSupabase();
  const { error } = await supabase.auth.signInWithPassword({ email, password });
  if (error) throw error;
  await recordAuthEvent("LOGIN");
}

export async function completePasswordChange(newPassword: string) {
  const supabase = requireSupabase();
  const { error } = await supabase.auth.updateUser({ password: newPassword });
  if (error) throw error;
  const completed = await supabase.rpc("complete_password_change");
  if (completed.error) throw completed.error;
}

export async function resetPassword(email: string) {
  const supabase = requireSupabase();
  const { error } = await supabase.auth.resetPasswordForEmail(email);
  if (error) throw error;
}

export async function signOut() {
  const supabase = requireSupabase();
  await recordAuthEvent("LOGOUT").catch(() => undefined);
  await supabase.auth.signOut();
}

export async function recordAuthEvent(action: "LOGIN" | "LOGOUT" | "SESSION_REFRESH" | "MFA_VERIFIED") {
  const supabase = requireSupabase();
  await supabase.rpc("record_auth_event", { event_action: action });
}

export async function listAppointments(filters: {
  query?: string;
  from?: string;
  to?: string;
  technicianId?: string;
  status?: string;
}): Promise<Appointment[]> {
  const supabase = requireSupabase();
  let query = supabase
    .from("appointments_secure")
    .select("*")
    .is("deleted_at", null)
    .order("date", { ascending: true })
    .order("start_time", { ascending: true });
  if (filters.from) query = query.gte("date", filters.from);
  if (filters.to) query = query.lte("date", filters.to);
  if (filters.technicianId && filters.technicianId !== "all") query = query.eq("technician_id", filters.technicianId);
  if (filters.status && filters.status !== "all") query = query.eq("status", filters.status);
  if (filters.query) {
    const safe = filters.query.replace(/[%_,]/g, " ");
    query = query.or(`process_number.ilike.%${safe}%,citizen_name.ilike.%${safe}%,technician_name.ilike.%${safe}%`);
  }
  const { data, error } = await query;
  if (error) throw error;
  return data as Appointment[];
}

export async function saveAppointment(payload: Partial<Appointment>) {
  const supabase = requireSupabase();
  const sanitized = {
    date: payload.date,
    start_time: payload.start_time,
    end_time: payload.end_time || null,
    technician_id: payload.technician_id,
    process_number: payload.process_number,
    citizen_name: payload.citizen_name,
    service_type: payload.service_type,
    mode: payload.mode,
    status: payload.status,
    administrative_notes: payload.administrative_notes || null
  };
  const { error } = payload.id
    ? await supabase.from("appointments").update(sanitized).eq("id", payload.id)
    : await supabase.from("appointments").insert(sanitized);
  if (error) throw error;
}

export async function cancelAppointment(id: string) {
  const supabase = requireSupabase();
  const { error } = await supabase.from("appointments").update({ status: "cancelado" }).eq("id", id);
  if (error) throw error;
}

export async function technicianUpdateAppointmentStatus(id: string, status: "realizado" | "remarcado", note: string) {
  const supabase = requireSupabase();
  const { error } = await supabase.rpc("technician_update_appointment_status", {
    appointment_id: id,
    new_status: status,
    note
  });
  if (error) throw error;
}

export async function listTechnicians(): Promise<Technician[]> {
  const supabase = requireSupabase();
  const { data, error } = await supabase.from("technicians").select("*").order("name");
  if (error) throw error;
  return data as Technician[];
}

export async function upsertTechnician(payload: Partial<Technician>) {
  const supabase = requireSupabase();
  const { error } = payload.id
    ? await supabase.from("technicians").update(payload).eq("id", payload.id)
    : await supabase.from("technicians").insert(payload);
  if (error) throw error;
}

export async function importAppointments(rows: ImportPreviewRow[], onProgress?: (progress: ImportProgress) => void): Promise<ImportResult> {
  const validRows = rows.filter((row) => !row.excluded && row.errors.length === 0);
  try {
    const result = await importAppointmentsByRpc(validRows, onProgress);
    if (result.accepted > 0 || result.total === 0) return result;
    return await importAppointmentsDirect(validRows, onProgress, "A funcao central do banco rejeitou todos os registros validos.");
  } catch (error) {
    return await importAppointmentsDirect(validRows, onProgress, friendlyError(error));
  }
}

async function importAppointmentsByRpc(validRows: ImportPreviewRow[], onProgress?: (progress: ImportProgress) => void): Promise<ImportResult> {
  const supabase = requireSupabase();
  const batchSize = 100;
  let accepted = 0;
  let rejected = 0;
  const totalBatches = Math.max(1, Math.ceil(validRows.length / batchSize));

  for (let index = 0; index < validRows.length; index += batchSize) {
    const batch = validRows.slice(index, index + batchSize);
    const { data, error } = await supabase.rpc("import_appointments", { payload: batch });
    if (error) throw error;
    accepted += Number(data?.accepted ?? 0);
    rejected += Number(data?.rejected ?? 0);
    onProgress?.({
      batch: Math.floor(index / batchSize) + 1,
      totalBatches,
      sent: Math.min(index + batch.length, validRows.length),
      total: validRows.length,
      accepted,
      rejected
    });
  }

  return { accepted, rejected, total: validRows.length, batches: totalBatches, method: "funcao_banco" };
}

async function importAppointmentsDirect(validRows: ImportPreviewRow[], onProgress?: (progress: ImportProgress) => void, fallbackReason?: string): Promise<ImportResult> {
  const supabase = requireSupabase();
  const batchSize = 100;
  const totalBatches = Math.max(1, Math.ceil(validRows.length / batchSize));
  const technicianMap = await ensureTechnicians(validRows.map((row) => row.technician_name));
  let accepted = 0;
  let rejected = 0;

  for (let index = 0; index < validRows.length; index += batchSize) {
    const batch = validRows.slice(index, index + batchSize);
    const payload = batch
      .map((row) => {
        const technicianId = technicianMap.get(row.technician_name.trim());
        if (!technicianId) return null;
        return {
          date: row.date,
          start_time: row.start_time,
          technician_id: technicianId,
          process_number: row.process_number,
          citizen_name: row.citizen_name,
          service_type: row.service_type || "Atendimento tecnico",
          mode: row.mode || "outro",
          status: row.status || "agendado",
          administrative_notes: row.administrative_notes || null
        };
      })
      .filter((row): row is NonNullable<typeof row> => row !== null);

    rejected += batch.length - payload.length;
    if (payload.length) {
      const { data, error } = await supabase
        .from("appointments")
        .upsert(payload, {
          onConflict: "process_number,date,start_time,technician_id",
          ignoreDuplicates: true
        })
        .select("id");
      if (error) throw new Error(friendlyError(error));
      const inserted = data?.length ?? 0;
      accepted += inserted;
      rejected += payload.length - inserted;
    }

    onProgress?.({
      batch: Math.floor(index / batchSize) + 1,
      totalBatches,
      sent: Math.min(index + batch.length, validRows.length),
      total: validRows.length,
      accepted,
      rejected
    });
  }

  await supabase
    .from("import_batches")
    .insert({
      row_count: validRows.length,
      accepted_count: accepted,
      rejected_count: rejected
    })
    .then(() => undefined, () => undefined);

  return { accepted, rejected, total: validRows.length, batches: totalBatches, method: "gravacao_direta", fallbackReason };
}

async function ensureTechnicians(names: string[]) {
  const supabase = requireSupabase();
  const uniqueNames = Array.from(new Set(names.map((name) => name.trim()).filter(Boolean)));
  const technicianMap = new Map<string, string>();

  for (const chunk of chunks(uniqueNames, 100)) {
    const { data, error } = await supabase.from("technicians").select("id,name").in("name", chunk);
    if (error) throw new Error(friendlyError(error));
    data?.forEach((row) => technicianMap.set(row.name, row.id));
  }

  const missing = uniqueNames.filter((name) => !technicianMap.has(name));
  if (missing.length) {
    for (const chunk of chunks(missing, 100)) {
      const { error } = await supabase.from("technicians").insert(chunk.map((name) => ({ name, active: true })));
      if (error && error.code !== "23505") throw new Error(friendlyError(error));
    }

    for (const chunk of chunks(uniqueNames, 100)) {
      const { data, error } = await supabase.from("technicians").select("id,name").in("name", chunk);
      if (error) throw new Error(friendlyError(error));
      data?.forEach((row) => technicianMap.set(row.name, row.id));
    }
  }

  return technicianMap;
}

function chunks<T>(items: T[], size: number) {
  const result: T[][] = [];
  for (let index = 0; index < items.length; index += size) result.push(items.slice(index, index + size));
  return result;
}

function friendlyError(error: unknown) {
  const raw = errorToMessage(error);
  const lower = raw.toLowerCase();
  if (lower.includes("acesso negado") || lower.includes("permission denied") || lower.includes("row-level security")) {
    return "Acesso negado pelo banco. Entre com perfil Administrador ou Coordenacao ativo para gravar importacoes.";
  }
  if (lower.includes("duplicate") || lower.includes("unique")) {
    return "Alguns registros ja existem na agenda e foram tratados como duplicados.";
  }
  return raw;
}

export function errorToMessage(error: unknown) {
  if (error instanceof Error && error.message && error.message !== "[object Object]") return error.message;
  if (typeof error === "string") return error;
  if (error && typeof error === "object") {
    const object = error as Record<string, unknown>;
    const parts = [
      object.message,
      object.error_description,
      object.details,
      object.hint,
      object.code ? `codigo ${object.code}` : ""
    ]
      .map((value) => String(value ?? "").trim())
      .filter(Boolean);
    if (parts.length) return parts.join(" | ");
    try {
      const serialized = JSON.stringify(object);
      if (serialized && serialized !== "{}") return serialized;
    } catch {
      // Ignore serialization failures and fall through to the generic message.
    }
  }
  return "Erro desconhecido ao comunicar com o banco.";
}

export async function listUsers(): Promise<Profile[]> {
  const supabase = requireSupabase();
  const { data, error } = await supabase.from("profiles").select("*").order("display_name");
  if (error) throw error;
  return data as Profile[];
}

export async function updateProfile(userId: string, patch: Partial<Profile>) {
  const supabase = requireSupabase();
  const { error } = await supabase.from("profiles").update(patch).eq("user_id", userId);
  if (error) throw error;
}

export async function getSettings(): Promise<AppSettings | null> {
  const supabase = requireSupabase();
  const { data, error } = await supabase.from("app_settings").select("*").eq("id", "default").maybeSingle();
  if (error) throw error;
  return data as AppSettings | null;
}

export async function updateSettings(patch: Partial<AppSettings>) {
  const supabase = requireSupabase();
  const { error } = await supabase.from("app_settings").update(patch).eq("id", "default");
  if (error) throw error;
}

export interface InviteUserResult {
  ok: boolean;
  email: string;
  created: boolean;
  temporary_password?: string;
  download_url?: string;
}

export async function inviteUser(email: string, displayName: string, role: string): Promise<InviteUserResult> {
  const supabase = requireSupabase();
  const { data, error } = await supabase.functions.invoke("invite-user", {
    body: { email, display_name: displayName, role }
  });
  if (error) throw error;
  return data as InviteUserResult;
}

export async function listAudit(): Promise<AuditEntry[]> {
  const supabase = requireSupabase();
  const { data, error } = await supabase.from("audit_log").select("*").order("created_at", { ascending: false }).limit(100);
  if (error) throw error;
  return data as AuditEntry[];
}

export async function appointmentHistory(appointmentId: string): Promise<AuditEntry[]> {
  const supabase = requireSupabase();
  const { data, error } = await supabase
    .from("audit_log")
    .select("*")
    .eq("table_name", "appointments")
    .eq("record_id", appointmentId)
    .order("created_at", { ascending: false });
  if (error) throw error;
  return data as AuditEntry[];
}
