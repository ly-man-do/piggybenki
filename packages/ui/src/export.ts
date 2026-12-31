import { writeCsvZip, writeXlsx } from "@piggybenki/core/workbook";
import { call } from "./client.ts";

/** Builds the file in the browser and saves it. */
export async function downloadExport(kind: "xlsx" | "csv"): Promise<void> {
  const tables = await call("exportData", {});
  const [bytes, type, extension] = kind === "xlsx"
    ? [writeXlsx(tables), "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", "xlsx"] as const
    : [writeCsvZip(tables), "application/zip", "csv.zip"] as const;
  const url = URL.createObjectURL(new Blob([bytes as Uint8Array<ArrayBuffer>], { type }));
  const link = Object.assign(document.createElement("a"), { href: url, download: `piggybenki-export.${extension}` });
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}
