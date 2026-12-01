import { cutListText, toHtmlTable, toTsv } from '@/lib/copy.js';
import type { ExportFormat } from '@/lib/export.js';
import * as M from '@/lib/model.js';
import type { Job } from '@/lib/model.js';
import { notify } from './notify';
import type { Shown } from './store';

const loadExport = () => import('@/lib/export.js');

/*
 * Safari only lets a page write to the clipboard while it is still handling the click, so every copy here calls
 * clipboard.write before its first await. The image is rendered ahead (when the Copy menu opens) and handed over
 * as a ready Blob; if it is not ready yet, the pending Promise goes into the ClipboardItem instead, which Safari,
 * Chrome and Firefox 127+ all accept.
 */
let image: { shown: Shown; blob: Promise<Blob>; ready: Blob | null } | null = null;

export function prepareImage(shown: Shown): Promise<Blob> {
  if (image?.shown === shown) return image.blob;
  const entry: NonNullable<typeof image> = { shown, ready: null, blob: loadExport().then((ex) => ex.toPng(shown.result, shown.problem)) };
  entry.blob.then(
    (blob) => { entry.ready = blob; },
    () => { if (image === entry) image = null; },
  );
  image = entry;
  return entry.blob;
}

function imageCopySupported() {
  if (!window.isSecureContext || typeof navigator.clipboard?.write !== 'function' || typeof ClipboardItem === 'undefined') return false;
  const supports = (ClipboardItem as unknown as { supports?: (type: string) => boolean }).supports;
  return typeof supports === 'function' ? supports.call(ClipboardItem, 'image/png') : true;
}

function refused(what: string, error: unknown) {
  const e = error as { name?: string; message?: string } | undefined;
  const reason = e?.name === 'NotAllowedError'
    ? 'The browser blocked it. Click the page and try again, or use Export.'
    : `${e?.message || e?.name || 'The browser gave no reason.'}`;
  notify('error', `Couldn't copy the ${what}`, reason);
}

function saveFile(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob);
  const a = Object.assign(document.createElement('a'), { href: url, download: name, hidden: true });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 30000);
}

const MIME: Record<ExportFormat, string> = { png: 'image/png', pdf: 'application/pdf', csv: 'text/csv;charset=utf-8' };

async function exportFile(shown: Shown, format: ExportFormat) {
  const ex = await loadExport();
  const { result, problem } = shown;
  const blob = format === 'png'
    ? await prepareImage(shown)
    : new Blob([format === 'pdf' ? (ex.toPdf(result, problem) as BlobPart) : ex.toCsv(result, problem)], { type: MIME[format] });
  const name = ex.exportName(result, problem, format);
  saveFile(blob, name);
  return name;
}

export async function exportResult(shown: Shown, format: ExportFormat) {
  try {
    notify('success', `Saved ${await exportFile(shown, format)}`);
  } catch (error) {
    notify('error', 'Export failed', (error as Error)?.message);
  }
}

export function copyImage(shown: Shown) {
  if (!imageCopySupported()) {
    exportFile(shown, 'png').then(
      (name) => notify('warning', "This browser can't copy images", `The image was saved as ${name} instead.`),
      (error) => refused('image', error),
    );
    return;
  }
  const blob = image?.shown === shown && image.ready ? image.ready : prepareImage(shown);
  navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]).then(
    () => notify('success', 'Image copied', 'Paste it into a message, a document or an image editor.'),
    (error) => refused('image', error),
  );
}

// The old execCommand path, for pages without the async Clipboard API (plain http, old browsers).
function legacyCopy(flavours: Record<string, string>) {
  let wrote = false;
  const onCopy = (event: ClipboardEvent) => {
    if (!event.clipboardData) return;
    for (const [type, text] of Object.entries(flavours)) event.clipboardData.setData(type, text);
    event.preventDefault();
    wrote = true;
  };
  document.addEventListener('copy', onCopy);
  try {
    document.execCommand('copy');
  } finally {
    document.removeEventListener('copy', onCopy);
  }
  return wrote;
}

function writeText(flavours: { 'text/plain': string; 'text/html'?: string }): Promise<void> {
  if (typeof navigator.clipboard?.write === 'function' && typeof ClipboardItem !== 'undefined') {
    const items = Object.fromEntries(Object.entries(flavours).map(([type, text]) => [type, new Blob([text], { type })]));
    return navigator.clipboard.write([new ClipboardItem(items)]);
  }
  if (typeof navigator.clipboard?.writeText === 'function') return navigator.clipboard.writeText(flavours['text/plain']);
  return legacyCopy(flavours) ? Promise.resolve() : Promise.reject(new Error('This browser gives the page no clipboard access.'));
}

export function copyTable(shown: Shown) {
  const { result, problem } = shown;
  writeText({ 'text/plain': toTsv(result, problem), 'text/html': toHtmlTable(result, problem) }).then(
    () => notify('success', 'Table copied', 'Paste it into Excel, Sheets or a document.'),
    (error) => refused('table', error),
  );
}

export function copyCutList(shown: Shown) {
  writeText({ 'text/plain': cutListText(shown.result, shown.problem) }).then(
    () => notify('success', 'Cut list copied', 'Paste it into a message or a note.'),
    (error) => refused('cut list', error),
  );
}

export function copyShareLink(job: Job) {
  const hash = M.encodeShare(job);
  const url = `${location.origin}${location.pathname}#${hash}`;
  writeText({ 'text/plain': url }).then(
    () => notify('success', 'Link copied', 'It opens this job, boards and pieces included.'),
    () => {
      history.replaceState(null, '', `#${hash}`);
      notify('warning', "Couldn't copy the link", 'It is in the address bar now. Copy it from there.');
    },
  );
}
