import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { ForecastChart } from '../components/ForecastChart';
import { createDefaultSnapshot } from '../data/seedData';
import type { Forecast } from './forecast';

vi.mock('../context/FinanceContext', () => ({ useFinance: () => ({ data: createDefaultSnapshot() }) }));

function draw(balances: number[]) {
  const points = balances.map((balance, i) => ({ day: `2027-01-${String(i + 1).padStart(2, '0')}`, balance }));
  const lowest = points.reduce((low, p) => (p.balance < low.balance ? p : low));
  const forecast = { points, lowest, events: [], startBalance: balances[0], cardsWithoutDays: [] } as unknown as Forecast;
  const html = renderToStaticMarkup(createElement(ForecastChart, { forecast, label: 'Money ahead' }));
  const path = html.match(/<path d="([^"]+)"/)![1];
  const lineYs = [...path.matchAll(/(?:V|,)(-?[\d.]+)/g)].map((m) => Number(m[1]));
  const texts = [...html.matchAll(/<text x="([\d.]+)" y="([\d.]+)"[^>]*class="([^"]*)"/g)].map((m) => ({ y: Number(m[2]), className: m[3] }));
  return {
    lineBottom: Math.max(...lineYs),
    label: texts.find((text) => text.className.includes('font-semibold'))!.y,
    days: Math.max(...texts.map((text) => text.y)),
  };
}

const FONT = 11;

describe('the label of the lowest point', () => {
  it.each([
    ['just before the salary', [172, 170, 167, 215, 198, 195, 190]],
    ['at zero', [100, 50, 0, 80, 60]],
    ['below zero, on a grid line', [100, -100, 40, 90]],
    ['on the last day', [90, 80, 70, 10]],
    ['no money at all', [0, 0, 0]],
  ])('is between the line and the days: %s', (_, balances) => {
    const { lineBottom, label, days } = draw(balances);
    expect(label - FONT).toBeGreaterThanOrEqual(lineBottom + 6); // the point has a radius of 6 with its edge
    expect(label).toBeLessThanOrEqual(days - FONT);
  });
});
