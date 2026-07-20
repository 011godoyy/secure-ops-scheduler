import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";

const root = process.cwd();
const ignored = new Set(["node_modules", ".tools", ".secrets", "dist", "target", ".git", "release", "src-tauri/target"]);
const patterns = [
  /service_role/i,
  /SUPABASE_SERVICE_ROLE_KEY/,
  /sk-[A-Za-z0-9_-]{20,}/,
  /eyJ[A-Za-z0-9_-]{20,}\.[A-Za-z0-9_-]{20,}\.[A-Za-z0-9_-]{20,}/
];
const allowed = [
  /scan-secrets\.mjs$/,
  /README|docs/,
  /supabase\/functions\/invite-user\/index\.ts$/,
  /supabase\/functions\/download-installer\/index\.ts$/,
  /\.env\.example$/
];
const findings = [];

async function walk(dir) {
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    const rel = path.slice(root.length + 1).replaceAll("\\", "/");
    if ([...ignored].some((item) => rel === item || rel.startsWith(`${item}/`))) continue;
    if (entry.isDirectory()) await walk(path);
    else {
      const text = await readFile(path, "utf8").catch(() => "");
      if (allowed.some((rx) => rx.test(rel))) continue;
      for (const pattern of patterns) {
        if (pattern.test(text)) findings.push(`${rel}: possivel segredo (${pattern})`);
      }
    }
  }
}

await walk(root);
if (findings.length) {
  console.error(findings.join("\n"));
  process.exit(1);
}
console.log("Nenhum segredo conhecido encontrado.");
