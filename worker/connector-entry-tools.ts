import type { Transaction } from '../src/types/finance';
import { withTagNames } from '../src/utils/edits';
import { ToolError, has, toFlag, toIds, toList, toObject, toText } from './connector-args';
import { changeTransaction, describe, edit, toTransactions } from './connector-data';
import { TRANSACTION_FIELDS, flag, list, num, object, str, type Tool } from './connector-schema';

export const addTransactions: Tool = {
  name: 'add_transactions',
  title: 'Add transactions',
  description:
    'Adds up to 50 entries at once. With installments the amount is the whole price; it is split into that many monthly entries. Look for the same entry first when it may already be there.',
  level: 'write',
  inputSchema: object(
    {
      transactions: list(
        object({ ...TRANSACTION_FIELDS, installments: num('2-60 months') }, ['type', 'date', 'amount', 'account'])
      ),
    },
    ['transactions']
  ),
  run: (env, args) => {
    const entries = toList(args.transactions, 'transactions', 50).map((entry) => toObject(entry, 'transaction'));
    return edit(env, 'none', (data) => {
      const added = entries.flatMap((entry) => toTransactions(data, entry));
      const tags = withTagNames(data.tags, added.flatMap((tx) => tx.tags));
      return {
        data: { ...data, tags, transactions: added },
        result: { added: added.map((tx) => describe(data, tx)) },
      };
    });
  },
};

export const updateTransactions: Tool = {
  name: 'update_transactions',
  title: 'Change transactions',
  description:
    'Changes up to 50 entries. Give the id and only the fields that change; the stored exchange rate stays unless the currency changes. An empty category removes it. Each installment is an entry of its own.',
  level: 'write',
  inputSchema: object({ transactions: list(object({ id: str(), ...TRANSACTION_FIELDS }, ['id'])) }, ['transactions']),
  run: (env, args) => {
    const entries = toList(args.transactions, 'transactions', 50).map((entry) => toObject(entry, 'transaction'));
    const ids = entries.map((entry) => toText(entry.id, 'id'));
    if (new Set(ids).size !== ids.length) throw new ToolError('The same id is given twice.');
    return edit(env, ids, (data) => {
      const changed = entries.map((entry) => changeTransaction(data, entry));
      const tags = withTagNames(data.tags, changed.flatMap((tx) => tx.tags));
      return {
        data: { ...data, tags, transactions: changed },
        result: { changed: changed.map((tx) => describe(data, tx)) },
      };
    });
  },
};

export const deleteTransactions: Tool = {
  name: 'delete_transactions',
  title: 'Delete transactions',
  description: 'Deletes up to 200 entries for good. With whole_installment_groups every installment of the same purchase goes too.',
  level: 'full',
  inputSchema: object({ ids: list({ type: 'string' }), whole_installment_groups: flag('default: false') }, ['ids']),
  run: (env, args) => {
    const ids = toIds(args.ids);
    const wholeGroups = has(args, 'whole_installment_groups') && toFlag(args.whole_installment_groups, 'whole_installment_groups');
    return edit(env, 'all', (data) => {
      const byId = new Map(data.transactions.map((tx) => [tx.id, tx]));
      const missing = ids.filter((id) => !byId.has(id));
      if (missing.length) throw new ToolError(`Nothing was deleted, because these ids do not exist: ${missing.join(', ')}`);
      const groups = new Set(wholeGroups ? ids.map((id) => byId.get(id)!.installmentGroupId).filter(Boolean) : []);
      const isDeleted = (tx: Transaction) => ids.includes(tx.id) || groups.has(tx.installmentGroupId);
      const deleted = data.transactions.filter(isDeleted);
      return {
        data: { ...data, transactions: data.transactions.filter((tx) => !isDeleted(tx)) },
        result: { deleted_count: deleted.length, deleted: deleted.slice(0, 200).map((tx) => describe(data, tx)) },
      };
    });
  },
};
