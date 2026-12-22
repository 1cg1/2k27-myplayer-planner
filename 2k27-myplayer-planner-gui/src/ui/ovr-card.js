/**
 * Topbar: the OVR ring and the body summary line.
 */

import { formatDecimal, formatHeight, formatWeight, formatWingspan } from '../format.js';
import { clear, element, setText } from './dom.js';

export function createOvrCard({ summaryEl }) {
  const value = element('span', { class: 'ovr-value', text: '25' });
  const ring = element('div', { class: 'ovr-ring', title: 'Overall Potential' }, [value]);
  const barFill = element('div', { class: 'ovr-bar-fill' });
  const sub = element('div', { class: 'ovr-sub', 'aria-live': 'polite', text: '25.0 detailed' });

  const el = element('div', { class: 'ovr-card' }, [
    ring,
    element('div', { class: 'ovr-meta' }, [
      element('div', { class: 'ovr-label', text: 'Overall potential' }),
      element('div', { class: 'ovr-bar', role: 'presentation' }, [barFill]),
      sub,
    ]),
  ]);

  function render({ state, derived }) {
    const { ovr } = derived;
    const badgeLabel = `${derived.badges.length} badge${derived.badges.length === 1 ? '' : 's'}`;
    // Truncate instead of rounding: 98.999992 sits beside a 98 ring and must
    // not print as 99.0.
    const detailText = formatDecimal(ovr.detailed, 1, { truncate: true });
    const percent = (ovr.overall / 99) * 100;

    setText(value, ovr.overall);
    ring.style.setProperty('--pct', `${percent}%`);
    barFill.style.width = `${percent}%`;

    if (derived.overBudget) {
      setText(sub, `${detailText} detailed · past the 99 OVR budget — trim attributes`);
    } else if (ovr.isComplete) {
      setText(sub, `${detailText} detailed · build complete`);
    } else {
      setText(sub, `${detailText} detailed · headroom ${ovr.headroom ?? '—'} · ${badgeLabel}`);
    }

    ring.style.background = ovr.isComplete
      ? 'conic-gradient(var(--ok) 100%, rgba(255,255,255,.06) 0), var(--panel-2)'
      : derived.overBudget
        ? 'conic-gradient(var(--danger) 100%, rgba(255,255,255,.06) 0), var(--panel-2)'
        : '';
    ring.dataset.state = derived.overBudget ? 'over-budget' : ovr.isComplete ? 'complete' : 'building';

    const body = state.body;
    clear(summaryEl);
    summaryEl.append(document.createTextNode(
      `${state.position} · ${formatHeight(body.heightInches)} · ${formatWeight(body.weightPounds)}`
      + ` · ${formatWingspan(body.wingspanInches)} span`,
    ));
    if (ovr.isComplete) summaryEl.append(element('span', { class: 'complete', text: 'complete' }));
  }

  return { el, render };
}
