/** Client-side CSV helpers (UTF-8 with BOM so Excel opens Thai text correctly). */

/** Neutralises spreadsheet formula injection (=, +, -, @, tab, CR, LF, and leading whitespace/ASCII control chars) and quotes the cell (F25). */
export function csvCell(value: unknown): string {
  let s = value === null || value === undefined ? '' : String(value);
  // eslint-disable-next-line no-control-regex
  if (/^[\s\x00-\x1f]*[=+\-@]|^[\t\r\n]/.test(s)) s = `'${s}`;
  return `"${s.replace(/"/g, '""')}"`;
}

export function toCsv(headers: string[], rows: unknown[][]): string {
  const lines = [headers.map(csvCell).join(',')];
  for (const row of rows) lines.push(row.map(csvCell).join(','));
  return lines.join('\r\n');
}

export function downloadCsv(filename: string, headers: string[], rows: unknown[][]): void {
  const blob = new Blob(['\uFEFF', toCsv(headers, rows)], { type: 'text/csv;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}
