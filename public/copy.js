import { UNITS, formatNumber } from './model.js';
import { GOAL_NAME, WANTED_LABEL, boardsLine, describeCut, describeResult, goalKey, placementTable } from './drawing.js';

// A spreadsheet runs a pasted cell that starts with =, +, - or @ as a formula, so those cells get a leading apostrophe.
function cell(value) {
  const s = String(value).replace(/[\t\r\n]+/g, ' ');
  return /^[=+\-@]/.test(s) ? `'${s}` : s;
}

const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

// Tab-separated rows paste into Excel, Sheets and Numbers as cells.
export function toTsv(result, problem) {
  return `${placementTable(result, problem).map((row) => row.map(cell).join('\t')).join('\n')}\n`;
}

// The same rows as an HTML table, for editors that paste rich text (Google Docs, Word).
export function toHtmlTable(result, problem) {
  const [head, ...body] = placementTable(result, problem).map((row) => row.map((v) => esc(cell(v))));
  const tr = (cells, tag) => `<tr>${cells.map((c) => `<${tag}>${c}</${tag}>`).join('')}</tr>`;
  return `<meta charset="utf-8"><table><thead>${tr(head, 'th')}</thead><tbody>${body.map((r) => tr(r, 'td')).join('')}</tbody></table>`;
}

// A plain-text summary that reads well in a chat message or an email.
export function cutListText(result, problem) {
  const { units, groups, rows, stats } = describeResult(result, problem);
  const u = UNITS[units].label;
  const fmt = (v) => formatNumber(v, units);
  const s = problem.settings;
  const lines = [
    result.message,
    stats.map(([k, v]) => `${k} ${v}`).join(' · '),
    '',
    `Goal: ${GOAL_NAME[goalKey(problem.goal)]}`,
    `Boards: ${boardsLine(problem)}`,
    `Kerf ${fmt(s.kerf)} ${u}, edge trim ${fmt(s.edgeTrim)} ${u}, ${s.cutStyle === 'free' ? 'CNC cuts' : 'saw cuts'}`,
    '',
    `Pieces (${WANTED_LABEL[goalKey(problem.goal)].toLowerCase()} / placed):`,
    ...rows.map((r) => `${r.part.code}  ${r.part.name}, ${fmt(r.part.width)} × ${fmt(r.part.height)} ${u}: ${r.wanted} / ${r.placed}${r.note ? `, ${r.note.toLowerCase()}` : ''}`),
  ];
  for (const g of groups) {
    lines.push('', `${g.title}${g.count > 1 ? ` (same layout × ${g.count})` : ''}: ${g.meta}`);
    lines.push(g.legend.map(({ part, count }) => `${part.code} ${part.name} × ${count}`).join(', '));
    if (g.sheet.cuts?.length) {
      lines.push('Cut sequence:');
      g.sheet.cuts.forEach((c, i) => lines.push(`${i + 1}. ${describeCut(c, units, false)}`));
    }
  }
  return `${lines.join('\n')}\n`;
}
