import type { Account, AppDataSnapshot, Transaction, TransactionType } from '../types/finance';
import { computeMainValues } from './accounting';
import { getAccountChange, getCards, getPayingAccount } from './balances';
import { round2, toDayKey, uid } from './format';
import { foldText, parseFlexibleDate, parseLocalizedNumber, readSheet, withoutCurrency } from './importExport';
import { daysBetween } from './recurring';

/** Compares the file of a bank or card with the entries of an account. It changes nothing itself. */

export interface StatementFile {
  rows: unknown[][];
  date1904: boolean;
}

/** Column numbers; -1 for one the file does not have. */
export interface StatementColumns {
  /** The row with the column names; the lines come after it. */
  header: number;
  date: number;
  text: number;
  /** Signed, or money out when `credit` is a column of its own. */
  amount: number;
  credit: number;
}

export interface StatementLine {
  id: string;
  day: string;
  text: string;
  /** Change of the account: negative when money goes out. */
  change: number;
}

export async function readStatementFile(file: File): Promise<StatementFile> {
  const { XLSX, sheet, date1904 } = await readSheet(file);
  return { rows: XLSX.utils.sheet_to_json<unknown[]>(sheet, { header: 1, defval: '', blankrows: false }), date1904 };
}

/** "-1.234,56 TL", "1.234,56-" or a number; null when it is no amount. */
function readSigned(cell: unknown): number | null {
  if (typeof cell === 'number') return Number.isFinite(cell) ? round2(cell) : null;
  const text = withoutCurrency(String(cell ?? '').replace(/−/g, '-'));
  const value = parseLocalizedNumber(text.replace(/^\((.*)\)$/, '$1').replace(/-$/, ''));
  return value === null ? null : /^-|-$|^\(.*\)$/.test(text) ? -value : value;
}

const NAMES = {
  date: [/tarih|date/],
  text: [/aciklama|description|detay|isyeri|merchant|details/, /islem(?!.*(tarih|tutar))|payee/],
  amount: [/^borc|debit|withdraw|cikan/, /tutar|amount|miktar/],
  credit: [/alacak|credit|deposit|giren/],
};
const HEADER_ROWS = 60;
const SAMPLE_ROWS = 50;

/** Finds the columns by their names, or by what is in them. */
export function guessColumns({ rows, date1904 }: StatementFile): StatementColumns {
  for (const [header, row] of rows.slice(0, HEADER_ROWS).entries()) {
    const names = Array.from(row, (cell) => (typeof cell === 'string' ? foldText(cell).trim() : ''));
    const find = (patterns: RegExp[]) => {
      for (const pattern of patterns) {
        const found = names.findIndex((name) => name.length < 40 && pattern.test(name));
        if (found >= 0) return found;
      }
      return -1;
    };
    const [date, text, credit] = [find(NAMES.date), find(NAMES.text), find(NAMES.credit)];
    // Money out has its own column only next to one for money in
    const amount = find(credit >= 0 ? NAMES.amount : [NAMES.amount[1]]);
    if (date >= 0 && amount >= 0 && date !== amount) return { header, date, text, amount, credit };
  }

  const width = Math.max(0, ...rows.slice(0, SAMPLE_ROWS).map((row) => row.length));
  const countIn = (column: number, fits: (cell: unknown) => boolean) =>
    rows.slice(0, SAMPLE_ROWS).filter((row) => fits(row[column])).length;
  const best = (score: (column: number) => number, except: number[] = []) => {
    let found = -1;
    let top = 0;
    for (let column = 0; column < width; column++) {
      const points = except.includes(column) ? 0 : score(column);
      if (points > top) [found, top] = [column, points];
    }
    return found;
  };
  const date = best((c) => countIn(c, (cell) => typeof cell === 'string' && parseFlexibleDate(cell, date1904) !== null));
  const amount = best((c) => countIn(c, (cell) => Boolean(readSigned(cell))), [date]);
  const text = best(
    (c) => rows.slice(0, SAMPLE_ROWS).reduce((sum, row) => sum + String(row[c] ?? '').length, 0),
    [date, amount]
  );
  return { header: -1, date, text, amount, credit: -1 };
}

/** The lines of the file. `positiveIsSpending`: a card lists what was bought as positive amounts. */
export function readStatementLines(
  { rows, date1904 }: StatementFile,
  { header, date, text, amount, credit }: StatementColumns,
  positiveIsSpending: boolean
): StatementLine[] {
  return rows.slice(header + 1).flatMap((row, i) => {
    const day = parseFlexibleDate(row[date], date1904);
    const first = readSigned(row[amount]) ?? 0;
    const change =
      credit >= 0
        ? round2(Math.abs(readSigned(row[credit]) ?? 0) - Math.abs(first))
        : positiveIsSpending
          ? round2(-first)
          : first;
    if (!day || !change) return []; // totals and notes between the lines
    return { id: String(i), day, text: String(row[text] ?? '').replace(/\s+/g, ' ').trim(), change };
  });
}

/** Cards list spending as positive amounts, accounts as negative ones. */
export function guessPositiveIsSpending(file: StatementFile, columns: StatementColumns, isCard: boolean): boolean {
  const lines = readStatementLines(file, columns, false);
  const positive = lines.filter((line) => line.change > 0).length;
  return isCard && positive > lines.length / 2;
}

export interface StatementMatch {
  matched: Array<{ line: StatementLine; tx: Transaction }>;
  /** In the file only. */
  missing: StatementLine[];
  /** In the app only, on the days of the file. `isTwice`: the same day and amount is there another time. */
  extra: Array<{ tx: Transaction; change: number; isTwice: boolean }>;
}

/** A shop books a card payment some days later, and people write entries down later too. */
const DAYS_AROUND = 5;
/** A card lists an installment with the day of its statement or of the purchase. */
const INSTALLMENT_DAYS_AROUND = 31;

/** "3/9" in the text of a card line: the third of nine installments. */
function getInstallment(text: string): { index: number; total: number } | null {
  const found = /(?<![\d/.])(\d{1,2})\s*\/\s*(\d{1,2})(?![\d/.])/.exec(text);
  const [index, total] = [Number(found?.[1]), Number(found?.[2])];
  return index >= 1 && index <= total && total > 1 ? { index, total } : null;
}

const toWords = (text: string) => foldText(text).split(/[^a-z0-9]+/).filter((word) => word.length > 2);

export function matchStatement(data: AppDataSnapshot, account: Account, lines: StatementLine[]): StatementMatch {
  const entries = data.transactions
    .filter((tx) => tx.accountId === account.id || tx.toAccountId === account.id)
    .map((tx) => ({
      tx,
      day: toDayKey(tx.date),
      change: getAccountChange(tx, account, data.settings),
      words: new Set(toWords(`${tx.note} ${tx.description}`)),
    }));
  const firstDays = new Map<string, string>();
  for (const { tx, day } of entries) {
    const known = tx.installmentGroupId && firstDays.get(tx.installmentGroupId);
    if (tx.installmentGroupId && (!known || day < known)) firstDays.set(tx.installmentGroupId, day);
  }

  const pairs: Array<{ line: StatementLine; entry: (typeof entries)[number]; distance: number }> = [];
  /** Lines that may carry the day of a purchase in installments, months before the statement. */
  const doubtful = new Set<StatementLine>();
  /** Those that certainly do. */
  const fromPast = new Set<StatementLine>();
  for (const line of lines) {
    const named = getInstallment(line.text);
    if (named && named.index > 1) doubtful.add(line);
    let isOrdinary = false;
    for (const entry of entries) {
      if (Math.abs(entry.change - line.change) >= 0.005) continue;
      const distance = Math.abs(daysBetween(entry.day, line.day));
      const { installmentGroupId, installmentIndex, installmentTotal } = entry.tx;
      if (!installmentGroupId) {
        if (distance > DAYS_AROUND) continue;
        isOrdinary = true;
      } else {
        const isPurchaseDay = Math.abs(daysBetween(firstDays.get(installmentGroupId)!, line.day)) <= DAYS_AROUND;
        if (!isPurchaseDay && distance > INSTALLMENT_DAYS_AROUND) continue;
        const isNamed = named && named.total === installmentTotal;
        if (isNamed && named.index !== installmentIndex) continue;
        if (isPurchaseDay) doubtful.add(line);
        // The text names the installment, so its own day tells which kind of day the line has
        if (isNamed && distance <= DAYS_AROUND) isOrdinary = true;
        else if (isNamed && isPurchaseDay) fromPast.add(line);
      }
      pairs.push({ line, entry, distance });
    }
    if (isOrdinary && !fromPast.has(line)) doubtful.delete(line);
  }

  // The days the file covers. A doubtful line close to the others is simply a line of its day.
  const certain = lines.filter((line) => !doubtful.has(line));
  const days = (certain.length ? certain : lines).map((line) => line.day).sort();
  let [firstDay, lastDay] = [days[0], days[days.length - 1]];
  const daysOutside = (day: string) =>
    day < firstDay ? daysBetween(day, firstDay) : day > lastDay ? daysBetween(lastDay, day) : 0;
  for (const line of [...doubtful].sort((a, b) => daysOutside(a.day) - daysOutside(b.day))) {
    if (fromPast.has(line)) continue;
    if (daysOutside(line.day) > INSTALLMENT_DAYS_AROUND) fromPast.add(line);
    else if (line.day < firstDay) firstDay = line.day;
    else if (line.day > lastDay) lastDay = line.day;
  }

  // The closest pairs first; a word in common decides between equal distances
  const scored = pairs.map(({ line, entry, distance }) => {
    const hasWord = toWords(line.text).some((word) => entry.words.has(word));
    // With the day of the purchase, the installment of this statement is meant, not the first one
    const away = fromPast.has(line) ? daysOutside(entry.day) + distance / 1000 : distance;
    return { line, entry, score: away + (hasWord ? 0 : 0.5) };
  });
  scored.sort((a, b) => a.score - b.score);

  const txByLine = new Map<string, Transaction>();
  const used = new Set<string>();
  /** Their other installments belong to other statements. */
  const pastGroups = new Set<string>();
  for (const { line, entry } of scored) {
    if (txByLine.has(line.id) || used.has(entry.tx.id)) continue;
    txByLine.set(line.id, entry.tx);
    used.add(entry.tx.id);
    if (entry.tx.installmentGroupId && fromPast.has(line)) pastGroups.add(entry.tx.installmentGroupId);
  }

  const isSame = (a: (typeof entries)[number], b: (typeof entries)[number]) =>
    a !== b && a.day === b.day && a.change === b.change;
  return {
    matched: lines.flatMap((line) => (txByLine.has(line.id) ? { line, tx: txByLine.get(line.id)! } : [])),
    missing: lines.filter((line) => !txByLine.has(line.id)),
    extra: entries
      .filter(({ tx, day }) => !used.has(tx.id) && !pastGroups.has(tx.installmentGroupId ?? '') && !daysOutside(day))
      .map((entry) => ({ tx: entry.tx, change: entry.change, isTwice: entries.some((other) => isSame(entry, other)) })),
  };
}

/** What a missing line should become; the user checks it before it is saved. */
export interface StatementEntry {
  type: TransactionType;
  /** A main category or a subcategory. */
  categoryId: string | null;
  /** The other side of a transfer. */
  otherAccountId: string | null;
}

const CARD_PAYMENT = /kredi kart|kart (borc|odeme)|ekstre|credit card/;

/** Guesses the entry of each line from the notes of older entries. */
export function guessEntries(data: AppDataSnapshot, account: Account, lines: StatementLine[]): Map<string, StatementEntry> {
  const known = new Map<string, Map<string, number>>();
  for (const tx of data.transactions) {
    const note = foldText(tx.note).trim();
    const category = tx.subcategoryId || tx.categoryId;
    if (note.length < 3 || !category || tx.type === 'transfer') continue;
    const key = `${tx.type}:${note}`;
    const counts = known.get(key) ?? new Map<string, number>();
    counts.set(category, (counts.get(category) ?? 0) + 1);
    known.set(key, counts);
  }

  const cards = getCards(data);
  const isCard = cards.some((card) => card.id === account.id);
  const today = lines.reduce((last, line) => (line.day > last ? line.day : last), '');
  const payer = isCard ? getPayingAccount(data, account, today) : undefined;

  return new Map(
    lines.map((line): [string, StatementEntry] => {
      const text = foldText(line.text);
      // Money that comes to a card is almost always its payment
      if (isCard && line.change > 0 && payer && !/iade|refund|iptal/.test(text)) {
        return [line.id, { type: 'transfer', categoryId: null, otherAccountId: payer.id }];
      }
      if (!isCard && line.change < 0 && cards.length === 1 && CARD_PAYMENT.test(text)) {
        return [line.id, { type: 'transfer', categoryId: null, otherAccountId: cards[0].id }];
      }
      const type = line.change < 0 ? 'expense' : 'income';
      // The longest note says most: "market" also fits "market cafe"
      let best: { length: number; counts: Map<string, number> } | null = null;
      for (const [key, counts] of known) {
        const note = key.slice(type.length + 1);
        if (key.startsWith(`${type}:`) && note.length > (best?.length ?? 0) && text.includes(note)) {
          best = { length: note.length, counts };
        }
      }
      const category = best && [...best.counts].sort((a, b) => b[1] - a[1])[0][0];
      return [line.id, { type, categoryId: category, otherAccountId: null }];
    })
  );
}

/** The transactions of the lines the user chose to add. */
export function toTransactions(
  data: AppDataSnapshot,
  account: Account,
  picks: Array<{ line: StatementLine; entry: StatementEntry }>
): Transaction[] {
  const parents = new Map(data.categories.map((c) => [c.id, c.parentId || null]));
  return picks.map(({ line, entry: { type, categoryId, otherAccountId } }) => {
    const amount = Math.abs(line.change);
    const isTransfer = type === 'transfer' && otherAccountId;
    const comesIn = line.change > 0;
    const parentId = categoryId && parents.get(categoryId);
    return {
      id: uid(),
      type: isTransfer ? 'transfer' : comesIn ? 'income' : 'expense',
      date: `${line.day}T12:00:00.000Z`,
      amount,
      currency: account.currency,
      ...computeMainValues({ amount, currency: account.currency, fee: 0 }, data.settings),
      accountId: isTransfer && comesIn ? otherAccountId : account.id,
      toAccountId: isTransfer ? (comesIn ? account.id : otherAccountId) : null,
      categoryId: isTransfer ? null : parentId || categoryId,
      subcategoryId: isTransfer || !parentId ? null : categoryId,
      note: line.text,
      isImportant: false,
      description: '',
      tags: [],
      createdAt: new Date().toISOString(),
    };
  });
}
