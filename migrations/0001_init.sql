-- Monexa on Cloudflare D1. Same tables as supabase/migrations/001_init.sql without `user_id` and RLS: there is one owner,
-- and only the Worker can reach the database. Booleans are 0 / 1, lists and objects are JSON text, dates are ISO text.

-- `revision` grows by one with every write. A write that names an old revision makes it negative, so the check fails and
-- D1 rolls the whole batch back.
CREATE TABLE app_meta (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  revision INTEGER NOT NULL DEFAULT 0,
  CONSTRAINT stale_revision CHECK (revision >= 0)
) STRICT;
INSERT INTO app_meta (id, revision) VALUES (1, 0);

CREATE TABLE sessions (
  token_hash TEXT PRIMARY KEY NOT NULL,
  expires_at INTEGER NOT NULL
) STRICT;

CREATE TABLE login_attempts (
  bucket TEXT PRIMARY KEY NOT NULL,
  attempts INTEGER NOT NULL,
  expires_at INTEGER NOT NULL
) STRICT;

CREATE TABLE user_settings (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  language TEXT NOT NULL,
  theme TEXT NOT NULL,
  accent_color TEXT NOT NULL,
  main_currency TEXT NOT NULL,
  sub_currencies TEXT NOT NULL CHECK (json_valid(sub_currencies)),
  monthly_start_day INTEGER NOT NULL CHECK (monthly_start_day BETWEEN 1 AND 28),
  carry_over INTEGER NOT NULL CHECK (carry_over IN (0, 1)),
  passcode_hash TEXT,
  alarm_enabled INTEGER NOT NULL CHECK (alarm_enabled IN (0, 1)),
  alarm_time TEXT NOT NULL,
  copy_paste_enabled INTEGER NOT NULL CHECK (copy_paste_enabled IN (0, 1))
) STRICT;

CREATE TABLE account_groups (
  id TEXT PRIMARY KEY NOT NULL,
  name TEXT NOT NULL,
  group_type TEXT NOT NULL CHECK (group_type IN ('cash', 'bank', 'card', 'savings', 'other')),
  sort_order INTEGER NOT NULL
) STRICT;

CREATE TABLE accounts (
  id TEXT PRIMARY KEY NOT NULL,
  group_id TEXT NOT NULL REFERENCES account_groups(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  currency TEXT NOT NULL,
  initial_balance REAL NOT NULL,
  include_in_totals INTEGER NOT NULL CHECK (include_in_totals IN (0, 1)),
  settlement_day INTEGER CHECK (settlement_day BETWEEN 1 AND 31),
  payment_day INTEGER CHECK (payment_day BETWEEN 1 AND 31),
  linked_account_id TEXT REFERENCES accounts(id) ON DELETE SET NULL,
  note TEXT,
  sort_order INTEGER NOT NULL
) STRICT;
CREATE INDEX idx_accounts_group ON accounts(group_id);
CREATE INDEX idx_accounts_linked ON accounts(linked_account_id);

CREATE TABLE categories (
  id TEXT PRIMARY KEY NOT NULL,
  type TEXT NOT NULL CHECK (type IN ('income', 'expense')),
  name TEXT NOT NULL,
  icon TEXT NOT NULL,
  color TEXT NOT NULL,
  parent_id TEXT REFERENCES categories(id) ON DELETE CASCADE,
  sort_order INTEGER NOT NULL
) STRICT;
CREATE INDEX idx_categories_parent ON categories(parent_id);

CREATE TABLE tags (
  id TEXT PRIMARY KEY NOT NULL,
  name TEXT NOT NULL,
  color TEXT NOT NULL
) STRICT;

CREATE TABLE repeat_rules (
  id TEXT PRIMARY KEY NOT NULL,
  frequency TEXT NOT NULL CHECK (frequency IN ('daily', 'weekly', 'biweekly', 'monthly', 'yearly')),
  interval_count INTEGER NOT NULL,
  next_date TEXT NOT NULL,
  end_date TEXT,
  template TEXT NOT NULL CHECK (json_valid(template)),
  active INTEGER NOT NULL CHECK (active IN (0, 1))
) STRICT;

CREATE TABLE transactions (
  id TEXT PRIMARY KEY NOT NULL,
  type TEXT NOT NULL CHECK (type IN ('income', 'expense', 'transfer')),
  date TEXT NOT NULL,
  amount REAL NOT NULL,
  currency TEXT NOT NULL,
  exchange_rate REAL NOT NULL,
  main_amount REAL NOT NULL,
  fee_amount REAL NOT NULL,
  account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  to_account_id TEXT REFERENCES accounts(id) ON DELETE SET NULL,
  category_id TEXT REFERENCES categories(id) ON DELETE SET NULL,
  subcategory_id TEXT REFERENCES categories(id) ON DELETE SET NULL,
  note TEXT NOT NULL,
  is_important INTEGER NOT NULL CHECK (is_important IN (0, 1)),
  description TEXT NOT NULL,
  photo_url TEXT,
  tags TEXT NOT NULL CHECK (json_valid(tags)),
  installment_group_id TEXT,
  installment_index INTEGER,
  installment_total INTEGER,
  repeat_rule_id TEXT REFERENCES repeat_rules(id) ON DELETE SET NULL,
  created_at TEXT NOT NULL
) STRICT;
-- Without an index on each reference, every deleted parent would scan the whole table.
CREATE INDEX idx_transactions_account ON transactions(account_id);
CREATE INDEX idx_transactions_to_account ON transactions(to_account_id);
CREATE INDEX idx_transactions_category ON transactions(category_id);
CREATE INDEX idx_transactions_subcategory ON transactions(subcategory_id);
CREATE INDEX idx_transactions_repeat_rule ON transactions(repeat_rule_id);

CREATE TABLE bookmarks (
  id TEXT PRIMARY KEY NOT NULL,
  type TEXT NOT NULL CHECK (type IN ('income', 'expense', 'transfer')),
  amount REAL NOT NULL,
  currency TEXT NOT NULL,
  account_id TEXT REFERENCES accounts(id) ON DELETE SET NULL,
  to_account_id TEXT REFERENCES accounts(id) ON DELETE SET NULL,
  category_id TEXT REFERENCES categories(id) ON DELETE SET NULL,
  subcategory_id TEXT REFERENCES categories(id) ON DELETE SET NULL,
  note TEXT NOT NULL,
  description TEXT NOT NULL,
  tags TEXT NOT NULL CHECK (json_valid(tags)),
  sort_order INTEGER NOT NULL
) STRICT;

CREATE TABLE budgets (
  id TEXT PRIMARY KEY NOT NULL,
  category_id TEXT REFERENCES categories(id) ON DELETE CASCADE,
  period TEXT NOT NULL CHECK (period IN ('weekly', 'monthly', 'annually')),
  amount REAL NOT NULL
) STRICT;
