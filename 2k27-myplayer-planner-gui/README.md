# 2k27-myplayer-planner-gui

Modular GUI for the NBA 2K MyPLAYER builder. It renders the builder board against the
engine in [`../2k27-myplayer-engine/`](../2k27-myplayer-engine/) and the reverse solver in
[`../2k27-myplayer-optimizer/`](../2k27-myplayer-optimizer/), and contains no game maths of
its own.

Everything the GUI imports comes from `src/`, `styles/` and the engine folder.

## What is included

- Position picker and legal height / weight / wingspan sliders with steppers.
- 21 attribute rows with sliders, number inputs, − / + steppers and per-row locks.
- Body ceilings drawn inside the bar (`MAX 97`), plus `+N` / `−N` cap deltas after a body move.
- Raise-blocked reasons: `AT MAX`, `99 OVR`, `BUDGET`, `LINKED`.
- Cap breaker budget, five rung chips per attribute, release-all, and the pending-99 style.
- Live OVR card: displayed value, detailed line, headroom and complete / over-budget states.
- Badge tokens and live slots per discipline.
- Badge panel with discipline filters, unlocked-only toggle, tier pips, height locks and
  per-requirement met / missed rows.
- Status line for accepted cascades and rejected edits, and a reset button.
- Optimizer panel: position, earned cap breakers, and height / weight / wingspan sliders with
  an **Any / Exact / Range** toggle per axis. It is wired to the single reverse solver
  (`optimizer.solveReverse`) and has no solver or fill selector: each solve returns up to 5
  builds ranked by base total then cap breakers used. The solve runs on the main thread with a
  30-second default search budget; clicking **Optimize** marks the button busy with a spinner
  and **Optimizing…** label (and disables the solve/apply controls) before the solve runs, then
  clears the busy state when it finishes or errors. The solver widens its beam automatically
  when a narrow beam finds nothing, and when a goal set is impossible with the entered cap
  breakers the status/diagnostic line says how many breakers it needs (or that the search
  budget ran out) instead of blaming a timeout. All three axes start on **Any**, which
  sends `null` so the solver searches every legal height, weight and span. **Exact** shows one
  slider; **Range** reveals a second for a minimum and maximum, and the two tracks keep a
  fixed scale so dragging one thumb never rescales or moves the other. Height is set first:
  weight and wingspan stay on Any until a height is chosen, then their legal windows are
  re-derived from the selected height (or height range). All 21 attributes are listed in two
  columns with `at least` / `exactly` / `at most` and a value box; a **blank value box means
  the attribute is not a goal**. Results show the best build's cost (base total, breakers
  used), search quality, the goal breakdown, and every other top-K build as an alternative,
  with one-click apply through `store.loadBuild`.
- A top-bar **Optimizer** button expands and scrolls to the collapsible optimizer panel. The
  panel starts collapsed; click its summary row or the top-bar button to expand it.

## Layout and styling

The interface is a flat, dark analytics workspace: solid neutral surfaces, quiet 1px hairlines,
a single restrained amber accent for OVR / primary actions / focus, and tabular monospaced
numerals for every rating, height, weight, span and token count. There are no gradients, glows
or emoji icons; the lock, met / missed requirement and goal-result indicators are drawn with CSS.

- **Top bar** (sticky, flat, single row): brand, compact OVR stat block (value, bar, detailed
  line), live body summary, boot status, and a ghost **Optimizer** button.
- **Body strip** (full width above the workspace): Position as a segmented control, compact
  Height / Weight / Wingspan sliders with values and end labels, and the earned cap breaker
  budget on the right. It collapses to stacked rows on narrow screens.
- **Workspace** (two columns): the attributes board on the left and a ~340px badges sidebar on
  the right. The 21 attribute rows are grouped by discipline in a two-column CSS grid (one
  column on narrow screens), with hairline-separated rows, a CSS-drawn lock button, a slim flat
  slider with a ceiling tick, and the five breaker rungs as a segmented mini-control.
- **Optimizer**: the `<details>` summary is a clean panel row with a CSS chevron. The open
  content is split into **Constraints** (position, earned breakers, three axis cards with
  Any / Exact / Range and sliders) and **Goals** (two aligned columns of hairline rows), then an
  action bar with status and the **Optimize** button. Results render on a distinct raised surface
  with the headline, goal results, cost line, **Apply to builder**, diagnostics and alternatives.
- **Status bar**: slim fixed bottom bar with the status line on the left and a ghost
  **Reset build** button on the right.
- **Design tokens** live in [`styles/theme.css`](styles/theme.css): surfaces, text levels,
  semantic and discipline accents, a 4px spacing scale, a 6 / 10 / 14px radius scale, the UI and
  monospaced font stacks, and focus-visible / reduced-motion rules. Hard-coded colours are not
  used outside `theme.css`.

## Not included yet

- Share codes and JSON export.
- A Web Worker for very wide optimizer body ranges; the panel solves synchronously on the
  main thread after painting the busy spinner frame.
- The single-file build. The source is modular on purpose. The repository packager
  (`../tools/package.mjs`) copies only the runtime files into `dist/` while preserving the
  sibling folder layout; a later bundler can still inline these modules, the engine modules,
  the optimizer modules and the engine data into one deployable HTML file.

## Requirements

- Node.js 18+ for the dev server and the tests.
- Any static file server that serves the repository root, or the packaged `dist/` folder
  produced by `node ../tools/package.mjs`. ES modules and `fetch` do not work from `file://`.

No dependencies are installed.

## Run

From the repository root:

```bash
npm run dev
# or: node 2k27-myplayer-planner-gui/tools/serve.mjs
# open http://localhost:5173/2k27-myplayer-planner-gui/
```

Or from this folder:

```bash
cd 2k27-myplayer-planner-gui
node tools/serve.mjs
# open http://localhost:5173/2k27-myplayer-planner-gui/
```

`PORT=8080 node tools/serve.mjs` changes the port. The server is rooted one level above this
folder, so the page can reach `../2k27-myplayer-engine/` and `../2k27-myplayer-optimizer/`.
If `npm` is available, `npm run dev` runs the same command.

The server's first line should read `Serving /path/to/2k27-myplayer-planner`.

Do not serve this folder on its own. [`src/engine-adapter.js`](src/engine-adapter.js) statically
imports `../../2k27-myplayer-engine/index.js`, so the builder itself cannot mount without the
sibling engine folder. The optimizer is imported lazily in [`src/main.js`](src/main.js), so a
missing optimizer folder degrades to an unavailable optimizer panel rather than stopping the
builder. Serve the repository root or the packaged `dist/` folder from the repository root's
[`../README.md`](../README.md#deployment) so both siblings stay reachable.

## Test

```bash
node --test test/store.test.mjs test/ui.test.mjs test/optimizer-panel.test.mjs
# or: npm test
```

`test/store.test.mjs` drives the store against the real engine: floor build, tether cascades,
locks, ceilings, breaker gating, budget limits, release, badges, body clamping and reset.

`test/ui.test.mjs` mounts the real panel layer against a small DOM shim
([`test/dom-shim.mjs`](test/dom-shim.mjs)) and checks that sliders, locks, position buttons,
breaker chips, badge filters and reset update the DOM and the store together.

`test/optimizer-panel.test.mjs` mounts the optimizer panel, checks that the form has no fill
or breaker-policy selectors, the Any-by-default axes, the blank-goal rule and the height-Any
lock on weight/wingspan, verifies that range thumbs keep a static scale, moves the height
slider and asserts the wingspan window follows the engine's limits, checks that clicking
**Optimize** marks the button busy with a spinner before the solve and clears it on success
or error, then solves a real request through the reverse solver (`solveReverse`), applies
the cheapest build through `store.loadBuild`, applies a top-K alternative, and checks that
an impossible request shows diagnostics without an apply action.

## Architecture

```mermaid
flowchart TD
  A[index.html] --> B[src/main.js]
  B --> C[src/data-source.js]
  C --> D[2k27-myplayer-engine/data tables]
  B --> E[src/engine-adapter.js]
  E --> F[2k27-myplayer-engine/index.js]
  B --> G[createEngine]
  B --> Q[src/optimizer-adapter.js]
  Q --> R[2k27-myplayer-optimizer/index.js]
  G --> H[src/state/store.js]
  H --> I[src/state/derive.js]
  I --> J[src/ui/app.js]
  J --> K[OVR card]
  J --> L[Body panel]
  J --> M[Attribute board]
  J --> N[Badges panel]
  J --> O[Token strip]
  J --> S[Optimizer panel]
  J --> P[Status bar]
  S --> Q
```

| Path | Role |
|---|---|
| [`index.html`](index.html) | static shell and mount points; loads `src/main.js` as a module |
| [`src/main.js`](src/main.js) | loads data, creates the engine, store and optimizer, mounts the GUI |
| [`src/engine-adapter.js`](src/engine-adapter.js) | **the only** reference to the engine folder |
| [`src/optimizer-adapter.js`](src/optimizer-adapter.js) | **the only** reference to the optimizer folder |
| [`src/data-source.js`](src/data-source.js) | fetches the five engine JSON tables |
| [`src/constants.js`](src/constants.js) | UI labels, accents, breaker budget defaults |
| [`src/format.js`](src/format.js) | height / weight / percent / signed formatting |
| [`src/state/store.js`](src/state/store.js) | state, actions, plan-validate-commit, subscribe |
| [`src/state/derive.js`](src/state/derive.js) | pure snapshot from a candidate state |
| [`src/state/rungs.js`](src/state/rungs.js) | cap-breaker planning and chip states |
| [`src/state/raise-blocked.js`](src/state/raise-blocked.js) | why the next +1 is refused |
| [`src/ui/app.js`](src/ui/app.js) | builds panels once and dispatches render |
| [`src/ui/attribute-board.js`](src/ui/attribute-board.js) | discipline groups and row registry |
| [`src/ui/attribute-row.js`](src/ui/attribute-row.js) | one attribute row |
| [`src/ui/rung-chips.js`](src/ui/rung-chips.js) | five breaker chips |
| [`src/ui/body-panel.js`](src/ui/body-panel.js) | horizontal builder strip: positions, dimensions, breaker budget |
| [`src/ui/ovr-card.js`](src/ui/ovr-card.js) | topbar OVR stat block and body summary |
| [`src/ui/badges-panel.js`](src/ui/badges-panel.js) | filters and badge cards |
| [`src/ui/token-strip.js`](src/ui/token-strip.js) | tokens and slots |
| [`src/ui/optimizer-panel.js`](src/ui/optimizer-panel.js) | body ranges, goals, breakers, solve and apply |
| [`src/ui/status-bar.js`](src/ui/status-bar.js) | status text and reset |
| [`styles/theme.css`](styles/theme.css) | design tokens, reset, typography and shared controls |
| [`styles/layout.css`](styles/layout.css) | top bar, workspace grid, panels, token strip, responsive rules |
| [`styles/body.css`](styles/body.css) | horizontal body strip layout |
| [`styles/attributes.css`](styles/attributes.css) | discipline grid, attribute rows, slider, lock, rungs |
| [`styles/badges.css`](styles/badges.css) | filters, badge rows, requirement and tier indicators |
| [`styles/optimizer.css`](styles/optimizer.css) | collapsible summary, constraints, goals, results |
| [`styles/status.css`](styles/status.css) | fixed status bar |
| [`styles/app.css`](styles/app.css) | imports the split stylesheets |
| [`tools/serve.mjs`](tools/serve.mjs) | zero-dependency dev server |

Each panel follows the same contract:

```js
export function createPanel(dependencies) {
  const el = /* build once */;
  return { el, render(snapshot, extra) { /* patch only */ } };
}
```

`src/ui/app.js` mounts the panels once, subscribes to the store, and calls every panel's
`render(snapshot)` on each change. DOM is patched, never rebuilt, so dragging keeps focus.

## Engine reference

The engine folder path appears in exactly one file:

```js
// src/engine-adapter.js
import { createEngine } from '../../2k27-myplayer-engine/index.js';
export const ENGINE_ROOT_URL = new URL('../../2k27-myplayer-engine/', import.meta.url);
```

Data is fetched through `ENGINE_ROOT_URL`, so the module import and the data loader
resolve the same engine folder.

The optimizer folder path also appears in exactly one file. The optimizer receives the
already-created engine, so the panel and the builder share one engine instance and one set
of data:

```js
// src/optimizer-adapter.js
import createOptimizer from '../../2k27-myplayer-optimizer/index.js';
export function createOptimizerFor(engine) { return createOptimizer({ engine }); }
```

## State and snapshot

The store owns:

```js
{
  position,
  body: { heightInches, weightPounds, wingspanInches },
  ratings: number[21],        // base vector, clamped and tethered
  rungGains: number[21][],    // frozen breaker gains
  breakerBudget,
  locked: boolean[21],
}
```

Every action is plan -> validate -> commit; a rejected edit leaves the state untouched.
`deriveFrom(candidate)` returns the render snapshot: `caps`, `ceilings`, `ratings`,
`effectiveRatings`, `breakerPoints`, `ladders`, `rungStates`, `raiseBlocked`, `ovr`, `maxed`,
`overBudget`, `badges`, `badgeBoard`, `tokens`, `liveSlots`, `tokenTotal`, body limits and
position options.

The renderer performs no arithmetic beyond formatting.

## Engine API names

The GUI calls the engine API directly, so there is no compatibility shim:

| UI concern | Engine call |
|---|---|
| body ceilings | `getCaps` |
| legal windows | `getBodyLimits`, `getPositionOptions` |
| tether closure | `applyTethers` |
| one edit | `editAttribute` |
| OVR | `calculateOVR` |
| ladders | `getCapBreakerLadders` |
| badges | `getBadgeUnlocks`, `getBadgeCatalog`, `getBadgeTokenCost`, `getBadgeNextSteps` |
| tokens / slots | `getBadgeTokens`, `allocateBadgeSlots`, `getAvailableBadgeSlots` |
| groups | `getAttributeGroups` (`group.discipline`) |

## Later passes

- Move the optimizer solve into a Web Worker so very wide body ranges never block painting.
- Add a bundler to inline `src/`, `styles/`, the engine modules, the optimizer modules and the
  engine data into one deployable HTML file. The root [`../tools/package.mjs`](../tools/package.mjs)
  already produces a minimal multi-file static deploy folder in `dist/` from the repository
  root; see [`../README.md`](../README.md#deployment).
