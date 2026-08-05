// CSV parsing for the Global Competitors bulk-import dialog.
// Kept in a plain lib module (no React deps) so it can be unit-tested.

export type CsvRow = { name: string; url: string; location: string | null; state: string | null };

// Minimal RFC-4180 CSV parser (quoted fields, doubled quotes, CRLF).
export function parseCsvCells(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let inQuotes = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          cell += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        cell += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ",") {
      row.push(cell);
      cell = "";
    } else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && text[i + 1] === "\n") i++;
      row.push(cell);
      cell = "";
      rows.push(row);
      row = [];
    } else {
      cell += ch;
    }
  }
  if (cell.length > 0 || row.length > 0) {
    row.push(cell);
    rows.push(row);
  }
  return rows.filter((r) => r.some((c) => c.trim() !== ""));
}

// Parse CSV text into competitor rows. Columns: name,url,location,state.
// A header row (first cell "name") is detected and skipped; header order is
// respected when present, otherwise positional order is assumed.
export function parseCompetitorCsv(text: string): { rows: CsvRow[]; badLines: number } {
  const cells = parseCsvCells(text);
  if (cells.length === 0) return { rows: [], badLines: 0 };

  let colIndex = { name: 0, url: 1, location: 2, state: 3 };
  let dataRows = cells;
  const first = cells[0].map((c) => c.trim().toLowerCase());
  if (first.includes("name") && first.includes("url")) {
    colIndex = {
      name: first.indexOf("name"),
      url: first.indexOf("url"),
      location: first.indexOf("location"),
      state: first.indexOf("state"),
    };
    dataRows = cells.slice(1);
  }

  const rows: CsvRow[] = [];
  let badLines = 0;
  for (const r of dataRows) {
    const name = (r[colIndex.name] ?? "").trim();
    const url = (r[colIndex.url] ?? "").trim();
    if (!name || !url) {
      badLines++;
      continue;
    }
    rows.push({
      name,
      url,
      location: colIndex.location >= 0 ? (r[colIndex.location] ?? "").trim() || null : null,
      state: colIndex.state >= 0 ? (r[colIndex.state] ?? "").trim() || null : null,
    });
  }
  return { rows, badLines };
}
