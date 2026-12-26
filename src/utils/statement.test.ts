import { describe, expect, it } from 'vitest';
import type { Transaction } from '../types/finance';
import { account, snapshot, tx } from './planning.fixtures';
import {
  guessColumns,
  guessEntries,
  guessPositiveIsSpending,
  matchStatement,
  readStatementFile,
  readStatementLines,
  toTransactions,
  type StatementLine,
} from './statement';

const file = (rows: unknown[][]) => ({ rows, date1904: false });
const line = (id: string, day: string, change: number, text = ''): StatementLine => ({ id, day, change, text });
const MAIN = account('main', { initialBalance: 1000 });
const VISA = account('visa', { groupId: 'card', settlementDay: 25, paymentDay: 5 });

describe('reading a file', () => {
  it('finds the named columns below the head of the bank', () => {
    const bank = file([
      ['Hesap Özeti', '', '', ''],
      ['İşlem Tarihi', 'İşlem Açıklaması', 'İşlem Tutarı', 'Bakiye'],
      ['24.12.2026', 'MARKET  A.Ş.', '-1.234,56 TL', '10,00'],
      ['25/12/2026', 'Maaş', '500,00', '510,00'],
      ['Toplam', '', '-734,56', ''],
    ]);
    const columns = guessColumns(bank);
    expect(columns).toEqual({ header: 1, date: 0, text: 1, amount: 2, credit: -1 });
    expect(readStatementLines(bank, columns, false)).toMatchObject([
      { day: '2026-12-24', text: 'MARKET A.Ş.', change: -1234.56 },
      { day: '2026-12-25', text: 'Maaş', change: 500 },
    ]);
  });

  it('reads money out and money in from two columns', () => {
    const bank = file([
      ['Tarih', 'Açıklama', 'Borç', 'Alacak'],
      ['01.12.2026', 'Out', '50,00', ''],
      ['02.12.2026', 'In', '', 70],
    ]);
    const columns = guessColumns(bank);
    expect(columns).toMatchObject({ amount: 2, credit: 3 });
    expect(readStatementLines(bank, columns, false).map((l) => l.change)).toEqual([-50, 70]);
  });

  it('finds columns without names by their content, and the sign of a card', () => {
    const card = file([
      ['01.12.2026', 'Coffee shop', 90],
      ['02.12.2026', 'Market', 310.5],
      ['05.12.2026', 'Payment', -400],
    ]);
    const columns = guessColumns(card);
    expect(columns).toEqual({ header: -1, date: 0, text: 1, amount: 2, credit: -1 });
    expect(guessPositiveIsSpending(card, columns, true)).toBe(true);
    expect(guessPositiveIsSpending(card, columns, false)).toBe(false);
    expect(readStatementLines(card, columns, true).map((l) => l.change)).toEqual([-90, -310.5, 400]);
  });

  it.each([
    ['₺-50,00', -50],
    ['TL -50,00', -50],
    ['50,00- TL', -50],
    ['-₺50,00', -50],
    ['(50,00) TL', -50],
    ['50,00 TL', 50],
  ])('finds the sign in %s', (cell, change) => {
    const columns = { header: -1, date: 0, text: 1, amount: 2, credit: -1 };
    expect(readStatementLines(file([['24.12.2026', 'x', cell]]), columns, false)[0].change).toBe(change);
  });

  it('opens a CSV file with Turkish letters', async () => {
    const csv = new File(['Tarih;Açıklama;Tutar\n24.12.2026;Çiçekçi;"-12,50"\n'], 'x.csv');
    const read = await readStatementFile(csv);
    expect(readStatementLines(read, guessColumns(read), false)).toMatchObject([{ text: 'Çiçekçi', change: -12.5 }]);
  });
});

describe('matchStatement', () => {
  it('pairs the closest entries and lists what is only on one side', () => {
    const early = tx('2026-12-01', 50, { note: 'a' });
    const late = tx('2026-12-04', 50, { note: 'b' });
    const alone = tx('2026-12-03', 77);
    const other = tx('2026-12-03', 88, { accountId: 'wallet' });
    const data = snapshot({ transactions: [late, early, alone, other] });
    const result = matchStatement(data, MAIN, [line('1', '2026-12-05', -50), line('2', '2026-12-01', -50), line('3', '2026-12-02', -5)]);
    expect(result.matched.map((m) => [m.line.id, m.tx.note])).toEqual([['1', 'b'], ['2', 'a']]);
    expect(result.missing.map((l) => l.id)).toEqual(['3']);
    expect(result.extra.map((e) => e.tx.id)).toEqual([alone.id]);
  });

  it('marks an entry that is there twice', () => {
    const data = snapshot({ transactions: [tx('2026-12-01', 50), tx('2026-12-01', 50)] });
    const { extra } = matchStatement(data, MAIN, [line('1', '2026-12-01', -50)]);
    expect(extra).toMatchObject([{ isTwice: true, change: -50 }]);
  });

  it('prefers the entry with a word in common', () => {
    const data = snapshot({ transactions: [tx('2026-12-01', 50, { note: 'Bus' }), tx('2026-12-01', 50, { note: 'Coffee' })] });
    const { matched } = matchStatement(data, MAIN, [line('1', '2026-12-01', -50, 'COFFEE SHOP')]);
    expect(matched[0].tx.note).toBe('Coffee');
  });

  it('finds an installment that the card lists with the day of the purchase', () => {
    const slice = { accountId: 'visa', installmentGroupId: 'g', installmentTotal: 2 };
    const data = snapshot({
      transactions: [tx('2026-10-10', 100, { ...slice, installmentIndex: 1 }), tx('2026-11-10', 100, { ...slice, installmentIndex: 2 })],
    });
    expect(matchStatement(data, VISA, [line('1', '2026-10-10', -100), line('2', '2026-10-11', -100)]).missing).toEqual([]);
  });

  it('does not take the purchase day of an installment for the period of the file', () => {
    const slices = Array.from({ length: 9 }, (_, i) =>
      tx(`2026-${String(i + 3).padStart(2, '0')}-10`, 100, {
        accountId: 'visa',
        note: 'Phone',
        installmentGroupId: 'g',
        installmentIndex: i + 1,
        installmentTotal: 9,
      })
    );
    const older = tx('2026-06-15', 40, { accountId: 'visa' });
    const inPeriod = tx('2026-11-08', 40, { accountId: 'visa' });
    const data = snapshot({ transactions: [...slices, older, inPeriod, tx('2026-11-05', 77, { accountId: 'visa' })] });
    const file = [line('1', '2026-11-05', -77), line('2', '2026-03-10', -100, 'Phone 9/9'), line('3', '2026-11-12', -5)];
    const { matched, extra } = matchStatement(data, VISA, file);
    expect(matched.map((m) => m.tx.installmentIndex)).toEqual([undefined, 9]);
    expect(extra.map((e) => e.tx.id)).toEqual([inPeriod.id]);
  });

  describe('with installments', () => {
    const slices = (days: string[]) =>
      days.map((day, i) =>
        tx(day, 100, { note: 'Phone', installmentGroupId: 'g', installmentIndex: i + 1, installmentTotal: days.length })
      );
    const match = (transactions: Transaction[], ...file: StatementLine[]) => {
      const { missing, extra } = matchStatement(snapshot({ transactions }), MAIN, file);
      return [missing.map((l) => l.id), extra.map((e) => e.tx.id)];
    };

    it('still counts a line that only has the amount of one', () => {
      const alone = tx('2026-12-15', 33);
      const entries = [tx('2026-12-01', 50), ...slices(['2026-12-10', '2027-01-10']), tx('2026-12-20', 100), alone];
      const file = [line('1', '2026-12-01', -50), line('2', '2026-12-10', -100), line('3', '2026-12-20', -100)];
      expect(match(entries, ...file)).toEqual([[], [alone.id]]);
    });

    it('does not take "7/24" for one', () => {
      const alone = tx('2026-12-10', 33);
      const file = [line('1', '2026-12-02', -5, 'Shop'), line('2', '2026-12-20', -6, '7/24 MARKET')];
      expect(match([alone], ...file)).toEqual([['1', '2'], [alone.id]]);
    });

    it('gives each line the installment of its own day', () => {
      const entries = [...slices(['2026-12-01', '2027-01-01']), tx('2026-12-20', 60), tx('2027-01-05', 70)];
      const file = [
        line('1', '2026-12-01', -100),
        line('2', '2026-12-20', -60),
        line('3', '2027-01-02', -100),
        line('4', '2027-01-05', -70),
      ];
      expect(match(entries, ...file)).toEqual([[], []]);
    });

    it('lists one that the bank did not take', () => {
      const entries = slices(['2026-10-10', '2026-11-10', '2026-12-10']);
      const file = [
        line('1', '2026-10-10', -100, 'Phone 1/3'),
        line('2', '2026-11-10', -100, 'Phone 2/3'),
        line('3', '2026-12-20', -5),
      ];
      expect(match(entries, ...file)).toEqual([['3'], [entries[2].id]]);
    });
  });

  it('knows both sides of a transfer', () => {
    const data = snapshot({ transactions: [tx('2026-12-05', 400, { type: 'transfer', toAccountId: 'visa' })] });
    expect(matchStatement(data, VISA, [line('1', '2026-12-05', 400)]).matched).toHaveLength(1);
    expect(matchStatement(data, MAIN, [line('1', '2026-12-05', -400)]).matched).toHaveLength(1);
  });
});

describe('adding the missing lines', () => {
  const food = { id: 'food', type: 'expense' as const, name: 'Food', icon: '', color: '', sortOrder: 0 };
  const data = snapshot({
    categories: [food, { ...food, id: 'lunch', parentId: 'food' }],
    transactions: [tx('2026-12-01', 50, { note: 'Cafeteria', categoryId: 'food', subcategoryId: 'lunch' })],
  });

  it('guesses the category from older notes and a card payment from its text', () => {
    const lines = [line('1', '2026-12-10', -60, 'POS CAFETERIA 123'), line('2', '2026-12-10', -400, 'Kredi Kartı Ödemesi'), line('3', '2026-12-10', 5, 'Faiz')];
    const guesses = guessEntries(data, MAIN, lines);
    expect(guesses.get('1')).toEqual({ type: 'expense', categoryId: 'lunch', otherAccountId: null });
    expect(guesses.get('2')).toEqual({ type: 'transfer', categoryId: null, otherAccountId: 'visa' });
    expect(guesses.get('3')).toEqual({ type: 'income', categoryId: null, otherAccountId: null });
  });

  it('takes money that comes to a card as its payment, but not a refund', () => {
    const guesses = guessEntries(data, VISA, [line('1', '2026-12-05', 400, 'ODEME'), line('2', '2026-12-05', 30, 'IADE MARKET')]);
    expect(guesses.get('1')).toMatchObject({ type: 'transfer', otherAccountId: 'main' });
    expect(guesses.get('2')).toMatchObject({ type: 'income' });
  });

  it('makes entries that then match the file', () => {
    const lines = [line('1', '2026-12-05', 400, 'Payment'), line('2', '2026-12-06', -25.5, 'Lunch')];
    const added = toTransactions(data, VISA, [
      { line: lines[0], entry: { type: 'transfer', categoryId: null, otherAccountId: 'main' } },
      { line: lines[1], entry: { type: 'expense', categoryId: 'lunch', otherAccountId: null } },
    ]);
    expect(added).toMatchObject([
      { type: 'transfer', accountId: 'main', toAccountId: 'visa', amount: 400, categoryId: null },
      { type: 'expense', accountId: 'visa', amount: 25.5, mainAmount: 25.5, categoryId: 'food', subcategoryId: 'lunch' },
    ]);
    const next = { ...data, transactions: [...added, ...data.transactions] };
    expect(matchStatement(next, VISA, lines)).toMatchObject({ missing: [], extra: [] });
  });
});
