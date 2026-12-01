import { createServer } from 'node:http';
import { readFile, mkdir } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { extname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const require = createRequire(import.meta.url);
let chromium;
try {
  ({ chromium } = require('playwright'));
} catch {
  console.error('This script needs Playwright. Install it with: pnpm add -g playwright && pnpm exec playwright install chromium');
  process.exit(2);
}

const root = resolve(fileURLToPath(new URL('../dist-site', import.meta.url)));
const args = process.argv.slice(2);
// --worker serves the packed Cloudflare Worker (dist/worker.js) instead of the dist-site folder, so the deploy artifact itself is checked.
const viaWorker = args.includes('--worker');
const shots = resolve(args.find((a) => !a.startsWith('--')) ?? 'shots');
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.woff2': 'font/woff2', '.png': 'image/png', '.json': 'application/json' };
const { encodeShare, exampleState } = await import('../src/lib/model.js');

try {
  await readFile(join(root, 'index.html'));
} catch {
  console.error('No build found in dist-site. Run pnpm build first.');
  process.exit(2);
}

const worker = viaWorker ? (await import(pathToFileURL(fileURLToPath(new URL('../dist/worker.js', import.meta.url))).href)).default : null;

const server = createServer(async (req, res) => {
  if (worker) {
    const reply = await worker.fetch(new Request(new URL(req.url, 'http://127.0.0.1'), { method: req.method }));
    return res.writeHead(reply.status, Object.fromEntries(reply.headers)).end(Buffer.from(await reply.arrayBuffer()));
  }
  const path = decodeURIComponent(new URL(req.url, 'http://x').pathname);
  const file = join(root, path === '/' ? 'index.html' : path);
  if (!file.startsWith(root)) return res.writeHead(403).end();
  try {
    const body = await readFile(file);
    res.writeHead(200, { 'content-type': TYPES[extname(file)] ?? 'application/octet-stream' }).end(body);
  } catch {
    res.writeHead(404).end();
  }
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const base = `http://127.0.0.1:${server.address().port}/`;
await mkdir(shots, { recursive: true });

const browser = await chromium.launch();
const failures = [];
const check = (ok, message) => {
  console.log(`${ok ? 'pass' : 'FAIL'}  ${message}`);
  if (!ok) failures.push(message);
};

async function openPage(width, height, colorScheme = 'light') {
  const context = await browser.newContext({ viewport: { width, height }, colorScheme, acceptDownloads: true });
  await context.addInitScript(() => {
    // Safari only accepts a clipboard write made while the click is still being handled, so record whether each one was.
    let inClick = 0;
    window.addEventListener('click', () => { inClick++; setTimeout(() => { inClick = 0; }); }, true);
    window.addEventListener('click', () => { inClick = Math.max(0, inClick - 1); });
    window.clipboardWrites = [];
    for (const method of ['write', 'writeText']) {
      const native = navigator.clipboard?.[method];
      if (native) navigator.clipboard[method] = function (...args) { window.clipboardWrites.push(inClick > 0); return native.apply(this, args); };
    }
    const Native = window.Worker;
    window.solverRuns = 0;
    window.Worker = class extends Native {
      constructor(...args) {
        super(...args);
        window.solverRuns++;
      }
    };
  });
  const page = await context.newPage();
  const errors = [];
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  page.on('pageerror', (e) => errors.push(String(e)));
  await page.goto(base);
  await page.waitForSelector('.piece-row');
  return { page, errors, context };
}

const settle = (page) => page.waitForFunction(() => document.querySelector('#run-status')?.dataset.status === 'idle' && document.querySelector('.result'), null, { timeout: 15000 });
const runs = (page) => page.evaluate(() => window.solverRuns);
const goalRadio = (page, name) => page.getByRole('radiogroup', { name: 'Goal' }).getByRole('radio', { name });
const unitRadio = (page, name) => page.getByRole('radiogroup', { name: 'Units' }).getByRole('radio', { name, exact: true });
const menuItem = (page, name) => page.getByRole('menuitem', { name });
const still = (page) => page.waitForFunction(() => document.getAnimations().every((a) => a.effect?.getComputedTiming().iterations === Infinity || a.playState !== 'running'));
const gone = (locator) => locator.waitFor({ state: 'detached', timeout: 3000 }).then(() => true, () => false);
const toast = (page, text) => page.locator('[data-sonner-toast]').filter({ hasText: text }).first().waitFor({ timeout: 5000 }).then(() => true, () => false);

async function readResult(page) {
  return page.evaluate(() => ({
    tone: document.querySelector('.verdict').dataset.tone,
    message: document.querySelector('.verdict p').textContent,
    stats: Object.fromEntries([...document.querySelectorAll('.stat')].map((s) => [s.querySelector('dt').textContent, s.querySelector('dd').textContent])),
    sheets: document.querySelectorAll('.sheet-svg').length,
    stale: document.querySelector('.result').classList.contains('is-stale'),
    status: document.querySelector('#run-status').textContent,
  }));
}

async function noSideScroll(page, label) {
  const { sw, iw } = await page.evaluate(() => ({ sw: document.documentElement.scrollWidth, iw: window.innerWidth }));
  check(sw <= iw, `${label}: no horizontal scroll (${sw} <= ${iw})`);
}

async function noNativeControls(page, label) {
  const found = await page.evaluate(() => ({ select: document.querySelectorAll('select').length, details: document.querySelectorAll('details').length }));
  check(found.select === 0 && found.details === 0, `${label}: no native <select> or <details> ${JSON.stringify(found)}`);
}

const goals = [
  { name: 'Cut my list', file: 'list', minPieces: 39, header: 'Quantity' },
  { name: 'Fill by ratio', file: 'ratio', minPieces: 40, header: 'Ratio' },
  { name: 'Fill at least', file: 'atleast', minPieces: 40, header: 'At least' },
];
const sizes = [
  { width: 1280, height: 800, device: 'desktop' },
  { width: 1440, height: 900, device: 'desktop' },
  { width: 390, height: 844, device: 'phone' },
  { width: 360, height: 740, device: 'phone' },
];

for (const { width, height, device } of sizes) {
  const { page, errors, context } = await openPage(width, height);
  await settle(page);
  check(await runs(page) === 1, `${width}px: the first visit calculates by itself, once`);
  await noSideScroll(page, `${width}px start`);
  await noNativeControls(page, `${width}px start`);
  for (const goal of goals) {
    await goalRadio(page, goal.name).click();
    await settle(page);
    const r = await readResult(page);
    const header = await page.textContent('.q-head');
    console.log(`      ${width}px ${goal.file}: ${r.tone} | ${r.message} | ${JSON.stringify(r.stats)}`);
    check(r.tone === 'ok', `${width}px ${goal.file}: the layout fits`);
    check(Number(r.stats.Pieces) >= goal.minPieces, `${width}px ${goal.file}: ${r.stats.Pieces} pieces >= ${goal.minPieces}`);
    check(r.sheets === 1, `${width}px ${goal.file}: one board diagram`);
    check(header === goal.header, `${width}px ${goal.file}: quantity column reads ${header}`);
    if (device === 'desktop') {
      const fit = await page.evaluate(() => {
        const pane = document.querySelector('.result-pane');
        const panel = document.querySelector('.panel');
        return { page: document.documentElement.scrollHeight <= innerHeight, pane: pane.scrollHeight <= pane.clientHeight + 1, panel: panel.scrollHeight <= panel.clientHeight + 1 };
      });
      check(fit.page && fit.pane && fit.panel, `${width}x${height} ${goal.file}: inputs and result fit on one screen ${JSON.stringify(fit)}`);
    } else {
      const peek = await page.textContent('#peek .peek-text');
      check(peek.length > 10 && r.message.endsWith(peek), `${width}px ${goal.file}: the sticky bar shows the verdict`);
    }
    await page.mouse.move(0, height - 1);
    await still(page);
    await page.screenshot({ path: join(shots, `${device}${width}-light-${goal.file}.png`) });
    await noSideScroll(page, `${width}px ${goal.file}`);
  }
  if (width === 1280 || width === 390) {
    await goalRadio(page, 'Cut my list').click();
    await settle(page);
    await still(page);
    if (width === 390) await page.screenshot({ path: join(shots, 'phone390-light-list-fullpage.png'), fullPage: true });

    await page.locator('#board-b1-size').click();
    const listbox = page.getByRole('listbox');
    await listbox.waitFor();
    check(await page.getByRole('option').count() === 6, `${width}px: Common sizes opens a listbox of 6 sizes`);
    await noNativeControls(page, `${width}px sizes open`);
    await still(page);
    await page.screenshot({ path: join(shots, `${device}${width}-open-sizes.png`) });
    await page.getByRole('option', { name: '2500 × 1250' }).click();
    check(await page.inputValue('#board-b1-w') === '2500' && await page.inputValue('#board-b1-h') === '1250', `${width}px: picking a common size fills width and height`);
    await settle(page);
    await page.locator('#board-b1-size').click();
    await page.getByRole('option', { name: '2440 × 1220' }).click();
    await settle(page);

    await page.locator('#part-p1-color').click();
    await page.getByRole('dialog').waitFor();
    await still(page);
    await page.screenshot({ path: join(shots, `${device}${width}-open-colour.png`) });
    await page.getByRole('dialog').getByRole('button', { name: 'Coral' }).click();
    check(await gone(page.getByRole('dialog')), `${width}px: picking a colour closes the colour popover`);
    check(await page.evaluate(() => getComputedStyle(document.getElementById('part-p1-color')).backgroundColor) === 'rgb(230, 165, 126)', `${width}px: the swatch takes the picked colour`);
    await settle(page);

    await page.getByRole('button', { name: 'Export' }).click();
    await page.getByRole('menu').waitFor();
    await noNativeControls(page, `${width}px export open`);
    await still(page);
    await page.screenshot({ path: join(shots, `${device}${width}-open-export.png`) });
    await page.keyboard.press('Escape');
    await gone(page.getByRole('menu'));
    await page.getByRole('button', { name: 'Copy' }).click();
    await page.getByRole('menu').waitFor();
    await still(page);
    await page.screenshot({ path: join(shots, `${device}${width}-open-copy.png`) });
    await page.keyboard.press('Escape');
    check(await gone(page.getByRole('menu')), `${width}px: Escape closes the menu`);
  }
  check(errors.length === 0, `${width}px: no console errors ${errors.join(' | ')}`);
  await context.close();
}

for (const [width, height, device] of [[1280, 800, 'desktop'], [390, 844, 'phone']]) {
  const { page, errors, context } = await openPage(width, height, 'dark');
  await goalRadio(page, 'Cut my list').click();
  await settle(page);
  await page.getByRole('button', { name: /^Cut sequence/ }).click();
  await page.hover('.cut-list li:nth-child(3)');
  check(await page.$('.cut-line.is-active') !== null, `${width}px dark: hovering a cut highlights it on the diagram`);
  await still(page);
  await page.screenshot({ path: join(shots, `${device}${width}-dark-list.png`) });
  check(errors.length === 0, `${width}px dark: no console errors ${errors.join(' | ')}`);
  await context.close();
}

{
  const { page, errors, context } = await openPage(1280, 800);
  await goalRadio(page, 'Cut my list').click();
  await settle(page);

  let before = await runs(page);
  await page.fill('#part-p3-q', '');
  await page.type('#part-p3-q', '2', { delay: 80 });
  await page.waitForTimeout(100);
  check((await readResult(page)).stale, 'an edit marks the result out of date right away');
  check(await page.getByRole('button', { name: 'Export' }).isDisabled(), 'Export is disabled while the result is out of date');
  await settle(page);
  const edited = await readResult(page);
  check(edited.stats.Pieces === '29', `the result updates by itself after an edit (${edited.stats.Pieces} pieces)`);
  check(await runs(page) - before === 1, `rapid edits start one run, not one per keystroke (${await runs(page) - before})`);

  before = await runs(page);
  await page.fill('#part-p1-w', '');
  await page.waitForTimeout(1200);
  const blocked = await readResult(page);
  check(await runs(page) === before, 'no run starts while a piece is missing its width');
  check(blocked.stale && blocked.status.includes('Out of date'), `the last result stays, marked out of date: "${blocked.status}"`);
  check((await page.textContent('#part-p1-error')).includes('width and a height'), 'the row shows what is missing');
  check(await page.getAttribute('#part-p1-w', 'aria-invalid') === 'true', 'the empty width is marked invalid');
  await page.screenshot({ path: join(shots, 'desktop1280-light-stale.png') });
  await page.fill('#part-p1-w', '100');
  await settle(page);
  check(!(await readResult(page)).stale, 'fixing the row brings the result up to date');

  await page.fill('#part-p3-w', '3000');
  await page.fill('#part-p3-h', '3000');
  await settle(page);
  check((await page.textContent('#part-p3-error')).includes('Too big'), 'an oversized piece shows an inline error');
  check((await readResult(page)).tone === 'bad', 'an oversized piece makes the result say it does not fit');
  await page.screenshot({ path: join(shots, 'desktop1280-light-invalid.png') });

  await page.getByRole('button', { name: 'Example' }).click();
  await settle(page);
  await page.getByRole('button', { name: 'Add piece' }).click();
  check(await page.locator('.piece-row').count() === 4, 'Add piece adds a row');
  await page.waitForFunction(() => document.activeElement?.classList.contains('name'));
  check(true, 'the new row name has focus');
  await settle(page);
  check(!(await readResult(page)).stale, 'an empty new row does not block the result');
  await page.locator('.piece-row').last().getByRole('button', { name: /^Delete/ }).click();
  check(await page.locator('.piece-row').count() === 3, 'Delete removes the row');

  await page.click('#part-p1-rot');
  check(await page.getAttribute('#part-p1-rot', 'aria-pressed') === 'false', 'the rotate toggle turns off');
  const offOn = await page.evaluate(() => {
    const bg = (el) => getComputedStyle(el).backgroundColor;
    return [bg(document.getElementById('part-p1-rot')), bg(document.getElementById('part-p2-rot'))];
  });
  check(offOn[0] !== offOn[1], `rotate on and off look different (${offOn.join(' vs ')})`);
  await page.click('#part-p1-rot');

  await unitRadio(page, 'in').click();
  check(await page.inputValue('#board-b1-w') === '96.063', 'switching to inches converts the board width');
  check(await page.inputValue('#kerf') === '0.118', 'switching to inches converts the kerf');
  await settle(page);
  await unitRadio(page, 'mm').click();
  await settle(page);

  await page.getByRole('button', { name: 'Clear', exact: true }).click();
  check(await page.locator('.piece-row').count() === 1, 'Clear leaves one empty piece');
  await page.waitForFunction(() => document.querySelector('#run-status').textContent.includes('Add a piece'));
  check(await page.$('.empty') !== null, 'after Clear the result pane shows its empty state');
  await page.screenshot({ path: join(shots, 'desktop1280-light-cleared.png') });
  await page.getByRole('button', { name: 'Undo clear' }).click();
  check(await page.locator('.piece-row').count() === 3, 'Undo clear restores the pieces');
  await settle(page);
  check(await page.$('.result') !== null, 'Undo clear brings the result back');
  check(errors.length === 0, `interactions: no console errors ${errors.join(' | ')}`);
  await context.close();
}

const MAGIC = { png: [0x89, 0x50, 0x4e, 0x47], pdf: [0x25, 0x50, 0x44, 0x46], csv: [0xef, 0xbb, 0xbf, 0x42] };
const EXPORT_ITEM = { png: /^Image/, pdf: /^Cut sheet/, csv: /^Spreadsheet/ };
for (const [width, height] of [[1280, 800], [390, 844]]) {
  const { page, errors, context } = await openPage(width, height);
  await settle(page);
  let pngSize = null;
  for (const format of ['png', 'pdf', 'csv']) {
    await page.getByRole('button', { name: 'Export' }).click();
    const [download] = await Promise.all([page.waitForEvent('download'), menuItem(page, EXPORT_ITEM[format]).click()]);
    const name = download.suggestedFilename();
    const bytes = await readFile(await download.path());
    check(new RegExp(`^cut-optimizer-2440x1220-\\d{4}-\\d{2}-\\d{2}\\.${format}$`).test(name), `${width}px ${format}: file is named ${name}`);
    check(bytes.length > 500 && MAGIC[format].every((b, i) => bytes[i] === b), `${width}px ${format}: a non-empty ${format.toUpperCase()} (${bytes.length} bytes)`);
    check(await gone(page.getByRole('menu')), `${width}px ${format}: the export menu closes after a choice`);
    if (width === 1280) await download.saveAs(join(shots, `export.${format}`));
    if (format === 'png') pngSize = [bytes.readUInt32BE(16), bytes.readUInt32BE(20)];
    if (format === 'csv') {
      const lines = bytes.toString('utf8').trim().split(/\r\n/);
      check(lines[0].includes('Width (mm)') && lines.length === 41, `csv: a header with units and one row per placed piece (${lines.length - 1} rows)`);
    }
  }

  const origin = new URL(base).origin;
  await context.grantPermissions(['clipboard-read', 'clipboard-write'], { origin });
  const clipboard = () => page.evaluate(async () => {
    const out = {};
    for (const item of await navigator.clipboard.read()) {
      for (const type of item.types) {
        const blob = await item.getType(type);
        if (type === 'image/png') {
          const bmp = await createImageBitmap(blob);
          out[type] = [bmp.width, bmp.height];
        } else out[type] = await blob.text();
      }
    }
    return out;
  });
  const copy = async (item, message) => {
    await page.evaluate(() => navigator.clipboard.writeText('-'));
    await page.getByRole('button', { name: 'Copy' }).click();
    const writes = await page.evaluate(() => window.clipboardWrites.length);
    await menuItem(page, item).click();
    check(await toast(page, message), `${width}px: Copy ${item} confirms "${message}"`);
    check(await page.evaluate((n) => window.clipboardWrites.length === n + 1 && window.clipboardWrites[n], writes), `${width}px: Copy ${item} writes to the clipboard while the click is handled`);
    return clipboard();
  };

  const image = await copy(/^Image/, 'Image copied');
  check(Array.isArray(image['image/png']) && image['image/png'].join('x') === pngSize.join('x'), `${width}px: Copy Image puts the export's PNG on the clipboard (${image['image/png']} vs ${pngSize})`);
  const table = await copy(/^Table/, 'Table copied');
  const rows = (table['text/plain'] ?? '').trim().split('\n');
  check(rows.length === 41 && rows.every((r) => r.split('\t').length === 10) && rows[0].startsWith('Board\tBoard width (mm)'), `${width}px: Copy Table puts tab-separated rows on the clipboard (${rows.length} lines)`);
  check(/<table>[\s\S]*<th>Board<\/th>[\s\S]*<td>/.test(table['text/html'] ?? ''), `${width}px: Copy Table also puts an HTML table on the clipboard`);
  const text = (await copy(/^Cut list/, 'Cut list copied'))['text/plain'] ?? '';
  const verdict = (await readResult(page)).message.replace(/^[^:]+: /, '');
  check(text.startsWith(verdict) && /\nCut sequence:\n1\. /.test(text) && text.includes('Pieces ('), `${width}px: Copy Cut list puts a readable summary with the cut sequence on the clipboard`);
  await page.evaluate(() => navigator.clipboard.writeText('-'));
  const linkWrites = await page.evaluate(() => window.clipboardWrites.length);
  await page.getByRole('button', { name: 'Share link' }).click();
  check(await toast(page, 'Link copied'), `${width}px: Share link confirms "Link copied"`);
  check(await page.evaluate((n) => window.clipboardWrites.length === n + 1 && window.clipboardWrites[n], linkWrites), `${width}px: Share link writes to the clipboard while the click is handled`);
  const link = (await clipboard())['text/plain'] ?? '';
  check(link.startsWith(`${base}#s=`), `${width}px: Share link puts the job's link on the clipboard`);
  if (width === 1280) {
    const other = await context.newPage();
    await other.goto(link);
    await other.waitForFunction(() => document.querySelector('#run-status')?.dataset.status === 'idle' && document.querySelector('.result'), null, { timeout: 15000 });
    check(await other.inputValue('#part-p1-name') === 'Small' && new URL(other.url()).hash === '', 'the copied link opens the same job');
    await other.close();
  }
  check(errors.length === 0, `${width}px exports and copies: no console errors ${errors.join(' | ')}`);
  await context.close();
}

{
  const { page, errors, context } = await openPage(1280, 800);
  await settle(page);
  await page.getByRole('button', { name: 'Copy' }).click();
  await menuItem(page, /^Image/).click();
  check(await toast(page, "Couldn't copy the image"), 'a refused image copy says so instead of failing silently');
  check(errors.length === 0, `refused copy: no console errors ${errors.join(' | ')}`);
  await context.close();
}

{
  const { page, context } = await openPage(1280, 800);
  const s = exampleState();
  s.parts[0].label = 'Shared small';
  s.goal = { kind: 'list' };
  s.settings.effort = 'fast';
  const hash = encodeShare(s);
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  await page.goto(`${base}#${hash}`);
  await page.waitForFunction(() => document.querySelector('#part-p1-name').value === 'Shared small');
  await settle(page);
  check(true, 'a share link opened in a running tab loads its pieces and result');
  await page.goto('about:blank');
  await page.goto(`${base}#${hash}`);
  await settle(page);
  check(await page.inputValue('#part-p1-name') === 'Shared small', 'a share link loads its pieces');
  check(await goalRadio(page, 'Cut my list').getAttribute('aria-checked') === 'true', 'a share link loads its goal');
  check(new URL(page.url()).hash === '', 'the hash is removed after loading');
  check(errors.length === 0, `share: no page errors ${errors.join(' | ')}`);
  await context.close();
}

{
  const { page, errors, context } = await openPage(1280, 800);
  await page.evaluate(() => {
    const parts = Array.from({ length: 24 }, (_, i) => ({ id: `p${i + 1}`, label: `Part ${i + 1}`, width: 90 + ((i * 37) % 420), height: 70 + ((i * 53) % 480), quantity: 3, rotate: i % 2 === 0, color: '#7fb3d5' }));
    localStorage.setItem('cutoptimizer:v1', JSON.stringify({
      boards: [{ id: 'b1', width: 2440, height: 1220, quantity: 3 }],
      parts,
      settings: { units: 'mm', kerf: 3, edgeTrim: 0, cutStyle: 'free', effort: 'fast' },
      goal: { kind: 'maximize', rule: 'minimum', fillers: parts.map((p) => p.id) },
    }));
  });
  await page.reload();
  await page.waitForSelector('#run-status .spinner');
  check(await page.getByRole('button', { name: 'Cancel' }).count() === 0, 'a run offers no Cancel in its first moments');
  await page.getByRole('button', { name: 'Cancel' }).waitFor({ timeout: 5000 });
  check(await page.getByRole('progressbar').count() === 1, 'a long run shows progress and Cancel');
  await page.screenshot({ path: join(shots, 'desktop1280-light-running.png') });
  await page.getByRole('button', { name: 'Cancel' }).click();
  check(await page.$('#run-status .spinner') === null && (await page.textContent('#run-status')).includes('Stopped'), 'Cancel stops the run');
  check(errors.length === 0, `cancel: no console errors ${errors.join(' | ')}`);
  await context.close();
}

for (const [width, height] of [[1280, 800], [390, 844]]) {
  const { page, errors, context } = await openPage(width, height);
  await page.evaluate(() => {
    localStorage.setItem('cutoptimizer:v1', JSON.stringify({
      boards: [{ id: 'b1', width: 2440, height: 1220, quantity: null }, { id: 'b2', width: 1220, height: 610, quantity: null }],
      parts: [
        { id: 'p1', label: 'Shelf', width: 800, height: 300, quantity: 14, rotate: true, color: '#7fb3d5' },
        { id: 'p2', label: 'Side', width: 900, height: 450, quantity: 7, rotate: true, color: '#f5b97f' },
        { id: 'p3', label: 'Back', width: 1150, height: 580, quantity: 1, rotate: true, color: '#9ed6a5' },
      ],
      settings: { units: 'mm', kerf: 3, edgeTrim: 0, cutStyle: 'guillotine' },
      goal: { kind: 'list' },
    }));
  });
  await page.reload();
  await settle(page);
  const pager = page.getByRole('navigation', { name: 'Boards' });
  const pages = await pager.getByRole('button').count() - 2;
  check(await pager.count() === 1 && pages >= 2, `${width}px: several boards get a pager (${pages} pages)`);
  check(await page.locator('figure.sheet').count() === 1, `${width}px: the pager shows one board at a time`);
  const title = () => page.locator('figure.sheet figcaption').first().textContent();
  const first = await title();
  check(await pager.getByRole('button', { name: 'Previous board' }).isDisabled(), `${width}px: Previous is disabled on the first board`);
  await pager.getByRole('button', { name: 'Next board' }).click();
  const second = await title();
  check(second !== first && await pager.locator('[aria-current="page"]').textContent() !== '1', `${width}px: Next shows the next board`);
  await pager.getByRole('button', { name: 'Previous board' }).focus();
  await page.keyboard.press('ArrowLeft');
  check(await title() === first, `${width}px: the left arrow key goes back a board`);
  await pager.locator('button[aria-current], button').nth(pages).click();
  check(await pager.getByRole('button', { name: 'Next board' }).isDisabled(), `${width}px: Next is disabled on the last board`);
  if (width === 1280) check(await page.evaluate(() => document.documentElement.scrollHeight <= innerHeight), '1280px: several boards still fit one screen');
  check(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `${width}px: the pager causes no horizontal scroll`);
  await page.screenshot({ path: join(shots, `${width < 500 ? 'phone' : 'desktop'}${width}-light-pager.png`) });
  check(errors.length === 0, `${width}px pager: no console errors ${errors.join(' | ')}`);
  await context.close();
}

for (const [width, height] of [[1280, 800], [390, 844]]) {
  const { page, errors, context } = await openPage(width, height);
  await settle(page);
  const bg = () => page.evaluate(() => getComputedStyle(document.body).backgroundColor);
  const light = await bg();
  await page.getByRole('button', { name: /^Theme/ }).click();
  await page.getByRole('menuitemradio', { name: 'Dark' }).click();
  const dark = await bg();
  check(dark !== light, `${width}px: choosing Dark switches the theme`);
  await page.reload();
  await settle(page);
  check(await bg() === dark, `${width}px: the theme choice survives a reload`);
  await page.getByRole('button', { name: /^Theme/ }).click();
  await page.getByRole('menuitemradio', { name: 'System' }).click();
  check(await bg() === light && await page.evaluate(() => !document.documentElement.dataset.theme), `${width}px: System follows the device again`);
  for (const term of ['Boards', 'Pieces', 'Blade kerf', 'Edge trim', 'Cut style']) {
    const tip = page.getByRole('button', { name: `About ${term}` });
    await tip.click();
    const shown = await page.getByRole('dialog').first().isVisible().catch(() => false);
    const box = await tip.boundingBox();
    check(shown && (width > 500 || (box.width >= 44 && box.height >= 44)), `${width}px: the ${term} info opens with a click or tap`);
    await page.keyboard.press('Escape');
  }
  await goalRadio(page, 'Fill by ratio').click();
  await settle(page);
  const verdict = (await readResult(page)).message;
  check(/1 complete set of 15 Small \+ 12 Medium \+ 12 Large fits/.test(verdict), `${width}px: the ratio verdict says what a set is (${verdict})`);
  check(errors.length === 0, `${width}px theme and info: no console errors ${errors.join(' | ')}`);
  await context.close();
}

for (const [width, height] of [[1280, 800], [960, 600]]) {
  const { page, errors, context } = await openPage(width, height);
  await page.evaluate(() => {
    const parts = Array.from({ length: 14 }, (_, i) => ({ id: `p${i + 1}`, label: `Part ${i + 1}`, width: 100 + i * 30, height: 80 + i * 20, quantity: 3, rotate: true, color: '#7fb3d5' }));
    localStorage.setItem('cutoptimizer:v1', JSON.stringify({ boards: [{ id: 'b1', width: 2440, height: 1220, quantity: null }], parts, settings: { units: 'mm', kerf: 3, edgeTrim: 0, cutStyle: 'guillotine' }, goal: { kind: 'list' } }));
  });
  await page.reload();
  await settle(page);
  const sizes = await page.evaluate(() => ({ doc: document.documentElement.scrollHeight, panel: document.querySelector('.panel').scrollHeight - document.querySelector('.panel').clientHeight }));
  check(sizes.doc <= height && sizes.panel > 0, `${width}x${height}: a long job scrolls inside the panel, not the page (page ${sizes.doc}px, panel overflow ${sizes.panel}px)`);
  await page.mouse.move(width * 0.2, height * 0.6);
  await page.mouse.wheel(0, 600);
  await page.waitForTimeout(200);
  const after = await page.evaluate(() => ({ page: scrollY, panel: document.querySelector('.panel').scrollTop, result: document.querySelector('.result-pane').scrollTop }));
  check(after.page === 0 && after.panel > 0 && after.result === 0, `${width}x${height}: the wheel scrolls only the pane under the pointer`);
  check(errors.length === 0, `${width}px long job: no console errors ${errors.join(' | ')}`);
  await context.close();
}

{
  const { page, errors, context } = await openPage(1280, 800);
  await settle(page);
  const lit = (sel) => page.locator(sel).getAttribute('data-lit');
  await page.locator('tr[data-part="p2"]').hover();
  const on = await page.locator('.piece-shape[data-lit="on"]').count();
  const off = await page.locator('.piece-shape[data-lit="off"]').count();
  check(on === 12 && off > 0 && on === await page.locator('.piece-shape[data-part="p2"]').count(), `hovering a table row lights that piece's shapes only (${on} on, ${off} off)`);
  check(await lit('.piece-row[data-part="p2"]') === 'on' && await lit('.legend li[data-part="p2"], li[data-part="p2"]') === 'on', 'hovering a table row lights its input row and legend entry');
  await page.locator('.piece-shape[data-part="p1"]').first().hover();
  check(await lit('tr[data-part="p1"]') === 'on' && await lit('tr[data-part="p2"]') === 'off', 'hovering a shape lights its table row');
  await page.mouse.move(640, 25);
  check(await page.evaluate(() => document.documentElement.dataset.highlight === undefined), 'moving away clears the highlight');
  await page.focus('#part-p3-name');
  check(await lit('tr[data-part="p3"]') === 'on', 'focusing a piece field lights that piece in the result');
  check(errors.length === 0, `highlight: no console errors ${errors.join(' | ')}`);
  await context.close();
}

await browser.close();
server.close();
console.log(failures.length ? `\n${failures.length} check(s) failed` : '\nAll checks passed');
process.exit(failures.length ? 1 : 0);
