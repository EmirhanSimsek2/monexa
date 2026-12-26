/** The pie chart of the statistics, in the units of its viewBox. */
export const PIE = { width: 360, height: 230, cx: 180, cy: 115, r: 74 };

/** A label has two lines: the name ends 2 above its `y`, the share 10 below. */
export const LABEL = { above: 11, below: 12, gap: 24 };

const MIN_RATIO = 0.0195; // shown as 2.0 %
const MIN_Y = LABEL.above + 1;
const MAX_Y = PIE.height - LABEL.below;
const MAX_PER_SIDE = Math.floor((MAX_Y - MIN_Y) / LABEL.gap) + 1;

export interface PieLabel {
  /** Index of the slice. */
  index: number;
  x: number;
  y: number;
  isRight: boolean;
  /** From the slice to the label, for a polyline. */
  line: string;
}

/**
 * Where the labels of the slices go. Labels on one side are pushed apart until they no longer touch, and stay outside
 * the circle. Slices below 2 % have none; when a side is full, its smallest slices have none either (the list below the
 * chart has them all).
 */
export function placePieLabels(slices: ReadonlyArray<{ ratio: number; midAngle: number }>): PieLabel[] {
  const { cx, cy, r } = PIE;
  const all = slices
    .map(({ ratio, midAngle }, index) => ({ index, ratio, cos: Math.cos(midAngle), sin: Math.sin(midAngle) }))
    .filter((s) => s.ratio >= MIN_RATIO);

  return [true, false].flatMap((isRight) => {
    const side = all
      .filter((s) => s.cos >= 0 === isRight)
      .sort((a, b) => b.ratio - a.ratio)
      .slice(0, MAX_PER_SIDE)
      .sort((a, b) => a.sin - b.sin);
    const ys = side.map((s) => cy + (r + 22) * s.sin);
    // Down from the top, then back up from the bottom
    for (let i = 0; i < ys.length; i++) ys[i] = Math.max(ys[i], i ? ys[i - 1] + LABEL.gap : MIN_Y);
    for (let i = ys.length - 1; i >= 0; i--) ys[i] = Math.min(ys[i], i < ys.length - 1 ? ys[i + 1] - LABEL.gap : MAX_Y);

    return side.map((s, i) => {
      const y = ys[i];
      // The part of the label that is nearest to the middle of the circle must be outside it
      const near = Math.max(0, y - LABEL.above - cy, cy - y - LABEL.below);
      const edge = Math.sqrt(Math.max(0, (r + 8) ** 2 - near ** 2));
      const end = Math.max((r + 22) * Math.abs(s.cos) + 14, edge);
      const at = (distance: number) => (isRight ? cx + distance : cx - distance);
      const line = [
        [cx + (r + 4) * s.cos, cy + (r + 4) * s.sin],
        [at(end - 14), y],
        [at(end), y],
      ];
      return { index: s.index, x: at(end + 4), y, isRight, line: line.map((p) => p.map((n) => n.toFixed(1)).join(',')).join(' ') };
    });
  });
}
