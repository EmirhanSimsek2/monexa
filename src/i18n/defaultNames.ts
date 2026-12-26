import type { AppDataSnapshot, LanguageCode } from '../types/finance';

/**
 * Names are data, so the texts of the UI do not cover them. These common ones are shown in the language of the app, no
 * matter in which one they were saved. Any other name stays as the user typed it.
 */
export type NameKind = 'accountGroup' | 'account' | 'category' | 'tag';

/** [English, Turkish]; within a kind, each name may appear only once. */
const PAIRS: Record<NameKind, Array<[en: string, tr: string]>> = {
  accountGroup: [
    ['Cash', 'Nakit'],
    ['Accounts', 'Banka Hesapları'],
    ['Card', 'Kredi Kartı'],
    ['Savings', 'Birikim'],
    ['Investments', 'Yatırım'],
    ['Loan', 'Kredi'],
    ['Other', 'Diğer'],
  ],
  account: [
    ['Cash', 'Nakit'],
    ['Bank Accounts', 'Banka Hesabı'],
    ['Savings', 'Birikim'],
    ['Imported Account', 'İçe Aktarılan Hesap'],
  ],
  category: [
    ['Food', 'Yemek'],
    ['Groceries', 'Market'],
    ['Cafeteria', 'Yemekhane'],
    ['Restaurant', 'Restoran'],
    ['Coffee&Dessert', 'Kahve&Tatlı'],
    ['Apparel', 'Giyim'],
    ['Transport', 'Ulaşım'],
    ['Fuel', 'Yakıt'],
    ['Fixed Expenses', 'Sabit Gider'],
    ['Rent', 'Kira'],
    ['Bills', 'Faturalar'],
    ['Household', 'Ev'],
    ['Personal Care', 'Kişisel Bakım'],
    ['Beauty', 'Güzellik'],
    ['Health', 'Sağlık'],
    ['Education', 'Eğitim'],
    ['Culture', 'Kültür'],
    ['Entertainment', 'Eğlence'],
    ['Social Life', 'Sosyal Hayat'],
    ['Subscriptions', 'Abonelikler'],
    ['Shopping', 'Alışveriş'],
    ['Electronics', 'Elektronik'],
    ['Travel', 'Seyahat'],
    ['Sports', 'Spor'],
    ['Pets', 'Evcil Hayvan'],
    ['Gift', 'Hediye'],
    ['Taxes', 'Vergiler'],
    ['Insurance', 'Sigorta'],
    ['Salary', 'Maaş'],
    ['Freelance', 'Serbest Çalışma'],
    ['Bonus', 'İkramiye'],
    ['Allowance', 'Harçlık'],
    ['Scholarship', 'Burs'],
    ['Interest', 'Faiz'],
    ['Other', 'Diğer'],
  ],
  tag: [
    ['Work', 'İş'],
    ['Installment', 'Taksit'],
    ['Urgent', 'Acil'],
  ],
};

/** For comparing and searching: lower case in which I, İ, ı and i are the same, because capitals do not tell which language a name is in. */
export const fold = (text: string) => text.toLowerCase().replace(/\u0307/g, '').replace(/ı/g, 'i');

const LOOKUP = Object.fromEntries(
  Object.entries(PAIRS).map(([kind, pairs]) => [
    kind,
    new Map(pairs.flatMap(([en, tr]) => [en, tr].map((name) => [fold(name), { en, tr }] as const))),
  ])
) as Record<NameKind, Map<string, Record<LanguageCode, string>>>;

/** The name in this language; a name that is not in the list, or is in this language already, comes back as it is. */
export function localName(kind: NameKind, name: string, lang: LanguageCode): string {
  const known = LOOKUP[kind].get(fold(name))?.[lang];
  return !known || fold(known) === fold(name) ? name : known;
}

/** Equal for the same name in either language, so "Food" and "Yemek" are not taken for two categories. */
export const nameKey = (kind: NameKind, name: string): string => fold(localName(kind, name.trim(), 'en'));

/**
 * The data with its names in this language, for showing only: what is saved and synced stays as it is. A row the user
 * then edits is saved with the shown name, which means the same. Rows without a change keep their identity.
 */
export function localizeNames(data: AppDataSnapshot, lang: LanguageCode): AppDataSnapshot {
  const named = <T extends { name: string }>(kind: NameKind, rows: T[]): T[] =>
    rows.map((row) => {
      const name = localName(kind, row.name, lang);
      return name === row.name ? row : { ...row, name };
    });
  // Entries hold the names of their tags, not ids
  const tagged = <T extends { tags?: string[] }>(row: T): T => {
    if (!row.tags?.length) return row;
    const tags = [...new Set(row.tags.map((tag) => localName('tag', tag, lang)))];
    return tags.length === row.tags.length && tags.every((tag, i) => tag === row.tags![i]) ? row : { ...row, tags };
  };
  return {
    ...data,
    accountGroups: named('accountGroup', data.accountGroups),
    accounts: named('account', data.accounts),
    categories: named('category', data.categories),
    tags: named('tag', data.tags),
    transactions: data.transactions.map(tagged),
    bookmarks: data.bookmarks.map(tagged),
    repeatRules: data.repeatRules.map((rule) => {
      const template = tagged(rule.template);
      return template === rule.template ? rule : { ...rule, template };
    }),
  };
}
