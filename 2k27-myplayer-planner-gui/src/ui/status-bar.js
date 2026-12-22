/**
 * Fixed status bar: the last accepted cascade or rejected edit, plus reset.
 */

import { element, setText } from './dom.js';

export function createStatusBar({ store }) {
  const status = element('p', {
    id: 'status',
    role: 'status',
    'aria-live': 'polite',
    text: 'Adjust the sliders — linked attributes follow automatically.',
  });

  const resetButton = element('button', {
    type: 'button',
    class: 'ghost',
    id: 'reset',
    text: 'Reset build',
  });
  resetButton.addEventListener('click', () => store.reset());

  const el = element('div', { class: 'statusbar-inner' }, [
    status,
    element('div', { class: 'actions' }, [resetButton]),
  ]);

  function render({ status: current }) {
    if (!current?.message) return;
    setText(status, current.message);
    status.dataset.tone = current.tone ?? 'info';
  }

  return { el, render };
}
