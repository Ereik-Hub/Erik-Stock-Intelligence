/**
 * Safe CSV / Excel (.xls HTML-escaped) / Print-PDF export helpers.
 * Neutralizes CSV formula-injection characters (=, +, -, @, \t, \r) and escapes HTML entities.
 */

export function sanitizeCsvCell(raw: string | number | null | undefined): string {
  const s = raw === null || raw === undefined ? '' : String(raw);
  const safe = /^[=+\-@\t\r]/.test(s) ? `'${s}` : s;
  return `"${safe.replace(/"/g, '""')}"`;
}

export function escapeHtmlCell(raw: string | number | null | undefined): string {
  const s = raw === null || raw === undefined ? '' : String(raw);
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function triggerBlobDownload(content: string, mime: string, filename: string) {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1500);
}

export function downloadCsvTable(
  filename: string,
  headers: string[],
  rows: Array<Array<string | number | null | undefined>>,
) {
  const lines = [
    headers.map((h) => sanitizeCsvCell(h)).join(','),
    ...rows.map((r) => r.map((c) => sanitizeCsvCell(c)).join(',')),
  ];
  triggerBlobDownload(lines.join('\r\n'), 'text/csv;charset=utf-8;', filename);
}

export function downloadExcelTable(
  filename: string,
  title: string,
  headers: string[],
  rows: Array<Array<string | number | null | undefined>>,
) {
  const th = headers.map((h) => `<th>${escapeHtmlCell(h)}</th>`).join('');
  const trs = rows
    .map(
      (r) =>
        `<tr>${r.map((c) => `<td>${escapeHtmlCell(c)}</td>`).join('')}</tr>`,
    )
    .join('');

  const html = `<!DOCTYPE html>
<html>
<head><meta charset="utf-8"><title>${escapeHtmlCell(title)}</title></head>
<body>
<table>
  <thead><tr>${th}</tr></thead>
  <tbody>${trs}</tbody>
</table>
</body>
</html>`;
  triggerBlobDownload(html, 'application/vnd.ms-excel;charset=utf-8;', filename);
}

/**
 * Clean printable summary via browser Print-to-PDF without external window popups
 * (safe inside sandboxed iframes — renders print stylesheet directly).
 */
export function triggerPrintExport() {
  if (typeof window !== 'undefined' && typeof window.print === 'function') {
    window.print();
  }
}
