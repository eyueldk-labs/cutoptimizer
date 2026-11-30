import { readdir, readFile, mkdir, writeFile } from 'node:fs/promises';
import { extname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../public', import.meta.url));
const out = fileURLToPath(new URL('../dist/worker.js', import.meta.url));
const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.json': 'application/json',
  '.txt': 'text/plain; charset=utf-8',
};

async function walk(dir) {
  const entries = await readdir(dir, { withFileTypes: true });
  const files = await Promise.all(entries.map((e) => (e.isDirectory() ? walk(join(dir, e.name)) : [join(dir, e.name)])));
  return files.flat();
}

const files = {};
for (const file of await walk(root)) {
  const type = TYPES[extname(file)];
  if (!type) throw new Error(`No content type for ${file}`);
  files[`/${relative(root, file)}`] = { type, body: (await readFile(file)).toString('base64') };
}

const worker = `const FILES = ${JSON.stringify(files)};
const decoded = new Map();
function body(path) {
  if (!decoded.has(path)) decoded.set(path, Uint8Array.from(atob(FILES[path].body), (c) => c.charCodeAt(0)));
  return decoded.get(path);
}
export default {
  fetch(request) {
    const url = new URL(request.url);
    let path = url.pathname.endsWith('/') ? url.pathname + 'index.html' : url.pathname;
    if (!FILES[path]) path = '/index.html';
    const html = path.endsWith('.html');
    return new Response(request.method === 'HEAD' ? null : body(path), {
      headers: {
        'content-type': FILES[path].type,
        'cache-control': html ? 'no-cache' : 'public, max-age=300, must-revalidate',
        'x-content-type-options': 'nosniff',
        'referrer-policy': 'strict-origin-when-cross-origin',
      },
    });
  },
};
`;
await mkdir(fileURLToPath(new URL('../dist', import.meta.url)), { recursive: true });
await writeFile(out, worker);
console.log(`Built dist/worker.js with ${Object.keys(files).length} files`);
