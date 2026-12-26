import { describe, expect, it } from 'vitest';
import type { AppDataSnapshot } from '../types/finance';
import { createDefaultSnapshot } from '../data/seedData';
import { readSavedData } from './repair';
import { buildBase, diffSnapshot, isEmptyDiff } from './sync';

const without = <T extends object>(value: T, key: string): T =>
  Object.fromEntries(Object.entries(value).filter(([k]) => k !== key)) as T;

describe('readSavedData', () => {
  const saved = createDefaultSnapshot();
  const base = buildBase('owner', saved, 3);

  it('keeps the base of data saved before a new list existed, with nothing to send', () => {
    const oldBase = { ...base, rows: without(base.rows, 'goals') };
    const result = readSavedData(without<AppDataSnapshot>(saved, 'goals'), oldBase);
    expect(result.data.goals).toEqual([]);
    expect(result.base).toMatchObject({ userId: 'owner', revision: 3 });
    expect(isEmptyDiff(diffSnapshot(result.base!, result.data))).toBe(true);
  });

  it('drops the base when a list was lost, so nothing looks deleted', () => {
    expect(readSavedData(without<AppDataSnapshot>(saved, 'tags'), base).base).toBeNull();
  });

  it('has no base for older data', () => {
    expect(readSavedData(saved, undefined).base).toBeNull();
    expect(readSavedData(saved, { rows: {} }).base).toBeNull();
  });
});
