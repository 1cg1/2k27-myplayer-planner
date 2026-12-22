/**
 * Engine-backed score oracle.
 *
 * All hard decisions go through the engine. The marginal table below is only
 * used to rank candidate raises for the max-total policy, so it may be an
 * approximation; every accepted move is still checked by `editAttribute`.
 */

const DEFAULT_REFERENCE = 70;
const CACHE_LIMIT = 4096;

function createCache() {
  const cache = new Map();

  return {
    get(key) {
      return cache.get(key);
    },
    set(key, value) {
      if (cache.size >= CACHE_LIMIT) cache.clear();
      cache.set(key, value);
      return value;
    },
  };
}

/**
 * @param {{engine: object, heightInches: number, reference?: number[]}} options
 */
export function createOracle({ engine, heightInches, reference = null }) {
  const cache = createCache();
  let marginalCosts = null;

  function rawScore(ratings) {
    const key = ratings.join(',');
    const cached = cache.get(key);
    if (cached !== undefined) return cached;

    const value = engine.calculateOVR(ratings, heightInches).rawScore;
    return cache.set(key, value);
  }

  function buildMarginals() {
    const base = reference ? reference.slice() : engine.ATTRIBUTES.map(() => DEFAULT_REFERENCE);
    const costs = engine.ATTRIBUTES.map(() => new Array(engine.RATING_MAX).fill(1e-6));

    for (let index = 0; index < engine.ATTRIBUTES.length; index++) {
      const withLower = base.slice();
      const withHigher = base.slice();

      for (let rating = engine.RATING_MIN; rating < engine.RATING_MAX; rating++) {
        withLower[index] = rating;
        withHigher[index] = rating + 1;
        const delta = rawScore(withHigher) - rawScore(withLower);
        costs[index][rating] = Math.max(1e-6, delta);
      }
    }

    return costs;
  }

  /** Approximate score cost of +1 at `rating` on `index`. */
  function marginal(index, rating) {
    if (!marginalCosts) marginalCosts = buildMarginals();
    const row = marginalCosts[index];
    if (!row) return 1;
    return row[rating] ?? row[row.length - 1] ?? 1;
  }

  return { rawScore, marginal };
}

export default createOracle;
