# 2k27 MyPLAYER Planner

A dependency-free planner for NBA 2K MyPLAYER builds, split into three focused packages:

- **Engine** ([`2k27-myplayer-engine/`](2k27-myplayer-engine/)) — the rules: legal bodies, attribute ceilings, tether cascades, the 100-point budget, Overall Potential, badge unlocks, tokens, slots and cap-breaker ladders.
- **Optimizer** ([`2k27-myplayer-optimizer/`](2k27-myplayer-optimizer/)) — a reverse solver that searches the engine for the cheapest complete 99 OVR builds matching desired attribute goals and body ranges.
- **GUI** ([`2k27-myplayer-planner-gui/`](2k27-myplayer-planner-gui/)) — a static browser app that renders the build board and the optimizer panel.

The app runs entirely in the browser as native ES modules. There is no server-side code, no database and no npm dependencies to install.

## Features

### Builder

- Position picker and legal height / weight / wingspan controls.
- 21 attribute rows with sliders, number inputs, step buttons and per-attribute locks.
- Body ceilings drawn on each row, with `+N` / `−N` cap deltas after moving the body.
- Tether enforcement and cascades, with raise-blocked reasons (`AT MAX`, `99 OVR`, `BUDGET`, `LINKED`).
- Live Overall Potential card, including the raw-99 line, the 98 band and the 99 promotion.
- Badge token counts and live slot allocation per discipline.
- Badge panel with discipline filters, height locks, tier pips and per-requirement met / missed rows.
- Five-rung cap-breaker chips per attribute, a breaker budget, release-all and pending-99 states.
- Status line for accepted cascades and rejected edits, plus a reset button.
- Light and dark themes with a top-bar toggle: follows the system preference until the user
  chooses, remembers the choice in `localStorage`, syncs across tabs and applies the theme before
  the stylesheet loads to avoid a flash on reload.

### Optimizer

- Position (specific position or **Any (best badges)**, the default), earned cap breakers (`0..28`) and body axes with **Any / Exact / Range** modes.
- Height-first body cascade: weight and wingspan windows are re-derived from the chosen height (or height range) across the allowed position(s).
- All 21 attributes as optional goals with `at least`, `exactly` or `at most` modes; a blank value skips that attribute.
- Returns up to 5 builds ranked by total base rating, then cap breakers used, then live badge slots and badge tokens.
- Cross-position badge comparison on every returned build: flags when an identical body and attribute spread earns extra badge slots, badge tokens or discipline gains at another legal position, with one-click **Apply as `<POS>`**.
- One-click **Apply to builder**, plus alternatives from the returned top-K list.
- Diagnostics for impossible goals, unavailable badge windows, insufficient cap breakers (with the minimum needed) and bounded searches.

### Engine and CLI

- Portable engine core (`index.js`) plus a Node entry (`node.js`) that loads the five JSON tables.
- Frozen truth dataset in `2k27-myplayer-engine/truth/` (6,040 valid builds, 94 invalid cases and 322 edits).
- Optimizer API support for badge goals, declarative thresholds, body preference, top-K limits and solver budgets.
- Node CLI: `node 2k27-myplayer-optimizer/tools/optimize.mjs request.json` (or a request on stdin).

## How the pieces fit together

The packages share one engine instance; neither the GUI nor the optimizer contains game maths of its own.

- The **engine** performs no I/O and owns no UI or state. `index.js` is the portable core; `node.js` is the only file that reads the JSON data tables from disk.
- The **optimizer** receives an engine instance by dependency injection and asks it every question: ceilings, tether closure, Overall score and cap-breaker ladders. `solveReverse` is its only solver.
- The **GUI** fetches the engine tables over HTTP, creates the engine and the store, lazily imports the optimizer, and mounts the panels. Every panel follows a build-once, patch-on-render contract.

```mermaid
flowchart TD
  A[2k27-myplayer-planner-gui/index.html] --> B[src/main.js]
  B --> C[src/data-source.js]
  C -->|fetch data/*.json| D[2k27-myplayer-engine/data]
  B --> E[src/engine-adapter.js]
  E -->|import index.js| F[2k27-myplayer-engine/index.js]
  B --> G[src/state/store.js]
  G --> H[src/state/derive.js]
  H -->|engine calls| F
  B --> Q[src/optimizer-adapter.js]
  Q -. lazy import .-> R[2k27-myplayer-optimizer/index.js]
  R -->|public engine API| F
  B --> S[src/ui/* panels]
  S -->|subscribe| G
  S -->|solveReverse| Q
```

Only two files know where the sibling packages live:

- [`2k27-myplayer-planner-gui/src/engine-adapter.js`](2k27-myplayer-planner-gui/src/engine-adapter.js) imports `../../2k27-myplayer-engine/index.js` and derives `ENGINE_ROOT_URL` from `import.meta.url` for the JSON fetches.
- [`2k27-myplayer-planner-gui/src/optimizer-adapter.js`](2k27-myplayer-planner-gui/src/optimizer-adapter.js) imports `../../2k27-myplayer-optimizer/index.js` and passes in the shared engine.

## Repository layout

```text
.
├── 2k27-myplayer-engine/       Rules engine, JSON tables, truth dataset and tests
├── 2k27-myplayer-optimizer/    Reverse solver, CLI and tests
├── 2k27-myplayer-planner-gui/  Static browser app, styles, dev server and tests
├── tools/package.mjs           Builds the minimal deploy folder (dist/)
├── tests/                      Repository-level packaging tests
├── .github/workflows/pages.yml Test, package and deploy to GitHub Pages
└── plans/                      Historical design notes (not runtime code)
```

Each package has its own README with API details, rules and test notes:

- [`2k27-myplayer-engine/README.md`](2k27-myplayer-engine/README.md)
- [`2k27-myplayer-optimizer/README.md`](2k27-myplayer-optimizer/README.md)
- [`2k27-myplayer-planner-gui/README.md`](2k27-myplayer-planner-gui/README.md)

## Quick start

Requires Node.js 18+ for the local dev server, tests and packaging. No dependencies need to be installed.

From the repository root:

```bash
npm run dev
# or: node 2k27-myplayer-planner-gui/tools/serve.mjs
```

Open `http://localhost:5173/2k27-myplayer-planner-gui/`. The root URL `/` redirects there. Set a different port with `PORT=8080 npm run dev`.

The dev server is rooted at the repository root so the GUI can import the sibling engine and optimizer folders and fetch the engine JSON tables.

## Tests

Run every suite from the repository root:

```bash
npm test
```

This runs the engine unit and truth tests, the optimizer request/solver/focus/contract tests, the GUI store/UI/optimizer-panel/theme tests and the packaging tests. Individual suites are also available:

```bash
npm run test:engine
npm run test:optimizer
npm run test:gui
npm run test:packaging
```

Each package can still be tested from its own folder with `npm test`.

## Deployment

### What needs to be deployed

Only browser runtime files are needed:

- `2k27-myplayer-planner-gui/`: `index.html`, `src/`, `styles/`
- `2k27-myplayer-engine/`: `index.js`, `src/`, `data/`
- `2k27-myplayer-optimizer/`: `index.js`, `src/`

Everything else is development-only and does not need to be uploaded:

- `test/`, `tests/` and `truth/` (the truth dataset alone is about 7.8 MB)
- `tools/` (including the dev server) and `plans/`
- Node-only entry points (`2k27-myplayer-engine/node.js`, `2k27-myplayer-optimizer/node.js`)
- package manifests, README files, `.devcontainer/` and `.github/`

The deploy payload is 64 files and about 3.1 MB, mostly the engine JSON tables (the five JSON files total about 2.8 MB; `body_caps.json` alone is about 2.2 MB).

**The sibling directory layout must be preserved.** The GUI imports `../../2k27-myplayer-engine/index.js` and `../../2k27-myplayer-optimizer/index.js`, and fetches engine data through `new URL('../../2k27-myplayer-engine/', import.meta.url)`. Deploying only `2k27-myplayer-planner-gui/` is not enough: the engine is a static import, so the builder does not start without it. The optimizer is loaded lazily, so its absence only disables the optimizer panel, but the packaged output includes both.

### Build a minimal deploy folder

The repository includes a zero-dependency packager:

```bash
npm run package
# or: node tools/package.mjs
# or: node tools/package.mjs --out /path/to/site
```

It creates `dist/` (gitignored) containing only the runtime files above, with the sibling layout intact:

```text
dist/
├── .nojekyll
├── index.html                     # redirects to ./2k27-myplayer-planner-gui/
├── 2k27-myplayer-planner-gui/
│   ├── index.html
│   ├── src/
│   └── styles/
├── 2k27-myplayer-engine/
│   ├── index.js
│   ├── src/
│   └── data/
└── 2k27-myplayer-optimizer/
    ├── index.js
    └── src/
```

The script deletes and rebuilds only the target output folder. It refuses to write over the repository root, `.git/` or repository/source folders (the three packages, `tests/`, `tools/`, `plans/`, `.github/` and `.devcontainer/`). Files are copied byte-for-byte; there is no bundling or minification step.

### Host on any static server

`dist/` is a plain static site. No server-side code, rewrites or environment configuration are required. Serve `dist/` as the site root:

```bash
python3 -m http.server 8000 --directory dist
# open http://localhost:8000/
```

Any static host works (nginx, S3/CloudFront, Netlify, Vercel static, GitHub Pages, etc.). Because all module imports and data URLs are relative, the site can be hosted at a domain root or under a subpath such as `https://example.com/tools/planner/` without changing the code.

Do not open the HTML files directly with `file://`: ES module imports and `fetch` require an HTTP(S) origin. When uploading manually, preserve the directory structure and upload the contents of `dist/`.

### GitHub Pages

The repository includes [`.github/workflows/pages.yml`](.github/workflows/pages.yml). On a push to `main` (or a manual **Run workflow** dispatch), it:

1. Checks out the repository and sets up Node.js.
2. Runs `npm test`.
3. Runs `npm run package` to build `dist/`.
4. Uploads `dist/` and deploys it through GitHub Pages.

To enable it on GitHub:

1. Push the repository to GitHub.
2. Open **Settings → Pages → Build and deployment** and set **Source** to **GitHub Actions**.
3. Push to `main`, or open the **Actions** tab and run **Deploy static site to GitHub Pages** manually.

The site is served at `https://<owner>.github.io/<repo>/` for a project site (or the domain root for a `username.github.io` repository). The packaged root `index.html` redirects to `/2k27-myplayer-planner-gui/`, and all imports and fetches are relative, so GitHub Pages' repository subpath works without a base-path setting. If your default branch is not `main`, update the branch filter in the workflow.

`.nojekyll` is included in `dist/` so the static output is published as-is without Jekyll processing.

## Known issues and limitations

### Optimizer behavior

- **Main-thread solve.** The optimizer runs synchronously in the browser main thread after painting the busy spinner. A long search can make the page unresponsive for up to the 30-second default time budget. Moving the solve into a Web Worker is still a planned improvement.
- **Bounded search.** The default solver runs a beam search (beam width 50, automatically retrying at 150 and 500 when a narrow beam finds nothing) and caps work at 8 candidate bodies, 15 archetypes, 64 badge/threshold combinations, 5,000,000 nodes and 30 seconds by default. Results are marked `quality: 'bounded'` and `status: 'feasible'` rather than a guaranteed global optimum. `beamWidth: 0` selects the exhaustive search through the optimizer API, and `diagnostics.boundedBy` reports which cap stopped a search.
- **Wide body ranges can be slow.** Starting all axes on **Any** searches every legal height, weight and span. Very wide requests may run to the time budget or hit body/beam coverage limits rather than exhaustively checking every body.
- **GUI exposes a subset of the API.** The panel sends position (or `null` for Any), body ranges, earned breakers and attribute goals only. Badge goals, declarative thresholds, `bodyPreference`, the top-K `limit` and search options (`beamWidth`, `maxBodies`, `maxNodes`, `timeBudgetMs`, etc.) are available through the optimizer API but are not exposed in the panel; the Node CLI (`tools/optimize.mjs`) calls `solveReverse` with default options. The panel always requests the default top 5 builds, and results are always ranked by base total, then cap breakers used, then badge slots and tokens.
- **Historical plans.** Files under `plans/` capture earlier designs (for example fill policies, priority weights and breaker policies). The current implementation exposes a single reverse solver ranked by base total then breakers; those planned options are not part of the current GUI or request schema.

### Data, state and game rules

- **Static data snapshot.** The engine reads the five checked-in JSON tables in `2k27-myplayer-engine/data/`. Game patches or roster/rating changes require updating those tables and regenerating the truth dataset.
- **No build persistence or sharing.** Builds are not saved: there is no autosave, undo history, share-code codec or JSON import/export. Refreshing the page starts a fresh default build; the reset button returns ratings, locks and cap breakers to defaults. The only `localStorage` entry is the GUI's light / dark theme preference (`myplayer-planner:theme`).
- **Badge allocation is not modelled.** The engine computes unlocks, cumulative token costs, token counts and badge slot pools, but choosing which badges to equip, badge synergy/fusions and animations/takeovers are outside the engine. The optimizer API accepts badge and threshold goals, but no takeover/animation data is bundled and the GUI does not expose those fields.
- **Slot allocation nuance.** `allocateBadgeSlots` intentionally fills the whole 20-slot pool, which can concentrate slots on sparse builds; the GUI displays the live figure from `getAvailableBadgeSlots`, which never invents slots for locked badges.
- **Floating-point determinism.** Overall scores use compensated addition and half-to-even rounding so results are stable across JavaScript runtimes. Reimplementing the formulas with naive floating-point sums can disagree at the 99 boundary.

### Browsers and hosting

- **HTTP(S) required.** Opening the app from `file://` fails because ES modules and `fetch` are blocked there. Any static HTTP(S) server is fine.
- **Layout requirement.** The three package folders must stay siblings, as described in [What needs to be deployed](#what-needs-to-be-deployed). There is no single-file bundled build yet.
- **No bundling or cache-busting.** The browser loads the modular ES files and about 2.8 MB of JSON on first mount. Filenames are not content-hashed, so when updating a static host, configure cache headers or redeploy to a fresh path if stale assets are a concern. The local dev server sends `Cache-Control: no-store` and is intended for development only.
- **Modern browser required.** The app uses native ES modules, top-level `await`, `fetch` and `Object.hasOwn`; current evergreen browsers are required.
