# Cut Optimizer

Cut Optimizer is a free cut-list optimizer for any sheet material: plywood, MDF, particle board, melamine, acrylic, glass, sheet metal, and anything else that comes in boards. It runs in the browser, with no build step and no server code. Use it at https://cut.pages.et.

It answers two questions:

- **Cut my list.** Cut exactly these quantities on the fewest boards.
- **Fill my boards.** With the boards you have, fit as many pieces as possible. Either keep a ratio between the pieces (the most complete sets, then extras close to the mix), or cut at least a minimum of each and fill the rest with the pieces you allow.

Saw mode keeps every cut straight through, edge to edge, and lists the cut order. CNC mode allows any layout. The solver accounts for blade kerf and edge trim.

The result updates by itself a moment after you stop typing. The layout exports as an image (PNG), a printable cut sheet (PDF) with the cut order, or a spreadsheet (CSV) with one row per placed piece. A share link carries the whole job.

## Run it locally

Serve the `public` folder with any static server:

```sh
npx serve public
```

or:

```sh
python3 -m http.server -d public
```

Then open the address it prints. Opening `index.html` from disk does not work, because the solver runs in a module web worker.

## Run the tests

```sh
npm test
```

The tests cover the solver, the share-link state model, and the exports. They need Node 20 or newer and no packages.

To check the page in a real browser, install Playwright and run the smoke script. It serves `public`, drives every goal at two laptop and two phone sizes, checks the automatic recalculation, the exports and Cancel, and saves screenshots to the folder you name:

```sh
node scripts/smoke.mjs shots
```

## Files

- `public/solver.js` is the solver. It has no DOM code, so Node and the web worker both import it.
- `public/solver-worker.js` runs the solver off the main thread.
- `public/model.js` holds the app state shape, unit conversion, and the share-link format.
- `public/drawing.js` turns a result into board drawings, legends and the per-piece table, for the page and every export.
- `public/export.js` builds the PNG, PDF and CSV files. `public/pdf.js` is the small PDF writer it uses, with no dependencies.
- `public/app.js`, `public/index.html`, and `public/styles.css` are the page.
- `wrangler.jsonc` serves `public` as static assets on Cloudflare Workers.

Source: [github.com/eyueldk-labs/cutoptimizer](https://github.com/eyueldk-labs/cutoptimizer)

## Deploy

The site is a Cloudflare Worker on `cut.pages.et` (see `wrangler.jsonc`). `scripts/build-worker.mjs` packs the files in `public/` into one Worker script, `dist/worker.js`, and wrangler runs it before every deploy. Deploy with:

```bash
npx wrangler@4 deploy
```
