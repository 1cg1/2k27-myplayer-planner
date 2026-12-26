/**
 * One attribute row: name, lock, value, MAX, bar with ceiling marker, steppers,
 * breaker chips, and the reason a raise would be refused.
 */

import { BLOCK_LABEL } from '../constants.js';
import { formatSigned, percentBetween } from '../format.js';
import {
  element, setDisabled, setHidden, setPressed, setText, toggleClass,
} from './dom.js';
import { createRungChips } from './rung-chips.js';

export function createAttributeRow({ engine, store, name, index, accent }) {
  const range = element('input', {
    type: 'range',
    min: String(engine.RATING_MIN),
    max: String(engine.RATING_MAX),
    step: '1',
    value: String(engine.RATING_MIN),
    class: 'rating-range',
    'aria-label': `${name} rating`,
    style: `--accent:${accent}`,
  });
  const rangeWrap = element('div', { class: 'range-wrap' }, [range]);

  const numberInput = element('input', {
    type: 'number',
    min: String(engine.RATING_MIN),
    max: String(engine.RATING_MAX),
    step: '1',
    value: String(engine.RATING_MIN),
    class: 'rating-input',
    'aria-label': `${name} value`,
  });

  const capValue = element('b', { text: String(engine.RATING_MAX) });
  const capLabel = element('span', { class: 'cap-label' }, [
    element('span', { class: 'cap-word', text: 'MAX' }),
    capValue,
  ]);
  const capDelta = element('span', { class: 'cap-delta', hidden: true });
  const blockChip = element('span', { class: 'attr-block-chip', hidden: true });
  const baseLabel = element('span', { class: 'attr-base', hidden: true });
  const gainChip = element('span', { class: 'attr-gain', hidden: true });

  // The lock glyph is drawn in CSS; the button itself stays text-free.
  const lock = element('button', {
    type: 'button',
    class: 'lock-btn',
    'aria-pressed': 'false',
    'aria-label': `Lock ${name}`,
    title: 'Lock this attribute',
  });

  const stepDown = element('button', {
    type: 'button',
    class: 'step step-down',
    'aria-label': `Decrease ${name}`,
    text: '\u2212',
  });
  const stepUp = element('button', {
    type: 'button',
    class: 'step step-up',
    'aria-label': `Increase ${name}`,
    text: '+',
  });

  const rungs = createRungChips({ engine, store, index });

  // Controlled inputs: a refused edit pulls the thumb back to the stored value.
  range.addEventListener('input', () => {
    store.setRating(index, Number(range.value));
    const accepted = store.getDerived().effectiveRatings[index];
    if (Number(range.value) !== accepted) range.value = String(accepted);
  });
  numberInput.addEventListener('change', () => {
    store.setRating(index, Number(numberInput.value));
    numberInput.value = String(store.getDerived().effectiveRatings[index]);
  });
  stepDown.addEventListener('click', () => store.adjustRating(index, -1));
  stepUp.addEventListener('click', () => store.adjustRating(index, 1));
  lock.addEventListener('click', () => store.toggleLock(index));

  const el = element('div', { class: 'attr', style: `--accent:${accent}` }, [
    element('div', { class: 'attr-head' }, [
      element('span', { class: 'attr-name', text: name }),
      lock,
      element('span', { class: 'attr-values' }, [
        baseLabel, gainChip, numberInput, capLabel, capDelta, blockChip,
      ]),
    ]),
    element('div', { class: 'attr-controls' }, [
      element('div', { class: 'attr-bar' }, [stepDown, rangeWrap, stepUp]),
      rungs.el,
    ]),
  ]);

  function render(snapshot, comparison = { deltas: [] }) {
    const { state, derived } = snapshot;
    const rating = derived.effectiveRatings[index];
    const base = derived.ratings[index];
    const gain = derived.breakerPoints[index] ?? 0;
    const cap = derived.ceilings[index];
    const spent = state.rungsSpent[index];
    const isLocked = state.locked[index];
    const hasBreakers = spent > 0;
    const editable = !isLocked && !hasBreakers;

    if (Number(range.value) !== rating) range.value = String(rating);
    range.max = String(engine.RATING_MAX);
    range.style.setProperty('--fill', percentBetween(rating, engine.RATING_MIN, engine.RATING_MAX));
    rangeWrap.style.setProperty('--cap-pct', percentBetween(cap, engine.RATING_MIN, engine.RATING_MAX));
    range.disabled = !editable;

    if (document.activeElement !== numberInput) numberInput.value = String(rating);
    numberInput.max = String(cap);
    numberInput.disabled = !editable;

    setPressed(lock, isLocked);
    lock.setAttribute('aria-label', `${isLocked ? 'Unlock' : 'Lock'} ${name}`);
    lock.title = isLocked ? `Unlock ${name}` : `Lock ${name} at ${rating}`;

    setText(capValue, cap);

    // What the last body change did to this ceiling.
    const capChange = comparison.deltas[index] ?? 0;
    setHidden(capDelta, capChange === 0);
    if (capChange !== 0) {
      setText(capDelta, formatSigned(capChange));
      toggleClass(capDelta, 'up', capChange > 0);
      toggleClass(capDelta, 'down', capChange < 0);
      capDelta.title = `${name}: maximum ${capChange > 0 ? 'rose' : 'fell'} by `
        + `${Math.abs(capChange)} (${cap - capChange} → ${cap}) with this body`;
    }

    // Breaker breakdown: "27 +13 40/51".
    setHidden(baseLabel, gain === 0);
    setHidden(gainChip, gain === 0);
    if (gain > 0) {
      setText(baseLabel, base);
      setText(gainChip, `+${gain}`);
    }
    gainChip.title = gain > 0
      ? `${name}: ${base} base + ${gain} from ${spent} cap breaker${spent === 1 ? '' : 's'}`
        + ` = ${rating} (limit ${cap}). Cap breakers never count toward OVR.`
      : '';

    const atCap = rating >= cap;
    const block = derived.raiseBlocked?.[index] ?? { blocked: false, reason: null, detail: '' };
    const showBlock = block.blocked && !isLocked && !hasBreakers;
    const blockText = BLOCK_LABEL[block.reason] ?? '';

    toggleClass(el, 'is-capped', atCap);
    toggleClass(el, 'is-locked', isLocked);
    toggleClass(el, 'is-frozen', hasBreakers);
    toggleClass(el, 'is-maxed', derived.maxed && !atCap);
    toggleClass(el, 'is-raise-blocked', showBlock);
    if (showBlock) el.dataset.block = block.reason;
    else delete el.dataset.block;

    setHidden(blockChip, !showBlock || blockText === '');
    setText(blockChip, blockText);
    blockChip.title = block.detail ?? '';

    el.title = isLocked
      ? `${name} is locked at ${rating} — unlock it to change`
      : hasBreakers
        ? `${name}: ${base} base + ${gain} from ${spent} cap breaker${spent === 1 ? '' : 's'}`
          + ` = ${rating}/${cap} — release them to move the slider`
        : showBlock
          ? block.detail
          : atCap
            ? `${name} is at its limit of ${cap}`
            : derived.maxed
              ? `${name} can only go down — the build is already ${derived.ovr.overall} OVR`
              : '';

    const atFloor = rating <= engine.RATING_MIN;
    const canLower = editable && !atFloor;
    const canRaise = editable && !atCap && !derived.maxed && !block.blocked;
    setDisabled(stepDown, !canLower);
    setDisabled(stepUp, !canRaise);

    const frozenReason = isLocked
      ? `${name} is locked — unlock it to change`
      : `${name} has cap breakers applied — release them to move the slider`;
    stepDown.title = !editable
      ? frozenReason
      : atFloor
        ? `${name} is already at the ${engine.RATING_MIN} floor`
        : `−1 ${name} (${rating} → ${rating - 1})`;
    stepUp.title = !editable
      ? frozenReason
      : showBlock
        ? block.detail
        : atCap
          ? `${name} is at its limit of ${cap}`
          : derived.maxed
            ? `Build is already ${derived.ovr.overall} OVR — lower an attribute before raising another`
            : `+1 ${name} (${rating} → ${rating + 1})`;

    rungs.update(derived.rungStates[index], { spent, limit: cap });
  }

  return { el, render };
}
