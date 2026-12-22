/**
 * Body comparison.
 *
 * Ceilings belong to the body, so moving height, weight or wingspan rewrites up
 * to 21 maxima. Keep the caps of the body we just left and report the
 * difference until the next body move.
 */

export function createBodyComparison() {
  let lastKey = null;
  let lastCaps = null;
  let baseline = null;

  return function compare({ state, derived }) {
    const key = `${state.position}|${state.body.heightInches}|${state.body.weightPounds}|${state.body.wingspanInches}`;
    const caps = derived.caps.ceilings;

    if (key !== lastKey && lastKey !== null) baseline = lastCaps.slice();
    lastKey = key;
    lastCaps = caps.slice();

    const deltas = baseline
      ? caps.map((cap, index) => cap - baseline[index])
      : caps.map(() => 0);
    const up = deltas.filter((delta) => delta > 0).length;
    const down = deltas.filter((delta) => delta < 0).length;

    return {
      deltas,
      summary: baseline
        ? `${up} attribute maxima up, ${down} down vs the previous body`
        : '',
    };
  };
}
