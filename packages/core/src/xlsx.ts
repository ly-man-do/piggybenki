import { strFromU8, strToU8, unzipSync, zipSync } from "fflate";
import { addDays, daysBetween, type ISODate } from "./dates.ts";

/** Excel counts days from here. */
const EPOCH = "1899-12-30";
export const fromSerial = (n: number): ISODate => addDays(EPOCH, Math.floor(n));

export type Cell = string | number;
/** Cells by position, such as "C4". Empty cells are missing. */
export type Sheet = Map<string, Cell>;

const unescape = (s: string) => s.replace(/&(?:#x([\da-f]+)|#(\d+)|(\w+));/gi, (all, hex, dec, name) =>
  hex ? String.fromCodePoint(parseInt(hex, 16)) : dec ? String.fromCodePoint(Number(dec)) : ({ amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" } as Record<string, string>)[name] ?? all);
const attribute = (tag: string, name: string) => new RegExp(`(?:^|\\s)${name}="([^"]*)"`).exec(tag)?.[1];
const textOf = (xml: string) => [...xml.matchAll(/<t(?:\s[^>]*)?>([\s\S]*?)<\/t>/g)].map((m) => unescape(m[1]!)).join("");

/** Reads the values on each sheet. Formulas give their last saved result. */
export function readXlsx(bytes: Uint8Array): Map<string, Sheet> {
  let files: Record<string, Uint8Array>;
  try {
    files = unzipSync(bytes, { filter: (f) => /^xl\/(workbook\.xml|sharedStrings\.xml|_rels\/workbook\.xml\.rels|worksheets\/[^/]+\.xml)$/.test(f.name) && f.originalSize < 50_000_000 });
  } catch {
    throw new Error("This file is not an Excel workbook (.xlsx).");
  }
  const read = (path: string) => (files[path] ? strFromU8(files[path]) : "");
  const workbook = read("xl/workbook.xml");
  if (!workbook) throw new Error("This file is not an Excel workbook (.xlsx).");
  const strings = [...read("xl/sharedStrings.xml").matchAll(/<si(?:\s[^>]*)?>([\s\S]*?)<\/si>/g)].map((m) => textOf(m[1]!));
  const targets = new Map([...read("xl/_rels/workbook.xml.rels").matchAll(/<Relationship\s([^>]*)>/g)].map((m) => [attribute(m[1]!, "Id"), attribute(m[1]!, "Target")]));
  const sheets = new Map<string, Sheet>();
  for (const [, tag] of workbook.matchAll(/<sheet\s([^>]*)>/g)) {
    const target = targets.get(attribute(tag!, "r:id"))?.replace(/^\/?(xl\/)?/, "");
    const cells: Sheet = new Map();
    for (const [, attrs, body] of read(`xl/${target}`).matchAll(/<c\s([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
      const ref = attribute(attrs!, "r");
      if (!ref || !body) continue;
      const type = attribute(attrs!, "t");
      const raw = /<v(?:\s[^>]*)?>([\s\S]*?)<\/v>/.exec(body)?.[1];
      const value = type === "inlineStr" ? textOf(body) : raw === undefined ? undefined : type === "s" ? strings[Number(raw)] : type === "str" || type === "e" ? unescape(raw) : Number(raw);
      if (value !== undefined && value !== "") cells.set(ref, value);
    }
    sheets.set(unescape(attribute(tag!, "name") ?? ""), cells);
  }
  return sheets;
}

export type ColumnType = "text" | "date" | "money" | "number";
export interface Table { name: string; columns: { name: string; type: ColumnType }[]; rows: (string | number | null)[][] }

const escape = (s: string) => s.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);
export const columnName = (i: number): string => (i >= 26 ? columnName(Math.floor(i / 26) - 1) : "") + String.fromCharCode(65 + (i % 26));
const HEAD = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
const MAIN = "http://schemas.openxmlformats.org/spreadsheetml/2006/main";
const RELS = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
const WIDTH: Record<ColumnType, number> = { text: 24, date: 13, money: 13, number: 12 };

/** Money arrives in cents and is written as an amount. Text is always stored as text, never as a formula. */
export function writeXlsx(tables: Table[]): Uint8Array {
  const sheet = (t: Table) => {
    const text = (ref: string, v: string, style = 0) => `<c r="${ref}" t="inlineStr"${style ? ` s="${style}"` : ""}><is><t xml:space="preserve">${escape(v)}</t></is></c>`;
    const rows = t.rows.map((row, r) => `<row r="${r + 2}">${row.map((v, c) => {
      const ref = `${columnName(c)}${r + 2}`;
      const type = t.columns[c]!.type;
      if (v === null) return "";
      if (type === "money") return `<c r="${ref}" s="3"><v>${(v as number) / 100}</v></c>`;
      if (type === "date") return `<c r="${ref}" s="2"><v>${daysBetween(EPOCH, v as string)}</v></c>`;
      return typeof v === "number" ? `<c r="${ref}"><v>${v}</v></c>` : text(ref, v);
    }).join("")}</row>`).join("");
    return `${HEAD}<worksheet xmlns="${MAIN}"><sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews>` +
      `<cols>${t.columns.map((c, i) => `<col min="${i + 1}" max="${i + 1}" width="${WIDTH[c.type]}" customWidth="1"/>`).join("")}</cols>` +
      `<sheetData><row r="1">${t.columns.map((c, i) => text(`${columnName(i)}1`, c.name, 1)).join("")}</row>${rows}</sheetData></worksheet>`;
  };
  const files: Record<string, string> = {
    "[Content_Types].xml": `${HEAD}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>${tables.map((_, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join("")}</Types>`,
    "_rels/.rels": `${HEAD}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="${RELS}/officeDocument" Target="xl/workbook.xml"/></Relationships>`,
    "xl/workbook.xml": `${HEAD}<workbook xmlns="${MAIN}" xmlns:r="${RELS}"><sheets>${tables.map((t, i) => `<sheet name="${escape(t.name)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join("")}</sheets></workbook>`,
    "xl/_rels/workbook.xml.rels": `${HEAD}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${tables.map((_, i) => `<Relationship Id="rId${i + 1}" Type="${RELS}/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join("")}<Relationship Id="rId${tables.length + 1}" Type="${RELS}/styles" Target="styles.xml"/></Relationships>`,
    "xl/styles.xml": `${HEAD}<styleSheet xmlns="${MAIN}"><numFmts count="1"><numFmt numFmtId="164" formatCode="yyyy\\-mm\\-dd"/></numFmts><fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font></fonts><fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills><borders count="1"><border/></borders><cellStyleXfs count="1"><xf/></cellStyleXfs><cellXfs count="4"><xf/><xf fontId="1" applyFont="1"/><xf numFmtId="164" applyNumberFormat="1"/><xf numFmtId="4" applyNumberFormat="1"/></cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>`,
  };
  tables.forEach((t, i) => { files[`xl/worksheets/sheet${i + 1}.xml`] = sheet(t); });
  return zipSync(Object.fromEntries(Object.entries(files).map(([k, v]) => [k, strToU8(v)])));
}

/** Spreadsheet apps run text that starts with these as a formula, so it gets a leading apostrophe. */
const guard = (s: string) => (/^[=+\-@\t\r]/.test(s) ? `'${s}` : s);
const quote = (s: string) => (/[",\r\n]/.test(s) ? `"${s.replaceAll('"', '""')}"` : s);
export const toCsv = (t: Table): string =>
  [t.columns.map((c) => quote(c.name)), ...t.rows.map((r) => r.map((v, i) => {
    if (v === null) return "";
    if (t.columns[i]!.type === "money") return ((v as number) / 100).toFixed(2);
    return typeof v === "number" ? String(v) : quote(guard(v));
  }))].map((r) => `${r.join(",")}\r\n`).join("");

/** One CSV file per table. The mark at the start tells Excel the text is UTF-8. */
export const writeCsvZip = (tables: Table[]): Uint8Array => zipSync(Object.fromEntries(tables.map((t) => [`${t.name}.csv`, strToU8(`\ufeff${toCsv(t)}`)])));
