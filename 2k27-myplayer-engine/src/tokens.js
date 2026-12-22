/**
 * Badge tokens and badge slots.
 *
 * Tokens are the badge currency a finished build earns per discipline. They
 * depend on the ratings, height and position, never on cap breakers.
 *
 * Slots are allocated from a shared pool of 20. The full-pool allocator is the
 * authoritative figure; `getAvailableBadgeSlots` is the live display variant
 * that never invents slots for badges the build has not unlocked.
 */

import { DISCIPLINES, RATING_MIN } from './constants.js';
import { compensatedAdd, roundHalfToEven } from './float.js';
import { toRatings } from './ratings.js';

const RATINGS_PER_ATTRIBUTE = 75;
const SLOT_BLEND = 0.400000006;
const SLOT_MAXIMUMS = [7, 7, 7, 7, 5, 6];
const SLOT_ADD_TIEBREAK = [2, 4, 3, 1, 6, 5];
const SLOT_REMOVE_TIEBREAK = [3, 1, 2, 4, 5, 6];
const SLOT_TOTAL = 20;
const SLOT_FLOORS = [1, 1, 1, 1, 1, 1];

const totalOf = (list) => list.reduce((running, value) => running + value, 0);

/** Decode base64 without depending on Node or browser globals. */
function decodeBase64(text) {
  if (typeof atob === 'function') {
    const binary = atob(text);
    const bytes = new Uint8Array(binary.length);
    for (let index = 0; index < binary.length; index++) {
      bytes[index] = binary.charCodeAt(index);
    }
    return bytes;
  }

  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
  const clean = text.replace(/[^A-Za-z0-9+/]/g, '');
  const bytes = new Uint8Array(Math.ceil((clean.length * 3) / 4));
  let byteIndex = 0;

  for (let index = 0; index < clean.length; index += 4) {
    const chunk = [
      alphabet.indexOf(clean[index]),
      alphabet.indexOf(clean[index + 1]),
      alphabet.indexOf(clean[index + 2]),
      alphabet.indexOf(clean[index + 3]),
    ];

    bytes[byteIndex++] = (chunk[0] << 2) | (chunk[1] >> 4);
    if (chunk[2] >= 0) bytes[byteIndex++] = ((chunk[1] & 15) << 4) | (chunk[2] >> 2);
    if (chunk[3] >= 0) bytes[byteIndex++] = ((chunk[2] & 3) << 6) | chunk[3];
  }

  return bytes.subarray(0, byteIndex);
}

/**
 * @param {ReturnType<import('./context.js').createContext>} context
 */
export function createTokenApi(context) {
  const { attributes, tokenLayouts } = context;
  const tokenTableCache = new Map();

  /**
   * Expand one run-length encoded layout into a flat table:
   * index = (attribute * 75 + (rating - 25)) * 6 + discipline.
   */
  function getTokenTable(position, heightInches) {
    const key = `${position}:${heightInches}`;
    if (tokenTableCache.has(key)) return tokenTableCache.get(key);

    const encoded = tokenLayouts?.[key];
    if (!encoded) throw new RangeError(`No badge token table for ${key}`);

    const bytes = decodeBase64(encoded);
    const table = new Uint8Array(
      attributes.length * RATINGS_PER_ATTRIBUTE * DISCIPLINES.length,
    );

    let cursor = 0;
    for (let attribute = 0; attribute < attributes.length; attribute++) {
      for (let discipline = 0; discipline < DISCIPLINES.length; discipline++) {
        const runCount = bytes[cursor++];
        let rating = 0;

        for (let run = 0; run < runCount; run++) {
          const runLength = bytes[cursor++];
          const value = bytes[cursor++];

          for (let step = 0; step < runLength; step++) {
            table[
              (attribute * RATINGS_PER_ATTRIBUTE + rating) * DISCIPLINES.length
                + discipline
            ] = value;
            rating++;
          }
        }
      }
    }

    tokenTableCache.set(key, table);
    return table;
  }

  /** Tokens earned per discipline, in discipline order. */
  function getBadgeTokens(attributesInput, heightInches, position) {
    const ratings = toRatings(attributesInput, attributes);
    const table = getTokenTable(position, heightInches);
    const tokens = DISCIPLINES.map(() => 0);

    for (let attribute = 0; attribute < attributes.length; attribute++) {
      const base = (
        attribute * RATINGS_PER_ATTRIBUTE + (ratings[attribute] - RATING_MIN)
      ) * DISCIPLINES.length;

      for (let discipline = 0; discipline < DISCIPLINES.length; discipline++) {
        tokens[discipline] += table[base + discipline];
      }
    }

    return tokens;
  }

  /**
   * Blend the badge-count share (60%) with the token share (40%).
   * The float32 literal for the token share matters for exact parity.
   */
  function blendDistributions(tokens, counts) {
    const totalTokens = totalOf(tokens);
    const totalCounts = totalOf(counts);

    return tokens.map((token, index) => {
      const countShare = Math.fround(
        Math.fround(counts[index]) * Math.fround(1 / Math.fround(totalCounts)),
      );
      const tokenShare = totalTokens === 0
        ? 0
        : Math.fround(
          Math.fround(token) * Math.fround(1 / Math.fround(totalTokens)),
        );
      const countWeight = Math.fround(
        countShare * Math.fround(1 - Math.fround(SLOT_BLEND)),
      );

      return compensatedAdd(
        tokenShare,
        Math.fround(SLOT_BLEND),
        countWeight,
      );
    });
  }

  function addSlotsUntilFull(slots, counts, order) {
    for (const pass of ['both', 'maximum', 'none']) {
      let progressed = true;

      while (totalOf(slots) < SLOT_TOTAL && progressed) {
        progressed = false;

        for (const index of order) {
          if (counts[index] === 0) continue;
          if (pass === 'both' && slots[index] >= counts[index]) continue;
          if (pass !== 'none' && slots[index] >= SLOT_MAXIMUMS[index]) continue;

          slots[index] += 1;
          progressed = true;

          if (totalOf(slots) === SLOT_TOTAL) return;
        }
      }
    }
  }

  function removeSlotsUntilFits(slots, order) {
    let progressed = true;

    while (totalOf(slots) > SLOT_TOTAL && progressed) {
      progressed = false;

      for (const index of order) {
        if (slots[index] > SLOT_FLOORS[index]) {
          slots[index] -= 1;
          progressed = true;
        }

        if (totalOf(slots) === SLOT_TOTAL) return;
      }
    }
  }

  function scaledSlots(tokens, counts) {
    const blended = blendDistributions(tokens, counts);

    const slots = blended.map((score, index) => {
      const scaled = roundHalfToEven(
        Math.fround(score * Math.fround(SLOT_TOTAL)),
      );
      const ceiling = Math.min(counts[index], SLOT_MAXIMUMS[index]);
      return Math.min(
        Math.max(scaled, SLOT_FLOORS[index]),
        ceiling,
      );
    });

    return { blended, slots };
  }

  /**
   * Allocate the full 20-slot pool across the six disciplines.
   *
   * Sparse builds can concentrate the pool into the disciplines that have
   * badges; that is the authoritative allocation.
   *
   * @param {number[]} tokens
   * @param {number[]} [badgeCounts]
   * @returns {number[]}
   */
  function allocateBadgeSlots(tokens, badgeCounts) {
    const counts = (badgeCounts ?? DISCIPLINES.map(() => 0))
      .slice(0, DISCIPLINES.length);

    if (totalOf(counts) === 0) return DISCIPLINES.map(() => 0);

    const { blended, slots } = scaledSlots(tokens, counts);

    if (totalOf(slots) < SLOT_TOTAL) {
      const order = blended
        .map((score, index) => index)
        .sort((left, right) => blended[right] - blended[left]
          || SLOT_ADD_TIEBREAK[left] - SLOT_ADD_TIEBREAK[right]);
      addSlotsUntilFull(slots, counts, order);
    }

    if (totalOf(slots) > SLOT_TOTAL) {
      const order = blended
        .map((score, index) => index)
        .sort((left, right) => blended[left] - blended[right]
          || SLOT_REMOVE_TIEBREAK[left] - SLOT_REMOVE_TIEBREAK[right]);
      removeSlotsUntilFits(slots, order);
    }

    return slots;
  }

  /**
   * Live badge slots for display.
   *
   * Same blend, rounding and maxima as the pool allocator, but the pool is
   * never topped up: one unlocked badge is one slot, and the total only trims
   * when the blend overshoots 20.
   *
   * @param {number[]} tokens
   * @param {number[]} [badgeCounts]
   * @returns {number[]}
   */
  function getAvailableBadgeSlots(tokens, badgeCounts) {
    const counts = (badgeCounts ?? DISCIPLINES.map(() => 0))
      .slice(0, DISCIPLINES.length);

    if (totalOf(counts) === 0) return DISCIPLINES.map(() => 0);

    const { blended, slots } = scaledSlots(tokens, counts);

    if (totalOf(slots) > SLOT_TOTAL) {
      const order = blended
        .map((score, index) => index)
        .sort((left, right) => blended[left] - blended[right]
          || SLOT_REMOVE_TIEBREAK[left] - SLOT_REMOVE_TIEBREAK[right]);
      removeSlotsUntilFits(slots, order);
    }

    return slots;
  }

  return {
    getBadgeTokens,
    allocateBadgeSlots,
    getAvailableBadgeSlots,
  };
}
