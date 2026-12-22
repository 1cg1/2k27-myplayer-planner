/**
 * Five cap-breaker chips for one attribute.
 *
 * All five are always visible. Clicking one applies every rung up to it (budget
 * and limit permitting); clicking the top applied rung releases one. Below 99
 * OVR the chips are disabled but still describe the finished build.
 */

import {
  element, setDisabled, setHidden, setPressed, setText, toggleClass,
} from './dom.js';

export function createRungChips({ engine, store, index }) {
  const buttons = Array.from({ length: engine.RUNG_COUNT }, (_, rungIndex) => {
    const button = element('button', { type: 'button', class: 'rung' });
    button.addEventListener('click', () => {
      const spent = store.getState().rungsSpent[index];
      const target = spent === rungIndex + 1 ? rungIndex : rungIndex + 1;
      store.setRungCount(index, target);
    });
    return button;
  });

  const el = element('div', { class: 'rungs' }, buttons);

  function update(states, context) {
    buttons.forEach((button, rungIndex) => {
      const state = states?.[rungIndex] ?? {
        applied: false, enabled: false, gain: 0, reason: '', pendingOvr: false,
      };

      setHidden(button, false);
      setText(button, `+${state.gain}`);
      setPressed(button, state.applied);
      setDisabled(button, !state.applied && !state.enabled);
      toggleClass(button, 'is-ovr-locked', state.pendingOvr);

      if (state.applied) {
        button.title = `Release down to ${rungIndex} rung${rungIndex === 1 ? '' : 's'} `
          + `(−${state.gain} rating)`;
        return;
      }
      if (state.enabled) {
        const plan = store.planRungs(index, rungIndex + 1);
        const steps = rungIndex + 1 - context.spent;
        button.title = `Apply ${steps} breaker${steps === 1 ? '' : 's'} `
          + `→ +${plan.pointsAdded} rating (limit stays ${context.limit})`;
        return;
      }
      if (state.pendingOvr) {
        button.title = `Unlocks at ${engine.RATING_MAX} OVR — +${state.gain} rating `
          + `toward MAX ${context.limit} once the build is complete`;
        return;
      }
      button.title = state.reason || 'No gain left';
    });
  }

  return { el, update };
}
