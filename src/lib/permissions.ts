import type { Profile, Role } from "../types";

export const roleLabels: Record<Role, string> = {
  admin: "Administrador",
  coordenacao: "Coordenacao",
  tecnico: "Tecnico",
  leitura: "Consulta/Leitura"
};

export function can(profile: Profile | null, permission: string) {
  if (!profile?.active) return false;
  if (profile.role === "admin") return true;
  const matrix: Record<Role, string[]> = {
    admin: ["*"],
    coordenacao: [
      "appointments:read_all",
      "appointments:create",
      "appointments:update",
      "reports:read",
      "audit:read_summary",
      "imports:create",
      "technicians:read"
    ],
    tecnico: ["appointments:read_own", "appointments:update_limited", "technicians:read"],
    leitura: ["appointments:read_limited", "reports:read_limited", "technicians:read"]
  };
  return matrix[profile.role].includes(permission);
}
