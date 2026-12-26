// Replaces everything in the LOCAL database with made-up sample data, to try the app or to take screenshots.
//   npm run demo:local
// It never touches the live database: `--local` is fixed below. The password stays as it is.
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const MONTHS = 6;
const USD_RATE = 35.5;
const now = new Date();

/** Always the same numbers, so two runs on one day give the same data. */
let seed = 20261224;
const random = () => {
  seed = (seed * 1103515245 + 12345) % 2147483648;
  return seed / 2147483648;
};
const between = (min, max) => Math.round((min + random() * (max - min)) * 100) / 100;
const pick = (list) => list[Math.floor(random() * list.length)];
const dayOf = (monthsAgo, day, hour = 12) =>
  new Date(Date.UTC(now.getFullYear(), now.getMonth() - monthsAgo, day, hour - 3, 15));

const groups = [
  { id: 'g-cash', name: 'Cash', group_type: 'cash' },
  { id: 'g-bank', name: 'Accounts', group_type: 'bank' },
  { id: 'g-card', name: 'Card', group_type: 'card' },
].map((row, sort_order) => ({ ...row, sort_order }));

const account = (id, group_id, name, initial_balance, extra = {}) => ({
  id, group_id, name, currency: 'TRY', initial_balance, include_in_totals: 1,
  settlement_day: null, payment_day: null, linked_account_id: null, note: null, ...extra,
});
const accounts = [
  account('a-cash', 'g-cash', 'Cash', 1500),
  account('a-bank', 'g-bank', 'Everyday Account', 18000),
  account('a-savings', 'g-bank', 'Savings', 42000),
  account('a-card', 'g-card', 'Credit Card', 0, { settlement_day: 15, payment_day: 25, linked_account_id: 'a-bank' }),
].map((row, sort_order) => ({ ...row, sort_order }));

const category = (id, type, name, icon, color, parent_id = null) => ({ id, type, name, icon, color, parent_id });
const categories = [
  category('c-food', 'expense', 'Food', '🍜', '#e55952'),
  category('c-groceries', 'expense', 'Groceries', '🛒', '#e55952', 'c-food'),
  category('c-restaurant', 'expense', 'Restaurant', '🍽️', '#e55952', 'c-food'),
  category('c-coffee', 'expense', 'Coffee&Dessert', '☕', '#f2d024'),
  category('c-fixed', 'expense', 'Fixed Expenses', '🏠', '#9cc83b'),
  category('c-transport', 'expense', 'Transport', '🚕', '#58b85c'),
  category('c-electronics', 'expense', 'Electronics', '💻', '#a06cd5'),
  category('c-care', 'expense', 'Personal Care', '🛁', '#3cc4b2'),
  category('i-salary', 'income', 'Salary', '💼', '#4a90e2'),
  category('i-freelance', 'income', 'Freelance', '💻', '#3cc4b2'),
].map((row, sort_order) => ({ ...row, sort_order }));

const transactions = [];
function add(type, date, amount, account_id, note, extra = {}) {
  // Installments are the only entries of the future
  if (date > now && !extra.installment_group_id) return;
  const currency = extra.currency ?? 'TRY';
  const exchange_rate = currency === 'USD' ? USD_RATE : 1;
  transactions.push({
    id: `t-${transactions.length + 1}`, type, date: date.toISOString(), amount, currency, exchange_rate,
    main_amount: Math.round(amount * exchange_rate * 100) / 100, fee_amount: 0, account_id, to_account_id: null,
    category_id: null, subcategory_id: null, note, is_important: 0, description: '', photo_url: null, tags: '[]',
    installment_group_id: null, installment_index: null, installment_total: null, repeat_rule_id: null,
    created_at: now.toISOString(),
    // Every account is in TRY, so a new rate must not change what an entry in USD moved
    account_amount: currency === 'TRY' ? null : Math.round(amount * exchange_rate * 100) / 100, to_amount: null, ...extra,
  });
}

for (let ago = MONTHS - 1; ago >= 0; ago--) {
  add('income', dayOf(ago, 1, 9), 48000, 'a-bank', 'Monthly salary', { category_id: 'i-salary' });
  if (ago % 2 === 0) add('income', dayOf(ago, 12, 15), between(4000, 9000), 'a-bank', 'Website project', { category_id: 'i-freelance' });
  add('expense', dayOf(ago, 2, 10), 16500, 'a-bank', 'Rent', { category_id: 'c-fixed' });
  add('expense', dayOf(ago, 6, 11), between(900, 1500), 'a-bank', 'Electricity and internet', { category_id: 'c-fixed' });
  add('transfer', dayOf(ago, 3, 10), 6000, 'a-bank', 'To savings', { to_account_id: 'a-savings' });
  add('transfer', dayOf(ago, 5, 10), 1500, 'a-bank', 'Cash withdrawal', { to_account_id: 'a-cash' });
  add('expense', dayOf(ago, 8, 8), 39.99, 'a-card', 'Software and music', { category_id: 'c-fixed', currency: 'USD' });
  add('expense', dayOf(ago, 18, 17), between(1300, 1900), 'a-card', 'Pharmacy and haircut', { category_id: 'c-care' });
  for (let day = 2; day <= 28; day += 3) {
    add('expense', dayOf(ago, day, 18), between(350, 1100), 'a-card', pick(['Supermarket', 'Weekly groceries', 'Bakery and greengrocer']), { category_id: 'c-food', subcategory_id: 'c-groceries' });
    add('expense', dayOf(ago, day + 1, 16), between(150, 320), pick(['a-cash', 'a-card']), pick(['Coffee', 'Coffee and cake']), { category_id: 'c-coffee' });
    if (day % 2 === 0) add('expense', dayOf(ago, day, 20), between(280, 750), 'a-card', pick(['Dinner with friends', 'Lunch']), { category_id: 'c-food', subcategory_id: 'c-restaurant' });
    if (day % 2 === 1) add('expense', dayOf(ago, day, 9), between(250, 520), 'a-bank', pick(['Bus card', 'Taxi']), { category_id: 'c-transport' });
  }
  // The statement of the month before, paid from the bank account
  if (ago < MONTHS - 1) add('transfer', dayOf(ago, 22, 10), between(14500, 16500), 'a-bank', 'Card payment', { to_account_id: 'a-card' });
}
for (let i = 0; i < 6; i++) {
  add('expense', dayOf(2 - i, 20, 14), 2500, 'a-card', 'Headphones and monitor', {
    category_id: 'c-electronics', tags: '["Installment"]', is_important: i === 0 ? 1 : 0,
    installment_group_id: 'inst-1', installment_index: i + 1, installment_total: 6,
  });
}

const goalDate = dayOf(-8, 1).toISOString().slice(0, 10);

const tables = {
  user_settings: [{
    id: 1, language: 'en', theme: 'dark', accent_color: '#ef5350', main_currency: 'TRY',
    sub_currencies: JSON.stringify([{ code: 'USD', symbol: '$', rateToMain: USD_RATE }]), monthly_start_day: 1, carry_over: 0,
    passcode_hash: null, alarm_enabled: 0, alarm_time: '21:00', copy_paste_enabled: 1,
    auto_rates: 0, rates_date: null, // the same numbers on every day, and no request to the outside
  }],
  account_groups: groups,
  accounts,
  categories,
  tags: [{ id: 'tag-1', name: 'Installment', color: '#3c96e0' }],
  transactions,
  bookmarks: [{
    id: 'b-1', type: 'expense', amount: 120, currency: 'TRY', account_id: 'a-cash', to_account_id: null, category_id: 'c-coffee',
    subcategory_id: null, note: 'Coffee', description: '', tags: '[]', sort_order: 0,
  }],
  budgets: [
    { id: 'bu-all', category_id: null, period: 'monthly', amount: 38000 },
    { id: 'bu-food', category_id: 'c-food', period: 'monthly', amount: 9000 },
    { id: 'bu-coffee', category_id: 'c-coffee', period: 'monthly', amount: 1200 },
    { id: 'bu-fixed', category_id: 'c-fixed', period: 'monthly', amount: 18500 },
  ],
  goals: [
    { id: 'go-1', name: 'Emergency fund', target_amount: 120000, saved_amount: 0, target_date: null, account_id: 'a-savings', sort_order: 0 },
    { id: 'go-2', name: 'Summer holiday', target_amount: 40000, saved_amount: 12500, target_date: goalDate, account_id: null, sort_order: 1 },
  ],
};

const literal = (v) => (v === null ? 'NULL' : typeof v === 'number' ? String(v) : `'${String(v).replace(/'/g, "''")}'`);
const sql = [
  ...[...Object.keys(tables), 'repeat_rules'].reverse().map((name) => `DELETE FROM ${name};`),
  ...Object.entries(tables).flatMap(([name, rows]) =>
    rows.map((row) => `INSERT INTO ${name} (${Object.keys(row).join(', ')}) VALUES (${Object.values(row).map(literal).join(', ')});`)
  ),
  // Open devices see that the data is new
  'UPDATE app_meta SET revision = revision + 1;',
].join('\n');

const root = fileURLToPath(new URL('..', import.meta.url));
const folder = mkdtempSync(join(tmpdir(), 'monexa-demo-'));
const file = join(folder, 'demo.sql');
writeFileSync(file, sql);
const result = spawnSync(
  process.execPath,
  [join(root, 'node_modules/wrangler/bin/wrangler.js'), 'd1', 'execute', 'monexa-db', '--local', '--persist-to', '.wrangler/state', '--file', file],
  { cwd: root, encoding: 'utf8' }
);
rmSync(folder, { recursive: true });
if (result.status !== 0) {
  console.error(result.stdout, result.stderr);
  process.exit(1);
}
console.log(`Sample data is in the local database: ${accounts.length} accounts, ${transactions.length} transactions.`);
