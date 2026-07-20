export type Role = "admin" | "coordenacao" | "tecnico" | "leitura";
export type AppointmentStatus = "agendado" | "realizado" | "cancelado" | "remarcado";
export type AppointmentMode = "presencial" | "teams" | "telefone" | "outro";

export interface Profile {
  user_id: string;
  display_name: string;
  role: Role;
  active: boolean;
  technician_id: string | null;
  last_seen_at: string | null;
  mfa_required: boolean;
  must_change_password: boolean;
}

export interface Technician {
  id: string;
  name: string;
  sector: string | null;
  active: boolean;
  user_id: string | null;
}

export interface Appointment {
  id: string;
  date: string;
  start_time: string;
  end_time: string | null;
  technician_id: string;
  technician_name?: string;
  process_number: string;
  citizen_name: string;
  service_type: string;
  mode: AppointmentMode;
  status: AppointmentStatus;
  administrative_notes: string | null;
  created_by: string;
  updated_by: string | null;
  created_at: string;
  updated_at: string;
  deleted_at: string | null;
}

export interface AuditEntry {
  id: string;
  actor_user_id: string | null;
  action: string;
  table_name: string | null;
  record_id: string | null;
  old_values: Record<string, unknown> | null;
  new_values: Record<string, unknown> | null;
  created_at: string;
}

export interface ImportPreviewRow {
  rowNumber: number;
  process_number: string;
  date: string;
  start_time: string;
  citizen_name: string;
  technician_name: string;
  service_type: string;
  mode: AppointmentMode;
  status: AppointmentStatus;
  administrative_notes: string;
  raw?: string;
  excluded?: boolean;
  errors: string[];
}

export interface AppSettings {
  id: string;
  sector_name: string;
  report_title: string;
  sei_template: string;
  updated_at: string;
}
