-- Savings goals, in the main currency. With an account, its balance is what has been saved; `saved_amount` is not used then.
CREATE TABLE goals (
  id TEXT PRIMARY KEY NOT NULL,
  name TEXT NOT NULL,
  target_amount REAL NOT NULL,
  saved_amount REAL NOT NULL,
  target_date TEXT,
  account_id TEXT REFERENCES accounts(id) ON DELETE SET NULL,
  sort_order INTEGER NOT NULL
) STRICT;

-- Daily exchange rates. Null in `auto_rates` means on; `rates_date` is the last day the rates were fetched.
ALTER TABLE user_settings ADD COLUMN auto_rates INTEGER CHECK (auto_rates IN (0, 1));
ALTER TABLE user_settings ADD COLUMN rates_date TEXT;
