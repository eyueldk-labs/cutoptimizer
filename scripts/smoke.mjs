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
  const context = await browser.newContext({ viewport: { width, height }, colorScheme });
  const page = await context.newPage();
  const errors = [];
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  page.on('pageerror', (e) => errors.push(String(e)));
  await page.goto(base);
  await page.waitForSelector('.piece');
  return { page, errors, context };
}

async function calculate(page) {
  await page.evaluate(() => document.querySelector('.result')?.remove());
  await page.click('#calculate');
  await page.waitForSelector('.result .banner', { timeout: 15000 });
  return page.evaluate(() => ({
    label: ({ 'banner-ok': 'Fits', 'banner-warn': 'Partly fits', 'banner-bad': "Doesn't fit" })[[...document.querySelector('.result .banner').classList].find((c) => c !== 'banner')],
    message: document.querySelector('.banner-message').textContent,
    stats: Object.fromEntries([...document.querySelectorAll('.stat')].map((s) => [s.querySelector('dt').textContent, s.querySelector('dd').textContent])),
    sheets: document.querySelectorAll('.sheet-svg').length,
    cuts: document.querySelector('.cuts summary')?.textContent ?? null,
  }));
}

async function noSideScroll(page, label) {
  const { sw, iw } = await page.evaluate(() => ({ sw: document.documentElement.scrollWidth, iw: window.innerWidth }));
  check(sw <= iw, `${label}: no horizontal scroll (${sw} <= ${iw})`);
}

const goals = [
  { value: 'minimum', name: 'at-least', minPieces: 40 },
  { value: 'ratio', name: 'ratio', minPieces: 40 },
  { value: 'list', name: 'list', minPieces: 39 },
];

for (const [width, height] of [[1280, 900], [390, 844]]) {
  const { page, errors, context } = await openPage(width, height);
  await page.screenshot({ path: join(shots, `${width}-start.png`), fullPage: true });
  await noSideScroll(page, `${width}px start`);
  for (const goal of goals) {
    await page.check(`input[name="goal"][value="${goal.value}"]`);
    const header = await page.textContent('.ph-qty');
    const r = await calculate(page);
    console.log(`      ${width}px ${goal.name}: ${r.label} | ${r.message} | ${JSON.stringify(r.stats)} | ${r.cuts}`);
    check(r.label === 'Fits', `${width}px ${goal.name}: status is Fits`);
    check(Number(r.stats.Pieces) >= goal.minPieces, `${width}px ${goal.name}: ${r.stats.Pieces} pieces >= ${goal.minPieces}`);
    check(r.sheets === 1, `${width}px ${goal.name}: one board diagram`);
    check(header === { minimum: 'At least', ratio: 'Ratio', list: 'Quantity' }[goal.value], `${width}px ${goal.name}: quantity column reads ${header}`);
    await page.screenshot({ path: join(shots, `${width}-${goal.name}.png`), fullPage: true });
    await page.screenshot({ path: join(shots, `${width}-${goal.name}-viewport.png`) });
    await noSideScroll(page, `${width}px ${goal.name}`);
  }
  check(errors.length === 0, `${width}px: no console errors ${errors.join(' | ')}`);
  await context.close();
}

{
  const { page, errors, context } = await openPage(360, 780);
  await calculate(page);
  await page.click('summary:has-text("More settings")');
  await noSideScroll(page, '360px with settings open');
  await page.screenshot({ path: join(shots, '360-at-least.png'), fullPage: true });
  check(errors.length === 0, `360px: no console errors ${errors.join(' | ')}`);
  await context.close();
}

{
  const { page, errors, context } = await openPage(1280, 900, 'dark');
  await page.check('input[name="goal"][value="list"]');
  await calculate(page);
  await page.click('.cuts summary');
  await page.hover('.cut-list li:nth-child(3)');
  check(await page.$('.cut-line.is-active') !== null, 'hovering a cut highlights it on the diagram');
  await page.screenshot({ path: join(shots, '1280-dark-list.png'), fullPage: true });
  check(errors.length === 0, `dark: no console errors ${errors.join(' | ')}`);
  await context.close();
}

{
  const { page, errors, context } = await openPage(1280, 900);
  await page.click('[data-action="add-piece"]');
  check(await page.locator('.piece').count() === 4, 'Add piece adds a row');
  check(await page.evaluate(() => document.activeElement?.classList.contains('piece-name')), 'the new row name has focus');
  await page.click('#calculate');
  check((await page.textContent('#calc-error')).includes('width and a height'), 'Calculate explains the missing size');
  await page.click('.piece:last-of-type [data-action="del-piece"]');
  check(await page.locator('.piece').count() === 3, 'Delete removes the row');
  await page.fill('#part-p3-w', '3000');
  await page.fill('#part-p3-h', '3000');
  check((await page.textContent('#part-p3-error')).includes('Too big'), 'an oversized piece shows an inline error');
  const tooBig = await calculate(page);
  check(tooBig.label === "Doesn't fit", `oversized piece result: ${tooBig.label}`);
  await page.click('[data-action="load-example"]');
  await page.check('input[name="units"][value="in"]', { force: true }).catch(async () => {
    await page.click('summary:has-text("More settings")');
    await page.check('input[name="units"][value="in"]');
  });
  check(await page.inputValue('#board-b1-w') === '96.063', 'switching to inches converts the board width');
  check((await page.textContent('#settings-summary')).startsWith('inches'), 'the settings summary shows inches');
  await page.click('[data-action="clear"]');
  check(await page.locator('.piece').count() === 1, 'Clear leaves one empty piece');
  await page.click('[data-action="undo-clear"]');
  check(await page.locator('.piece').count() === 3, 'Undo clear restores the pieces');
  check(errors.length === 0, `interactions: no console errors ${errors.join(' | ')}`);
  await context.close();
}

{
  const { page, context } = await openPage(1280, 900);
  const hash = await page.evaluate(async () => {
    const m = await import('./model.js');
    const s = m.exampleState();
    s.parts[0].label = 'Shared small';
    s.goal = { kind: 'list' };
    return m.encodeShare(s);
  });
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  await page.goto(`${base}#${hash}`);
  await page.waitForSelector('.result .banner', { timeout: 15000 });
  check(await page.inputValue('#part-p1-name') === 'Shared small', 'a share link opened in a running tab loads its pieces');
  await page.goto('about:blank');
  await page.goto(`${base}#${hash}`);
  await page.waitForSelector('.result .banner', { timeout: 15000 });
  check(await page.inputValue('#part-p1-name') === 'Shared small', 'a share link loads its pieces');
  check(await page.isChecked('input[name="goal"][value="list"]'), 'a share link loads its goal');
  check(new URL(page.url()).hash === '', 'the hash is removed after loading');
  check(errors.length === 0, `share: no page errors ${errors.join(' | ')}`);
  await context.close();
}

{
  const { page, errors, context } = await openPage(1280, 900);
  await page.evaluate(() => {
    const parts = Array.from({ length: 24 }, (_, i) => ({ id: `p${i + 1}`, label: `Part ${i + 1}`, width: 90 + ((i * 37) % 420), height: 70 + ((i * 53) % 480), quantity: 3, rotate: i % 2 === 0, color: '#7fb3d5' }));
    localStorage.setItem('cutoptimizer:v1', JSON.stringify({
      boards: [{ id: 'b1', label: 'Sheet', width: 2440, height: 1220, quantity: 3 }],
      parts,
      settings: { units: 'mm', kerf: 3, edgeTrim: 0, cutStyle: 'free', effort: 'thorough' },
      goal: { kind: 'maximize', rule: 'minimum', fillers: parts.map((p) => p.id) },
    }));
  });
  await page.reload();
  await page.waitForSelector('.piece');
  await page.click('#calculate');
  await page.waitForSelector('.running', { timeout: 5000 });
  await page.screenshot({ path: join(shots, '1280-running.png') });
  const progressShown = await page.$('.progress') !== null;
  await page.click('[data-action="cancel"]');
  check(progressShown, 'a long run shows progress');
  check(await page.$('.running') === null && await page.textContent('#calculate') === 'Calculate', 'Cancel stops the run');
  check(errors.length === 0, `cancel: no console errors ${errors.join(' | ')}`);
  await context.close();
}

await browser.close();
server.close();
console.log(failures.length ? `\n${failures.length} check(s) failed` : '\nAll checks passed');
process.exit(failures.length ? 1 : 0);
