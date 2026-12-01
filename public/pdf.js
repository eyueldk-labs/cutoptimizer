// A minimal PDF 1.4 writer: Helvetica and Helvetica-Bold in WinAnsi encoding, filled and stroked
// rectangles, lines, and text (optionally turned 90°). Coordinates are in points with y pointing down.

const WIDTHS = {
  regular: [278, 278, 355, 556, 556, 889, 667, 191, 333, 333, 389, 584, 278, 333, 278, 278, 556, 556, 556, 556, 556, 556, 556, 556, 556, 556, 278, 278, 584, 584, 584, 556, 1015, 667, 667, 722, 722, 667, 611, 778, 722, 278, 500, 667, 556, 833, 722, 778, 667, 778, 722, 667, 611, 722, 667, 944, 667, 667, 611, 278, 278, 278, 469, 556, 333, 556, 556, 500, 556, 556, 278, 556, 556, 222, 222, 500, 222, 833, 556, 556, 556, 556, 333, 500, 278, 556, 500, 722, 500, 500, 500, 334, 260, 334, 584],
  bold: [278, 333, 474, 556, 556, 889, 722, 238, 333, 333, 389, 584, 278, 333, 278, 278, 556, 556, 556, 556, 556, 556, 556, 556, 556, 556, 333, 333, 584, 584, 584, 611, 975, 722, 722, 722, 722, 667, 611, 778, 722, 278, 556, 722, 611, 833, 722, 778, 667, 778, 722, 667, 611, 722, 667, 944, 667, 667, 611, 333, 278, 333, 584, 556, 333, 556, 611, 556, 611, 556, 333, 611, 611, 278, 278, 556, 278, 889, 611, 611, 611, 611, 389, 556, 333, 611, 556, 778, 556, 556, 500, 389, 280, 389, 584],
};

// WinAnsi code points outside Latin-1, with their widths (regular, bold).
const EXTRA = {
  '–': [0x96, 556, 556], '—': [0x97, 1000, 1000], '…': [0x85, 1000, 1000], '‘': [0x91, 222, 278], '’': [0x92, 222, 278],
  '“': [0x93, 333, 500], '”': [0x94, 333, 500], '•': [0x95, 350, 350], '€': [0x80, 556, 556], '′': [0x27, 191, 238], '″': [0x22, 355, 474],
};
const LATIN1_WIDTH = { '×': 584, '·': 278, '²': 333, '°': 400, '±': 584, '½': 834, '¼': 834, '¾': 834 };

function encodeChar(ch) {
  if (EXTRA[ch]) return EXTRA[ch][0];
  const code = ch.codePointAt(0);
  if (code >= 32 && code <= 126) return code;
  if (code >= 0xa0 && code <= 0xff) return code;
  return 0x3f;
}

function charWidth(ch, bold) {
  if (EXTRA[ch]) return EXTRA[ch][bold ? 2 : 1];
  const code = encodeChar(ch);
  if (code >= 32 && code <= 126) return WIDTHS[bold ? 'bold' : 'regular'][code - 32];
  return LATIN1_WIDTH[ch] ?? 556;
}

export function textWidth(text, size, bold = false) {
  let w = 0;
  for (const ch of String(text)) w += charWidth(ch, bold);
  return (w * size) / 1000;
}

function pdfString(text) {
  let out = '(';
  for (const ch of String(text)) {
    const c = encodeChar(ch);
    if (c === 0x28 || c === 0x29 || c === 0x5c) out += `\\${String.fromCharCode(c)}`;
    else if (c < 32 || c > 126) out += `\\${c.toString(8).padStart(3, '0')}`;
    else out += String.fromCharCode(c);
  }
  return `${out})`;
}

const n = (v) => (Math.round(v * 100) / 100).toString();

function rgb(hex) {
  const v = Number.parseInt(hex.slice(1), 16);
  return [(v >> 16) & 255, (v >> 8) & 255, v & 255].map((c) => n(c / 255)).join(' ');
}

export function createPdf({ width = 595.28, height = 841.89, title = '' } = {}) {
  const pages = [];
  let ops = null;
  const y = (v) => height - v;

  const doc = {
    width,
    height,
    addPage() {
      ops = [];
      pages.push(ops);
    },
    rect(x, top, w, h, { fill, stroke, lineWidth = 0.5 } = {}) {
      if (!fill && !stroke) return;
      const parts = ['q'];
      if (fill) parts.push(`${rgb(fill)} rg`);
      if (stroke) parts.push(`${rgb(stroke)} RG ${n(lineWidth)} w`);
      parts.push(`${n(x)} ${n(y(top + h))} ${n(w)} ${n(h)} re`, fill && stroke ? 'B' : fill ? 'f' : 'S', 'Q');
      ops.push(parts.join(' '));
    },
    line(x1, y1, x2, y2, { stroke = '#000000', lineWidth = 0.5 } = {}) {
      ops.push(`q ${rgb(stroke)} RG ${n(lineWidth)} w ${n(x1)} ${n(y(y1))} m ${n(x2)} ${n(y(y2))} l S Q`);
    },
    // (x, baseline) is where the text starts, or its centre or end for the other alignments.
    text(text, x, baseline, { size = 10, bold = false, color = '#000000', align = 'left', turned = false } = {}) {
      const w = textWidth(text, size, bold);
      const shift = align === 'center' ? w / 2 : align === 'right' ? w : 0;
      const font = bold ? '/F2' : '/F1';
      const matrix = turned ? `0 1 -1 0 ${n(x)} ${n(y(baseline) - shift)}` : `1 0 0 1 ${n(x - shift)} ${n(y(baseline))}`;
      ops.push(`BT ${rgb(color)} rg ${font} ${n(size)} Tf ${matrix} Tm ${pdfString(text)} Tj ET`);
    },
    toBytes() {
      const objects = [];
      const add = (body) => objects.push(body);
      const catalog = add('');
      const pagesObj = add('');
      const regular = add('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>');
      const bold = add('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>');
      const kids = pages.map((page) => {
        const stream = page.join('\n');
        const contents = add(`<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`);
        return add(`<< /Type /Page /Parent ${pagesObj} 0 R /MediaBox [0 0 ${n(width)} ${n(height)}] /Resources << /Font << /F1 ${regular} 0 R /F2 ${bold} 0 R >> >> /Contents ${contents} 0 R >>`);
      });
      objects[catalog - 1] = `<< /Type /Catalog /Pages ${pagesObj} 0 R >>`;
      objects[pagesObj - 1] = `<< /Type /Pages /Kids [${kids.map((k) => `${k} 0 R`).join(' ')}] /Count ${kids.length} >>`;
      const info = add(`<< /Title ${pdfString(title)} /Producer (Cut Optimizer) >>`);
      let out = '%PDF-1.4\n%\xe2\xe3\xcf\xd3\n';
      const offsets = objects.map((body, i) => {
        const at = out.length;
        out += `${i + 1} 0 obj\n${body}\nendobj\n`;
        return at;
      });
      const xref = out.length;
      out += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${offsets.map((o) => `${String(o).padStart(10, '0')} 00000 n \n`).join('')}`;
      out += `trailer\n<< /Size ${objects.length + 1} /Root ${catalog} 0 R /Info ${info} 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
      return Uint8Array.from(out, (c) => c.charCodeAt(0));
    },
  };
  return doc;
}
