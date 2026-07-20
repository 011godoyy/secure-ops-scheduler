import writeXlsxFile from "write-excel-file/browser";
import type { Appointment } from "../types";
import { formatDate } from "./format";

export async function exportAppointments(rows: Appointment[], filename = "agenda-tecnica.xlsx") {
  const columns = [
    { header: "Data", cell: (row: Appointment) => formatDate(row.date), width: 14 },
    { header: "Horario", cell: (row: Appointment) => row.start_time, width: 12 },
    { header: "Processo", cell: (row: Appointment) => row.process_number, width: 26 },
    { header: "Municipe/Interessado", cell: (row: Appointment) => row.citizen_name, width: 30 },
    { header: "Tecnico", cell: (row: Appointment) => row.technician_name ?? row.technician_id, width: 24 },
    { header: "Tipo", cell: (row: Appointment) => row.service_type, width: 24 },
    { header: "Modalidade", cell: (row: Appointment) => row.mode, width: 16 },
    { header: "Status", cell: (row: Appointment) => row.status, width: 14 },
    { header: "Observacao", cell: (row: Appointment) => row.administrative_notes ?? "", width: 38 }
  ];

  const file = writeXlsxFile(rows, {
    columns,
    sheet: "Agenda",
    stickyRowsCount: 1
  });
  await file.toFile(filename);
}
