/**
 * The 21-attribute board, grouped by discipline in two aligned columns.
 */

import { DISCIPLINE_ACCENT } from '../constants.js';
import { createAttributeRow } from './attribute-row.js';
import { element } from './dom.js';

export function createAttributeBoard({ engine, store, tokenStrip }) {
  const rows = [];
  const board = element('div', { id: 'attribute-groups', class: 'attr-columns' });

  for (const group of engine.getAttributeGroups()) {
    const accent = DISCIPLINE_ACCENT[group.discipline] ?? 'var(--gold)';
    const rowsWrap = element('div', { class: 'attr-rows' });
    const groupNode = element('section', {
      class: 'attr-group',
      style: `--accent:${accent}`,
    }, [
      element('header', { class: 'attr-group-head' }, [
        element('span', { class: 'dot' }),
        element('h3', { text: group.discipline }),
        element('span', { class: 'count', text: String(group.attributes.length) }),
      ]),
      rowsWrap,
    ]);

    for (const { name, index } of group.attributes) {
      const row = createAttributeRow({ engine, store, name, index, accent });
      rows[index] = row;
      rowsWrap.append(row.el);
    }

    board.append(groupNode);
  }

  const head = element('div', { class: 'panel-head' }, [
    element('h2', { text: 'Attributes' }),
    tokenStrip.el,
  ]);

  const el = element('div', { class: 'attributes-content' }, [head, board]);

  function render(snapshot, comparison) {
    tokenStrip.render(snapshot);
    for (const row of rows) row?.render(snapshot, comparison);
  }

  return { el, render };
}
