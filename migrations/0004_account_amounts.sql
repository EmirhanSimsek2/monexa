-- What an entry moves on its accounts, in the currency of each account, so that a new exchange rate cannot change an old
-- balance. Null: `amount` says it already, or the row is older than this and its balance uses the current rate.
ALTER TABLE transactions ADD COLUMN account_amount REAL;
ALTER TABLE transactions ADD COLUMN to_amount REAL;
