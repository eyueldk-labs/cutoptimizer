import { createServer } from 'node:http';
import { readFile, mkdir } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { extname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
let chromium;
try {
  ({ chromium } = require('playwright'));
} catch {
  console.error('This script needs Playwright. Install it with: npm i -g playwright && npx playwright install chromium');
  process.exit(2);
}

const root = resolve(fileURLToPath(new URL('../public', import.meta.url)));
const shots = resolve(process.argv[2] ?? 'shots');
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml' };

const server = createServer(async (req, res) => {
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

const settle = (page) => page.waitForFunction(() => document.querySelector('#run-status').classList.contains('tone-idle') && document.querySelector('.result'), null, { timeout: 15000 });
const runs = (page) => page.evaluate(() => window.solverRuns);

async function readResult(page) {
  return page.evaluate(() => ({
    tone: [...document.querySelector('.verdict').classList].find((c) => c.startsWith('tone-')),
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

const goals = [
  { value: 'list', name: 'list', minPieces: 39, header: 'Quantity' },
  { value: 'ratio', name: 'ratio', minPieces: 40, header: 'Ratio' },
  { value: 'minimum', name: 'atleast', minPieces: 40, header: 'At least' },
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
  for (const goal of goals) {
    await page.check(`input[name="goal"][value="${goal.value}"]`);
    await settle(page);
    const r = await readResult(page);
    const header = await page.textContent('#pieces .q-head');
    console.log(`      ${width}px ${goal.name}: ${r.tone} | ${r.message} | ${JSON.stringify(r.stats)}`);
    check(r.tone === 'tone-ok', `${width}px ${goal.name}: the layout fits`);
    check(Number(r.stats.Pieces) >= goal.minPieces, `${width}px ${goal.name}: ${r.stats.Pieces} pieces >= ${goal.minPieces}`);
    check(r.sheets === 1, `${width}px ${goal.name}: one board diagram`);
    check(header === goal.header, `${width}px ${goal.name}: quantity column reads ${header}`);
    if (device === 'desktop') {
      const fit = await page.evaluate(() => {
        const pane = document.querySelector('.result-pane');
        const panel = document.querySelector('.panel');
        return { page: document.documentElement.scrollHeight <= innerHeight, pane: pane.scrollHeight <= pane.clientHeight + 1, panel: panel.scrollHeight <= panel.clientHeight + 1 };
      });
      check(fit.page && fit.pane && fit.panel, `${width}x${height} ${goal.name}: inputs and result fit on one screen ${JSON.stringify(fit)}`);
    } else {
      const peek = await page.textContent('#peek .peek-text');
      check(peek.length > 10 && r.message.endsWith(peek), `${width}px ${goal.name}: the sticky bar shows the verdict`);
    }
    await page.screenshot({ path: join(shots, `${device}${width}-light-${goal.name}.png`) });
    await noSideScroll(page, `${width}px ${goal.name}`);
  }
  if (width === 390) {
    await page.check('input[name="goal"][value="list"]');
    await settle(page);
    await page.screenshot({ path: join(shots, 'phone390-light-list-fullpage.png'), fullPage: true });
  }
  check(errors.length === 0, `${width}px: no console errors ${errors.join(' | ')}`);
  await context.close();
}

for (const [width, height, device] of [[1280, 800, 'desktop'], [390, 844, 'phone']]) {
  const { page, errors, context } = await openPage(width, height, 'dark');
  await page.check('input[name="goal"][value="list"]');
  await settle(page);
  await page.click('.cuts summary');
  await page.hover('.cut-list li:nth-child(3)');
  check(await page.$('.cut-line.is-active') !== null, `${width}px dark: hovering a cut highlights it on the diagram`);
  await page.screenshot({ path: join(shots, `${device}${width}-dark-list.png`) });
  check(errors.length === 0, `${width}px dark: no console errors ${errors.join(' | ')}`);
  await context.close();
}

{
  const { page, errors, context } = await openPage(1280, 800);
  await page.check('input[name="goal"][value="list"]');
  await settle(page);

  let before = await runs(page);
  await page.fill('#part-p3-q', '');
  await page.type('#part-p3-q', '2', { delay: 80 });
  await page.waitForTimeout(100);
  check((await readResult(page)).stale, 'an edit marks the result out of date right away');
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
  await page.screenshot({ path: join(shots, 'desktop1280-light-stale.png') });
  await page.fill('#part-p1-w', '100');
  await settle(page);
  check(!(await readResult(page)).stale, 'fixing the row brings the result up to date');

  await page.fill('#part-p3-w', '3000');
  await page.fill('#part-p3-h', '3000');
  await settle(page);
  check((await page.textContent('#part-p3-error')).includes('Too big'), 'an oversized piece shows an inline error');
  check((await readResult(page)).tone === 'tone-bad', 'an oversized piece makes the result say it does not fit');
  await page.screenshot({ path: join(shots, 'desktop1280-light-invalid.png') });

  await page.click('[data-action="load-example"]');
  await settle(page);
  await page.click('[data-action="add-piece"]');
  check(await page.locator('.piece-row').count() === 4, 'Add piece adds a row');
  await page.waitForFunction(() => document.activeElement?.classList.contains('name'));
  check(true, 'the new row name has focus');
  await settle(page);
  check(!(await readResult(page)).stale, 'an empty new row does not block the result');
  await page.click('.piece-row:last-of-type [data-action="del-piece"]');
  check(await page.locator('.piece-row').count() === 3, 'Delete removes the row');

  await page.click('#part-p1-rot');
  check(await page.getAttribute('#part-p1-rot', 'aria-pressed') === 'false', 'the rotate toggle turns off');
  await page.click('#part-p1-rot');

  await page.check('input[name="units"][value="in"]');
  check(await page.inputValue('#board-b1-w') === '96.063', 'switching to inches converts the board width');
  check(await page.inputValue('#kerf') === '0.118', 'switching to inches converts the kerf');
  await settle(page);
  await page.check('input[name="units"][value="mm"]');
  await settle(page);

  await page.click('[data-action="clear"]');
  check(await page.locator('.piece-row').count() === 1, 'Clear leaves one empty piece');
  await page.waitForFunction(() => document.querySelector('#run-status').textContent.includes('Add a piece'));
  check(await page.$('.empty') !== null, 'after Clear the result pane shows its empty state');
  await page.screenshot({ path: join(shots, 'desktop1280-light-cleared.png') });
  await page.click('[data-action="undo-clear"]');
  check(await page.locator('.piece-row').count() === 3, 'Undo clear restores the pieces');
  await settle(page);
  check(await page.$('.result') !== null, 'Undo clear brings the result back');
  check(errors.length === 0, `interactions: no console errors ${errors.join(' | ')}`);
  await context.close();
}

const MAGIC = { png: [0x89, 0x50, 0x4e, 0x47], pdf: [0x25, 0x50, 0x44, 0x46], csv: [0xef, 0xbb, 0xbf, 0x42] };
for (const [width, height, formats] of [[1280, 800, ['png', 'pdf', 'csv']], [390, 844, ['png', 'pdf', 'csv']]]) {
  const { page, errors, context } = await openPage(width, height);
  await settle(page);
  for (const format of formats) {
    const [download] = await Promise.all([page.waitForEvent('download'), page.click('#export-menu summary').then(() => page.click(`[data-action="export"][data-format="${format}"]`))]);
    const name = download.suggestedFilename();
    const bytes = await readFile(await download.path());
    check(new RegExp(`^cut-optimizer-2440x1220-\\d{4}-\\d{2}-\\d{2}\\.${format}$`).test(name), `${width}px ${format}: file is named ${name}`);
    check(bytes.length > 500 && MAGIC[format].every((b, i) => bytes[i] === b), `${width}px ${format}: a non-empty ${format.toUpperCase()} (${bytes.length} bytes)`);
    if (width === 1280) await download.saveAs(join(shots, `export.${format}`));
    if (format === 'csv') {
      const lines = bytes.toString('utf8').trim().split(/\r\n/);
      check(lines[0].includes('Width (mm)') && lines.length === 41, `csv: a header with units and one row per placed piece (${lines.length - 1} rows)`);
    }
  }
  check(!(await page.evaluate(() => document.getElementById('export-menu').open)), `${width}px: the export menu closes after a choice`);
  await context.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: new URL(base).origin });
  await page.evaluate(() => { document.getElementById('action-status').textContent = ''; });
  await page.click('[data-action="copy-image"]');
  await page.waitForFunction(() => document.getElementById('action-status').textContent !== '');
  const copied = await page.evaluate(async () => {
    try {
      const items = await navigator.clipboard.read();
      return items.some((i) => i.types.includes('image/png'));
    } catch { return false; }
  });
  check(copied && (await page.textContent('#action-status')) === 'Image copied', `${width}px: Copy image puts a PNG on the clipboard`);
  check(errors.length === 0, `${width}px exports: no console errors ${errors.join(' | ')}`);
  await context.close();
}

{
  const { page, context } = await openPage(1280, 800);
  const hash = await page.evaluate(async () => {
    const m = await import('./model.js');
    const s = m.exampleState();
    s.parts[0].label = 'Shared small';
    s.goal = { kind: 'list' };
    s.settings.effort = 'fast';
    return m.encodeShare(s);
  });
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
  check(await page.isChecked('input[name="goal"][value="list"]'), 'a share link loads its goal');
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
  check(await page.$('[data-action="cancel"]') === null, 'a run offers no Cancel in its first moments');
  await page.waitForSelector('[data-action="cancel"]', { timeout: 5000 });
  check(await page.$('.progress') !== null, 'a long run shows progress and Cancel');
  await page.screenshot({ path: join(shots, 'desktop1280-light-running.png') });
  await page.click('[data-action="cancel"]');
  check(await page.$('#run-status .spinner') === null && (await page.textContent('#run-status')).includes('Stopped'), 'Cancel stops the run');
  check(errors.length === 0, `cancel: no console errors ${errors.join(' | ')}`);
  await context.close();
}

await browser.close();
server.close();
console.log(failures.length ? `\n${failures.length} check(s) failed` : '\nAll checks passed');
process.exit(failures.length ? 1 : 0);
