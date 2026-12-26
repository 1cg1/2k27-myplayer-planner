/**
 * Body panel: position picker, height/weight/wingspan controls, and the earned
 * cap breaker budget, laid out as one horizontal builder strip.
 */

import { formatHeight, formatWeight, formatWingspan } from '../format.js';
import {
  element, setDisabled, setPressed, setText,
} from './dom.js';

const STEP_DOWN = '\u2212';
const STEP_UP = '+';

function createAxisControl({ id, label, minText, maxText }) {
  const valueEl = element('span', { class: 'control-value', text: '' });
  const minEl = element('span', { text: minText });
  const maxEl = element('span', { text: maxText });

  const down = element('button', {
    type: 'button',
    class: 'step step-down',
    'aria-label': `Decrease ${label.toLowerCase()}`,
    text: STEP_DOWN,
  });
  const up = element('button', {
    type: 'button',
    class: 'step step-up',
    'aria-label': `Increase ${label.toLowerCase()}`,
    text: STEP_UP,
  });
  const range = element('input', {
    type: 'range',
    id,
    min: '0',
    max: '1',
    step: '1',
    value: '0',
    'aria-label': label,
  });

  const el = element('div', { class: 'control' }, [
    element('div', { class: 'control-head' }, [
      element('label', { for: id, text: label }),
      valueEl,
    ]),
    element('div', { class: 'control-bar' }, [down, range, up]),
    element('div', { class: 'range-ends' }, [minEl, maxEl]),
  ]);

  return { el, range, down, up, valueEl, minEl, maxEl };
}

export function createBodyPanel({ engine, store }) {
  const positionButtons = new Map();

  const positions = element('div', {
    class: 'positions',
    role: 'group',
    'aria-label': 'Position',
  });

  for (const position of engine.POSITIONS) {
    const button = element('button', {
      type: 'button',
      class: 'position',
      'aria-pressed': 'false',
      text: position,
    });
    button.addEventListener('click', () => store.setPosition(position));
    positionButtons.set(position, button);
    positions.append(button);
  }

  const height = createAxisControl({
    id: 'height', label: 'Height', minText: '', maxText: '',
  });
  const weight = createAxisControl({
    id: 'weight', label: 'Weight', minText: '', maxText: '',
  });
  const wingspan = createAxisControl({
    id: 'wingspan', label: 'Wingspan', minText: '', maxText: '',
  });

  // Controlled sliders: a refused edit pulls the thumb back instead of letting
  // it drift away from the stored value.
  const bindRange = (control, apply) => {
    control.range.addEventListener('input', () => {
      apply(Number(control.range.value));
      control.range.value = String(control.range.__stored ?? control.range.value);
    });
  };
  bindRange(height, (value) => store.setHeight(value));
  bindRange(weight, (value) => store.setWeight(value));
  bindRange(wingspan, (value) => store.setWingspan(value));

  height.down.addEventListener('click', () => store.setHeight(store.getState().body.heightInches - 1));
  height.up.addEventListener('click', () => store.setHeight(store.getState().body.heightInches + 1));
  weight.down.addEventListener('click', () => store.setWeight(store.getState().body.weightPounds - 1));
  weight.up.addEventListener('click', () => store.setWeight(store.getState().body.weightPounds + 1));
  wingspan.down.addEventListener('click', () => store.setWingspan(store.getState().body.wingspanInches - 1));
  wingspan.up.addEventListener('click', () => store.setWingspan(store.getState().body.wingspanInches + 1));

  /* -------------------------------------------------------------- breakers */

  const budgetUsed = element('span', { class: 'budget-used', text: '0 / 5 used' });
  const budgetInput = element('input', {
    type: 'number',
    min: '0',
    max: '28',
    step: '1',
    value: '5',
    'aria-label': 'Earned cap breakers',
  });
  const releaseButton = element('button', {
    type: 'button',
    class: 'ghost',
    id: 'release-rungs',
    text: 'Release all',
  });
  releaseButton.addEventListener('click', () => store.releaseAllRungs());
  budgetInput.addEventListener('change', () => {
    store.setBreakerBudget(Number(budgetInput.value));
    budgetInput.value = String(store.getState().breakerBudget);
  });

  const breakers = element('div', { class: 'breaker-budget' }, [
    element('div', { class: 'control-head' }, [
      element('label', { for: 'breaker-budget', text: 'Earned cap breakers' }),
      budgetUsed,
    ]),
    element('div', { class: 'budget-row' }, [budgetInput, releaseButton]),
  ]);
  budgetInput.id = 'breaker-budget';

  const hint = element('p', { class: 'hint' }, [
    'A breaker adds rating points toward an attribute\'s hard limit (e.g. 70/97 +1 → 71/97); '
    + 'the limit itself never changes. Click any of the five rungs to spend up to that many; '
    + 'the slider is frozen while breakers are applied.',
  ]);

  const el = element('div', { class: 'body-content' }, [
    element('div', { class: 'panel-head body-head' }, [
      element('h2', { text: 'Body' }),
      element('span', { class: 'body-caption', text: 'Position, dimensions and cap breaker budget' }),
    ]),
    element('div', { class: 'body-grid' }, [
      element('div', { class: 'body-field' }, [
        element('span', { class: 'field-label', text: 'Position' }),
        positions,
      ]),
      element('div', { class: 'body-controls' }, [height.el, weight.el, wingspan.el]),
      breakers,
    ]),
    hint,
  ]);

  function paintAxis(control, bodyValue, window, formatValue, stored) {
    control.range.min = String(window.min);
    control.range.max = String(window.max);
    control.range.value = String(bodyValue);
    control.range.__stored = bodyValue;
    control.range.disabled = false;
    setText(control.valueEl, formatValue(bodyValue));
    setText(control.minEl, formatValue(window.min));
    setText(control.maxEl, formatValue(window.max));
    setDisabled(control.down, stored.value <= window.min);
    setDisabled(control.up, stored.value >= window.max);
  }

  function render(snapshot, comparison = { summary: '' }) {
    const { state, derived } = snapshot;
    const body = state.body;
    const limits = derived.bodyLimits;
    const options = derived.positionOptions;

    for (const [position, button] of positionButtons) {
      setPressed(button, position === state.position);
    }

    paintAxis(height, body.heightInches, {
      min: options.minHeightInches, max: options.maxHeightInches,
    }, formatHeight, { value: body.heightInches });
    paintAxis(weight, body.weightPounds, limits.weight, formatWeight, {
      value: body.weightPounds,
    });
    paintAxis(wingspan, body.wingspanInches, limits.wingspan, formatWingspan, {
      value: body.wingspanInches,
    });

    const tip = comparison.summary ? ` · ${comparison.summary}` : '';
    height.down.title = `−1 inch${tip}`;
    height.up.title = `+1 inch${tip}`;
    weight.down.title = `−1 lb${tip}`;
    weight.up.title = `+1 lb${tip}`;
    wingspan.down.title = '−1 inch of span' + tip;
    wingspan.up.title = '+1 inch of span' + tip;

    const used = state.rungsSpent.reduce((total, value) => total + value, 0);
    if (document.activeElement !== budgetInput) {
      budgetInput.value = String(state.breakerBudget);
    }
    setText(budgetUsed, `${used} / ${state.breakerBudget} used`);
    setDisabled(releaseButton, used === 0);
  }

  return { el, render };
}
