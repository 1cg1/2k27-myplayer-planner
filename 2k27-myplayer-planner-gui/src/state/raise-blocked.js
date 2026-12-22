/**
 * "Would one more point be accepted?" per attribute.
 *
 * This drives the dulled bar and the AT MAX / 99 OVR / BUDGET / LINKED chips.
 * The rating text itself always stays bright.
 *
 * The engine is the only authority on the admission rule, but asking it 21
 * times per render is wasteful. Below ~97 raw OVR a single +1 cannot leave the
 * 99 band, and only a lock can make a raise illegal earlier, so trial edits are
 * gated on those cases.
 */

export function createRaiseBlocked(engine) {
  const { ATTRIBUTES } = engine;
  const cache = new Map();

  function compute({ ratings, ceilings, locked, frozen, maxed, ovr, heightInches }) {
    const key = [
      heightInches,
      ceilings.join(','),
      ratings.join(','),
      locked.map((value) => (value ? 1 : 0)).join(''),
      frozen.map((value) => (value ? 1 : 0)).join(''),
      maxed ? 1 : 0,
    ].join('|');

    const cached = cache.get(key);
    if (cached) return cached;

    const rows = ATTRIBUTES.map((name, index) => {
      if (locked[index]) {
        return {
          blocked: true,
          reason: 'locked',
          detail: `${name} is locked — unlock it to change`,
        };
      }
      if (frozen[index]) {
        return {
          blocked: true,
          reason: 'frozen',
          detail: `${name} has cap breakers applied — release them to move the slider`,
        };
      }
      if (ratings[index] >= ceilings[index]) {
        return {
          blocked: true,
          reason: 'ceiling',
          detail: `${name} is at this body's limit of ${ceilings[index]}`,
        };
      }
      if (maxed) {
        return {
          blocked: true,
          reason: 'maxed',
          detail: 'The build already reads 99 OVR — lower an attribute before raising another',
        };
      }
      return { blocked: false, reason: null, detail: '' };
    });

    const nearLine = ovr.rawScore >= 97 || maxed;
    if (nearLine || locked.some(Boolean)) {
      for (let index = 0; index < ATTRIBUTES.length; index++) {
        if (rows[index].blocked) continue;

        const result = engine.editAttribute(ratings, index, ratings[index] + 1, {
          heightInches,
          ceilings,
          locked,
        });
        if (result.accepted) continue;

        const kind = result.rejection?.kind;
        const culprit = result.rejection?.attribute;

        if (kind === 'budget') {
          rows[index] = {
            blocked: true,
            reason: 'budget',
            detail: 'One more point would take the build past the 99 OVR line',
          };
        } else if (kind === 'locked' && Number.isInteger(culprit)) {
          rows[index] = {
            blocked: true,
            reason: 'linked',
            detail: `Raising it would force locked ${ATTRIBUTES[culprit]} up`,
          };
        } else if (kind === 'linked') {
          rows[index] = {
            blocked: true,
            reason: 'linked',
            detail: `A tether pulls ${ATTRIBUTES[index]} back up — lower its linked attribute first`,
          };
        } else if (kind === 'ceiling') {
          rows[index] = {
            blocked: true,
            reason: 'ceiling',
            detail: `${ATTRIBUTES[index]} is at this body's limit of ${ceilings[index]}`,
          };
        }
      }
    }

    if (cache.size > 200) cache.clear();
    cache.set(key, rows);
    return rows;
  }

  return compute;
}
