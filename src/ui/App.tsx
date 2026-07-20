import { useEffect, useMemo, useState } from "react";
import type { FormEvent, ReactNode } from "react";
import {
  Activity,
  CalendarDays,
  CheckCircle2,
  ClipboardList,
  Download,
  Edit3,
  FileText,
  FileSpreadsheet,
  History,
  LayoutDashboard,
  Lock,
  LogOut,
  Plus,
  Printer,
  RefreshCw,
  Save,
  Search,
  Settings,
  Shield,
  UserCog,
  Users,
  X
} from "lucide-react";
import {
  appointmentHistory,
  cancelAppointment,
  completePasswordChange,
  getCurrentProfile,
  getSettings,
  errorToMessage,
  importAppointments,
  inviteUser,
  listAppointments,
  listAudit,
  listTechnicians,
  listUsers,
  recordAuthEvent,
  resetPassword,
  saveAppointment,
  signIn,
  signOut,
  technicianUpdateAppointmentStatus,
  updateProfile,
  updateSettings,
  upsertTechnician
} from "../lib/api";
import type { ImportProgress } from "../lib/api";
import type { InviteUserResult } from "../lib/api";
import { supabase } from "../lib/supabase";
import { can, roleLabels } from "../lib/permissions";
import { exportAppointments } from "../lib/exporter";
import { parseAgendaText, parseSpreadsheetWorkbook, validateImportRows } from "../lib/importer";
import type { ParsedImportSheet } from "../lib/importer";
import { formatDate, formatDateTime } from "../lib/format";
import type {
  Appointment,
  AppointmentMode,
  AppointmentStatus,
  AppSettings,
  AuditEntry,
  ImportPreviewRow,
  Profile,
  Role,
  Technician
} from "../types";

type Screen = "dashboard" | "agenda" | "technicians" | "import" | "print" | "reports" | "history" | "admin" | "settings" | "security";
type ViewMode = "dia" | "semana" | "lista";

const defaultSettings: AppSettings = {
  id: "default",
  sector_name: "Setor Tecnico",
  report_title: "Agenda Tecnica",
  sei_template:
    "No periodo de {dataInicial} a {dataFinal}, foram registrados {total} atendimentos tecnicos, sendo {realizados} realizados, {cancelados} cancelados e {remarcados} remarcados.",
  updated_at: new Date().toISOString()
};

export function App() {
  const [sessionReady, setSessionReady] = useState(false);
  const [profile, setProfile] = useState<Profile | null>(null);
  const [screen, setScreen] = useState<Screen>("dashboard");
  const [printDate, setPrintDate] = useState(new Date().toISOString().slice(0, 10));
  const [message, setMessage] = useState("");

  useEffect(() => {
    if (!supabase) {
      setMessage("Aplicativo sem configuracao do Supabase. Reinstale a versao de homologacao assinada.");
      setSessionReady(true);
      return;
    }
    let cancelled = false;

    async function loadProfile() {
      try {
        const current = await getCurrentProfile();
        if (cancelled) return;
        if (!current?.active) {
          setProfile(null);
          setMessage("Conta inativa ou ainda nao autorizada pela administracao.");
        } else {
          setProfile(current);
          setMessage("");
        }
      } catch (error) {
        if (!cancelled) setMessage(error instanceof Error ? error.message : "Erro ao validar acesso.");
      } finally {
        if (!cancelled) setSessionReady(true);
      }
    }

    supabase.auth.getSession().then(({ data }) => {
      if (!data.session) setSessionReady(true);
      else void loadProfile();
    });
    const { data } = supabase.auth.onAuthStateChange((_event, session) => {
      if (!session) {
        setProfile(null);
        setSessionReady(true);
      } else {
        void loadProfile();
      }
    });
    return () => {
      cancelled = true;
      data.subscription.unsubscribe();
    };
  }, []);

  if (!sessionReady) return <ShellNotice icon={<Activity />} title="Validando sessao" text="Aguarde alguns instantes." />;
  if (!profile) return <Login message={message} setMessage={setMessage} />;
  if (profile.must_change_password) return <PasswordChangeRequired onDone={async () => setProfile(await getCurrentProfile())} />;

  return (
    <MainLayout profile={profile} screen={screen} setScreen={setScreen} onSignOut={signOut}>
      <Screens screen={screen} profile={profile} setScreen={setScreen} printDate={printDate} setPrintDate={setPrintDate} />
    </MainLayout>
  );
}

function PasswordChangeRequired({ onDone }: { onDone: () => Promise<void> }) {
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);

  async function submit(event: FormEvent) {
    event.preventDefault();
    setMessage("");
    if (password.length < 10) {
      setMessage("A nova senha precisa ter pelo menos 10 caracteres.");
      return;
    }
    if (!/[a-z]/.test(password) || !/[A-Z]/.test(password) || !/\d/.test(password) || !/[^A-Za-z0-9]/.test(password)) {
      setMessage("Use letra maiuscula, minuscula, numero e simbolo.");
      return;
    }
    if (password !== confirm) {
      setMessage("As senhas nao conferem.");
      return;
    }
    setBusy(true);
    try {
      await completePasswordChange(password);
      await onDone();
    } catch (error) {
      setMessage(errorToMessage(error));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="login-page">
      <form className="login-card" onSubmit={submit}>
        <div className="brand-mark"><Lock size={28} /></div>
        <h1>Trocar senha</h1>
        <p>Este e o primeiro acesso com senha temporaria. Crie uma senha propria para continuar.</p>
        <label>Nova senha<input value={password} onChange={(event) => setPassword(event.target.value)} type="password" autoComplete="new-password" required /></label>
        <label>Confirmar senha<input value={confirm} onChange={(event) => setConfirm(event.target.value)} type="password" autoComplete="new-password" required /></label>
        {message && <div className="alert">{message}</div>}
        <button disabled={busy}>{busy ? "Salvando..." : "Salvar nova senha"}</button>
      </form>
    </div>
  );
}

function Login({ message, setMessage }: { message: string; setMessage: (value: string) => void }) {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);

  async function submit(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setMessage("");
    try {
      await signIn(email, password);
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Nao foi possivel entrar.");
    } finally {
      setBusy(false);
    }
  }

  async function recover() {
    if (!email) {
      setMessage("Informe seu e-mail institucional para recuperar a senha.");
      return;
    }
    try {
      await resetPassword(email);
      setMessage("Se o e-mail estiver autorizado, as instrucoes de recuperacao serao enviadas.");
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Nao foi possivel iniciar a recuperacao.");
    }
  }

  return (
    <div className="login-page">
      <form className="login-card" onSubmit={submit}>
        <div className="brand-mark"><Shield size={28} /></div>
        <h1>Agenda Tecnica</h1>
        <p>Sistema interno com acesso individual autorizado.</p>
        <label>E-mail institucional<input value={email} onChange={(event) => setEmail(event.target.value)} type="email" autoComplete="username" required /></label>
        <label>Senha<input value={password} onChange={(event) => setPassword(event.target.value)} type="password" autoComplete="current-password" required /></label>
        {message && <div className="alert">{message}</div>}
        <button disabled={busy}>{busy ? "Entrando..." : "Entrar"}</button>
        <button type="button" className="link-button" onClick={recover}>Recuperar senha</button>
        <small><Lock size={14} /> Nao ha cadastro publico. Acesso concedido somente por administrador.</small>
      </form>
    </div>
  );
}

function MainLayout({ profile, screen, setScreen, onSignOut, children }: {
  profile: Profile;
  screen: Screen;
  setScreen: (screen: Screen) => void;
  onSignOut: () => void;
  children: ReactNode;
}) {
  const items: Array<[Screen, string, ReactNode, boolean]> = [
    ["dashboard", "Dashboard", <LayoutDashboard size={18} />, true],
    ["agenda", "Agenda", <CalendarDays size={18} />, true],
    ["technicians", "Tecnicos", <Users size={18} />, true],
    ["import", "Importar", <FileSpreadsheet size={18} />, can(profile, "imports:create")],
    ["print", "Impressao", <Printer size={18} />, can(profile, "reports:read") || can(profile, "reports:read_limited")],
    ["reports", "Relatorios", <ClipboardList size={18} />, can(profile, "reports:read") || can(profile, "reports:read_limited")],
    ["history", "Historico", <History size={18} />, can(profile, "audit:read_summary")],
    ["admin", "Acessos", <UserCog size={18} />, profile.role === "admin"],
    ["settings", "Configuracoes", <Settings size={18} />, profile.role === "admin"],
    ["security", "Seguranca", <Shield size={18} />, true]
  ];

  return (
    <div className="app-shell">
      <aside className="sidebar">
        <div className="sidebar-title"><Shield size={24} /><span>Agenda Tecnica</span></div>
        <nav>{items.filter((item) => item[3]).map(([id, label, icon]) => <button key={id} className={screen === id ? "active" : ""} onClick={() => setScreen(id)}>{icon}{label}</button>)}</nav>
        <div className="profile-box">
          <strong>{profile.display_name}</strong>
          <span>{roleLabels[profile.role]}</span>
          <button onClick={onSignOut}><LogOut size={16} /> Sair</button>
        </div>
      </aside>
      <main>{children}</main>
    </div>
  );
}

function Screens({ screen, profile, setScreen, printDate, setPrintDate }: {
  screen: Screen;
  profile: Profile;
  setScreen: (screen: Screen) => void;
  printDate: string;
  setPrintDate: (date: string) => void;
}) {
  if (screen === "dashboard") return <Dashboard />;
  if (screen === "agenda") return <Agenda profile={profile} />;
  if (screen === "technicians") return <Technicians profile={profile} />;
  if (screen === "import") return <ImportAgenda profile={profile} onImported={(date) => { setPrintDate(date); setScreen("print"); }} />;
  if (screen === "print") return <PrintAgenda selectedDate={printDate} setSelectedDate={setPrintDate} />;
  if (screen === "reports") return <Reports />;
  if (screen === "history") return <HistoryView />;
  if (screen === "settings") return <SettingsView />;
  if (screen === "security") return <SecurityView profile={profile} />;
  return <Admin />;
}

function useAppointments() {
  const [filters, setFilters] = useState({ query: "", from: "", to: "", technicianId: "all", status: "all" });
  const [rows, setRows] = useState<Appointment[]>([]);
  const [error, setError] = useState("");

  async function reload() {
    try {
      setRows(await listAppointments(filters));
      setError("");
    } catch (error) {
      setError(error instanceof Error ? error.message : "Erro ao carregar agenda.");
    }
  }

  useEffect(() => { void reload(); }, [filters.query, filters.from, filters.to, filters.technicianId, filters.status]);
  return { rows, setRows, filters, setFilters, reload, error };
}

function useTechnicians() {
  const [rows, setRows] = useState<Technician[]>([]);
  async function reload() {
    setRows(await listTechnicians());
  }
  useEffect(() => { void reload(); }, []);
  return { rows, reload };
}

function Dashboard() {
  const { rows } = useAppointments();
  const byTech = useMemo(() => rows.reduce<Record<string, number>>((acc, row) => {
    const key = row.technician_name ?? row.technician_id;
    acc[key] = (acc[key] ?? 0) + 1;
    return acc;
  }, {}), [rows]);
  const byDate = useMemo(() => rows.reduce<Record<string, number>>((acc, row) => {
    acc[row.date] = (acc[row.date] ?? 0) + 1;
    return acc;
  }, {}), [rows]);

  return (
    <section className="page">
      <Header title="Dashboard" subtitle="Visao geral dos atendimentos e indicadores da coordenacao." />
      <div className="metric-grid">
        <Metric label="Total" value={rows.length} />
        <Metric label="Agendados" value={rows.filter((row) => row.status === "agendado").length} />
        <Metric label="Realizados" value={rows.filter((row) => row.status === "realizado").length} />
        <Metric label="Cancelados/remarcados" value={rows.filter((row) => ["cancelado", "remarcado"].includes(row.status)).length} />
      </div>
      <div className="two-column">
        <PanelList title="Atendimentos por tecnico" rows={Object.entries(byTech)} />
        <PanelList title="Atendimentos por data" rows={Object.entries(byDate).map(([date, count]) => [formatDate(date), count])} />
      </div>
    </section>
  );
}

function Agenda({ profile }: { profile: Profile }) {
  const { rows, filters, setFilters, reload, error } = useAppointments();
  const { rows: technicians } = useTechnicians();
  const [viewMode, setViewMode] = useState<ViewMode>("lista");
  const [editing, setEditing] = useState<Appointment | "new" | null>(null);
  const [historyFor, setHistoryFor] = useState<Appointment | null>(null);

  useEffect(() => {
    const client = supabase;
    if (!client) return;
    const channel = client
      .channel("agenda")
      .on("postgres_changes", { event: "*", schema: "public", table: "appointments" }, () => { void reload(); })
      .subscribe();
    return () => { void client.removeChannel(channel); };
  }, [reload]);

  const visibleRows = useMemo(() => {
    if (viewMode === "lista" || !filters.from) return rows;
    const start = new Date(`${filters.from}T00:00:00`);
    const end = new Date(start);
    end.setDate(start.getDate() + (viewMode === "semana" ? 6 : 0));
    return rows.filter((row) => {
      const date = new Date(`${row.date}T00:00:00`);
      return date >= start && date <= end;
    });
  }, [rows, filters.from, viewMode]);

  async function onSave(payload: Partial<Appointment>) {
    await saveAppointment(payload);
    await reload();
    setEditing(null);
  }

  async function onCancel(id: string) {
    if (!confirm("Cancelar este atendimento?")) return;
    await cancelAppointment(id);
    await reload();
  }

  async function onTechnicianStatus(id: string, status: "realizado" | "remarcado") {
    const note = prompt("Observacao para registrar no historico:") ?? "";
    await technicianUpdateAppointmentStatus(id, status, note);
    await reload();
  }

  const canCreate = can(profile, "appointments:create");
  const canEdit = can(profile, "appointments:update") || can(profile, "appointments:update_limited");

  return (
    <section className="page">
      <Header
        title="Agenda Tecnica"
        subtitle="Busca, filtros, edicao, historico e atualizacao centralizada dos atendimentos."
        action={<div className="toolbar">{canCreate && <button onClick={() => setEditing("new")}><Plus size={16} /> Novo</button>}<button className="secondary" onClick={() => exportAppointments(visibleRows)}><Download size={16} /> Exportar</button></div>}
      />
      <div className="segmented">
        {(["dia", "semana", "lista"] as ViewMode[]).map((mode) => <button key={mode} className={viewMode === mode ? "active" : ""} onClick={() => setViewMode(mode)}>{mode}</button>)}
      </div>
      <div className="filters">
        <label><Search size={16} /> Pesquisa<input placeholder="Processo, municipe ou tecnico" value={filters.query} onChange={(event) => setFilters({ ...filters, query: event.target.value })} /></label>
        <label>De<input type="date" value={filters.from} onChange={(event) => setFilters({ ...filters, from: event.target.value })} /></label>
        <label>Ate<input type="date" value={filters.to} onChange={(event) => setFilters({ ...filters, to: event.target.value })} /></label>
        <label>Tecnico<select value={filters.technicianId} onChange={(event) => setFilters({ ...filters, technicianId: event.target.value })}><option value="all">Todos</option>{technicians.map((tech) => <option key={tech.id} value={tech.id}>{tech.name}</option>)}</select></label>
        <label>Status<select value={filters.status} onChange={(event) => setFilters({ ...filters, status: event.target.value })}><option value="all">Todos</option><option value="agendado">Agendado</option><option value="realizado">Realizado</option><option value="cancelado">Cancelado</option><option value="remarcado">Remarcado</option></select></label>
      </div>
      {error && <div className="alert">{error}</div>}
      <DataTable rows={visibleRows} canEdit={canEdit} profile={profile} onEdit={setEditing} onCancel={onCancel} onHistory={setHistoryFor} onTechnicianStatus={onTechnicianStatus} />
      {editing && <AppointmentModal appointment={editing === "new" ? null : editing} technicians={technicians} onClose={() => setEditing(null)} onSave={onSave} />}
      {historyFor && <AppointmentHistoryModal appointment={historyFor} onClose={() => setHistoryFor(null)} />}
    </section>
  );
}

function DataTable({ rows, canEdit, profile, onEdit, onCancel, onHistory, onTechnicianStatus }: {
  rows: Appointment[];
  canEdit: boolean;
  profile: Profile | null;
  onEdit?: (row: Appointment) => void;
  onCancel?: (id: string) => Promise<void>;
  onHistory?: (row: Appointment) => void;
  onTechnicianStatus?: (id: string, status: "realizado" | "remarcado") => Promise<void>;
}) {
  return (
    <div className="table-wrap">
      <table>
        <thead><tr><th>Data</th><th>Horario</th><th>Processo</th><th>Municipe</th><th>Tecnico</th><th>Tipo</th><th>Status</th><th>Observacao</th><th>Acoes</th></tr></thead>
        <tbody>
          {rows.map((row) => (
            <tr key={row.id}>
              <td>{formatDate(row.date)}</td>
              <td>{row.start_time}</td>
              <td className="mono">{row.process_number}</td>
              <td>{row.citizen_name}</td>
              <td>{row.technician_name}</td>
              <td>{row.service_type}<br /><small>{row.mode}</small></td>
              <td><span className={`badge ${row.status}`}>{row.status}</span></td>
              <td>{row.administrative_notes}</td>
              <td>
                <div className="row-actions">
                  {canEdit && onEdit && <button className="icon-button" title="Editar" onClick={() => onEdit(row)}><Edit3 size={15} /></button>}
                  {canEdit && onCancel && row.status !== "cancelado" && <button className="ghost" onClick={() => { void onCancel(row.id); }}>Cancelar</button>}
                  {profile?.role === "tecnico" && onTechnicianStatus && row.status === "agendado" && <button className="ghost" onClick={() => { void onTechnicianStatus(row.id, "realizado"); }}>Realizado</button>}
                  {profile?.role === "tecnico" && onTechnicianStatus && row.status === "agendado" && <button className="ghost" onClick={() => { void onTechnicianStatus(row.id, "remarcado"); }}>Remarcar</button>}
                  {onHistory && <button className="icon-button" title="Historico" onClick={() => onHistory(row)}><History size={15} /></button>}
                </div>
              </td>
            </tr>
          ))}
          {!rows.length && <tr><td colSpan={9}>Nenhum registro encontrado.</td></tr>}
        </tbody>
      </table>
    </div>
  );
}

function AppointmentModal({ appointment, technicians, onClose, onSave }: {
  appointment: Appointment | null;
  technicians: Technician[];
  onClose: () => void;
  onSave: (payload: Partial<Appointment>) => Promise<void>;
}) {
  const [form, setForm] = useState<Partial<Appointment>>(() => appointment ?? {
    date: new Date().toISOString().slice(0, 10),
    start_time: "09:00",
    technician_id: technicians[0]?.id ?? "",
    process_number: "",
    citizen_name: "",
    service_type: "Atendimento tecnico",
    mode: "presencial",
    status: "agendado",
    administrative_notes: ""
  });
  const [busy, setBusy] = useState(false);

  async function submit(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    try {
      await onSave(form);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="modal-backdrop">
      <form className="modal" onSubmit={submit}>
        <div className="modal-header"><h2>{appointment ? "Editar atendimento" : "Novo atendimento"}</h2><button type="button" className="icon-button" onClick={onClose}><X size={18} /></button></div>
        <div className="form-grid">
          <label>Data<input type="date" required value={form.date ?? ""} onChange={(event) => setForm({ ...form, date: event.target.value })} /></label>
          <label>Horario<input type="time" required value={form.start_time ?? ""} onChange={(event) => setForm({ ...form, start_time: event.target.value })} /></label>
          <label>Tecnico<select required value={form.technician_id ?? ""} onChange={(event) => setForm({ ...form, technician_id: event.target.value })}>{technicians.map((tech) => <option key={tech.id} value={tech.id}>{tech.name}</option>)}</select></label>
          <label>Processo<input required maxLength={80} value={form.process_number ?? ""} onChange={(event) => setForm({ ...form, process_number: event.target.value })} /></label>
          <label className="span-2">Municipe/interessado<input required maxLength={180} value={form.citizen_name ?? ""} onChange={(event) => setForm({ ...form, citizen_name: event.target.value })} /></label>
          <label>Tipo<input required value={form.service_type ?? ""} onChange={(event) => setForm({ ...form, service_type: event.target.value })} /></label>
          <label>Modalidade<select value={form.mode ?? "presencial"} onChange={(event) => setForm({ ...form, mode: event.target.value as AppointmentMode })}><option value="presencial">Presencial</option><option value="teams">Teams</option><option value="telefone">Telefone</option><option value="outro">Outro</option></select></label>
          <label>Status<select value={form.status ?? "agendado"} onChange={(event) => setForm({ ...form, status: event.target.value as AppointmentStatus })}><option value="agendado">Agendado</option><option value="realizado">Realizado</option><option value="cancelado">Cancelado</option><option value="remarcado">Remarcado</option></select></label>
          <label className="span-2">Observacao<textarea maxLength={2000} value={form.administrative_notes ?? ""} onChange={(event) => setForm({ ...form, administrative_notes: event.target.value })} /></label>
        </div>
        <div className="modal-actions"><button type="button" className="secondary" onClick={onClose}>Fechar</button><button disabled={busy}><Save size={16} /> Salvar</button></div>
      </form>
    </div>
  );
}

function AppointmentHistoryModal({ appointment, onClose }: { appointment: Appointment; onClose: () => void }) {
  const [rows, setRows] = useState<AuditEntry[]>([]);
  useEffect(() => {
    appointmentHistory(appointment.id).then(setRows).catch(() => setRows([]));
  }, [appointment.id]);
  return (
    <div className="modal-backdrop">
      <div className="modal wide">
        <div className="modal-header"><h2>Historico do atendimento</h2><button className="icon-button" onClick={onClose}><X size={18} /></button></div>
        <div className="table-wrap"><table><thead><tr><th>Data</th><th>Acao</th><th>Usuario</th><th>Valor anterior</th><th>Valor novo</th></tr></thead><tbody>{rows.map((row) => <tr key={row.id}><td>{formatDateTime(row.created_at)}</td><td>{row.action}</td><td>{row.actor_user_id}</td><td><pre>{JSON.stringify(row.old_values, null, 2)}</pre></td><td><pre>{JSON.stringify(row.new_values, null, 2)}</pre></td></tr>)}</tbody></table></div>
      </div>
    </div>
  );
}

function Technicians({ profile }: { profile: Profile }) {
  const { rows, reload } = useTechnicians();
  const [form, setForm] = useState({ name: "", sector: "" });
  const canManage = profile.role === "admin" || profile.role === "coordenacao";

  async function add() {
    if (!form.name.trim()) return;
    await upsertTechnician({ name: form.name.trim(), sector: form.sector.trim() || null, active: true });
    setForm({ name: "", sector: "" });
    await reload();
  }

  async function toggle(row: Technician) {
    await upsertTechnician({ ...row, active: !row.active });
    await reload();
  }

  return (
    <section className="page">
      <Header title="Cadastro de Tecnicos" subtitle="Tecnicos ativos podem ter agenda vinculada e usuario associado." />
      {canManage && <div className="inline-form"><input value={form.name} onChange={(event) => setForm({ ...form, name: event.target.value })} placeholder="Nome do tecnico" /><input value={form.sector} onChange={(event) => setForm({ ...form, sector: event.target.value })} placeholder="Setor ou divisao" /><button onClick={() => { void add(); }}>Adicionar</button></div>}
      <div className="table-wrap"><table><thead><tr><th>Nome</th><th>Setor</th><th>Situacao</th><th>Usuario vinculado</th><th></th></tr></thead><tbody>{rows.map((row) => <tr key={row.id}><td>{row.name}</td><td>{row.sector ?? "-"}</td><td>{row.active ? "Ativo" : "Inativo"}</td><td>{row.user_id ?? "Nao vinculado"}</td><td>{canManage && <button className="ghost" onClick={() => { void toggle(row); }}>{row.active ? "Inativar" : "Ativar"}</button>}</td></tr>)}</tbody></table></div>
    </section>
  );
}

function ImportAgenda({ profile, onImported }: { profile: Profile; onImported: (date: string) => void }) {
  const [rows, setRows] = useState<ImportPreviewRow[]>([]);
  const [busy, setBusy] = useState(false);
  const [reading, setReading] = useState(false);
  const [message, setMessage] = useState("");
  const [progress, setProgress] = useState<ImportProgress | null>(null);
  const [mode, setMode] = useState<"arquivo" | "texto">("arquivo");
  const [sheetChoices, setSheetChoices] = useState<ParsedImportSheet[]>([]);
  const [selectedSheetName, setSelectedSheetName] = useState("");
  const [text, setText] = useState("");
  const [textDate, setTextDate] = useState("");
  const valid = rows.filter((row) => !row.excluded && row.errors.length === 0);
  const activeRows = rows.filter((row) => !row.excluded);
  const invalidRows = activeRows.filter((row) => row.errors.length > 0);
  const visibleRows = rows.slice(0, 500);

  async function fileChanged(file: File | null) {
    if (!file) return;
    setRows([]);
    setSheetChoices([]);
    setSelectedSheetName("");
    setMessage("");
    setProgress(null);
    if (file.size > 25_000_000) {
      setMessage("Arquivo acima de 25 MB. Divida a agenda em arquivos menores para reduzir risco de erro.");
      return;
    }
    setReading(true);
    setMessage(`Lendo ${file.name}. Aguarde...`);
    try {
      const sheets = await parseSpreadsheetWorkbook(file);
      const preferred = sheets[0];
      setSheetChoices(sheets);
      setSelectedSheetName(preferred.name);
      setRows(preferred.rows);
      setMessage(
        sheets.length > 1
          ? `Arquivo lido. Escolhi a aba "${preferred.name}" (${preferred.validCount} linhas validas). Se precisar, troque a aba antes de gravar.`
          : `Arquivo lido. ${preferred.validCount} linhas validas encontradas. Confira a previa antes de gravar.`
      );
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Erro ao ler arquivo.");
    } finally {
      setReading(false);
    }
  }

  function selectSheet(name: string) {
    const sheet = sheetChoices.find((item) => item.name === name);
    if (!sheet) return;
    setSelectedSheetName(name);
    setRows(sheet.rows);
    setProgress(null);
    setMessage(`Aba "${sheet.name}" selecionada. ${sheet.validCount} linhas validas e ${sheet.errorCount} com erro.`);
  }

  function readText() {
    setRows([]);
    setSheetChoices([]);
    setSelectedSheetName("");
    setMessage("");
    setProgress(null);
    if (!text.trim()) {
      setRows([]);
      setMessage("Cole o texto da agenda antes de ler.");
      return;
    }
    if (text.length > 1_000_000) {
      setMessage("Texto acima de 1 MB. Divida em blocos menores para revisar com seguranca.");
      return;
    }
    const parsed = parseAgendaText(text, textDate);
    setRows(parsed);
    setMessage(parsed.length ? "Texto lido. Confira e corrija a previa antes de gravar." : "Nenhum atendimento foi identificado no texto.");
  }

  function patchRow(index: number, patch: Partial<ImportPreviewRow>) {
    setRows((current) => validateImportRows(current.map((row, rowIndex) => (rowIndex === index ? { ...row, ...patch } : row))));
  }

  function toggleRow(index: number) {
    setRows((current) => validateImportRows(current.map((row, rowIndex) => (rowIndex === index ? { ...row, excluded: !row.excluded } : row))));
  }

  function clearImport() {
    setRows([]);
    setSheetChoices([]);
    setSelectedSheetName("");
    setProgress(null);
    setMessage("");
  }

  async function confirmImport() {
    if (!valid.length) {
      setMessage("Nao ha linhas validas para importar.");
      return;
    }
    setBusy(true);
    setMessage("Preparando gravacao no banco...");
    setProgress({ batch: 0, totalBatches: Math.ceil(valid.length / 100), sent: 0, total: valid.length, accepted: 0, rejected: 0 });
    try {
      const accessBlock = checkImportAccessBlock(profile);
      if (accessBlock) {
        setProgress(null);
        setMessage(accessBlock);
        return;
      }
      const importedDate = valid.map((row) => row.date).sort()[0];
      const result = await importAppointments(valid, setProgress);
      const methodNote = result.method === "gravacao_direta" ? " Usei gravacao direta segura porque a funcao central do banco falhou/rejeitou a importacao." : "";
      const duplicateNote = result.accepted === 0 && result.rejected > 0 ? " Se a impressao abrir vazia, estes registros podem ja existir ou seu perfil pode nao ter permissao para gravar." : "";
      setMessage(`Importacao concluida. Gravados: ${result.accepted}. Ignorados/rejeitados: ${result.rejected}.${methodNote}${duplicateNote}`);
      setRows([]);
      setSheetChoices([]);
      setSelectedSheetName("");
      if (importedDate) {
        onImported(importedDate);
      }
    } catch (error) {
      setProgress(null);
      setMessage(errorToMessage(error));
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="page">
      <Header title="Importar Agenda" subtitle="Previa obrigatoria, validacao linha a linha e gravacao auditada." />
      <div className="segmented">
        <button className={mode === "arquivo" ? "active" : ""} onClick={() => setMode("arquivo")}><FileSpreadsheet size={16} /> Arquivo</button>
        <button className={mode === "texto" ? "active" : ""} onClick={() => setMode("texto")}><FileText size={16} /> Texto</button>
      </div>
      {mode === "arquivo" ? (
        <div className="panel">
          <input type="file" accept=".csv,.txt,.xlsx" disabled={reading || busy} onChange={(event) => { void fileChanged(event.target.files?.[0] ?? null); event.currentTarget.value = ""; }} />
          <p>Campos reconhecidos: Nro. Processo, Requerente, Tecnico e Agendado para. O app ignora CPF, e-mails, protocolo e RF tecnico na montagem da agenda.</p>
        </div>
      ) : (
        <div className="panel form-grid">
          <label>Data para textos sem data<input type="date" value={textDate} onChange={(event) => setTextDate(event.target.value)} /></label>
          <div className="helper-box">
            <strong>Leitura inteligente</strong>
            <span>Cole direto da planilha ou use linhas por tecnico. O app procura processo, requerente/municipe, tecnico e data/horario mesmo com colunas extras.</span>
          </div>
          <label className="span-2">Texto da agenda<textarea className="large-textarea" value={text} onChange={(event) => setText(event.target.value)} placeholder={"Exemplo:\nTecnico: Ana Silva\n08:30 - Processo 123/2026 - Maria Souza - presencial\n09h15 - Proc. 456/2026 - Joao Pereira - Teams - obs: levar documentos"} /></label>
          <div className="span-2 toolbar"><button type="button" disabled={busy || reading} onClick={readText}><Search size={16} /> Ler texto e gerar previa</button><button type="button" className="secondary" onClick={() => { setText(""); clearImport(); }}>Limpar</button></div>
        </div>
      )}
      {message && <div className="alert">{message}</div>}
      {reading && <div className="panel progress-box"><strong>Lendo arquivo</strong><progress /><span>O arquivo pode levar alguns segundos, principalmente quando o Excel tem mais de uma aba.</span></div>}
      {sheetChoices.length > 1 && (
        <div className="panel sheet-picker">
          <strong>Abas encontradas no Excel</strong>
          <div className="toolbar">
            {sheetChoices.map((sheet) => (
              <button
                key={sheet.name}
                type="button"
                className={selectedSheetName === sheet.name ? "" : "secondary"}
                onClick={() => selectSheet(sheet.name)}
              >
                {sheet.name} ({sheet.validCount} validas)
              </button>
            ))}
          </div>
        </div>
      )}
      {progress && <div className="panel progress-box"><strong>Gravando lote {progress.batch} de {progress.totalBatches}</strong><progress value={progress.sent} max={progress.total} /><span>{progress.sent}/{progress.total} enviados | {progress.accepted} gravados | {progress.rejected} ignorados</span></div>}
      <div className="metric-grid"><Metric label="Linhas validas" value={valid.length} /><Metric label="Linhas com erro" value={invalidRows.length} /><Metric label="Excluidas" value={rows.filter((row) => row.excluded).length} /><Metric label="Total lido" value={rows.length} /></div>
      <div className="toolbar">
        <button disabled={!valid.length || busy || reading} onClick={() => { void confirmImport(); }}><CheckCircle2 size={16} /> Gravar e abrir impressao</button>
        <button className="secondary" disabled={!rows.length || busy || reading} onClick={clearImport}>Cancelar importacao</button>
      </div>
      {rows.length > 500 && <div className="warning">Mostrando as primeiras 500 linhas para manter a tela rapida. Todas as linhas validas serao importadas em lotes.</div>}
      <div className="table-wrap import-preview"><table><thead><tr><th>Linha</th><th>Data</th><th>Horario</th><th>Processo</th><th>Municipe</th><th>Tecnico</th><th>Status</th><th>Modalidade</th><th>Observacao</th><th>Erros / texto original</th><th></th></tr></thead><tbody>{visibleRows.map((row, index) => <tr key={`${row.rowNumber}-${index}`} className={row.excluded ? "excluded-row" : row.errors.length ? "invalid-row" : ""}><td>{row.rowNumber}</td><td><input type="date" value={row.date} onChange={(event) => patchRow(index, { date: event.target.value })} /></td><td><input type="time" value={row.start_time} onChange={(event) => patchRow(index, { start_time: event.target.value })} /></td><td><input value={row.process_number} onChange={(event) => patchRow(index, { process_number: event.target.value })} /></td><td><input value={row.citizen_name} onChange={(event) => patchRow(index, { citizen_name: event.target.value })} /></td><td><input value={row.technician_name} onChange={(event) => patchRow(index, { technician_name: event.target.value })} /></td><td><select value={row.status} onChange={(event) => patchRow(index, { status: event.target.value as AppointmentStatus })}><option value="agendado">Agendado</option><option value="realizado">Realizado</option><option value="cancelado">Cancelado</option><option value="remarcado">Remarcado</option></select></td><td><select value={row.mode} onChange={(event) => patchRow(index, { mode: event.target.value as AppointmentMode })}><option value="presencial">Presencial</option><option value="teams">Teams</option><option value="telefone">Telefone</option><option value="outro">Outro</option></select></td><td><input value={row.administrative_notes} onChange={(event) => patchRow(index, { administrative_notes: event.target.value })} /></td><td><small>{row.errors.join("; ") || "OK"}</small>{row.raw && <pre>{row.raw}</pre>}</td><td><button className="ghost" onClick={() => toggleRow(index)}>{row.excluded ? "Restaurar" : "Excluir"}</button></td></tr>)}</tbody></table></div>
    </section>
  );
}

function checkImportAccessBlock(profile: Profile) {
  if (can(profile, "imports:create")) return "";
  return "Seu perfil nao tem permissao para gravar importacoes. Peca ao administrador para liberar seu acesso como Coordenacao, se essa funcao fizer parte da sua rotina.";
}

function PrintAgenda({ selectedDate, setSelectedDate }: { selectedDate: string; setSelectedDate: (date: string) => void }) {
  const [settings, setSettings] = useState(defaultSettings);
  const [rows, setRows] = useState<Appointment[]>([]);
  const [message, setMessage] = useState("");
  const [fromDate, setFromDate] = useState(selectedDate);
  const [toDate, setToDate] = useState(selectedDate);
  const period = useMemo(() => normalizeDateRange(fromDate, toDate), [fromDate, toDate]);

  async function reload() {
    try {
      const range = normalizeDateRange(fromDate, toDate);
      setRows(await listAppointments({ from: range.from, to: range.to, status: "all" }));
      setMessage("");
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Erro ao carregar a agenda para impressao.");
    }
  }

  useEffect(() => { getSettings().then((value) => value && setSettings(value)).catch(() => undefined); }, []);
  useEffect(() => {
    setFromDate(selectedDate);
    setToDate(selectedDate);
  }, [selectedDate]);
  useEffect(() => { void reload(); }, [fromDate, toDate]);
  useEffect(() => {
    const client = supabase;
    if (!client) return;
    const channel = client
      .channel("print-agenda")
      .on("postgres_changes", { event: "*", schema: "public", table: "appointments" }, () => { void reload(); })
      .subscribe();
    return () => { void client.removeChannel(channel); };
  }, [fromDate, toDate]);

  const groupedByDate = useMemo(() => {
    const activeRows = rows
      .filter((row) => row.status !== "cancelado")
      .sort((a, b) => a.date.localeCompare(b.date) || (a.technician_name ?? "").localeCompare(b.technician_name ?? "", "pt-BR") || a.start_time.localeCompare(b.start_time));
    const byDate = activeRows.reduce<Record<string, Appointment[]>>((acc, row) => {
      acc[row.date] = [...(acc[row.date] ?? []), row];
      return acc;
    }, {});
    return Object.entries(byDate)
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([date, dateRows]) => {
        const grouped = Object.entries(dateRows.reduce<Record<string, Appointment[]>>((acc, row) => {
          const key = row.technician_name || "Tecnico nao informado";
          acc[key] = [...(acc[key] ?? []), row].sort((a, b) => a.start_time.localeCompare(b.start_time));
          return acc;
        }, {})).sort(([a], [b]) => a.localeCompare(b, "pt-BR"));
        return [date, grouped] as const;
      });
  }, [rows]);
  const printTotal = groupedByDate.reduce((total, [, groups]) => total + groups.reduce((subtotal, [, appointments]) => subtotal + appointments.length, 0), 0);
  const isSingleDay = period.from === period.to;
  const printDensity = !isSingleDay ? "print-density-period" : printTotal > 40 ? "print-density-tight" : printTotal > 30 ? "print-density-compact" : "print-density-comfortable";
  const periodLabel = isSingleDay ? `Data: ${formatDate(period.from)}` : `Periodo: ${formatDate(period.from)} a ${formatDate(period.to)}`;
  const printTitle = settings.sector_name
    ? `${settings.sector_name} - Agenda de Atendimentos Tecnicos`
    : settings.report_title;

  return (
    <section className="page print-screen">
      <Header
        title="Impressao da Agenda"
        subtitle="Impressao por dia ou periodo, separada por tecnico, em ordem alfabetica e por horario."
        action={<button onClick={() => window.print()}><Printer size={16} /> Imprimir ou salvar PDF</button>}
      />
      <div className="filters compact no-print print-filters">
        <label>De<input type="date" value={fromDate} onChange={(event) => setFromDate(event.target.value)} /></label>
        <label>Ate<input type="date" value={toDate} onChange={(event) => setToDate(event.target.value)} /></label>
        <button className="secondary" onClick={() => { setToDate(fromDate); setSelectedDate(fromDate); }}>Usar um dia</button>
        <button className="secondary" onClick={() => { void reload(); }}><RefreshCw size={16} /> Atualizar</button>
      </div>
      {message && <div className="alert no-print">{message}</div>}
      <div className={`print-page ${isSingleDay ? "daily-print" : "period-print"} ${printDensity}`}>
        <div className="print-document-header">
          <div>
            <h2>{printTitle}</h2>
            <p>Agenda consolidada por tecnico | {periodLabel} | Setor Administrativo</p>
          </div>
          <strong>Total: {printTotal} atendimento(s)</strong>
        </div>
        <div className="print-note">Controle interno reservado para anotacao</div>
        {groupedByDate.map(([date, groups]) => (
          <section className="print-date-section" key={date}>
            {!isSingleDay && <h3 className="print-date-title">{formatDate(date)}</h3>}
            {isSingleDay ? (
              <div className="print-tech-columns">
                {splitPrintGroups(groups).map((column, columnIndex) => (
                  <div className="print-tech-column" key={`${date}-column-${columnIndex}`}>
                    {column.map(([technician, appointments]) => <PrintTechBlock key={`${date}-${technician}`} technician={technician} appointments={appointments} compact />)}
                  </div>
                ))}
              </div>
            ) : (
              <div className="print-tech-list">
                {groups.map(([technician, appointments]) => <PrintTechBlock key={`${date}-${technician}`} technician={technician} appointments={appointments} />)}
              </div>
            )}
          </section>
        ))}
        {!groupedByDate.length && <div className="empty-print">Nenhum atendimento encontrado para o periodo.</div>}
        {groupedByDate.length > 0 && <div className="print-footer">Arquivo organizado em blocos por tecnico. Registros filtrados para {periodLabel.toLowerCase()}.</div>}
      </div>
    </section>
  );
}

function PrintTechBlock({ technician, appointments, compact = false }: { technician: string; appointments: Appointment[]; compact?: boolean }) {
  return (
    <section className={`print-tech-block ${compact ? "compact-tech-block" : ""}`}>
      <header>
        <h3>TECNICO: {technician}</h3>
        <span>{appointments.length} {appointments.length === 1 ? "atendimento" : "atendimentos"}</span>
      </header>
      {compact ? (
        <div className="print-compact-table">
          <div className="print-compact-row print-compact-head">
            <span>Horario</span>
            <span>Processo</span>
            <span>Municipe / Interessado</span>
            <span></span>
          </div>
          {appointments.map((row) => (
            <div className="print-compact-row" key={row.id}>
              <span className="print-time">{formatPrintTime(row.start_time)}</span>
              <span className="mono print-compact-process">{row.process_number}</span>
              <span className="print-compact-name">{row.citizen_name}</span>
              <span className="print-compact-control"></span>
            </div>
          ))}
        </div>
      ) : (
        <table>
          <colgroup>
            <col className="print-col-time" />
            <col className="print-col-process" />
            <col />
            <col className="print-col-control" />
          </colgroup>
          <thead><tr><th>Horario</th><th>Processo</th><th>Municipe / Interessado</th><th>Controle</th></tr></thead>
          <tbody>
            {appointments.map((row) => (
              <tr key={row.id}>
                <td className="print-time">{formatPrintTime(row.start_time)}</td>
                <td className="mono">{row.process_number}</td>
                <td>{row.citizen_name}</td>
                <td className="print-control"></td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </section>
  );
}

function Reports() {
  const { rows, filters, setFilters } = useAppointments();
  const [settings, setSettings] = useState(defaultSettings);
  useEffect(() => { getSettings().then((value) => value && setSettings(value)).catch(() => undefined); }, []);
  const stats = getStats(rows);
  const text = settings.sei_template
    .replace("{dataInicial}", filters.from ? formatDate(filters.from) : "-")
    .replace("{dataFinal}", filters.to ? formatDate(filters.to) : "-")
    .replace("{total}", String(stats.total))
    .replace("{realizados}", String(stats.realizado))
    .replace("{cancelados}", String(stats.cancelado))
    .replace("{remarcados}", String(stats.remarcado));

  return (
    <section className="page">
      <Header title="Relatorios" subtitle="Exportacoes, consolidados por periodo e texto-base institucional." action={<button onClick={() => { void navigator.clipboard.writeText(text); }}>Copiar texto Workflow</button>} />
      <div className="filters compact"><label>De<input type="date" value={filters.from} onChange={(event) => setFilters({ ...filters, from: event.target.value })} /></label><label>Ate<input type="date" value={filters.to} onChange={(event) => setFilters({ ...filters, to: event.target.value })} /></label><button onClick={() => exportAppointments(rows)}><Download size={16} /> Excel</button></div>
      <div className="metric-grid"><Metric label="Total" value={stats.total} /><Metric label="Realizados" value={stats.realizado} /><Metric label="Cancelados" value={stats.cancelado} /><Metric label="Remarcados" value={stats.remarcado} /></div>
      <div className="panel"><h2>Texto-base Workflow</h2><textarea readOnly value={text} /></div>
      <DataTable rows={rows} canEdit={false} profile={null} />
    </section>
  );
}

function HistoryView() {
  const [rows, setRows] = useState<AuditEntry[]>([]);
  useEffect(() => { listAudit().then(setRows).catch(() => undefined); }, []);
  return <section className="page"><Header title="Historico de Alteracoes" subtitle="Trilha auditavel de alteracoes, importacoes, login/logout e administracao." /><div className="table-wrap"><table><thead><tr><th>Data</th><th>Acao</th><th>Tabela</th><th>Registro</th><th>Usuario</th></tr></thead><tbody>{rows.map((row) => <tr key={row.id}><td>{formatDateTime(row.created_at)}</td><td>{row.action}</td><td>{row.table_name}</td><td>{row.record_id}</td><td>{row.actor_user_id}</td></tr>)}</tbody></table></div></section>;
}

function Admin() {
  const [users, setUsers] = useState<Profile[]>([]);
  const { rows: technicians } = useTechnicians();
  const [invite, setInvite] = useState({ email: "", name: "", role: "leitura" as Role });
  const [message, setMessage] = useState("");
  const [createdAccess, setCreatedAccess] = useState<InviteUserResult | null>(null);

  async function reload() {
    setUsers(await listUsers());
  }
  useEffect(() => { void reload(); }, []);

  async function submitInvite() {
    try {
      const result = await inviteUser(invite.email, invite.name, invite.role);
      setCreatedAccess(result);
      setMessage(result.created ? "Acesso criado. Entregue a senha temporaria para a pessoa por canal interno." : "Acesso atualizado e nova senha temporaria gerada.");
      setInvite({ email: "", name: "", role: "leitura" });
      await reload();
    } catch (error) {
      setMessage(errorToMessage(error));
    }
  }

  async function patchUser(user: Profile, patch: Partial<Profile>) {
    await updateProfile(user.user_id, patch);
    await reload();
  }

  return (
    <section className="page">
      <Header title="Usuarios e Acessos" subtitle="Somente o administrador libera pessoas, perfis, vinculo de tecnicos e bloqueio de contas." />
      <div className="panel">
        <h2>Como liberar uma pessoa</h2>
        <p>Crie o acesso pelo e-mail individual da pessoa e escolha o perfil. O app gera uma senha temporaria, e a pessoa troca essa senha no primeiro acesso.</p>
        <p>Para importar agenda e gerar a impressao apos gravar, use o perfil Coordenacao. Para apenas consultar, use Leitura. Tecnico fica restrito aos atendimentos vinculados a ele.</p>
      </div>
      <div className="inline-form"><input placeholder="E-mail" value={invite.email} onChange={(event) => setInvite({ ...invite, email: event.target.value })} /><input placeholder="Nome" value={invite.name} onChange={(event) => setInvite({ ...invite, name: event.target.value })} /><select value={invite.role} onChange={(event) => setInvite({ ...invite, role: event.target.value as Role })}><option value="leitura">Leitura</option><option value="tecnico">Tecnico</option><option value="coordenacao">Coordenacao</option><option value="admin">Administrador</option></select><button onClick={() => { void submitInvite(); }}>Criar acesso</button></div>
      {message && <div className="alert">{message}</div>}
      {createdAccess?.temporary_password && (
        <div className="panel access-card">
          <h2>Dados para entregar ao usuario</h2>
          <p>Envie estes dados por telefone, Teams ou outro canal interno. A senha temporaria nao fica visivel novamente depois que voce sair desta tela.</p>
          <div><strong>E-mail:</strong> <span className="mono">{createdAccess.email}</span></div>
          <div><strong>Senha temporaria:</strong> <span className="mono">{createdAccess.temporary_password}</span></div>
          <div><strong>Download:</strong> <span className="mono">{createdAccess.download_url ?? "https://your-project.supabase.co/functions/v1/download-installer"}</span></div>
          <button className="secondary" onClick={() => { void navigator.clipboard.writeText(`Secure Ops Scheduler\nE-mail: ${createdAccess.email}\nSenha temporaria: ${createdAccess.temporary_password}\nDownload: ${createdAccess.download_url ?? "https://your-project.supabase.co/functions/v1/download-installer"}\nNo primeiro acesso, troque a senha temporaria.`); }}>Copiar instrucoes</button>
        </div>
      )}
      <div className="table-wrap"><table><thead><tr><th>Nome</th><th>Perfil</th><th>Tecnico vinculado</th><th>Situacao</th><th>Senha</th><th>Ultimo acesso</th><th></th></tr></thead><tbody>{users.map((user) => <tr key={user.user_id}><td>{user.display_name}</td><td><select value={user.role} onChange={(event) => { void patchUser(user, { role: event.target.value as Role, mfa_required: false }); }}>{Object.entries(roleLabels).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></td><td><select value={user.technician_id ?? ""} onChange={(event) => { void patchUser(user, { technician_id: event.target.value || null }); }}><option value="">Sem vinculo</option>{technicians.map((tech) => <option key={tech.id} value={tech.id}>{tech.name}</option>)}</select></td><td>{user.active ? "Ativo" : "Inativo"}</td><td>{user.must_change_password ? "Troca pendente" : "Definida"}</td><td>{formatDateTime(user.last_seen_at)}</td><td><button className="ghost" onClick={() => { void patchUser(user, { active: !user.active }); }}>{user.active ? "Desativar" : "Ativar"}</button></td></tr>)}</tbody></table></div>
    </section>
  );
}

function SettingsView() {
  const [settings, setSettings] = useState(defaultSettings);
  const [message, setMessage] = useState("");
  useEffect(() => { getSettings().then((value) => value && setSettings(value)).catch(() => undefined); }, []);

  async function save() {
    await updateSettings(settings);
    setMessage("Configuracoes salvas.");
  }

  return (
    <section className="page">
      <Header title="Configuracoes" subtitle="Configuracoes centralizadas do setor e do texto Workflow." />
      {message && <div className="alert">{message}</div>}
      <div className="panel form-grid">
        <label>Nome do setor<input value={settings.sector_name} onChange={(event) => setSettings({ ...settings, sector_name: event.target.value })} /></label>
        <label>Titulo do relatorio<input value={settings.report_title} onChange={(event) => setSettings({ ...settings, report_title: event.target.value })} /></label>
        <label className="span-2">Modelo Workflow<textarea value={settings.sei_template} onChange={(event) => setSettings({ ...settings, sei_template: event.target.value })} /></label>
      </div>
      <button onClick={() => { void save(); }}><Save size={16} /> Salvar configuracoes</button>
    </section>
  );
}

function SecurityView({ profile }: { profile: Profile }) {
  const [message, setMessage] = useState("");
  const [factorId, setFactorId] = useState("");
  const [qr, setQr] = useState("");
  const [code, setCode] = useState("");
  const [email, setEmail] = useState("");
  const [emailCode, setEmailCode] = useState("");
  const [mfaStatus, setMfaStatus] = useState("");

  useEffect(() => {
    if (profile.role === "admin") void loadExistingMfa(false);
    if (supabase) {
      supabase.auth.getUser().then(({ data }) => setEmail(data.user?.email ?? "")).catch(() => undefined);
    }
  }, [profile.role]);

  async function sendEmailCode() {
    if (!supabase || !email) {
      setMessage("Nao encontrei o e-mail da sua sessao. Saia e entre novamente.");
      return;
    }
    const { error } = await supabase.auth.signInWithOtp({
      email,
      options: { shouldCreateUser: false }
    });
    if (error) {
      setMessage(errorToMessage(error));
      return;
    }
    setMessage(`Enviei um codigo de verificacao para ${email}. Digite o codigo recebido para liberar acoes administrativas sensiveis por 8 horas.`);
  }

  async function confirmEmailCode() {
    if (!supabase || !email) return;
    if (!/^\d{6}$/.test(emailCode.trim())) {
      setMessage("Informe o codigo de 6 digitos recebido por e-mail.");
      return;
    }
    const verified = await supabase.auth.verifyOtp({
      email,
      token: emailCode.trim(),
      type: "email"
    });
    if (verified.error) {
      setMessage(errorToMessage(verified.error));
      return;
    }
    const confirmed = await supabase.rpc("confirm_admin_email_verification");
    if (confirmed.error) {
      setMessage(errorToMessage(confirmed.error));
      return;
    }
    setEmailCode("");
    const until = confirmed.data?.verified_until ? formatDateTime(confirmed.data.verified_until) : "por algumas horas";
    setMessage(`E-mail verificado. Acoes administrativas sensiveis liberadas ate ${until}.`);
  }

  async function findExistingMfaFactor() {
    if (!supabase) return null;
    const { data, error } = await supabase.auth.mfa.listFactors();
    if (error) throw error;
    const factors = [...(data?.totp ?? []), ...(data?.all ?? [])]
      .filter((factor, index, all) => factor.id && all.findIndex((item) => item.id === factor.id) === index);
    return factors.find((factor) => factor.friendly_name === "Agenda Tecnica" || factor.friendly_name === "Agenda Técnica")
      ?? factors.find((factor) => factor.factor_type === "totp" && factor.status === "verified")
      ?? factors.find((factor) => factor.factor_type === "totp")
      ?? null;
  }

  async function loadExistingMfa(showMessage = true) {
    try {
      const factor = await findExistingMfaFactor();
      if (!factor) {
        setMfaStatus("Nenhum MFA cadastrado para esta conta.");
        if (showMessage) setMessage("Nenhum MFA existente encontrado. Clique em Ativar novo MFA para cadastrar.");
        return;
      }
      setFactorId(factor.id);
      setQr("");
      setMfaStatus(`MFA encontrado: ${factor.friendly_name ?? "Autenticador"} (${factor.status ?? "status nao informado"})`);
      if (showMessage) setMessage("MFA existente encontrado. Informe o codigo de 6 digitos do seu aplicativo autenticador e clique em Verificar.");
    } catch (error) {
      setMessage(errorToMessage(error));
    }
  }

  async function enrollMfa() {
    if (!supabase) return;
    const { data, error } = await supabase.auth.mfa.enroll({ factorType: "totp", friendlyName: "Agenda Tecnica" });
    if (error) {
      if (error.message.toLowerCase().includes("already exists") || error.message.toLowerCase().includes("friendly name")) {
        await loadExistingMfa(true);
        return;
      }
      setMessage(errorToMessage(error));
      return;
    }
    setFactorId(data.id);
    setQr(data.totp.qr_code);
    setMfaStatus("Novo MFA aguardando verificacao.");
    setMessage("Leia o QR Code no aplicativo autenticador e informe o codigo.");
  }

  async function verifyMfa() {
    if (!supabase) return;
    let activeFactorId = factorId;
    if (!activeFactorId) {
      const factor = await findExistingMfaFactor();
      activeFactorId = factor?.id ?? "";
      if (activeFactorId) setFactorId(activeFactorId);
    }
    if (!activeFactorId) {
      setMessage("Nenhum MFA encontrado para verificar. Clique em Ativar novo MFA ou Usar MFA existente.");
      return;
    }
    if (!/^\d{6}$/.test(code.trim())) {
      setMessage("Informe o codigo de 6 digitos do aplicativo autenticador.");
      return;
    }
    const challenge = await supabase.auth.mfa.challenge({ factorId: activeFactorId });
    if (challenge.error) {
      setMessage(errorToMessage(challenge.error));
      return;
    }
    const verified = await supabase.auth.mfa.verify({ factorId: activeFactorId, challengeId: challenge.data.id, code: code.trim() });
    if (verified.error) {
      setMessage(errorToMessage(verified.error));
      return;
    }
    await recordAuthEvent("MFA_VERIFIED").catch(() => undefined);
    setCode("");
    setMessage("MFA verificado. Acoes administrativas sensiveis liberadas nesta sessao.");
  }

  async function checkUpdate() {
    try {
      const updater = await import("@tauri-apps/plugin-updater");
      const update = await updater.check();
      if (!update) {
        setMessage("O aplicativo ja esta na versao atual.");
        return;
      }
      setMessage(`Nova versao disponivel: ${update.version}.`);
      if (confirm(`Instalar a versao ${update.version}?`)) {
        await update.downloadAndInstall();
        setMessage("Atualizacao instalada. Reinicie o aplicativo para concluir.");
      }
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Verificacao de atualizacao disponivel somente no aplicativo instalado.");
    }
  }

  return (
    <section className="page">
      <Header title="Seguranca" subtitle="Sessao, controle de acesso e atualizacao assinada do aplicativo." action={<button onClick={() => { void checkUpdate(); }}><RefreshCw size={16} /> Verificar atualizacao</button>} />
      <div className="panel">
        <h2>Sessao</h2>
        <p>Usuario: {profile.display_name} | Perfil: {roleLabels[profile.role]}</p>
        <p>Contas inativas sao bloqueadas no backend e a sessao e encerrada na proxima validacao.</p>
      </div>
      <div className="panel">
        <h2>Acesso de outras pessoas</h2>
        <p>Cada pessoa precisa de uma conta individual liberada por voce na aba Acessos. Nao existe cadastro publico e nao deve existir senha compartilhada.</p>
        <p>Para permitir que alguem importe agenda, defina o perfil como Coordenacao. Para apenas visualizar, use Consulta/Leitura. Para tecnico, vincule o usuario ao cadastro do tecnico correspondente.</p>
      </div>
      <div className="panel">
        <h2>Verificacao adicional</h2>
        <p>Nesta versao de homologacao, e-mail e aplicativo autenticador nao bloqueiam a importacao nem a liberacao de usuarios. O controle principal e feito por login individual, conta ativa e perfil aplicado no banco.</p>
        <p>Um codigo fixo dentro do aplicativo nao sera usado, porque isso poderia ser descoberto no arquivo instalado. MFA ou SSO institucional podem ser ativados futuramente com apoio da TI.</p>
      </div>
      {message && <div className="alert">{message}</div>}
    </section>
  );

}

function Header({ title, subtitle, action }: { title: string; subtitle: string; action?: ReactNode }) {
  return <div className="page-header"><div><h1>{title}</h1><p>{subtitle}</p></div>{action}</div>;
}

function Metric({ label, value }: { label: string; value: number }) {
  return <div className="metric"><span>{label}</span><strong>{value}</strong></div>;
}

function PanelList({ title, rows }: { title: string; rows: Array<[string, number]> }) {
  return (
    <div className="panel">
      <h2>{title}</h2>
      <div className="bar-list">{rows.map(([name, count]) => <div key={name}><span>{name}</span><strong>{count}</strong></div>)}</div>
    </div>
  );
}

function ShellNotice({ icon, title, text }: { icon: ReactNode; title: string; text: string }) {
  return <div className="login-page"><div className="login-card">{icon}<h1>{title}</h1><p>{text}</p></div></div>;
}

function formatPrintTime(value: string) {
  return value ? value.slice(0, 5) : "";
}

function normalizeDateRange(from: string, to: string) {
  const fallback = new Date().toISOString().slice(0, 10);
  const start = from || to || fallback;
  const end = to || from || fallback;
  return start <= end ? { from: start, to: end } : { from: end, to: start };
}

function splitPrintGroups(groups: Array<[string, Appointment[]]>) {
  const total = groups.reduce((sum, group) => sum + group[1].length + 1.8, 0);
  const columns: Array<Array<[string, Appointment[]]>> = [[], []];
  let leftWeight = 0;
  for (const group of groups) {
    const weight = group[1].length + 1.8;
    const target = columns[0].length === 0 || leftWeight + weight <= total / 2 ? 0 : 1;
    columns[target].push(group);
    if (target === 0) leftWeight += weight;
  }
  return columns;
}

function getStats(rows: Appointment[]) {
  return {
    total: rows.length,
    realizado: rows.filter((row) => row.status === "realizado").length,
    cancelado: rows.filter((row) => row.status === "cancelado").length,
    remarcado: rows.filter((row) => row.status === "remarcado").length
  };
}
