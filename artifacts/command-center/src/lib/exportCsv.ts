export type CsvColumn<T> = {
  header: string;
  accessor: (row: T) => string | number | boolean | null | undefined;
};

export function escapeCell(value: string | number | boolean | null | undefined): string {
  if (value === null || value === undefined) return "";
  let str = String(value);
  // Neutralize CSV formula injection: cells starting with =, +, -, @, or
  // control chars can execute as formulas in spreadsheet software.
  if (/^[=+\-@\t\r]/.test(str)) {
    str = `'${str}`;
  }
  if (/[",\n\r]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

/**
 * Build CSV text from rows and a column spec, then trigger a client-side
 * download. No backend involvement — purely browser-side.
 *
 * Returns `true` when the download was triggered, or `false` when the rows
 * array was empty (no Blob is created and no download is initiated).
 * Callers should surface a user-visible message when `false` is returned.
 */
export function exportToCsv<T>(
  filename: string,
  rows: T[],
  columns: CsvColumn<T>[],
): boolean {
  if (rows.length === 0) {
    return false;
  }

  const headerLine = columns.map((c) => escapeCell(c.header)).join(",");
  const dataLines = rows.map((row) =>
    columns.map((c) => escapeCell(c.accessor(row))).join(","),
  );
  const csv = [headerLine, ...dataLines].join("\r\n");

  let url: string | undefined;
  try {
    const blob = new Blob([`\uFEFF${csv}`], { type: "text/csv;charset=utf-8;" });
    url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    const stamp = new Date().toISOString().slice(0, 10);
    link.href = url;
    link.download = filename.endsWith(".csv")
      ? filename
      : `${filename}-${stamp}.csv`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    return true;
  } catch {
    return false;
  } finally {
    if (url !== undefined) {
      URL.revokeObjectURL(url);
    }
  }
}
