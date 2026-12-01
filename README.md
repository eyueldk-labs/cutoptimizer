# Cut Optimizer

Cut Optimizer is a free cut-list optimizer for any sheet material: plywood, MDF, particle board, melamine, acrylic, glass, sheet metal, and anything else that comes in boards. It runs in the browser, with no build step and no server code. Use it at https://cut.pages.et.

It answers two questions:

- **Cut my list.** Cut exactly these quantities on the fewest boards.
- **Fill my boards.** With the boards you have, fit as many pieces as possible. Either keep a ratio between the pieces (the most complete sets, then extras close to the mix), or cut at least a minimum of each and fill the rest with the pieces you allow.

Saw mode keeps every cut straight through, edge to edge, and lists the cut order. CNC mode allows any layout. The solver accounts for blade kerf and edge trim.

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

The tests cover the solver and the share-link state model. They need Node 20 or newer and no packages.

To check the page in a real browser, install Playwright and run the smoke script. It serves `public`, drives every goal at desktop and phone widths, and saves screenshots to the folder you name:

```sh
node scripts/smoke.mjs shots
```

## Files

- `public/solver.js` is the solver. It has no DOM code, so Node and the web worker both import it.
- `public/solver-worker.js` runs the solver off the main thread.
- `public/model.js` holds the app state shape, unit conversion, and the share-link format.
- `public/app.js`, `public/index.html`, and `public/styles.css` are the page.
- `wrangler.jsonc` serves `public` as static assets on Cloudflare Workers.

Source: [github.com/eyueldk-labs/cutoptimizer](https://github.com/eyueldk-labs/cutoptimizer)

## Deploy

The site is a Cloudflare Worker on `cut.pages.et` (see `wrangler.jsonc`). `scripts/build-worker.mjs` packs the files in `public/` into one Worker script, `dist/worker.js`, and wrangler runs it before every deploy. Deploy with:

```bash
npx wrangler@4 deploy
```
