/**
 * Badge panel: discipline filter, unlocked-only toggle, and one row per badge
 * explaining its next tier's requirements and whether this body can equip it.
 */

import {
  DEFAULT_UNLOCKED_ONLY, DISCIPLINE_ACCENT, FILTER_ALL, TIER_LABEL,
} from '../constants.js';
import { formatHeight, heightWindow } from '../format.js';
import {
  clear, element, setPressed, setText, toggleClass,
} from './dom.js';

export function createBadgesPanel({ engine, store }) {
  const catalog = engine.getBadgeCatalog().slice().sort((left, right) => {
    const byCategory = engine.DISCIPLINES.indexOf(left.category)
      - engine.DISCIPLINES.indexOf(right.category);
    return byCategory || left.name.localeCompare(right.name);
  });

  let activeFilter = FILTER_ALL;
  let onlyUnlocked = DEFAULT_UNLOCKED_ONLY;

  const countBadge = element('span', { class: 'badge-count', text: '0 unlocked' });
  const list = element('div', { class: 'badge-list', 'aria-live': 'polite' });
  const filters = element('div', {
    class: 'filters',
    role: 'group',
    'aria-label': 'Badge discipline filter',
  });

  const filterButtons = new Map();
  for (const label of [FILTER_ALL, ...engine.DISCIPLINES]) {
    const accent = DISCIPLINE_ACCENT[label] ?? 'var(--gold)';
    const button = element('button', {
      type: 'button',
      class: 'filter',
      'aria-pressed': label === activeFilter ? 'true' : 'false',
      text: label,
      style: `--accent:${accent}`,
    });
    button.addEventListener('click', () => {
      activeFilter = label;
      for (const [name, chip] of filterButtons) setPressed(chip, name === label);
      render(store.snapshot());
    });
    filterButtons.set(label, button);
    filters.append(button);
  }

  const toggleInput = element('input', { type: 'checkbox' });
  toggleInput.checked = onlyUnlocked;
  toggleInput.addEventListener('change', () => {
    onlyUnlocked = toggleInput.checked;
    render(store.snapshot());
  });
  const toggle = element('label', { class: 'toggle' }, [toggleInput, ' Unlocked only']);

  const cards = new Map();
  for (const badge of catalog) {
    const accent = DISCIPLINE_ACCENT[badge.category] ?? 'var(--gold)';
    const pips = engine.BADGE_TIERS.map(() => element('span', { class: 'pip' }));
    const tierName = element('span', { class: 'tier-name tier-locked', text: 'Locked' });
    const meta = element('div', { class: 'badge-meta' });

    const card = element('article', {
      class: 'badge is-locked',
      style: `--accent:${accent}`,
      'data-category': badge.category,
    }, [
      element('span', { class: 'badge-shield' }),
      element('div', { class: 'badge-main' }, [
        element('div', { class: 'badge-name', text: badge.name }),
        meta,
      ]),
      element('div', { class: 'badge-tier' }, [
        element('div', { class: 'pips' }, pips),
        tierName,
      ]),
    ]);

    list.append(card);
    cards.set(badge.badgeId, {
      card, pips, tierName, meta, badge,
    });
  }

  const el = element('section', { class: 'panel badges-panel' }, [
    element('div', { class: 'panel-head' }, [
      element('h2', { text: 'Badges' }),
      countBadge,
    ]),
    filters,
    toggle,
    list,
  ]);

  function paintRequirements(meta, entry) {
    // Height window: "Needs 6'5"+ · you are 6'3"".
    if (entry.heightBlocked) {
      meta.append(element('div', { class: 'badge-window' }, [
        `Needs ${heightWindow(entry)}`,
        element('span', {
          class: 'badge-window-you',
          text: ` · you are ${formatHeight(currentHeight)}`,
        }),
      ]));
    }

    if (entry.tier) {
      const cost = entry.tokenCost;
      meta.append(element('div', {
        class: 'badge-cost',
        text: `${entry.category} · ${cost === null ? 'no token cost' : `${cost} token${cost === 1 ? '' : 's'}`}`
          + (entry.numTiersUnlocked > 1 ? ` · ${entry.numTiersUnlocked} tiers` : ''),
      }));
    }

    if (entry.nextTier && entry.inHeight) {
      meta.append(element('div', {
        class: 'badge-next',
        text: `Next ${TIER_LABEL[entry.nextTier]}${entry.readyToUpgrade ? ' · ready' : ''}`,
      }));
    }

    // One wrapped row per requirement; the met / missed glyph is drawn in CSS.
    for (const row of entry.requirements) {
      meta.append(element('div', {
        class: 'req',
        'data-met': String(row.met),
        'aria-label': `${row.connector ? `${row.connector} ` : ''}${row.attribute} ${row.minimum},`
          + ` you have ${row.have}${row.met ? '' : `, need ${row.shortfall} more`}`,
      }, [
        row.connector ? element('span', { class: 'req-op', text: row.connector }) : null,
        element('span', { class: 'req-attr', text: row.attribute }),
        element('span', { class: 'req-min', text: String(row.minimum) }),
        element('span', {
          class: 'req-have',
          text: row.met ? `${row.have}` : `${row.have} · need +${row.shortfall}`,
        }),
      ]));
    }

    if (entry.requirements.length === 0 && !entry.tier) {
      meta.append(element('div', {
        class: 'badge-cost',
        text: 'Not available for this build',
      }));
    }
  }

  let currentHeight = 0;

  function render({ state, derived }) {
    currentHeight = state.body.heightInches;
    const boardById = new Map(derived.badgeBoard.map((entry) => [entry.badgeId, entry]));
    let visibleCount = 0;

    for (const {
      card, pips, tierName, meta, badge,
    } of cards.values()) {
      const entry = boardById.get(badge.badgeId);
      const tier = entry.tier;
      const tierIndex = tier ? engine.BADGE_TIERS.indexOf(tier) : -1;

      toggleClass(card, 'is-unlocked', Boolean(tier));
      toggleClass(card, 'is-locked', !tier);
      toggleClass(card, 'is-height-locked', entry.heightBlocked);
      card.title = entry.heightBlocked
        ? `${entry.name} needs ${heightWindow(entry)} — this body is ${formatHeight(currentHeight)}`
        : entry.description ?? '';

      pips.forEach((pip, index) => toggleClass(pip, 'on', index <= tierIndex));
      setText(tierName, tier ? TIER_LABEL[tier] : entry.heightBlocked ? 'Height' : 'Locked');
      tierName.className = `tier-name ${tier
        ? `tier-${tier}`
        : entry.heightBlocked ? 'tier-height' : 'tier-locked'}`;

      clear(meta);
      paintRequirements(meta, entry);

      const matchesFilter = activeFilter === FILTER_ALL || badge.category === activeFilter;
      const matchesToggle = !onlyUnlocked || Boolean(tier);
      const hidden = !(matchesFilter && matchesToggle);
      if (card.hidden !== hidden) card.hidden = hidden;
      if (!hidden) visibleCount++;
    }

    setText(countBadge, `${derived.badges.length} unlocked`);
    list.dataset.visible = String(visibleCount);
  }

  return { el, render };
}
