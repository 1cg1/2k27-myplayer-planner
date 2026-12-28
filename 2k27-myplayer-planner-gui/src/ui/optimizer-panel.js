/**
 * Optimizer panel.
 *
 * Collects a body selection (height first), desired attribute goals and the
 * earned cap breakers, runs the reverse solver and offers the result to the
 * builder store through `loadBuild`. The panel keeps its own draft state; it
 * does not write to the store until the user applies a build.
 *
 * The solver returns up to 5 builds ranked by total base rating, then by the
 * number of cap breakers used.
 *
 * Body axes are sliders. Each axis is exact by default; its Range button
 * reveals a second slider so a minimum and a maximum can be chosen. Changing
 * the height axis re-derives the legal weight and wingspan windows, because
 * height is what the engine uses to enumerate a body.
 */

import { DISCIPLINE_ACCENT } from '../constants.js';
import {
  formatHeight, formatSigned, formatWeight, formatWingspan,
} from '../format.js';
import {
  clear, element, setDisabled, setHidden, setPressed, setText, toggleClass,
} from './dom.js';

const ANY_POSITION = 'ANY';

const DISCIPLINE_SHORT = Object.freeze({
  Finishing: 'Fin',
  Shooting: 'Sht',
  Playmaking: 'Ply',
  Defense: 'Def',
  Rebounding: 'Reb',
  Physicals: 'Phy',
});

const MODE_LABEL = Object.freeze({
  atLeast: 'At least',
  exact: 'Exactly',
  atMost: 'At most',
});

const GOAL_MODES = Object.freeze(['atLeast', 'exact', 'atMost']);

const REVERSE_QUALITY_LABEL = Object.freeze({
  exhaustive: 'exhaustive',
  bounded: 'bounded',
});

const STEP_DOWN = '\u2212';
const STEP_UP = '+';

const clampInt = (value, min, max) => Math.min(max, Math.max(min, Math.round(value)));

function readSelect(select, allowed, fallback) {
  return allowed.includes(select.value) ? select.value : fallback;
}

function normalizeRange(value, minKey, maxKey) {
  if (value === null || value === undefined) return null;
  if (Number.isInteger(value)) return { min: value, max: value };
  const min = value[minKey] ?? value.min;
  const max = value[maxKey] ?? value.max;
  if (!Number.isInteger(min) || !Number.isInteger(max)) return null;
  return { min: Math.min(min, max), max: Math.max(min, max) };
}

function field(labelText, control) {
  return element('label', { class: 'opt-field' }, [
    element('span', { text: labelText }),
    control,
  ]);
}

function selectFrom(values, labels, ariaLabel) {
  const select = element('select', { 'aria-label': ariaLabel });
  for (const value of values) {
    const option = element('option', { value, text: labels[value] ?? value });
    option.value = value;
    select.append(option);
  }
  select.value = values[0];
  return select;
}

function numberInput(value, min, max, ariaLabel) {
  const input = element('input', {
    type: 'number',
    min: String(min),
    max: String(max),
    step: '1',
    value: String(value),
    'aria-label': ariaLabel,
  });
  input.value = String(value);
  return input;
}

/** `6'3"` when exact, `6'0"–6'6"` when the two ends differ. */
function rangeText(low, high, format) {
  return low === high ? format(low) : `${format(low)}\u2013${format(high)}`;
}

function plural(count, singular, pluralForm = `${singular}s`) {
  return Math.abs(count) === 1 ? singular : pluralForm;
}

/** `+1 slot, +2 tokens` / `−1 token` / empty string when both are zero. */
function formatBadgeDelta(liveSlotDelta, tokenDelta) {
  const parts = [];
  if (liveSlotDelta !== 0) {
    parts.push(`${formatSigned(liveSlotDelta)} ${plural(liveSlotDelta, 'slot')}`);
  }
  if (tokenDelta !== 0) {
    parts.push(`${formatSigned(tokenDelta)} ${plural(tokenDelta, 'token')}`);
  }
  return parts.join(', ');
}

/** `Defense +1 slot, +1 tok` / `Playmaking +1 tok`. */
function formatDisciplineDelta(delta) {
  const parts = [];
  if (delta.liveSlotDelta !== 0) {
    parts.push(`${formatSigned(delta.liveSlotDelta)} ${plural(delta.liveSlotDelta, 'slot')}`);
  }
  if (delta.tokenDelta !== 0) {
    parts.push(`${formatSigned(delta.tokenDelta)} tok`);
  }
  return `${delta.discipline} ${parts.join(', ')}`;
}

/**
 * One body axis: an Exact / Range toggle, a minimum slider and (only in range
 * mode) a maximum slider above it, plus the formatted readout and end labels.
 */
function createAxis({ id, label, format, emit }) {
  const readout = element('span', { class: 'opt-axis-value', text: '' });

  const anyButton = element('button', {
    type: 'button',
    class: 'opt-mode-option',
    'aria-pressed': 'true',
    text: 'Any',
  });
  const exactButton = element('button', {
    type: 'button',
    class: 'opt-mode-option',
    'aria-pressed': 'false',
    text: 'Exact',
  });
  const rangeButton = element('button', {
    type: 'button',
    class: 'opt-mode-option',
    'aria-pressed': 'false',
    text: 'Range',
  });
  const modeToggle = element('div', {
    class: 'opt-mode-toggle',
    role: 'group',
    'aria-label': `${label} mode`,
  }, [anyButton, exactButton, rangeButton]);

  const makeSlider = (which, ariaLabel) => {
    const down = element('button', {
      type: 'button',
      class: 'step step-down',
      'aria-label': `Decrease ${ariaLabel.toLowerCase()}`,
      text: STEP_DOWN,
    });
    const up = element('button', {
      type: 'button',
      class: 'step step-up',
      'aria-label': `Increase ${ariaLabel.toLowerCase()}`,
      text: STEP_UP,
    });
    const range = element('input', {
      type: 'range',
      min: '0',
      max: '1',
      step: '1',
      value: '0',
      class: 'opt-slider',
      'aria-label': ariaLabel,
    });
    range.value = '0';

    const el = element('div', { class: 'opt-axis-bar' }, [
      element('span', { class: 'opt-bar-tag', text: which === 'min' ? 'Min' : 'Max' }),
      down,
      range,
      up,
    ]);

    down.addEventListener('click', () => emit({
      type: 'step', id, which, delta: -1,
    }));
    up.addEventListener('click', () => emit({
      type: 'step', id, which, delta: 1,
    }));
    range.addEventListener('input', () => emit({
      type: 'slide', id, which, value: Number(range.value),
    }));

    return { el, range, down, up };
  };

  const minRow = makeSlider('min', `${label} minimum`);
  const maxRow = makeSlider('max', `${label} maximum`);

  anyButton.addEventListener('click', () => emit({ type: 'mode', id, mode: 'any' }));
  exactButton.addEventListener('click', () => emit({ type: 'mode', id, mode: 'exact' }));
  rangeButton.addEventListener('click', () => emit({ type: 'mode', id, mode: 'range' }));

  const minEnd = element('span', { class: 'opt-axis-end', text: '' });
  const maxEnd = element('span', { class: 'opt-axis-end', text: '' });

  const el = element('div', { class: 'opt-axis', 'data-axis': id }, [
    element('div', { class: 'opt-axis-head' }, [
      element('div', { class: 'opt-axis-title' }, [
        element('span', { class: 'opt-axis-label', text: label }),
        readout,
      ]),
      modeToggle,
    ]),
    minRow.el,
    maxRow.el,
    element('div', { class: 'opt-axis-ends' }, [minEnd, maxEnd]),
  ]);

  return {
    id, el, format, readout,
    anyButton, exactButton, rangeButton,
    minRow, maxRow, minEnd, maxEnd,
  };
}

export function createOptimizerPanel({ engine, store, optimizer }) {
  const initial = store.getState();
  const minimum = engine.RATING_MIN;
  const maximum = engine.RATING_MAX;

  const state = {
    result: null,
    status: 'Set a body range and targets, then optimize.',
    tone: 'info',
    solving: false,
  };

  /* --------------------------------------------------------------- controls */

  const positionSelect = selectFrom(
    [ANY_POSITION, ...engine.POSITIONS],
    { [ANY_POSITION]: 'Any (best badges)' },
    'Optimizer position',
  );
  positionSelect.value = initial.position;

  const breakersInput = numberInput(
    Math.min(initial.breakerBudget, engine.RATING_MAX),
    0,
    28,
    'Earned cap breakers',
  );

  /* ------------------------------------------------------------ body axes */

  // All three axes start on Any: the solver searches every legal body.
  const axisState = {
    height: {
      mode: 'any',
      value: initial.body.heightInches,
      low: initial.body.heightInches,
      high: initial.body.heightInches,
    },
    weight: {
      mode: 'any',
      value: initial.body.weightPounds,
      low: initial.body.weightPounds,
      high: initial.body.weightPounds,
    },
    wingspan: {
      mode: 'any',
      value: initial.body.wingspanInches,
      low: initial.body.wingspanInches,
      high: initial.body.wingspanInches,
    },
  };

  let windows = {
    height: { min: 60, max: 96 },
    weight: { min: 100, max: 400 },
    wingspan: { min: 60, max: 96 },
  };

  const axes = {
    height: createAxis({
      id: 'height', label: 'Height', format: formatHeight, emit: onAxisEvent,
    }),
    weight: createAxis({
      id: 'weight', label: 'Weight', format: formatWeight, emit: onAxisEvent,
    }),
    wingspan: createAxis({
      id: 'wingspan', label: 'Wingspan', format: formatWingspan, emit: onAxisEvent,
    }),
  };

  const rangeHint = element('p', { class: 'opt-hint', text: '' });
  const statusEl = element('span', { class: 'opt-status', role: 'status', 'aria-live': 'polite' });
  const currentBuild = element('span', { class: 'opt-current', text: '' });

  /* ------------------------------------------------------ attribute goals */

  /** All 21 attributes, built once; a blank value box means "not a goal". */
  const goalRows = new Map();
  const goalBoard = element('div', { class: 'opt-attr-columns' });

  for (const group of engine.getAttributeGroups()) {
    const accent = DISCIPLINE_ACCENT[group.discipline] ?? 'var(--gold)';
    const groupEl = element('section', {
      class: 'opt-attr-group',
      style: `--accent:${accent}`,
    }, [
      element('header', { class: 'opt-attr-group-head' }, [
        element('span', { class: 'dot' }),
        element('h3', { text: group.discipline }),
      ]),
    ]);

    for (const { name } of group.attributes) {
      const modeSelect = selectFrom(GOAL_MODES, MODE_LABEL, `${name} goal mode`);
      const valueInput = element('input', {
        type: 'number',
        min: String(minimum),
        max: String(maximum),
        step: '1',
        class: 'opt-goal-value',
        placeholder: '\u2014',
        'aria-label': `${name} goal value`,
      });
      valueInput.value = '';

      valueInput.addEventListener('change', () => {
        const raw = String(valueInput.value ?? '').trim();
        if (raw === '') {
          valueInput.value = '';
          return;
        }
        const value = Number(raw);
        valueInput.value = String(clampInt(
          Number.isFinite(value) ? value : minimum,
          minimum,
          maximum,
        ));
      });

      const rowEl = element('div', { class: 'opt-attr' }, [
        element('span', { class: 'opt-attr-name', text: name }),
        modeSelect,
        valueInput,
      ]);

      goalRows.set(name, {
        el: rowEl, name, modeSelect, valueInput,
      });
      groupEl.append(rowEl);
    }

    goalBoard.append(groupEl);
  }

  const solveSpinner = element('span', {
    class: 'opt-spinner',
    'aria-hidden': 'true',
    hidden: '',
  });
  const solveLabel = element('span', { class: 'opt-solve-label', text: 'Optimize' });
  const solveButton = element('button', {
    type: 'button',
    class: 'primary opt-solve',
    'aria-busy': 'false',
  }, [solveSpinner, solveLabel]);

  const resultBox = element('div', { class: 'opt-result', hidden: true });
  const resultHead = element('div', { class: 'opt-result-head' });
  const goalResults = element('ul', { class: 'opt-goal-results' });
  const breakerLine = element('p', { class: 'opt-breaker-line' });
  const costLine = element('p', { class: 'opt-cost-line' });
  const diagnostics = element('p', { class: 'opt-diagnostics' });
  const applyButton = element('button', {
    type: 'button',
    class: 'primary opt-apply',
    text: 'Apply to builder',
  });
  const altSelect = element('select', { class: 'opt-alternatives', 'aria-label': 'Alternative builds' });
  const altApplyButton = element('button', {
    type: 'button',
    class: 'ghost opt-apply-alt',
    text: 'Apply alternative',
  });

  const goalResultWrap = element('div', { class: 'opt-result-goals' }, [
    element('h4', { class: 'opt-result-subhead', text: 'Goal results' }),
    goalResults,
  ]);

  const positionsNote = element('p', { class: 'opt-positions-note' });
  const positionsCalloutText = element('span', { class: 'opt-pos-callout-text' });
  const positionsCalloutApply = element('button', {
    type: 'button',
    class: 'ghost opt-pos-callout-apply',
    text: 'Apply position',
  });
  const positionsCallout = element('div', { class: 'opt-pos-callout', hidden: true }, [
    positionsCalloutText,
    positionsCalloutApply,
  ]);
  const positionsList = element('ul', { class: 'opt-pos-list' });
  const positionsWrap = element('div', { class: 'opt-positions', hidden: true }, [
    element('div', { class: 'opt-positions-head' }, [
      element('h4', { class: 'opt-result-subhead', text: 'Same build by position' }),
      positionsNote,
    ]),
    positionsCallout,
    positionsList,
  ]);

  resultBox.append(
    element('span', { class: 'opt-result-kicker', text: 'Result' }),
    element('div', { class: 'opt-result-top' }, [resultHead, applyButton]),
    breakerLine,
    costLine,
    positionsWrap,
    goalResultWrap,
    diagnostics,
    element('div', { class: 'opt-alt-row' }, [
      element('span', { class: 'opt-alt-label', text: 'Alternatives' }),
      altSelect,
      altApplyButton,
    ]),
  );

  const el = element('div', { class: 'optimizer-content' }, [
    element('div', { class: 'opt-intro' }, [
      element('span', { class: 'opt-intro-label', text: 'Current builder' }),
      currentBuild,
    ]),
    element('div', { class: 'opt-form' }, [
      element('section', { class: 'opt-section opt-constraints' }, [
        element('header', { class: 'opt-section-head' }, [
          element('h3', { text: 'Constraints' }),
          element('p', {
            class: 'opt-section-hint',
            text: 'Position (or Any for best badges), earned breakers and body range',
          }),
        ]),
        element('div', { class: 'opt-row' }, [
          field('Position', positionSelect),
          field('Earned breakers', breakersInput),
        ]),
        element('div', { class: 'opt-body' }, [
          element('div', { class: 'opt-body-head' }, [
            element('h4', { text: 'Body range \u2014 set height first' }),
          ]),
          element('div', { class: 'opt-axes' }, [
            axes.height.el,
            axes.weight.el,
            axes.wingspan.el,
          ]),
          rangeHint,
        ]),
      ]),
      element('section', { class: 'opt-section opt-goals' }, [
        element('header', { class: 'opt-section-head' }, [
          element('h3', { text: 'Goals' }),
          element('p', {
            class: 'opt-section-hint',
            text: 'Desired attributes \u2014 leave a value blank to skip',
          }),
        ]),
        goalBoard,
      ]),
      element('div', { class: 'opt-actions' }, [statusEl, solveButton]),
    ]),
    resultBox,
  ]);

  /* --------------------------------------------------------- axis plumbing */

  function isAnyPosition() {
    return positionSelect.value === ANY_POSITION;
  }

  function selectedPositions() {
    if (isAnyPosition()) return engine.POSITIONS;
    const fallback = store.getState().position;
    const position = engine.POSITIONS.includes(positionSelect.value)
      ? positionSelect.value
      : fallback;
    return [position];
  }

  function positionOptions() {
    if (isAnyPosition()) {
      const all = engine.POSITIONS
        .map((position) => engine.getPositionOptions(position))
        .filter(Boolean);
      const heights = [...new Set(all.flatMap((entry) => entry.heights))]
        .sort((left, right) => left - right);
      return {
        position: null,
        heights,
        minHeightInches: heights[0],
        maxHeightInches: heights[heights.length - 1],
        defaultHeightInches: store.getState().body.heightInches,
      };
    }

    const fallback = store.getState().position;
    const position = engine.POSITIONS.includes(positionSelect.value)
      ? positionSelect.value
      : fallback;
    return engine.getPositionOptions(position) ?? engine.getPositionOptions(fallback);
  }

  function unionBodyLimits(heightInches, positions = selectedPositions()) {
    const rows = positions
      .map((position) => engine.getBodyLimits(position, heightInches))
      .filter(Boolean);
    if (rows.length === 0) return null;
    return {
      weight: {
        min: Math.min(...rows.map((row) => row.weight.min)),
        max: Math.max(...rows.map((row) => row.weight.max)),
      },
      wingspan: {
        min: Math.min(...rows.map((row) => row.wingspan.min)),
        max: Math.max(...rows.map((row) => row.wingspan.max)),
      },
    };
  }

  function syncHeightMode() {
    const height = axisState.height;
    if (height.mode === 'exact') {
      height.low = height.value;
      height.high = height.value;
    }
  }

  /**
   * Height decides the body rows. Weight and wingspan windows are the union of
   * every legal window across the selected heights and positions; the
   * optimizer intersects each body with its own window, so the union is the
   * right slider bound.
   */
  function deriveWindows() {
    const options = positionOptions();
    const positions = selectedPositions();
    const height = axisState.height;
    const allHeights = options.heights ?? [];
    let heights = allHeights;

    if (height.mode !== 'any') {
      syncHeightMode();
      const lowHeight = Math.min(height.low, height.high);
      const highHeight = Math.max(height.low, height.high);
      heights = allHeights.filter((value) => value >= lowHeight && value <= highHeight);
    }

    const targetHeights = heights.length > 0 ? heights : [options.defaultHeightInches];
    const rows = [];
    for (const position of positions) {
      for (const value of targetHeights) {
        const limits = engine.getBodyLimits(position, value);
        if (limits) rows.push(limits);
      }
    }

    windows = {
      height: { min: options.minHeightInches, max: options.maxHeightInches },
      weight: rows.length > 0
        ? {
          min: Math.min(...rows.map((row) => row.weight.min)),
          max: Math.max(...rows.map((row) => row.weight.max)),
        }
        : { min: 100, max: 400 },
      wingspan: rows.length > 0
        ? {
          min: Math.min(...rows.map((row) => row.wingspan.min)),
          max: Math.max(...rows.map((row) => row.wingspan.max)),
        }
        : { min: 60, max: 96 },
    };
  }

  function clampAxis(id) {
    const axis = axisState[id];
    const window = windows[id];
    axis.value = clampInt(axis.value, window.min, window.max);
    axis.low = clampInt(axis.low, window.min, window.max);
    axis.high = clampInt(axis.high, window.min, window.max);
    if (axis.low > axis.high) axis.low = axis.high;
    if (axis.mode === 'exact') axis.low = axis.high = axis.value;
  }

  function repaintAxis(id) {
    const control = axes[id];
    const axis = axisState[id];
    const window = windows[id];
    const any = axis.mode === 'any';
    const exact = axis.mode === 'exact';
    const ranged = axis.mode === 'range';
    const locked = id !== 'height' && axisState.height.mode === 'any';
    const lowValue = exact ? axis.value : axis.low;
    const highValue = exact ? axis.value : axis.high;
    const format = control.format;

    setPressed(control.anyButton, any);
    setPressed(control.exactButton, exact);
    setPressed(control.rangeButton, ranged);
    toggleClass(control.el, 'is-any', any);
    toggleClass(control.el, 'is-exact', exact);
    toggleClass(control.el, 'is-range', ranged);

    setDisabled(control.anyButton, locked);
    setDisabled(control.exactButton, locked);
    setDisabled(control.rangeButton, locked);

    setHidden(control.minRow.el, any);
    setHidden(control.maxRow.el, any || !ranged);
    setDisabled(control.minRow.range, any || locked);
    setDisabled(control.maxRow.range, any || locked || !ranged);

    // Both tracks keep the full legal scale; only their values move, so
    // dragging one thumb never rescales or shifts the other.
    control.minRow.range.min = String(window.min);
    control.minRow.range.max = String(window.max);
    control.minRow.range.value = String(lowValue);
    control.minRow.range.setAttribute('aria-valuetext', format(lowValue));

    control.maxRow.range.min = String(window.min);
    control.maxRow.range.max = String(window.max);
    control.maxRow.range.value = String(highValue);
    control.maxRow.range.setAttribute('aria-valuetext', format(highValue));

    const readout = any
      ? 'Any'
      : exact
        ? format(axis.value)
        : rangeText(axis.low, axis.high, format);
    setText(control.readout, readout);
    setText(control.minEnd, format(window.min));
    setText(control.maxEnd, format(window.max));

    const frozen = any || locked;
    setDisabled(control.minRow.down, frozen || lowValue <= window.min);
    setDisabled(control.minRow.up, frozen || (exact ? lowValue >= window.max : lowValue >= highValue));
    setDisabled(control.maxRow.down, frozen || !ranged || highValue <= lowValue);
    setDisabled(control.maxRow.up, frozen || !ranged || highValue >= window.max);

    control.el.title = locked
      ? 'Pick a height to narrow weight or wingspan'
      : any
        ? 'Any value \u2014 the optimizer searches the whole legal window'
        : '';
  }

  function repaintAxes() {
    for (const id of Object.keys(axes)) repaintAxis(id);
  }

  function updateRangeHint() {
    const options = positionOptions();
    const anyPos = isAnyPosition();
    const height = axisState.height;
    const weight = axisState.weight;
    const wingspan = axisState.wingspan;

    if (height.mode === 'any') {
      setText(
        rangeHint,
        anyPos
          ? 'Any position & body \u2014 the optimizer searches every legal position and picks the best badge payout'
            + ` (${formatHeight(options.minHeightInches)}\u2013${formatHeight(options.maxHeightInches)})`
          : 'Any body \u2014 the optimizer searches every legal height, weight and span'
            + ` (${formatHeight(options.minHeightInches)}\u2013${formatHeight(options.maxHeightInches)}`
            + ` at ${positionSelect.value})`,
      );
      return;
    }

    const lowHeight = Math.min(height.low, height.high);
    const highHeight = Math.max(height.low, height.high);
    const atLow = unionBodyLimits(lowHeight);
    const atHigh = unionBodyLimits(highHeight);
    const weightText = weight.mode === 'any'
      ? 'any weight'
      : rangeText(weight.low, weight.high, formatWeight);
    const spanText = wingspan.mode === 'any'
      ? 'any span'
      : `${rangeText(wingspan.low, wingspan.high, formatWingspan)} span`;

    let text = `${rangeText(lowHeight, highHeight, formatHeight)}`
      + ` \u00b7 ${weightText}`
      + ` \u00b7 ${spanText}`;

    if (anyPos) {
      const legalPos = engine.POSITIONS.filter((position) => {
        const posOpts = engine.getPositionOptions(position);
        return posOpts?.heights?.some(
          (value) => value >= lowHeight && value <= highHeight,
        );
      });
      if (legalPos.length > 0) {
        text += ` \u00b7 positions: ${legalPos.join(', ')}`;
      }
    }

    if (atLow) {
      text += ` \u00b7 legal at ${formatHeight(lowHeight)}: `
        + `${atLow.weight.min}\u2013${atLow.weight.max} lb, `
        + `${formatWingspan(atLow.wingspan.min)}\u2013${formatWingspan(atLow.wingspan.max)}`;
    }
    if (atHigh && highHeight !== lowHeight) {
      text += ` \u00b7 at ${formatHeight(highHeight)}: `
        + `${atHigh.weight.min}\u2013${atHigh.weight.max} lb, `
        + `${formatWingspan(atHigh.wingspan.min)}\u2013${formatWingspan(atHigh.wingspan.max)}`;
    }

    setText(rangeHint, text);
  }

  function cascadeFromHeight() {
    syncHeightMode();
    deriveWindows();
    clampAxis('height');
    clampAxis('weight');
    clampAxis('wingspan');
  }

  function setAxisMode(id, mode) {
    const axis = axisState[id];
    if (mode === axis.mode) return;

    if (mode === 'range' && axis.mode === 'exact') {
      axis.low = axis.value;
      axis.high = axis.value;
    } else if (mode === 'exact') {
      if (axis.mode === 'range') axis.value = axis.low;
      axis.low = axis.value;
      axis.high = axis.value;
    }

    axis.mode = mode;
  }

  function onAxisEvent(event) {
    const axis = axisState[event.id];

    if (event.type === 'mode') {
      setAxisMode(event.id, event.mode);
      if (event.id === 'height') {
        // Weight and wingspan are only meaningful once a height is chosen.
        if (axisState.height.mode === 'any') {
          setAxisMode('weight', 'any');
          setAxisMode('wingspan', 'any');
        }
        cascadeFromHeight();
      } else {
        clampAxis(event.id);
      }
      repaintAxes();
      updateRangeHint();
      return;
    }

    if (axis.mode === 'any') return;

    const current = axis.mode === 'exact'
      ? axis.value
      : event.which === 'min' ? axis.low : axis.high;
    const raw = event.type === 'step' ? current + event.delta : event.value;

    if (axis.mode === 'exact') {
      axis.value = raw;
    } else if (event.which === 'min') {
      // Clamp at the other thumb: moving one slider never moves the other.
      axis.low = Math.min(raw, axis.high);
    } else {
      axis.high = Math.max(raw, axis.low);
    }

    if (event.id === 'height') cascadeFromHeight();
    else clampAxis(event.id);

    repaintAxes();
    updateRangeHint();
  }

  function axisSelection(id) {
    const axis = axisState[id];
    if (axis.mode === 'any') return null;
    if (axis.mode === 'exact') return { min: axis.value, max: axis.value };
    return {
      min: Math.min(axis.low, axis.high),
      max: Math.max(axis.low, axis.high),
    };
  }

  function setAxisSelection(id, range) {
    if (!range) {
      setAxisMode(id, 'any');
      return;
    }
    axisState[id] = range.min === range.max
      ? {
        mode: 'exact', value: range.min, low: range.min, high: range.min,
      }
      : {
        mode: 'range', value: range.min, low: range.min, high: range.max,
      };
  }

  function clampHeightToPosition() {
    const options = positionOptions();
    const height = axisState.height;
    height.value = clampInt(height.value, options.minHeightInches, options.maxHeightInches);
    height.low = clampInt(height.low, options.minHeightInches, options.maxHeightInches);
    height.high = clampInt(height.high, options.minHeightInches, options.maxHeightInches);
    if (height.low > height.high) height.low = height.high;
    if (height.mode === 'exact') height.low = height.high = height.value;
  }

  /**
   * Re-derive the windows after a position change. Whatever the user has
   * chosen (Any, Exact or Range) is kept and only clamped into the new bounds.
   */
  function applyPositionDefaults() {
    clampHeightToPosition();
    cascadeFromHeight();
    repaintAxes();
    updateRangeHint();
  }

  /* ------------------------------------------------------------------ goals */

  function resetGoals() {
    for (const row of goalRows.values()) {
      row.modeSelect.value = 'atLeast';
      row.valueInput.value = '';
    }
  }

  function applyGoal(goal) {
    const row = goalRows.get(goal?.attribute);
    if (!row) return;
    row.modeSelect.value = GOAL_MODES.includes(goal.mode) ? goal.mode : 'atLeast';
    const value = Number(goal?.value);
    row.valueInput.value = Number.isFinite(value)
      ? String(clampInt(value, minimum, maximum))
      : '';
  }

  function readGoals() {
    const goals = [];
    for (const row of goalRows.values()) {
      const raw = String(row.valueInput.value ?? '').trim();
      if (raw === '') continue;
      const value = Number(raw);
      if (!Number.isFinite(value)) continue;
      goals.push({
        attribute: row.name,
        mode: readSelect(row.modeSelect, GOAL_MODES, 'atLeast'),
        value: clampInt(value, minimum, maximum),
      });
    }
    return goals;
  }

  /* ---------------------------------------------------------------- request */

  function getRequest() {
    const height = axisSelection('height');
    // Weight and wingspan only make sense once a height is chosen.
    const weight = height ? axisSelection('weight') : null;
    const wingspan = height ? axisSelection('wingspan') : null;

    return {
      position: isAnyPosition() ? null : positionSelect.value,
      height: height ? { minInches: height.min, maxInches: height.max } : null,
      weight: weight ? { minPounds: weight.min, maxPounds: weight.max } : null,
      wingspan: wingspan ? { minInches: wingspan.min, maxInches: wingspan.max } : null,
      breakers: clampInt(Number(breakersInput.value) || 0, 0, 28),
      goals: readGoals(),
    };
  }

  /** An explicit null means Any; an omitted key leaves the axis untouched. */
  function applyAxisRequest(id, value, minKey, maxKey) {
    if (value === null) {
      setAxisMode(id, 'any');
      return;
    }
    const range = normalizeRange(value, minKey, maxKey);
    if (range) setAxisSelection(id, range);
  }

  function setRequest(request = {}) {
    if (Object.hasOwn(request, 'position')) {
      if (request.position === null) {
        positionSelect.value = ANY_POSITION;
      } else if (engine.POSITIONS.includes(request.position)) {
        positionSelect.value = request.position;
      }
    }

    if (Object.hasOwn(request, 'height')) {
      applyAxisRequest('height', request.height, 'minInches', 'maxInches');
    }

    clampHeightToPosition();
    cascadeFromHeight();

    if (Object.hasOwn(request, 'weight')) {
      applyAxisRequest('weight', request.weight, 'minPounds', 'maxPounds');
    }
    if (Object.hasOwn(request, 'wingspan')) {
      applyAxisRequest('wingspan', request.wingspan, 'minInches', 'maxInches');
    }

    if (axisState.height.mode === 'any') {
      setAxisMode('weight', 'any');
      setAxisMode('wingspan', 'any');
    }

    clampAxis('weight');
    clampAxis('wingspan');

    if (Number.isInteger(request.breakers)) {
      breakersInput.value = String(clampInt(request.breakers, 0, 28));
    }

    resetGoals();
    for (const goal of request.goals ?? []) applyGoal(goal);

    repaintAxes();
    updateRangeHint();
  }

  /* ---------------------------------------------------------------- results */

  function setStatus(message, tone = 'info') {
    state.status = message;
    state.tone = tone;
    setText(statusEl, message);
    statusEl.dataset.tone = tone;
  }

  /** Label for a reverse-solver top-K build, ranked by base total then breakers. */
  function reverseAltLabel(record, index) {
    const { body, position } = record.build;
    const slots = record.badgeSummary?.liveSlotTotal;
    const tokens = record.badgeSummary?.tokenTotal;
    const badgeBit = Number.isInteger(slots) && Number.isInteger(tokens)
      ? ` \u00b7 ${slots} slots \u00b7 ${tokens} tok`
      : '';
    const betterBit = record.positions?.hasBetterPosition
      ? ` (best: ${record.positions.best})`
      : '';
    return `#${index + 1} ${position} ${formatHeight(body.heightInches)} `
      + `${formatWeight(body.weightPounds)} \u00b7 ${formatWingspan(body.wingspanInches)} span `
      + `\u00b7 ${record.ovr?.overall ?? '?'} OVR \u00b7 base ${record.cost.baseTotal} `
      + `\u00b7 ${record.cost.breakersUsed} bk${badgeBit}${betterBit}`;
  }

  function renderPositionComparison(best) {
    const build = best?.build ?? null;
    const positions = best?.positions ?? null;
    const options = positions?.options ?? [];
    const show = Boolean(build && positions && options.length > 1);

    setHidden(positionsWrap, !show);
    clear(positionsList);

    if (!show) {
      setHidden(positionsCallout, true);
      setDisabled(positionsCalloutApply, true);
      return;
    }

    const bestOption = options.find((entry) => entry.position === positions.best) ?? options[0];
    const legalLabels = options.map((entry) => entry.position).join(', ');

    if (positions.hasBetterPosition && bestOption) {
      const totalDelta = formatBadgeDelta(bestOption.liveSlotDelta, bestOption.tokenDelta);
      const discSummary = bestOption.disciplineDeltas.length > 0
        ? ` (${bestOption.disciplineDeltas.map(formatDisciplineDelta).join('; ')})`
        : '';
      setText(
        positionsNote,
        `${positions.best} earns more badges for this identical build`,
      );
      setText(
        positionsCalloutText,
        `Better at ${positions.best}: ${totalDelta}${discSummary}`,
      );
      setText(positionsCalloutApply, `Apply as ${positions.best}`);
      positionsCalloutApply.dataset.position = positions.best;
      setDisabled(positionsCalloutApply, state.solving);
      setHidden(positionsCallout, false);
    } else {
      setHidden(positionsCallout, true);
      setDisabled(positionsCalloutApply, true);
      if (positions.requested === null && positions.hasDifferences) {
        const tiedBest = positions.bestPositions.length > 1
          ? ` (tied with ${positions.bestPositions.filter((pos) => pos !== positions.current).join(', ')})`
          : '';
        setText(
          positionsNote,
          `${positions.current} auto-selected for best badge payout${tiedBest}`
          + (positions.hasDisciplineTradeoffs ? ' \u00b7 discipline trade-offs below' : ''),
        );
      } else if (positions.hasDisciplineTradeoffs) {
        setText(
          positionsNote,
          `Same total badges across positions \u00b7 discipline trade-offs across ${legalLabels}`,
        );
      } else if (positions.hasDifferences) {
        setText(
          positionsNote,
          `${positions.current} already has the top badge payout across ${legalLabels}`,
        );
      } else {
        setText(
          positionsNote,
          `Identical badge slots and tokens across ${legalLabels}`,
        );
      }
    }

    for (const option of options) {
      const tags = [];
      if (option.isBest && positions.hasDifferences) {
        tags.push(element('span', { class: 'opt-pos-tag is-best', text: 'Best' }));
      }
      if (option.isCurrent) {
        tags.push(element('span', { class: 'opt-pos-tag is-current', text: 'Selected' }));
      }

      const totalsChildren = [
        element('span', {
          class: 'opt-pos-counts',
          text: `${option.liveSlotTotal} ${plural(option.liveSlotTotal, 'slot')} \u00b7 `
            + `${option.tokenTotal} ${plural(option.tokenTotal, 'token')}`,
        }),
      ];

      if (!option.isCurrent && (option.liveSlotDelta !== 0 || option.tokenDelta !== 0)) {
        const deltaTone = option.gainsMoreTotal ? 'is-up' : 'is-down';
        totalsChildren.push(element('span', {
          class: `opt-pos-delta ${deltaTone}`,
          text: `(${formatBadgeDelta(option.liveSlotDelta, option.tokenDelta)})`,
        }));
      }

      const diffChildren = [];
      if (option.isCurrent) {
        engine.DISCIPLINES.forEach((discipline, index) => {
          const slots = option.liveSlots[index] ?? 0;
          const tokens = option.tokens[index] ?? 0;
          if (slots === 0 && tokens === 0) return;
          const accent = DISCIPLINE_ACCENT[discipline] ?? 'var(--gold)';
          diffChildren.push(element('span', {
            class: 'opt-pos-chip',
            style: `--accent:${accent}`,
            title: `${discipline}: ${slots} ${plural(slots, 'slot')}, ${tokens} ${plural(tokens, 'token')}`,
          }, [
            element('span', { class: 'dot' }),
            `${DISCIPLINE_SHORT[discipline] ?? discipline} ${slots}s/${tokens}t`,
          ]));
        });
      } else if (option.disciplineDeltas.length > 0) {
        for (const delta of option.disciplineDeltas) {
          const accent = DISCIPLINE_ACCENT[delta.discipline] ?? 'var(--gold)';
          const up = delta.liveSlotDelta > 0 || (delta.liveSlotDelta === 0 && delta.tokenDelta > 0);
          const down = delta.liveSlotDelta < 0 || (delta.liveSlotDelta === 0 && delta.tokenDelta < 0);
          const tone = up && !down ? 'is-up' : down && !up ? 'is-down' : '';
          diffChildren.push(element('span', {
            class: `opt-pos-chip ${tone}`.trim(),
            style: `--accent:${accent}`,
            title: `${delta.discipline}: ${option.liveSlots[delta.index]} slots, ${option.tokens[delta.index]} tokens`,
          }, [
            element('span', { class: 'dot' }),
            formatDisciplineDelta(delta),
          ]));
        }
      } else {
        diffChildren.push(element('span', {
          class: 'opt-pos-same',
          text: 'Same tokens & slots',
        }));
      }

      const rowApply = element('button', {
        type: 'button',
        class: 'ghost opt-pos-apply',
        'data-position': option.position,
        text: `Apply as ${option.position}`,
      });
      setDisabled(rowApply, state.solving);
      rowApply.addEventListener('click', () => {
        const currentBuild = state.result?.best?.build;
        if (!currentBuild) return;
        applyBuild(
          { ...currentBuild, position: option.position },
          `Optimizer build applied as ${option.position}.`,
        );
      });

      const rowClasses = ['opt-pos-row'];
      if (option.isCurrent) rowClasses.push('is-current');
      if (option.isBest && positions.hasDifferences) rowClasses.push('is-best');
      if (option.gainsMoreTotal) rowClasses.push('is-better');

      positionsList.append(element('li', {
        class: rowClasses.join(' '),
        'data-position': option.position,
      }, [
        element('div', { class: 'opt-pos-ident' }, [
          element('span', { class: 'opt-pos-code', text: option.position }),
          ...tags,
        ]),
        element('div', { class: 'opt-pos-detail' }, [
          element('div', { class: 'opt-pos-totals' }, totalsChildren),
          element('div', { class: 'opt-pos-diffs' }, diffChildren),
        ]),
        rowApply,
      ]));
    }
  }

  function renderResult() {
    const result = state.result;
    setHidden(resultBox, !result);
    if (!result) return;

    const builds = result.builds ?? [];
    const best = result.best ?? builds[0] ?? null;
    const build = best?.build ?? null;
    const ovr = best?.ovr ?? null;
    const complete = builds.length > 0;
    const quality = REVERSE_QUALITY_LABEL[result.quality] ?? result.quality ?? 'bounded';

    const summary = build
      ? `${build.position} ${formatHeight(build.body.heightInches)} \u00b7 `
        + `${formatWeight(build.body.weightPounds)} \u00b7 `
        + `${formatWingspan(build.body.wingspanInches)} span`
      : 'No build';
    setText(
      resultHead,
      build
        ? `${ovr?.overall ?? '?'} OVR \u00b7 ${summary}`
        : 'No complete build',
    );
    toggleClass(resultHead, 'is-ok', complete);
    toggleClass(resultHead, 'is-miss', !complete);

    clear(goalResults);
    const goalList = best?.goals ?? [];
    for (const goal of goalList) {
      const split = goal.fromBreakers > 0
        ? `${goal.base} base + ${goal.fromBreakers} breaker${goal.fromBreakers === 1 ? '' : 's'}`
        : `${goal.achieved}`;
      const item = element('li', {
        class: `opt-goal-result ${goal.met ? 'is-met' : 'is-miss'}`,
        text: `${goal.attribute} \u00b7 ${MODE_LABEL[goal.mode]} ${goal.target} \u00b7 ${goal.achieved} (${split})`,
      });
      goalResults.append(item);
    }
    setHidden(goalResultWrap, goalList.length === 0);

    const used = best?.cost?.breakersUsed ?? 0;
    const budget = build?.breakerBudget ?? getRequest().breakers;
    setText(
      breakerLine,
      `${used} / ${budget} cap breakers used`
      + (budget > used ? ` \u00b7 ${budget - used} spare` : '')
      + ` \u00b7 ${builds.length} build${builds.length === 1 ? '' : 's'} `
      + `found \u00b7 ${quality} search`,
    );

    if (best?.cost) {
      setHidden(costLine, false);
      const badgeSummary = best.badgeSummary;
      const badgeBit = badgeSummary
        ? ` \u00b7 ${badgeSummary.liveSlotTotal} ${plural(badgeSummary.liveSlotTotal, 'slot')}`
          + ` \u00b7 ${badgeSummary.tokenTotal} ${plural(badgeSummary.tokenTotal, 'token')}`
        : '';
      setText(
        costLine,
        `Best cost \u00b7 base total ${best.cost.baseTotal} \u00b7 `
        + `${best.cost.breakersUsed} breaker${best.cost.breakersUsed === 1 ? '' : 's'}`
        + `${badgeBit}`
        + ` \u00b7 ${result.diagnostics?.elapsedMs ?? '?'} ms`,
      );
    } else {
      setHidden(costLine, true);
    }

    renderPositionComparison(best);

    const messages = [];
    const reason = result.diagnostics?.reason;
    if (reason && builds.length === 0 && (result.diagnostics?.suggestions?.length ?? 0) === 0) {
      messages.push(`Reason: ${reason}.`);
    }
    for (const entry of result.diagnostics?.suggestions ?? []) messages.push(entry.message);
    setHidden(diagnostics, messages.length === 0);
    setText(diagnostics, messages.join(' '));

    setDisabled(applyButton, !build || state.solving);

    clear(altSelect);
    // The reverse result already returns top-K builds in `builds`; `best` is
    // builds[0], so every later build is an applicable alternative.
    const alternatives = builds.slice(1);
    alternatives.forEach((record, index) => {
      const option = element('option', {
        value: String(index),
        text: reverseAltLabel(record, index + 1),
      });
      option.value = String(index);
      altSelect.append(option);
    });
    if (alternatives.length > 0) altSelect.value = '0';
    setDisabled(altApplyButton, alternatives.length === 0 || state.solving);
    setDisabled(altSelect, alternatives.length === 0 || state.solving);
  }

  function applyBuild(build, message) {
    if (!build) return false;
    const outcome = store.loadBuild(build);
    if (outcome.accepted) {
      setStatus(message, 'success');
      return true;
    }
    setStatus(outcome.reason ?? 'That build could not be applied.', 'error');
    return false;
  }

  function setBusy(solving) {
    state.solving = solving;
    setHidden(solveSpinner, !solving);
    setText(solveLabel, solving ? 'Optimizing\u2026' : 'Optimize');
    toggleClass(solveButton, 'is-busy', solving);
    setDisabled(solveButton, !optimizer || solving);
    solveButton.setAttribute('aria-busy', solving ? 'true' : 'false');
    el.setAttribute('aria-busy', solving ? 'true' : 'false');
    if (solving) {
      setDisabled(applyButton, true);
      setDisabled(altApplyButton, true);
      setDisabled(altSelect, true);
      setDisabled(positionsCalloutApply, true);
      for (const button of positionsList.findAll?.(
        (node) => node.classList?.contains('opt-pos-apply'),
      ) ?? positionsList.querySelectorAll?.('.opt-pos-apply') ?? []) {
        setDisabled(button, true);
      }
    }
  }

  function performSolve() {
    setBusy(true);
    let result;
    try {
      result = optimizer.solveReverse(getRequest());
    } catch (error) {
      state.result = null;
      setBusy(false);
      setStatus(error.message, 'error');
      renderResult();
      return null;
    }

    state.result = result;
    setBusy(false);
    const builds = result.builds ?? [];
    const best = result.best ?? builds[0];
    const complete = builds.length > 0 && Boolean(best);
    const failure = result.diagnostics?.suggestions?.[0]?.message
      ?? `No valid build could be found${result.diagnostics?.reason ? ` (${result.diagnostics.reason})` : ''}.`;
    const betterOption = best?.positions?.hasBetterPosition
      ? best.positions.options.find(
        (entry) => entry.position === best.positions.best,
      )
      : null;
    const betterNote = betterOption
      ? ` \u00b7 better badges at ${betterOption.position}`
        + ` (${formatBadgeDelta(betterOption.liveSlotDelta, betterOption.tokenDelta)})`
      : '';
    setStatus(
      complete
        ? `Found ${builds.length} build${builds.length === 1 ? '' : 's'} \u00b7 best `
          + `${best.ovr.overall} OVR, base total ${best.cost.baseTotal}, `
          + `${best.cost.breakersUsed} breaker${best.cost.breakersUsed === 1 ? '' : 's'} used`
          + `${betterNote}.`
        : failure,
      complete ? 'success' : 'error',
    );
    renderResult();
    return result;
  }

  function solveNow() {
    if (!optimizer) {
      setStatus(
        'Optimizer module unavailable \u2014 serve the repository root, not just the GUI folder.',
        'error',
      );
      return null;
    }
    if (state.solving) return null;

    setStatus('Solving\u2026', 'info');
    return performSolve();
  }

  /* --------------------------------------------------------------- listeners */

  positionSelect.addEventListener('change', () => {
    applyPositionDefaults();
  });

  solveButton.addEventListener('click', (event) => {
    event?.preventDefault?.();
    if (!optimizer || state.solving) return;
    setStatus('Optimizing\u2026 this can take up to 30 seconds.', 'info');
    setBusy(true);
    renderResult();
    // Let the browser paint the busy spinner before the synchronous solve.
    setTimeout(() => performSolve(), 0);
  });

  applyButton.addEventListener('click', () => {
    applyBuild(state.result?.best?.build, 'Optimizer build applied to the builder.');
  });

  positionsCalloutApply.addEventListener('click', () => {
    const build = state.result?.best?.build;
    const targetPosition = positionsCalloutApply.dataset.position;
    if (!build || !targetPosition) return;
    applyBuild(
      { ...build, position: targetPosition },
      `Optimizer build applied as ${targetPosition}.`,
    );
  });

  altApplyButton.addEventListener('click', () => {
    const index = Number(altSelect.value);
    applyBuild(
      state.result?.builds?.[index + 1]?.build,
      'Alternative build applied to the builder.',
    );
  });

  applyPositionDefaults();

  setBusy(false);
  setDisabled(solveButton, !optimizer);
  setStatus(
    optimizer
      ? state.status
      : 'Optimizer module unavailable \u2014 serve the repository root, not just the GUI folder.',
    optimizer ? state.tone : 'error',
  );

  function render(snapshot) {
    const current = snapshot?.state;
    if (!current) return;
    setText(
      currentBuild,
      `Builder: ${current.position} ${formatHeight(current.body.heightInches)} \u00b7 `
      + `${formatWeight(current.body.weightPounds)} \u00b7 `
      + `${formatWingspan(current.body.wingspanInches)} span`,
    );
  }

  function focus() {
    if (axisState.height.mode === 'any') axes.height.exactButton.focus?.();
    else axes.height.minRow.range.focus?.();
  }

  return {
    el,
    render,
    solveNow,
    getRequest,
    setRequest,
    focus,
    getResult: () => state.result,
  };
}

export default createOptimizerPanel;
