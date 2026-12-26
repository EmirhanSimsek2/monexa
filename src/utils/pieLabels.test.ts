import { describe, expect, it } from 'vitest';
import { LABEL, PIE, placePieLabels } from './pieLabels';

/** Slices as the statistics draw them: clockwise from the top. */
function toSlices(amounts: number[]) {
  const total = amounts.reduce((sum, n) => sum + n, 0);
  let angle = -Math.PI / 2;
  return amounts.map((amount) => {
    const ratio = amount / total;
    const midAngle = angle + ratio * Math.PI;
    angle += ratio * Math.PI * 2;
    return { ratio, midAngle };
  });
}

const CASES: Array<[string, number[]]> = [
  ['one slice', [100]],
  ['two halves', [50, 50]],
  ['small slices next to each other at the top', [53.3, 25.3, 7, 5.2, 5.2, 3.9]],
  ['many small slices', [40, 12, 9, 8, 7, 6, 5, 4, 3, 2, 2, 2]],
  ['small slices at the bottom', [47, 3, 3, 3, 44]],
  ['more than one side can hold', Array.from({ length: 40 }, () => 2.5)],
];

describe('placePieLabels', () => {
  it.each(CASES)('keeps the labels apart, inside the picture and off the circle: %s', (_, amounts) => {
    const labels = placePieLabels(toSlices(amounts));
    expect(labels.length).toBeGreaterThan(0);
    for (const isRight of [true, false]) {
      const ys = labels.filter((l) => l.isRight === isRight).map((l) => l.y);
      for (let i = 1; i < ys.length; i++) expect(ys[i] - ys[i - 1]).toBeGreaterThanOrEqual(LABEL.above + LABEL.below);
    }
    for (const { x, y, isRight } of labels) {
      expect(y - LABEL.above).toBeGreaterThanOrEqual(0);
      expect(y + LABEL.below).toBeLessThanOrEqual(PIE.height);
      expect(isRight ? x > PIE.cx : x < PIE.cx).toBe(true);
      const nearY = Math.max(0, y - LABEL.above - PIE.cy, PIE.cy - y - LABEL.below);
      expect(Math.hypot(x - PIE.cx, nearY)).toBeGreaterThan(PIE.r);
    }
  });

  it('labels every slice from 2 % on, and only those', () => {
    const labels = placePieLabels(toSlices([90, 5, 2, 1.9, 1.1]));
    expect(labels.map((l) => l.index).sort()).toEqual([0, 1, 2]);
  });

  it('leaves a label with enough room beside its slice', () => {
    const [right, left] = placePieLabels(toSlices([50, 50]));
    expect([right.index, left.index]).toEqual([0, 1]);
    expect(right.x).toBeCloseTo(PIE.cx + PIE.r + 40);
    expect(left.x).toBeCloseTo(PIE.cx - PIE.r - 40);
    for (const label of [right, left]) expect(label.y).toBeCloseTo(PIE.cy);
  });

  it('gives up the smallest slices of a side that is full', () => {
    const amounts = [50, 8, 7, 6, 5, 4.5, 4, 3.5, 3, 2.8, 2.6, 2.5]; // all but the first are on the left
    const left = placePieLabels(toSlices(amounts)).filter((l) => !l.isRight);
    expect(left.map((l) => l.index).sort((a, b) => a - b)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9]);
  });
});
