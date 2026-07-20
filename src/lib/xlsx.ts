export interface XlsxSheet {
  name: string;
  data: unknown[][];
}

interface ZipEntry {
  name: string;
  compression: number;
  compressedSize: number;
  localOffset: number;
}

const textDecoder = new TextDecoder("utf-8");

export async function readXlsxWorkbook(file: Blob): Promise<XlsxSheet[]> {
  const buffer = await file.arrayBuffer();
  const entries = readZipEntries(buffer);
  const workbookXml = await readZipText(buffer, entries, "xl/workbook.xml");
  const relsXml = await readZipText(buffer, entries, "xl/_rels/workbook.xml.rels");
  const sharedStringsXml = entries.has("xl/sharedStrings.xml") ? await readZipText(buffer, entries, "xl/sharedStrings.xml") : "";
  const sharedStrings = parseSharedStrings(sharedStringsXml);
  const relationships = parseRelationships(relsXml);
  const sheets = parseWorkbookSheets(workbookXml);
  const parsed: XlsxSheet[] = [];

  for (const sheet of sheets) {
    const target = relationships.get(sheet.rid);
    if (!target) continue;
    const path = normalizeWorkbookTarget(target);
    if (!entries.has(path)) continue;
    const xml = await readZipText(buffer, entries, path);
    parsed.push({ name: sheet.name, data: parseSheet(xml, sharedStrings) });
  }

  return parsed;
}

function readZipEntries(buffer: ArrayBuffer) {
  const view = new DataView(buffer);
  const entries = new Map<string, ZipEntry>();
  const eocd = findEndOfCentralDirectory(view);
  const totalEntries = view.getUint16(eocd + 10, true);
  const centralDirectoryOffset = view.getUint32(eocd + 16, true);
  let offset = centralDirectoryOffset;

  for (let index = 0; index < totalEntries; index += 1) {
    if (view.getUint32(offset, true) !== 0x02014b50) break;
    const compression = view.getUint16(offset + 10, true);
    const compressedSize = view.getUint32(offset + 20, true);
    const fileNameLength = view.getUint16(offset + 28, true);
    const extraLength = view.getUint16(offset + 30, true);
    const commentLength = view.getUint16(offset + 32, true);
    const localOffset = view.getUint32(offset + 42, true);
    const nameBytes = new Uint8Array(buffer, offset + 46, fileNameLength);
    const name = textDecoder.decode(nameBytes).replace(/\\/g, "/");
    entries.set(name, { name, compression, compressedSize, localOffset });
    offset += 46 + fileNameLength + extraLength + commentLength;
  }

  return entries;
}

function findEndOfCentralDirectory(view: DataView) {
  const min = Math.max(0, view.byteLength - 66000);
  for (let offset = view.byteLength - 22; offset >= min; offset -= 1) {
    if (view.getUint32(offset, true) === 0x06054b50) return offset;
  }
  throw new Error("Arquivo XLSX invalido.");
}

async function readZipText(buffer: ArrayBuffer, entries: Map<string, ZipEntry>, path: string) {
  const entry = entries.get(path);
  if (!entry) throw new Error(`Arquivo interno ausente no XLSX: ${path}`);
  const bytes = await readZipEntry(buffer, entry);
  return textDecoder.decode(bytes);
}

async function readZipEntry(buffer: ArrayBuffer, entry: ZipEntry) {
  const view = new DataView(buffer);
  const localOffset = entry.localOffset;
  if (view.getUint32(localOffset, true) !== 0x04034b50) throw new Error("Entrada XLSX invalida.");
  const fileNameLength = view.getUint16(localOffset + 26, true);
  const extraLength = view.getUint16(localOffset + 28, true);
  const dataStart = localOffset + 30 + fileNameLength + extraLength;
  const compressed = buffer.slice(dataStart, dataStart + entry.compressedSize);

  if (entry.compression === 0) return new Uint8Array(compressed);
  if (entry.compression !== 8) throw new Error("Compressao XLSX nao suportada.");
  if (typeof DecompressionStream === "undefined") {
    throw new Error("Leitura de XLSX nao suportada neste Windows/WebView. Use CSV ou texto colado.");
  }

  const stream = new Blob([compressed]).stream().pipeThrough(new DecompressionStream("deflate-raw"));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

function parseRelationships(xml: string) {
  const rels = new Map<string, string>();
  for (const match of xml.matchAll(/<Relationship\b[^>]*>/g)) {
    const tag = match[0];
    const id = readAttribute(tag, "Id");
    const target = readAttribute(tag, "Target");
    if (id && target) rels.set(id, target);
  }
  return rels;
}

function parseWorkbookSheets(xml: string) {
  const sheets: Array<{ name: string; rid: string }> = [];
  for (const match of xml.matchAll(/<sheet\b[^>]*>/g)) {
    const tag = match[0];
    const name = decodeXml(readAttribute(tag, "name"));
    const rid = readAttribute(tag, "r:id");
    if (name && rid) sheets.push({ name, rid });
  }
  return sheets;
}

function parseSharedStrings(xml: string) {
  const strings: string[] = [];
  for (const match of xml.matchAll(/<si\b[\s\S]*?<\/si>/g)) {
    strings.push(readInlineText(match[0]));
  }
  return strings;
}

function parseSheet(xml: string, sharedStrings: string[]) {
  const rows: unknown[][] = [];
  for (const rowMatch of xml.matchAll(/<row\b[^>]*>([\s\S]*?)<\/row>/g)) {
    const cells: unknown[] = [];
    let nextIndex = 0;
    for (const cellMatch of rowMatch[1].matchAll(/<c\b([^>]*)>([\s\S]*?)<\/c>/g)) {
      const attrs = `<c ${cellMatch[1]}>`;
      const body = cellMatch[2];
      const ref = readAttribute(attrs, "r");
      const type = readAttribute(attrs, "t");
      const columnIndex = ref ? columnNameToIndex(ref.replace(/\d+$/g, "")) : nextIndex;
      cells[columnIndex] = readCellValue(body, type, sharedStrings);
      nextIndex = columnIndex + 1;
    }
    if (cells.some((cell) => String(cell ?? "").trim())) rows.push(cells);
  }
  return rows;
}

function readCellValue(body: string, type: string, sharedStrings: string[]) {
  if (type === "inlineStr") return readInlineText(body);
  const value = body.match(/<v[^>]*>([\s\S]*?)<\/v>/)?.[1] ?? "";
  if (!value) return "";
  if (type === "s") return sharedStrings[Number(value)] ?? "";
  if (type === "b") return value === "1";
  return decodeXml(value);
}

function readInlineText(xml: string) {
  return Array.from(xml.matchAll(/<t\b[^>]*>([\s\S]*?)<\/t>/g))
    .map((match) => decodeXml(match[1]))
    .join("");
}

function normalizeWorkbookTarget(target: string) {
  const clean = target.replace(/\\/g, "/").replace(/^\//, "");
  if (clean.startsWith("xl/")) return clean;
  return `xl/${clean.replace(/^\.\//, "")}`;
}

function columnNameToIndex(column: string) {
  return column
    .toUpperCase()
    .split("")
    .reduce((total, char) => total * 26 + char.charCodeAt(0) - 64, 0) - 1;
}

function readAttribute(tag: string, name: string) {
  const escaped = name.replace(":", "\\:");
  const match = tag.match(new RegExp(`\\b${escaped}="([^"]*)"`, "i"));
  return match?.[1] ?? "";
}

function decodeXml(value: string) {
  return value
    .replace(/&quot;/g, "\"")
    .replace(/&apos;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&amp;/g, "&");
}
