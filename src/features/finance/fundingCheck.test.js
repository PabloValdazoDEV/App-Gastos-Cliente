import { describe, expect, it } from 'vitest';

import { splitByContribution } from './fundingCheck.js';

describe('splitByContribution', () => {
  it('da el céntimo sobrante a quien tiene el resto mayor, como el servidor', () => {
    const shares = splitByContribution(101, [
      { personId: 'a', personName: 'A', contributionBps: 3_000 },
      { personId: 'b', personName: 'B', contributionBps: 7_000 },
    ]);
    // 30,3 → 30 y 70,7 → 71: B tiene el resto mayor.
    expect(shares.map((item) => item.amountCents)).toEqual([30, 71]);
  });

  it('el total siempre cuadra', () => {
    const shares = splitByContribution(1_000, [
      { personId: 'a', contributionBps: 3_333 }, { personId: 'b', contributionBps: 3_333 }, { personId: 'c', contributionBps: 3_334 },
    ]);
    expect(shares.reduce((sum, item) => sum + item.amountCents, 0)).toBe(1_000);
  });
});
