/* CSV reading and writing.
 * parse(text, delimiter?) -> rows (arrays of strings). Handles quotes, doubled
 * quotes, line breaks inside quotes, a UTF-8 BOM, and detects the delimiter
 * (comma, semicolon as in German Excel, or tab) when none is given.
 * stringify(rows, delimiter = ',') -> text with CRLF line ends (Excel-friendly). */
(function (FC) {
  'use strict';

  /** The delimiter occurring most often (outside quotes) in the first line. */
  function detectDelimiter(text) {
    const first = text.split(/\r?\n/).find((l) => l.trim()) || '';
    let best = ',', bestCount = 0;
    for (const d of [',', ';', '\t']) {
      let n = 0, q = false;
      for (const c of first) { if (c === '"') q = !q; else if (c === d && !q) n++; }
      if (n > bestCount) { best = d; bestCount = n; }
    }
    return best;
  }

  function parse(text, delimiter) {
    text = String(text).replace(/^﻿/, '');
    const d = delimiter || detectDelimiter(text);
    const rows = [];
    let row = [];
    let cell = '';
    let inQuotes = false;
    for (let i = 0; i < text.length; i++) {
      const c = text[i];
      if (inQuotes) {
        if (c === '"') {
          if (text[i + 1] === '"') { cell += '"'; i++; } else inQuotes = false;
        } else cell += c;
      } else if (c === '"' && cell.trim() === '') {
        inQuotes = true;
        cell = '';
      } else if (c === d) {
        row.push(cell);
        cell = '';
      } else if (c === '\n' || c === '\r') {
        if (c === '\r' && text[i + 1] === '\n') i++;
        row.push(cell);
        rows.push(row);
        row = [];
        cell = '';
      } else cell += c;
    }
    if (cell !== '' || row.length) { row.push(cell); rows.push(row); }
    return rows.map((r) => r.map((s) => s.trim())).filter((r) => r.some((s) => s !== ''));
  }

  function quote(v, d) {
    const s = v === null || v === undefined ? '' : String(v);
    return /["\r\n]/.test(s) || s.indexOf(d) >= 0 || /^\s|\s$/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
  }

  function stringify(rows, delimiter) {
    const d = delimiter || ',';
    return rows.map((r) => r.map((v) => quote(v, d)).join(d)).join('\r\n') + '\r\n';
  }

  FC.csv = { parse, stringify, detectDelimiter };
})(self.FC);
