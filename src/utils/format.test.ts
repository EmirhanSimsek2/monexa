import { afterEach, describe, expect, it, vi } from 'vitest';
import { readAmount } from './importExport';
import { evaluateCalculatorExpr, formatDay, formatMoney, formatMonthName, isInDays, normalizeCurrency, round2, toAmountText, toDayKey } from './format';

describe('formatMoney', () => {
  it.each([
    [1234.5, '₺ 1.234,50'],
    [-1234.5, '₺ -1.234,50'],
    [-0.01, '₺ -0,01'],
    [0, '₺ 0,00'],
    [-0, '₺ 0,00'],
    [0.3 - 0.1 - 0.2, '₺ 0,00'], // -2.8e-17: a sum of balances can end just below zero
    [NaN, '₺ 0,00'],
  ])('shows %d as %s', (amount, expected) => {
    expect(formatMoney(amount, 'TRY')).toBe(expected);
  });
});

describe('round2', () => {
  it.each([
    [0.1 + 0.2, 0.3],
    [12.345, 12.35],
    [-12.344, -12.34],
    [0.3 - 0.1 - 0.2, 0], // -2.8e-17
    [-0, 0],
  ])('rounds %d to %d', (value, expected) => {
    expect(round2(value)).toBe(expected); // toBe tells 0 from -0
  });
});

describe('evaluateCalculatorExpr', () => {
  it.each([
    ['12,5', 12.5],
    ['12,', 12], // still being typed
    [',5', 0.5],
    ['-5', -5],
    ['1,5+2×3', 7.5],
    ['(1+2)×1,125', 3.38],
    ['100÷3', 33.33],
  ])('reads %j as %d', (text, value) => {
    expect(evaluateCalculatorExpr(text)).toBe(value);
  });

  it.each(['1.2.3', '1,2,3', '1.234,50', '5+1.2.3', '1..2', '.', '', '5+', '5÷0', 'abc'])('refuses %j', (text) => {
    expect(evaluateCalculatorExpr(text)).toBeNull();
  });
});

describe('toAmountText', () => {
  it.each([
    [12.5, '12,50'],
    [12, '12'],
    [1234.56, '1234,56'],
    [0.1, '0,10'],
    [-5.5, '-5,50'],
  ])('shows %d as %j, which reads back as the same amount', (amount, text) => {
    expect(toAmountText(amount)).toBe(text);
    expect(evaluateCalculatorExpr(text)).toBe(amount);
    expect(readAmount(text)).toBe(amount);
  });

  it('never shows three decimals, which would read back as thousands', () => {
    expect(toAmountText(10.126)).toBe('10,13');
    expect(readAmount(toAmountText(10.126))).toBe(10.13);
  });
});

describe('days of entries', () => {
  afterEach(() => vi.unstubAllEnvs());

  it.each([
    ['Europe/Istanbul', '2026-12-31T22:30:00.000Z', '2027-01-01'], // after midnight there
    ['Europe/Istanbul', '2026-12-31T20:59:59.999Z', '2026-12-31'],
    ['America/Los_Angeles', '2027-01-01T05:00:00.000Z', '2026-12-31'],
    // Noon UTC is a chosen day, also where the clock shows another one
    ['Europe/Istanbul', '2026-12-31T12:00:00.000Z', '2026-12-31'],
    ['Pacific/Auckland', '2026-12-31T12:00:00.000Z', '2026-12-31'],
    ['America/Los_Angeles', '2026-12-31', '2026-12-31'],
  ])('in %s, %s is on %s', (zone, date, day) => {
    vi.stubEnv('TZ', zone);
    expect(toDayKey(date)).toBe(day);
  });

  it.each(['Europe/Istanbul', 'Pacific/Auckland', 'America/Los_Angeles'])('filters by the same day in %s', (zone) => {
    vi.stubEnv('TZ', zone);
    const isInDecember = isInDays(new Date(2026, 11, 1), new Date(2026, 11, 31, 23, 59, 59, 999));
    const dates = ['2026-11-30T21:30:00.000Z', '2026-12-31T21:30:00.000Z'];
    for (const day of ['2026-11-30', '2026-12-01', '2026-12-31', '2027-01-01']) dates.push(`${day}T12:00:00.000Z`);
    expect(dates.map(isInDecember)).toEqual(dates.map((date) => toDayKey(date).startsWith('2026-12')));
    expect(isInDecember('2026-12-31T12:00:00.000Z')).toBe(true);
    expect(isInDecember('2027-01-01T12:00:00.000Z')).toBe(false);
  });

  it('finds nothing in a range without a start or an end', () => {
    const day = new Date(2026, 11, 24);
    expect(isInDays(new Date(NaN), day)('2026-12-24T12:00:00.000Z')).toBe(false);
    expect(isInDays(day, new Date(NaN))('2026-12-24T12:00:00.000Z')).toBe(false);
  });
});

describe('formatDay and formatMonthName', () => {
  it('name the day in the app language', () => {
    expect(formatDay('2027-01-05', 'tr')).toBe('5 Oca');
    expect(formatDay('2027-01-05', 'en', true)).toBe('5 Jan 2027');
    expect(formatMonthName('2027-01', 'tr')).toBe('Ocak 2027');
  });
});

describe('normalizeCurrency', () => {
  it.each([
    ['TL', 'TRY'],
    [' tl ', 'TRY'],
    ['₺', 'TRY'],
    ['try', 'TRY'],
    ['usd', 'USD'],
    ['$', 'USD'],
    ['xau', 'XAU'],
    ['', ''],
  ])('reads %j as %j', (text, code) => {
    expect(normalizeCurrency(text)).toBe(code);
  });
});
