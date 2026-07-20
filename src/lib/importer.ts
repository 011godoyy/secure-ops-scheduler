import Papa from "papaparse";
import type { AppointmentMode, AppointmentStatus, ImportPreviewRow } from "../types";
import { readXlsxWorkbook } from "./xlsx";

export interface ParsedImportSheet {
  name: string;
  rows: ImportPreviewRow[];
  validCount: number;
  errorCount: number;
  totalCount: number;
  score: number;
}

const aliases: Record<string, string[]> = {
  process_number: ["processo", "numero processo", "nro processo", "n processo", "no processo", "process", "sei"],
  date: ["data", "dia", "agendado para", "data agendamento", "data atendimento"],
  start_time: ["horario", "hora", "inicio", "agendado para", "data hora"],
  citizen_name: ["municipe", "interessado", "requerente", "nome", "cidadao"],
  technician_name: ["tecnico", "tecnica", "nome tecnico", "nome tecnica", "responsavel", "servidor", "servidora"],
  service_type: ["tipo", "tipo de atendimento", "tipo agendamento", "tipo de agendamento", "atendimento", "servico"],
  mode: ["modalidade", "meio", "forma", "local", "local de atendimento"],
  status: ["status", "situacao"],
  administrative_notes: ["observacao", "observacoes", "obs"]
};

export function parseCsv(text: string): ImportPreviewRow[] {
  const parsed = Papa.parse<string[]>(text, {
    header: false,
    skipEmptyLines: "greedy"
  });
  return validateImportRows(rowsFromTable(parsed.data));
}

export async function parseSpreadsheet(file: File): Promise<ImportPreviewRow[]> {
  const sheets = await parseSpreadsheetWorkbook(file);
  return sheets[0]?.rows ?? [];
}

export async function parseSpreadsheetWorkbook(file: File): Promise<ParsedImportSheet[]> {
  const extension = file.name.split(".").pop()?.toLowerCase();
  if (extension === "csv") {
    const rows = parseCsv(await file.text());
    return [sheetSummary("CSV", rows, rows.map((row) => [row.raw ?? ""]))];
  }
  if (extension === "txt") {
    const rows = parseAgendaText(await file.text(), "");
    return [sheetSummary("Texto", rows, rows.map((row) => [row.raw ?? ""]))];
  }
  if (extension !== "xlsx") {
    throw new Error("Formato nao permitido. Use CSV, TXT ou XLSX.");
  }

  const sheets = await readXlsxWorkbook(file);
  const parsed = sheets
    .map(({ name, data }) => sheetSummary(name, parseSpreadsheetTable(data), data))
    .filter((sheet) => sheet.totalCount > 0)
    .sort((a, b) => b.score - a.score);

  if (!parsed.length) {
    throw new Error("Nenhuma aba com dados de agenda foi encontrada no arquivo.");
  }

  return parsed;
}

export function parseAgendaText(text: string, fallbackDate = ""): ImportPreviewRow[] {
  const pastedTable = parsePastedTable(text);
  if (pastedTable.length) {
    const fallback = normalizeLooseDate(fallbackDate);
    return validateImportRows(
      pastedTable.map((row) => ({
        ...row,
        date: row.date || fallback
      }))
    );
  }

  const rows: ImportPreviewRow[] = [];
  const defaultDate = normalizeLooseDate(fallbackDate);
  let currentDate = defaultDate;
  let currentTechnician = "";

  text
    .replace(/\r/g, "")
    .split("\n")
    .map((line, index) => ({ raw: line.trim(), rowNumber: index + 1 }))
    .filter(({ raw }) => raw.length > 0)
    .forEach(({ raw, rowNumber }) => {
      const line = cleanLine(raw);
      const dateInLine = findDate(line);
      if (dateInLine) currentDate = dateInLine;

      const labeledTechnician = extractLabeledValue(line, aliases.technician_name);
      const time = findTime(line);
      const process = extractProcess(line);

      if (!time && !process) {
        const heading = labeledTechnician || detectTechnicianHeading(line);
        if (heading) {
          currentTechnician = heading;
          return;
        }
        if (isInformationalLine(line)) return;
        rows.push(unrecognizedRow(rowNumber, raw, currentDate || defaultDate));
        return;
      }

      const technician = labeledTechnician || extractInlineTechnician(line, time, currentTechnician);
      const status = normalizeStatus(line);
      const mode = normalizeMode(line);
      const preview: ImportPreviewRow = {
        rowNumber,
        process_number: process,
        date: dateInLine || currentDate || defaultDate,
        start_time: time,
        citizen_name: extractCitizen(line, technician, process),
        technician_name: technician,
        service_type: extractServiceType(line, status),
        mode,
        status,
        administrative_notes: extractNotes(line),
        raw,
        errors: []
      };
      rows.push(preview);
    });

  return validateImportRows(rows);
}

export function parseSpreadsheetTable(table: unknown[][]): ImportPreviewRow[] {
  return validateImportRows(rowsFromTable(table));
}

export function validateImportRows(rows: ImportPreviewRow[]): ImportPreviewRow[] {
  const seen = new Set<string>();
  return rows.map((row) => {
    const preview = normalizePreviewRow(row);
    preview.errors = [];
    if (preview.excluded) return preview;
    if (!preview.process_number) preview.errors.push("Processo obrigatorio");
    if (!preview.date) preview.errors.push("Data invalida ou ausente");
    if (!preview.start_time) preview.errors.push("Horario invalido ou ausente");
    if (!preview.citizen_name) preview.errors.push("Municipe/interessado obrigatorio");
    if (!preview.technician_name) preview.errors.push("Tecnico obrigatorio");
    if (!preview.service_type) preview.errors.push("Tipo obrigatorio");
    const key = `${preview.process_number}|${preview.date}|${preview.start_time}|${normalize(preview.technician_name)}`;
    if (seen.has(key)) preview.errors.push("Duplicado nesta importacao");
    seen.add(key);
    return preview;
  });
}

export function normalizeImportRow(row: ImportPreviewRow): ImportPreviewRow {
  return validateImportRows([row])[0];
}

function rowsFromTable(table: unknown[][]): ImportPreviewRow[] {
  if (!table.length) return [];
  const headerIndex = findHeaderRowIndex(table);
  const headers = headerIndex >= 0 ? table[headerIndex].map(valueToString) : table[0].map(valueToString);
  const headerScore = scoreHeaderRow(headers);
  if (headerScore >= 2) {
    const records = table.slice(headerIndex + 1).map((cells, offset) => {
      const record: Record<string, unknown> = {};
      cells.forEach((cell, index) => {
        record[headers[index] || `coluna_${index + 1}`] = valueToString(cell);
      });
      record.__rowNumber = headerIndex + offset + 2;
      return record;
    });
    return normalizeRows(records);
  }
  return table.map((cells, index) => rowFromLooseCells(cells, index + 1));
}

function sheetSummary(name: string, rows: ImportPreviewRow[], table: unknown[][]): ParsedImportSheet {
  const activeRows = rows.filter((row) => !row.excluded);
  const validCount = activeRows.filter((row) => row.errors.length === 0).length;
  const errorCount = activeRows.length - validCount;
  const headerIndex = findHeaderRowIndex(table);
  const headers = headerIndex >= 0 ? table[headerIndex].map(valueToString) : table[0]?.map(valueToString) ?? [];
  const essentialScore = [
    scoreColumn("process_number", bestHeaderFor("process_number", headers)),
    scoreColumn("citizen_name", bestHeaderFor("citizen_name", headers)),
    scoreColumn("technician_name", bestHeaderFor("technician_name", headers)),
    Math.max(scoreColumn("date", bestHeaderFor("date", headers)), scoreColumn("start_time", bestHeaderFor("start_time", headers)))
  ].filter((score) => score >= 80).length;
  const usedColumns = headers.filter((header) => cleanField(header)).length || 1;
  const validRatio = activeRows.length ? validCount / activeRows.length : 0;
  const score = validRatio * 1000 + essentialScore * 80 + validCount * 0.5 - usedColumns * 2 - errorCount * 3;

  return {
    name,
    rows,
    validCount,
    errorCount,
    totalCount: activeRows.length,
    score
  };
}

function bestHeaderFor(field: keyof typeof aliases, headers: string[]) {
  return headers
    .map((header) => ({ header, score: scoreColumn(field, header) }))
    .sort((a, b) => b.score - a.score)[0]?.header ?? "";
}

function normalizeRows(rows: Record<string, unknown>[]): ImportPreviewRow[] {
  return rows.map((row, index) => {
    const rowNumber = Number(row.__rowNumber) || index + 2;
    const publicEntries = Object.entries(row).filter(([key]) => key !== "__rowNumber");
    const merged = publicEntries.map(([, value]) => valueToString(value)).join(" ");
    const pickedProcess = pick(row, "process_number");
    const pickedDate = pick(row, "date");
    const pickedTime = pick(row, "start_time");
    const pickedTechnician = pick(row, "technician_name");
    return {
      rowNumber,
      process_number: pickedProcess || extractProcess(merged),
      date: normalizeLooseDate(pickedDate) || findDate(merged),
      start_time: normalizeTime(pickedTime) || findTime(merged),
      citizen_name: pick(row, "citizen_name") || extractCitizen(merged, pickedTechnician, pickedProcess),
      technician_name: pickedTechnician,
      service_type: pick(row, "service_type") || extractServiceType(merged, normalizeStatus(merged)),
      mode: normalizeMode(pick(row, "mode") || merged),
      status: normalizeStatus(pick(row, "status") || merged),
      administrative_notes: pick(row, "administrative_notes") || extractNotes(merged),
      raw: merged,
      errors: []
    };
  });
}

function rowFromLooseCells(cells: unknown[], rowNumber: number): ImportPreviewRow {
  const text = cells.map(valueToString).filter(Boolean).join(" ");
  return {
    rowNumber,
    process_number: extractProcess(text),
    date: findDate(text),
    start_time: findTime(text),
    citizen_name: extractCitizen(text, "", extractProcess(text)),
    technician_name: "",
    service_type: extractServiceType(text, normalizeStatus(text)),
    mode: normalizeMode(text),
    status: normalizeStatus(text),
    administrative_notes: extractNotes(text),
    raw: text,
    errors: []
  };
}

function normalizePreviewRow(row: ImportPreviewRow): ImportPreviewRow {
  return {
    ...row,
    process_number: cleanField(row.process_number).slice(0, 80),
    date: normalizeLooseDate(row.date),
    start_time: normalizeTime(row.start_time),
    citizen_name: cleanField(row.citizen_name).slice(0, 180),
    technician_name: cleanField(row.technician_name).slice(0, 120),
    service_type: cleanField(row.service_type || "Atendimento tecnico").slice(0, 80),
    mode: normalizeMode(row.mode),
    status: normalizeStatus(row.status),
    administrative_notes: cleanField(row.administrative_notes).slice(0, 2000)
  };
}

function pick(row: Record<string, unknown>, field: keyof typeof aliases) {
  const candidates = Object.keys(row)
    .filter((key) => key !== "__rowNumber")
    .map((key) => ({ key, score: scoreColumn(field, key) }))
    .filter(({ score }) => score > 0)
    .sort((a, b) => b.score - a.score);
  const found = candidates[0]?.key;
  return cleanField(String(found ? row[found] ?? "" : ""));
}

function valueToString(value: unknown) {
  if (value instanceof Date) {
    const date = value.toLocaleDateString("pt-BR");
    const time = value.toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" });
    return time === "00:00" ? date : `${date} ${time}`;
  }
  return String(value ?? "").trim();
}

function normalize(value: string | AppointmentMode | AppointmentStatus) {
  return String(value ?? "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[ºª]/g, "")
    .toLowerCase()
    .trim();
}

function normalizeHeader(value: string) {
  return normalize(value)
    .replace(/[^a-z0-9]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function parsePastedTable(text: string) {
  const lines = text
    .replace(/\r/g, "")
    .split("\n")
    .filter((line) => line.trim().length > 0);
  if (lines.length < 2) return [];
  const tabLines = lines.filter((line) => line.includes("\t"));
  if (tabLines.length < Math.max(2, Math.ceil(lines.length * 0.6))) return [];
  const table = lines.map((line) => line.split("\t").map((cell) => cell.trim()));
  const headerIndex = findHeaderRowIndex(table);
  if (headerIndex < 0 || scoreHeaderRow(table[headerIndex].map(valueToString)) < 2) return [];
  return rowsFromTable(table);
}

function findHeaderRowIndex(table: unknown[][]) {
  let bestIndex = -1;
  let bestScore = 0;
  table.slice(0, 40).forEach((row, index) => {
    const score = scoreHeaderRow(row.map(valueToString));
    if (score > bestScore) {
      bestScore = score;
      bestIndex = index;
    }
  });
  return bestScore >= 2 ? bestIndex : -1;
}

function scoreHeaderRow(headers: string[]) {
  return headers.reduce((total, header) => {
    const normalized = normalizeHeader(header);
    if (!normalized) return total;
    return total + (scoreColumn("process_number", header) >= 80 ||
      scoreColumn("citizen_name", header) >= 80 ||
      scoreColumn("technician_name", header) >= 80 ||
      scoreColumn("date", header) >= 80 ||
      scoreColumn("start_time", header) >= 80 ||
      scoreColumn("service_type", header) >= 80 ? 1 : 0);
  }, 0);
}

function scoreColumn(field: keyof typeof aliases, header: string) {
  const key = normalizeHeader(header);
  if (!key) return 0;

  if (field === "process_number") {
    if (key.includes("protocolo") || key.includes("cpf") || key.includes("cnpj")) return 0;
    if (key === "processo" || key === "nro processo" || key === "numero processo") return 120;
    if (key.includes("processo")) return 90;
  }

  if (field === "citizen_name") {
    if (key.includes("email") || key.includes("e mail") || key.includes("cpf") || key.includes("processo")) return 0;
    if (["requerente", "municipe", "interessado"].includes(key)) return 120;
    if (key === "nome" || key.includes("nome municipe") || key.includes("nome interessado")) return 95;
  }

  if (field === "technician_name") {
    if (key.includes("email") || key.includes("e mail") || key.includes("rf") || key.includes("matricula")) return 0;
    if (key === "tecnico" || key === "tecnica") return 130;
    if (key.includes("nome tecnico") || key.includes("nome tecnica")) return 120;
    if (key.includes("tecnico") || key.includes("tecnica") || key.includes("responsavel")) return 90;
  }

  if (field === "date" || field === "start_time") {
    if (key === "agendado para" || key.includes("data hora") || key.includes("data agendamento")) return 130;
    if (field === "date" && (key === "data" || key === "dia" || key.includes("data"))) return 100;
    if (field === "start_time" && (key === "horario" || key === "hora" || key.includes("inicio"))) return 100;
  }

  if (field === "service_type") {
    if (key === "tipo agendamento" || key === "tipo de agendamento") return 130;
    if (key.includes("tipo atendimento") || key.includes("tipo")) return 100;
  }

  if (field === "mode") {
    if (key === "local de atendimento" || key === "local atendimento") return 100;
    if (aliases.mode.some((alias) => key === normalizeHeader(alias) || key.includes(normalizeHeader(alias)))) return 80;
  }

  if (field === "status" || field === "administrative_notes") {
    if (aliases[field].some((alias) => key === normalizeHeader(alias) || key.includes(normalizeHeader(alias)))) return 80;
  }

  return aliases[field].some((alias) => key === normalizeHeader(alias) || key.includes(normalizeHeader(alias))) ? 50 : 0;
}

function normalizeMode(value: string | AppointmentMode): AppointmentMode {
  const v = normalize(value);
  if (v.includes("team") || v.includes("online") || v.includes("virtual")) return "teams";
  if (v.includes("telefone") || v.includes("tel.")) return "telefone";
  if (v.includes("presencial")) return "presencial";
  return "outro";
}

function normalizeStatus(value: string | AppointmentStatus): AppointmentStatus {
  const v = normalize(value);
  if (v.includes("realiz")) return "realizado";
  if (v.includes("cancel")) return "cancelado";
  if (v.includes("remarc") || v.includes("reagend")) return "remarcado";
  return "agendado";
}

function normalizeLooseDate(value: string) {
  if (!value) return "";
  const serialDate = excelSerialToDateParts(value);
  if (serialDate) return serialDate.date;
  if (/^\d{4}-\d{2}-\d{2}$/.test(value)) return value;
  const fallbackYear = String(new Date().getFullYear());
  const match = value.match(/\b(\d{1,2})[\/.-](\d{1,2})(?:[\/.-](\d{2,4}))?\b/);
  if (!match) return "";
  const [, d, m, y] = match;
  const year = !y ? fallbackYear : y.length === 2 ? `20${y}` : y;
  const month = Number(m);
  const day = Number(d);
  if (month < 1 || month > 12 || day < 1 || day > 31) return "";
  return `${year}-${m.padStart(2, "0")}-${d.padStart(2, "0")}`;
}

function normalizeTime(value: string) {
  const text = String(value ?? "");
  const serialDate = excelSerialToDateParts(text);
  if (serialDate) return serialDate.time;
  const withMinute = text.match(/\b([01]?\d|2[0-3])\s*(?::|h|H)\s*([0-5]\d)\b/i);
  const hourOnly = text.match(/\b([01]?\d|2[0-3])\s*(?:h|hs)\b/i);
  const match = withMinute || hourOnly;
  if (!match) return "";
  const hour = match[1].padStart(2, "0");
  const minute = (match[2] ?? "00").padStart(2, "0");
  return `${hour}:${minute}`;
}

function excelSerialToDateParts(value: string) {
  const text = String(value ?? "").trim().replace(",", ".");
  if (!/^\d{4,6}(?:\.\d+)?$/.test(text)) return null;
  const serial = Number(text);
  if (!Number.isFinite(serial) || serial < 20000 || serial > 80000) return null;
  const epoch = Date.UTC(1899, 11, 30);
  const wholeDays = Math.floor(serial);
  const fraction = serial - wholeDays;
  const date = new Date(epoch + wholeDays * 86_400_000);
  const minutes = Math.round(fraction * 24 * 60);
  const hour = Math.floor(minutes / 60) % 24;
  const minute = minutes % 60;
  return {
    date: `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, "0")}-${String(date.getUTCDate()).padStart(2, "0")}`,
    time: `${String(hour).padStart(2, "0")}:${String(minute).padStart(2, "0")}`
  };
}

function findDate(value: string) {
  return normalizeLooseDate(value);
}

function findTime(value: string) {
  return normalizeTime(value);
}

function extractLabeledValue(line: string, labels: string[]) {
  const labelGroup = labels.map(escapeRegex).join("|");
  const expression = new RegExp(`\\b(?:${labelGroup})\\b\\s*(?:responsavel)?\\s*[:=-]\\s*([^|;\\n]+)`, "i");
  const match = normalizeForSearch(line).match(expression);
  if (!match) return "";
  const originalStart = normalizeForSearch(line).indexOf(match[1]);
  const original = originalStart >= 0 ? line.slice(originalStart, originalStart + match[1].length) : match[1];
  return cleanField(original).split(/\s+-\s+|[|;]/)[0].trim();
}

function normalizeForSearch(value: string) {
  return value
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[ºª]/g, "")
    .toLowerCase();
}

function cleanLine(value: string) {
  return value.replace(/^\s*(?:[-*•]|\d+[.)])\s*/, "").trim();
}

function detectTechnicianHeading(line: string) {
  const cleaned = cleanField(line.replace(/^tecnic[oa]\s*/i, ""));
  const n = normalize(cleaned);
  if (!cleaned || cleaned.length < 3 || cleaned.length > 120) return "";
  if (/[0-9]/.test(cleaned)) return "";
  if (["manha", "tarde", "agenda", "agendamentos", "data", "dia", "observacao"].some((word) => n.includes(word))) return "";
  return cleaned;
}

function extractInlineTechnician(line: string, time: string, currentTechnician: string) {
  if (currentTechnician) return currentTechnician;
  if (!time) return "";
  const index = line.search(/\b([01]?\d|2[0-3])\s*(?::|h|H)\s*([0-5]\d)\b|\b([01]?\d|2[0-3])\s*(?:h|hs)\b/i);
  if (index <= 0) return "";
  const prefix = cleanField(line.slice(0, index));
  return detectTechnicianHeading(prefix);
}

function extractProcess(line: string) {
  const label = line.match(/\b(?:processo|proc\.?|sei|n(?:umero)?\.?)\s*[:#-]?\s*([A-Za-z0-9./-]{3,80})/i);
  if (label) return cleanField(label[1]);
  const withoutDatesAndTimes = line
    .replace(/\b\d{1,2}[\/.-]\d{1,2}(?:[\/.-]\d{2,4})?\b/g, " ")
    .replace(/\b([01]?\d|2[0-3])\s*[:hH]\s*([0-5]\d)\b/g, " ");
  const candidate = withoutDatesAndTimes.match(/\b(?:[A-Z]{0,4}[-.]?)?\d[\d./-]{3,}\b/i);
  return candidate ? cleanField(candidate[0]) : "";
}

function extractCitizen(line: string, technician: string, process: string) {
  const labeled = extractLabeledValue(line, aliases.citizen_name);
  if (labeled) return labeled.slice(0, 180);

  let stripped = line
    .replace(/\b\d{1,2}[\/.-]\d{1,2}(?:[\/.-]\d{2,4})?\b/g, " ")
    .replace(/\b([01]?\d|2[0-3])\s*[:hH]\s*([0-5]\d)\b/g, " ")
    .replace(/\b([01]?\d|2[0-3])\s*(?:h|hs)\b/gi, " ")
    .replace(/\b(?:processo|proc\.?|sei|tecnico|tecnica|responsavel|municipe|interessado|nome|tipo|atendimento|modalidade|status|situacao|obs|observacao)\b\s*[:#=-]?/gi, " ");
  if (process) stripped = stripped.replace(process, " ");
  if (technician) stripped = stripped.replace(technician, " ");

  const parts = stripped
    .split(/[|;,-]+/)
    .map(cleanField)
    .filter((part) => /[A-Za-zÀ-ÿ]{3}/.test(part))
    .filter((part) => !["presencial", "teams", "telefone", "online", "remarcado", "cancelado", "realizado", "agendado"].includes(normalize(part)))
    .sort((a, b) => b.length - a.length);

  return (parts[0] ?? "").slice(0, 180);
}

function extractServiceType(line: string, status: AppointmentStatus) {
  const labeled = extractLabeledValue(line, aliases.service_type);
  if (labeled) return labeled.slice(0, 80);
  const n = normalize(line);
  if (n.includes("retorno")) return "Retorno";
  if (status === "remarcado") return "Remarcacao";
  return "Atendimento tecnico";
}

function extractNotes(line: string) {
  const labeled = extractLabeledValue(line, aliases.administrative_notes);
  if (labeled) return labeled.slice(0, 2000);
  const notes: string[] = [];
  const n = normalize(line);
  if (n.includes("presencial")) notes.push("Presencial");
  if (n.includes("team")) notes.push("Teams");
  if (n.includes("retorno")) notes.push("Retorno");
  if (n.includes("cancel")) notes.push("Cancelado");
  if (n.includes("remarc") || n.includes("reagend")) notes.push("Remarcado");
  return notes.join("; ");
}

function unrecognizedRow(rowNumber: number, raw: string, date: string): ImportPreviewRow {
  return {
    rowNumber,
    process_number: "",
    date,
    start_time: "",
    citizen_name: "",
    technician_name: "",
    service_type: "Atendimento tecnico",
    mode: "outro",
    status: "agendado",
    administrative_notes: "",
    raw,
    errors: ["Linha nao reconhecida"]
  };
}

function isInformationalLine(line: string) {
  const n = normalize(line);
  return ["agenda", "data", "dia", "manha", "tarde", "observacao"].some((word) => n === word || n.startsWith(`${word}:`));
}

function cleanField(value: string) {
  return String(value ?? "")
    .replace(/\s+/g, " ")
    .replace(/^[\s:;,\-|]+|[\s:;,\-|]+$/g, "")
    .trim();
}

function escapeRegex(value: string) {
  return normalize(value).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}
