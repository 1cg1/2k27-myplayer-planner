/**
 * Build state store: pure logic, zero DOM.
 *
 * The UI mutates this store, the store asks the engine, and the renderer draws
 * whatever comes back. Every action is plan -> validate -> commit, so a
 * rejected edit leaves the state untouched.
 */

import { DEFAULT_BREAKER_BUDGET, MAX_BREAKER_BUDGET } from '../constants.js';
import { formatHeight, formatWeight, formatWingspan } from '../format.js';
import { createDeriver } from './derive.js';
import { getRungState, planRungs, usedRungCount } from './rungs.js';

const clamp = (value, min, max) => Math.min(max, Math.max(min, value));
const clampInteger = (value, min, max) => Math.round(clamp(Number(value), min, max));

/**
 * @param {object} engine result of createEngine(data)
 * @param {{position?:string, heightInches?:number, weightPounds?:number,
 *          wingspanInches?:number, breakerBudget?:number}} [options]
 */
export function createStore(engine, options = {}) {
  const {
    ATTRIBUTES, RATING_MIN, RATING_MAX, POSITIONS, RUNG_COUNT,
  } = engine;

  const deriveFrom = createDeriver(engine);
  const ALL_INDICES = ATTRIBUTES.map((_, index) => index);

  const initialPosition = POSITIONS.includes(options.position)
    ? options.position
    : POSITIONS[0];
  const initialOptions = engine.getPositionOptions(initialPosition);
  const initialHeight = clampInteger(
    options.heightInches ?? initialOptions.defaultHeightInches,
    initialOptions.minHeightInches,
    initialOptions.maxHeightInches,
  );
  const initialLimits = engine.getBodyLimits(initialPosition, initialHeight);

  const state = {
    position: initialPosition,
    body: {
      heightInches: initialHeight,
      weightPounds: clampInteger(
        options.weightPounds ?? initialLimits.weight.default,
        initialLimits.weight.min,
        initialLimits.weight.max,
      ),
      wingspanInches: clampInteger(
        options.wingspanInches ?? initialLimits.wingspan.default,
        initialLimits.wingspan.min,
        initialLimits.wingspan.max,
      ),
    },
    ratings: ATTRIBUTES.map(() => RATING_MIN),
    rungGains: ATTRIBUTES.map(() => []),
    breakerBudget: clampInteger(
      options.breakerBudget ?? DEFAULT_BREAKER_BUDGET,
      0,
      MAX_BREAKER_BUDGET,
    ),
    locked: ATTRIBUTES.map(() => false),
  };

  const listeners = new Set();
  let status = {
    message: 'Adjust the sliders — linked attributes follow automatically.',
    tone: 'info',
  };
  let derived = deriveFrom(state);

  /* ---------------------------------------------------------- notifications */

  function snapshot() {
    return {
      state: {
        position: state.position,
        body: { ...state.body },
        ratings: state.ratings.slice(),
        rungsSpent: state.rungGains.map((gains) => gains.length),
        rungGains: state.rungGains.map((gains) => gains.slice()),
        breakerBudget: state.breakerBudget,
        locked: state.locked.slice(),
      },
      derived,
      status: { ...status },
    };
  }

  function notify() {
    const current = snapshot();
    for (const listener of listeners) listener(current);
  }

  function ratify(accepted, reason = null) {
    if (!accepted) {
      status = { message: reason, tone: 'error' };
      notify();
    }
    return { accepted, reason };
  }

  /* --------------------------------------------------------------- commits */

  function commitCandidate(candidate, message, allowed = []) {
    let plan = candidate;
    let next;

    try {
      next = deriveFrom(plan);
    } catch (error) {
      return ratify(false, error.message);
    }

    // Cap breakers are post-completion: a change that drops the base below 99
    // releases the overlay. The base points survive.
    if (next.ovr.overall < RATING_MAX && plan.rungGains.some((gains) => gains.length > 0)) {
      plan = { ...plan, rungGains: ATTRIBUTES.map(() => []) };
      try {
        next = deriveFrom(plan);
      } catch (error) {
        return ratify(false, error.message);
      }
      message = `${message} — cap breakers released, the build no longer reads ${RATING_MAX} OVR`;
    }

    const conflicts = [];
    next.ratings.forEach((value, index) => {
      if (value === derived.ratings[index] || allowed.includes(index)) return;
      if (plan.locked[index]) {
        conflicts.push(`${ATTRIBUTES[index]} is locked (${derived.ratings[index]} → ${value})`);
      } else if (plan.rungGains[index].length > 0) {
        conflicts.push(`${ATTRIBUTES[index]} has cap breakers applied (${derived.ratings[index]} → ${value})`);
      }
    });
    if (conflicts.length > 0) {
      return ratify(false, `Blocked — ${conflicts.join('; ')}`);
    }

    state.position = plan.position;
    state.body = { ...plan.body };
    state.ratings = next.ratings.slice();
    state.rungGains = plan.rungGains.map((gains) => gains.slice());
    state.breakerBudget = plan.breakerBudget;
    state.locked = plan.locked.slice();
    derived = next;
    status = { message, tone: 'info' };
    notify();
    return { accepted: true, reason: null };
  }

  /* --------------------------------------------------------------- actions */

  function setPosition(position) {
    if (!POSITIONS.includes(position)) return ratify(false, `Unknown position ${position}`);
    if (position === state.position) return { accepted: true, reason: null };

    const positionOptions = engine.getPositionOptions(position);
    const heightInches = clampInteger(
      state.body.heightInches,
      positionOptions.minHeightInches,
      positionOptions.maxHeightInches,
    );
    const limits = engine.getBodyLimits(position, heightInches);
    const candidate = {
      ...state,
      position,
      body: {
        heightInches,
        weightPounds: clampInteger(state.body.weightPounds, limits.weight.min, limits.weight.max),
        wingspanInches: clampInteger(state.body.wingspanInches, limits.wingspan.min, limits.wingspan.max),
      },
    };
    return commitCandidate(
      candidate,
      `${position} selected — body fitted to ${formatHeight(heightInches)}, `
      + `${formatWeight(candidate.body.weightPounds)}, ${formatWingspan(candidate.body.wingspanInches)} span`,
    );
  }

  function setHeight(heightInches) {
    const value = Math.round(Number(heightInches));
    const positionOptions = engine.getPositionOptions(state.position);
    if (!positionOptions.heights.includes(value)) {
      return ratify(false, `${formatHeight(value)} is not a legal height for ${state.position}`);
    }
    const limits = engine.getBodyLimits(state.position, value);
    const candidate = {
      ...state,
      body: {
        heightInches: value,
        weightPounds: clampInteger(state.body.weightPounds, limits.weight.min, limits.weight.max),
        wingspanInches: clampInteger(state.body.wingspanInches, limits.wingspan.min, limits.wingspan.max),
      },
    };
    return commitCandidate(
      candidate,
      `Height ${formatHeight(value)} — weight ${formatWeight(candidate.body.weightPounds)}, `
      + `wingspan ${formatWingspan(candidate.body.wingspanInches)}`,
    );
  }

  function setWeight(weightPounds) {
    const limits = engine.getBodyLimits(state.position, state.body.heightInches);
    const value = clampInteger(weightPounds, limits.weight.min, limits.weight.max);
    if (value === state.body.weightPounds) return { accepted: true, reason: null };
    return commitCandidate(
      { ...state, body: { ...state.body, weightPounds: value } },
      `Weight ${formatWeight(value)}`,
    );
  }

  function setWingspan(wingspanInches) {
    const limits = engine.getBodyLimits(state.position, state.body.heightInches);
    const value = clampInteger(wingspanInches, limits.wingspan.min, limits.wingspan.max);
    if (value === state.body.wingspanInches) return { accepted: true, reason: null };
    return commitCandidate(
      { ...state, body: { ...state.body, wingspanInches: value } },
      `Wingspan ${formatWingspan(value)}`,
    );
  }

  function setRating(index, rawValue) {
    if (!Number.isInteger(index) || index < 0 || index >= ATTRIBUTES.length) {
      return ratify(false, 'Unknown attribute');
    }
    const name = ATTRIBUTES[index];
    if (state.locked[index]) {
      return ratify(false, `${name} is locked — unlock it to change it`);
    }
    if (state.rungGains[index].length > 0) {
      return ratify(false, `${name} has cap breakers applied — release them to move the slider`);
    }

    const ceilings = derived.caps.ceilings;
    const displayed = clampInteger(rawValue, RATING_MIN, ceilings[index]);
    const value = clampInteger(displayed - (derived.breakerPoints[index] ?? 0), RATING_MIN, ceilings[index]);
    if (value === derived.ratings[index]) return { accepted: true, reason: null };

    const raising = value > derived.ratings[index];
    if (raising && derived.maxed) {
      return ratify(
        false,
        `Build is already ${RATING_MAX} OVR — lower an attribute before raising another `
        + '(cap breakers still apply)',
      );
    }

    const result = engine.editAttribute(derived.ratings, index, value, {
      heightInches: state.body.heightInches,
      ceilings,
      locked: state.locked,
    });

    let nextRatings = result.attributes;
    let rejection = result.rejection;

    // The engine refuses every edit on a vector that already projects past 100.
    // A share-loaded build can arrive in that state, so a pure decrease is still
    // allowed to trim it back.
    if (!result.accepted && !raising && rejection?.kind === 'budget') {
      nextRatings = engine.applyTethers(
        derived.ratings.map((rating, position) => (
          position === index ? clampInteger(value, RATING_MIN, ceilings[position]) : rating
        )),
        { heightInches: state.body.heightInches, ceilings },
      ).attributes;
      rejection = null;
    }

    if (rejection) {
      const kind = rejection.kind;
      const reason = kind === 'ceiling'
        ? `${name} is capped at ${ceilings[index]}`
        : kind === 'budget'
          ? `Blocked — that change takes the build past the ${RATING_MAX} OVR budget`
          : kind === 'locked' && Number.isInteger(rejection.attribute)
            ? `Blocked — raising ${name} would force locked ${ATTRIBUTES[rejection.attribute]} up`
            : kind === 'linked'
              ? `${name} cannot drop that far — a tether pulls it back up`
              : `${name} change rejected (${kind ?? 'unknown'})`;
      return ratify(false, reason);
    }

    const before = derived.ratings;
    const linked = nextRatings
      .map((rating, position) => ({ position, rating }))
      .filter(({ position, rating }) => position !== index && rating !== before[position])
      .map(({ position, rating }) => `${ATTRIBUTES[position]} ${before[position]}→${rating}`);

    const message = linked.length
      ? `${name} ${before[index]}→${value} · linked: ${linked.join(', ')}`
      : `${name} → ${value}`;

    return commitCandidate({ ...state, ratings: nextRatings }, message, [index]);
  }

  function adjustRating(index, delta) {
    return setRating(index, (derived.ratings[index] ?? RATING_MIN) + delta);
  }

  /* ----------------------------------------------------------------- locks */

  function toggleLock(index) {
    if (!Number.isInteger(index) || index < 0 || index >= ATTRIBUTES.length) {
      return ratify(false, 'Unknown attribute');
    }
    const locked = state.locked.slice();
    locked[index] = !locked[index];
    state.locked = locked;
    derived = deriveFrom(state);
    const name = ATTRIBUTES[index];
    status = {
      message: locked[index]
        ? `${name} locked at ${derived.ratings[index]} — nothing can move it`
        : `${name} unlocked`,
      tone: locked[index] ? 'success' : 'info',
    };
    notify();
    return { accepted: true, reason: null };
  }

  /* --------------------------------------------------------- cap breakers */

  function rungContext() {
    return {
      ratings: derived.ratings,
      rungGains: state.rungGains,
      ladders: derived.ladders,
      ceilings: derived.caps.ceilings,
      breakerBudget: state.breakerBudget,
      locked: state.locked,
      maxed: derived.maxed,
      rungCount: RUNG_COUNT,
    };
  }

  function planRungChange(index, targetCount) {
    return planRungs(rungContext(), index, targetCount);
  }

  function rungState(index, rungIndex) {
    return getRungState(rungContext(), index, rungIndex);
  }

  function setRungCount(index, targetCount) {
    const name = ATTRIBUTES[index] ?? 'Attribute';
    const spent = state.rungGains[index]?.length ?? 0;
    const plan = planRungChange(index, targetCount);
    if (!plan.ok) return ratify(false, `${name}: ${plan.reason ?? 'cannot apply that rung'}`);
    if (plan.count === spent) {
      if (plan.reason) ratify(false, `${name}: ${plan.reason}`);
      return { accepted: true, reason: plan.reason ?? null };
    }

    const rungGains = state.rungGains.map((gains) => gains.slice());
    const limit = derived.caps.ceilings[index];
    const usedBefore = usedRungCount(state.rungGains);

    // Breakers are an overlay: only `rungGains` changes, so the base rating,
    // the OVR, the budget and the token maths never move.
    if (plan.count > spent) {
      rungGains[index].push(...plan.gainsToAdd);
    } else {
      rungGains[index].length = plan.count;
    }

    const message = plan.count > spent
      ? `${name} +${plan.pointsAdded} rating from ${plan.count} cap breaker${plan.count === 1 ? '' : 's'} `
        + `(limit ${limit}) · ${usedBefore + plan.gainsToAdd.length}/${state.breakerBudget} used`
      : `${name} −${plan.pointsRemoved} breaker rating (${plan.count} rung${plan.count === 1 ? '' : 's'} left) `
        + `· ${usedBefore - (spent - plan.count)}/${state.breakerBudget} used`;

    return commitCandidate({ ...state, rungGains }, message, [index]);
  }

  function setBreakerBudget(count) {
    const value = clampInteger(count, 0, MAX_BREAKER_BUDGET);
    const used = usedRungCount(state.rungGains);
    if (value < used) {
      return ratify(false, `${used} cap breaker rungs are applied — release ${used - value} first`);
    }
    state.breakerBudget = value;
    derived = deriveFrom(state);
    status = { message: `Cap breakers available: ${value}`, tone: 'info' };
    notify();
    return { accepted: true, reason: null };
  }

  function releaseAllRungs() {
    if (usedRungCount(state.rungGains) === 0) {
      return ratify(false, 'No cap breakers are applied');
    }
    const rungGains = ATTRIBUTES.map(() => []);
    const released = derived.breakerPoints.reduce((total, value) => total + value, 0);
    return commitCandidate(
      { ...state, rungGains },
      `All cap breakers released (−${released} rating)`,
    );
  }

  /* --------------------------------------------------------------- loading */

  /**
   * Wholesale replacement, used by the tests today and by the future optimizer.
   * Locks are bypassed and every attribute is allowed to move.
   */
  function loadBuild(build) {
    if (!build || !Array.isArray(build.ratings) || build.ratings.length !== ATTRIBUTES.length) {
      return ratify(false, 'That build has no rating vector');
    }
    if (!build.ratings.every((value) => Number.isInteger(value)
      && value >= RATING_MIN && value <= RATING_MAX)) {
      return ratify(false, 'That build contains invalid ratings');
    }

    const position = POSITIONS.includes(build.position) ? build.position : state.position;
    const positionOptions = engine.getPositionOptions(position);
    if (!positionOptions) return ratify(false, `Unknown position ${position}`);

    const heightInches = positionOptions.heights.includes(build.body?.heightInches)
      ? build.body.heightInches
      : positionOptions.defaultHeightInches;
    const limits = engine.getBodyLimits(position, heightInches);
    const body = {
      heightInches,
      weightPounds: clampInteger(
        build.body?.weightPounds ?? limits.weight.default,
        limits.weight.min,
        limits.weight.max,
      ),
      wingspanInches: clampInteger(
        build.body?.wingspanInches ?? limits.wingspan.default,
        limits.wingspan.min,
        limits.wingspan.max,
      ),
    };

    const breakerBudget = clampInteger(
      build.breakerBudget ?? DEFAULT_BREAKER_BUDGET,
      0,
      MAX_BREAKER_BUDGET,
    );
    const rawGains = Array.isArray(build.rungGains) && build.rungGains.length === ATTRIBUTES.length
      ? build.rungGains
      : ATTRIBUTES.map(() => []);
    const rungGains = rawGains.map((row) => (Array.isArray(row)
      ? row
        .filter((gain) => Number.isInteger(gain) && gain > 0 && gain <= RATING_MAX)
        .slice(0, RUNG_COUNT)
      : []));
    // a build whose rungs exceed its budget drops the overlay rather than
    // clipping it, so the base build always survives
    const accepted = usedRungCount(rungGains) > breakerBudget
      ? ATTRIBUTES.map(() => [])
      : rungGains;

    const locked = Array.isArray(build.locked) && build.locked.length === ATTRIBUTES.length
      ? build.locked.map((value) => Boolean(value))
      : ATTRIBUTES.map(() => false);

    return commitCandidate(
      {
        position, body, ratings: build.ratings.slice(), rungGains: accepted, breakerBudget, locked,
      },
      'Build loaded',
      ALL_INDICES,
    );
  }

  /* ------------------------------------------------------------- lifecycle */

  function reset() {
    const candidate = {
      ...state,
      ratings: ATTRIBUTES.map(() => RATING_MIN),
      rungGains: ATTRIBUTES.map(() => []),
      locked: ATTRIBUTES.map(() => false),
    };
    return commitCandidate(
      candidate,
      `Build reset — every rating back to ${RATING_MIN} and all locks cleared`,
      ALL_INDICES,
    );
  }

  /* ------------------------------------------------------------- interface */

  return {
    // reads
    snapshot,
    getState: () => snapshot().state,
    getDerived: () => derived,
    getStatus: () => ({ ...status }),
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    // body
    setPosition,
    setHeight,
    setWeight,
    setWingspan,
    // ratings
    setRating,
    adjustRating,
    // locks
    toggleLock,
    // cap breakers
    planRungs: planRungChange,
    getRungState: rungState,
    setRungCount,
    setBreakerBudget,
    releaseAllRungs,
    // lifecycle
    loadBuild,
    reset,
  };
}
