# Cut Optimizer

Cut Optimizer is a free cut-list optimizer for any sheet material: plywood, MDF, particle board, melamine, acrylic, glass, sheet metal, and anything else that comes in boards. It runs in the browser, with no server code. Use it at https://cut.pages.et.

It answers two questions:

- **Cut my list.** Cut exactly these quantities on the fewest boards.
- **Fill my boards.** With the boards you have, fit as many pieces as possible. Either keep a ratio between the pieces (your mix repeated as many times as it fits, then extras close to the mix), or cut at least a minimum of each and fill the rest with the pieces you allow.

Saw mode keeps every cut straight through, edge to edge, and lists the cut order. CNC mode allows any layout. The solver accounts for blade kerf and edge trim.

The result updates by itself a moment after you stop typing. The Export menu saves the layout as an image (PNG), a printable cut sheet (PDF) with the cut order, or a spreadsheet (CSV) with one row per placed piece. The Copy menu puts the same layout on the clipboard: the image, a table that pastes into Excel or Sheets as cells, a plain-text cut list for a message, or a share link that carries the whole job.

## Develop

You need Node 22.12 or newer and pnpm. The repository pins pnpm in `package.json`, so `corepack enable` or `npm i -g pnpm@12.25.1` gets the right version.

```sh
pnpm install
pnpm dev
```

`pnpm dev` starts Vite with hot reload and prints the address to open.

| Command | What it does |
| --- | --- |
| `pnpm dev` | Runs the page locally with hot reload. |
| `pnpm typecheck` | Type-checks with TypeScript 7, the native compiler. |
| `pnpm test` | Runs the unit tests with `node --test`. They cover the solver, the share-link state model, the exports and the clipboard formats. |
| `pnpm build` | Builds the page into `dist-site/`. |
| `pnpm preview` | Serves `dist-site/` to check a build. |
| `pnpm smoke [folder] [--worker]` | Drives the built page in Chromium with Playwright and saves screenshots to the folder (default `shots`). |

The smoke check covers every goal at two laptop and two phone sizes, the one-screen fit on laptops, automatic recalculation, Cancel, share links, every Export and Copy format (it reads the clipboard back), and that the page uses no native `<select>` or `<details>`. Build first and install the browser once:

```sh
pnpm build
pnpm exec playwright install --only-shell chromium
pnpm smoke shots
```

With `--worker`, the smoke check serves the packed Cloudflare Worker (`dist/worker.js`, see Deploy) instead of the `dist-site` folder.

## Files

- `src/lib/solver.js` is the solver. It has no DOM code, so Node and the web worker both import it. `src/lib/solver-worker.js` runs it off the main thread.
- `src/lib/model.js` holds the job's state shape, unit conversion, and the share-link format.
- `src/lib/drawing.js` turns a result into board drawings, legends, the per-piece table and the placement rows, for the page and every export.
- `src/lib/export.js` builds the PNG, PDF and CSV files. `src/lib/pdf.js` is the small PDF writer it uses. `src/lib/copy.js` builds the clipboard's table and text.
- The `.d.ts` files next to them type these modules for the TypeScript app.
- `src/app/store.ts` owns the job, the automatic recalculation and the worker. `src/app/job.ts` holds the row checks. `src/app/clipboard.ts` does the copying and saving.
- `src/components/` is the page, built from shadcn/ui components in `src/components/ui/` (React, Radix UI, Tailwind CSS 4). `src/index.css` holds the theme and the layout rules.

Source: [github.com/eyueldk-labs/cutoptimizer](https://github.com/eyueldk-labs/cutoptimizer)

## Continuous integration

`.github/workflows/ci.yml` runs on pushes to `main`, on pull requests and on demand, and skips changes that only touch Markdown or `refine/`. The `check` job installs, type-checks, tests and builds. The `smoke` job runs the browser check on `main` and on demand, with the Playwright browser cached.

## Deploy

The site is a Cloudflare Worker on `cut.pages.et` (see `wrangler.jsonc`). Before every deploy, wrangler runs `pnpm run build` and then `scripts/build-worker.mjs`, which packs `dist-site/` into one Worker script, `dist/worker.js`. Files under `/assets/` carry a content hash, so the Worker serves them with a one-year immutable cache. Deploy with:

```bash
npx wrangler@4 deploy
```
