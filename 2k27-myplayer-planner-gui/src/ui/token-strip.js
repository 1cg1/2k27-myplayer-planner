/**
 * Badge token and slot strip. Tokens and slots come from the base build only;
 * cap breakers never move them.
 */

import { DISCIPLINE_ACCENT } from '../constants.js';
import { clear, element } from './dom.js';

export function createTokenStrip({ engine }) {
  const el = element('div', {
    class: 'token-strip',
    'aria-live': 'polite',
  });

  function render({ derived }) {
    const liveSlots = derived.liveSlots ?? [];
    const slotTotal = liveSlots.reduce((total, value) => total + value, 0);

    clear(el);

    engine.DISCIPLINES.forEach((category, index) => {
      const tokenCount = derived.tokens?.[index] ?? 0;
      const slotCount = liveSlots[index] ?? 0;
      if (tokenCount === 0 && slotCount === 0) return;

      el.append(element('span', {
        class: 'token',
        style: `--accent:${DISCIPLINE_ACCENT[category] ?? 'var(--gold)'}`,
        title: `${category}: ${tokenCount} badge token${tokenCount === 1 ? '' : 's'} earned · `
          + `${slotCount} badge slot${slotCount === 1 ? '' : 's'} available`,
      }, [
        element('b', { text: category }),
        `${tokenCount} token${tokenCount === 1 ? '' : 's'}`,
        element('span', {
          class: 'slots',
          text: slotCount > 0 ? `· ${slotCount} slot${slotCount === 1 ? '' : 's'}` : '',
        }),
      ]));
    });

    el.append(element('span', {
      class: 'token total',
      text: `${derived.tokenTotal ?? 0} tokens · ${slotTotal} slots`,
      title: 'Badge tokens this build earns, and the slots they open right now',
    }));
  }

  return { el, render };
}
