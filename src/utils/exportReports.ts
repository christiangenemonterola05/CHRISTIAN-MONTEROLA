import { buildCsvString } from '../accounting/engine';

function triggerDownload(filename: string, content: string, mimeType: string): void {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  document.body.removeChild(anchor);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function downloadCsvReport(
  filename: string,
  headers: string[],
  rows: (string | number)[][],
): void {
  const csv = buildCsvString(headers, rows);
  triggerDownload(filename, csv, 'text/csv;charset=utf-8;');
}

export function downloadJsonReport(filename: string, payload: unknown): void {
  const json = JSON.stringify(payload, null, 2);
  triggerDownload(filename, json, 'application/json;charset=utf-8;');
}

export function downloadHtmlStatementReport(
  filename: string,
  title: string,
  subtitle: string,
  sections: { heading: string; headers: string[]; rows: (string | number)[][] }[],
): void {
  const escapeHtml = (val: string | number) =>
    String(val)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;');

  const sectionMarkup = sections
    .map(
      (sec) => `
      <section style="margin-bottom:28px;">
        <h2 style="font-size:15px;font-weight:600;color:#0f172a;border-bottom:1px solid #cbd5e1;padding-bottom:6px;margin-bottom:10px;">${escapeHtml(sec.heading)}</h2>
        <table style="width:100%;border-collapse:collapse;font-size:13px;">
          <thead>
            <tr>
              ${sec.headers
                .map(
                  (h, idx) =>
                    `<th style="text-align:${idx === sec.headers.length - 1 ? 'right' : 'left'};padding:8px 10px;border-bottom:2px solid #94a3b8;color:#334155;">${escapeHtml(h)}</th>`,
                )
                .join('')}
            </tr>
          </thead>
          <tbody>
            ${sec.rows
              .map(
                (r) => `
              <tr>
                ${r
                  .map(
                    (cell, idx) =>
                      `<td style="text-align:${idx === r.length - 1 ? 'right' : 'left'};padding:7px 10px;border-bottom:1px solid #e2e8f0;font-variant-numeric:tabular-nums;">${escapeHtml(cell)}</td>`,
                  )
                  .join('')}
              </tr>`,
              )
              .join('')}
          </tbody>
        </table>
      </section>`,
    )
    .join('');

  const html = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <title>${escapeHtml(title)}</title>
</head>
<body style="font-family:system-ui,-apple-system,sans-serif;max-width:860px;margin:40px auto;padding:0 24px;color:#0f172a;">
  <header style="margin-bottom:28px;border-bottom:2px solid #0f172a;padding-bottom:12px;">
    <div style="font-size:12px;color:#475569;margin-bottom:4px;">LedgerTerminal Financial Report</div>
    <h1 style="margin:0;font-size:22px;">${escapeHtml(title)}</h1>
    <p style="margin:4px 0 0;font-size:13px;color:#475569;">${escapeHtml(subtitle)}</p>
  </header>
  ${sectionMarkup}
</body>
</html>`;

  triggerDownload(filename, html, 'text/html;charset=utf-8;');
}
