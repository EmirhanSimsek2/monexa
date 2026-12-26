import { convertMainCurrency, withSettings } from '../src/utils/accounting';
import { getCurrencySymbol } from '../src/utils/format';
import { ToolError, has, toChoice, toList, toNumber, toObject, toText, toWhole } from './connector-args';
import { edit } from './connector-data';
import { list, num, object, oneOf, str, type Tool } from './connector-schema';

export const updateSettings: Tool = {
  name: 'update_settings',
  title: 'Change settings',
  description:
    'Changes the language, theme, first day of the financial month, or exchange rates. A currency that is not there yet is added. Old entries keep their rate, and account balances stay as they are. The passcode can only be changed in the app.',
  level: 'write',
  inputSchema: object({
    language: oneOf(['tr', 'en']),
    theme: oneOf(['dark', 'light']),
    month_starts_on_day: num('1-28'),
    rates: list(object({ code: str('ISO code'), rate_to_main: num('1 unit of it in the main currency') }, ['code', 'rate_to_main'])),
  }),
  run: (env, args) =>
    // Before a rate changes, old entries get the account amounts they lack
    edit(env, has(args, 'rates') ? 'all' : 'none', (data) => {
      const settings = { ...data.settings };
      if (has(args, 'language')) settings.language = toChoice(args.language, 'language', ['tr', 'en'] as const);
      if (has(args, 'theme')) settings.theme = toChoice(args.theme, 'theme', ['dark', 'light'] as const);
      if (has(args, 'month_starts_on_day')) settings.monthlyStartDay = toWhole(args.month_starts_on_day, 'month_starts_on_day', 1, 28);
      for (const item of has(args, 'rates') ? toList(args.rates, 'rates', 30) : []) {
        const { code: rawCode, rate_to_main } = toObject(item, 'rate');
        const code = toText(rawCode, 'code').toUpperCase();
        if (!/^[A-Z]{3}$/.test(code) || code === settings.mainCurrency) throw new ToolError(`"${code}" cannot get a rate.`);
        const rateToMain = toNumber(rate_to_main, 'rate_to_main', 1e-6, 1e9);
        const isKnown = settings.subCurrencies.some((s) => s.code === code);
        settings.subCurrencies = isKnown
          ? settings.subCurrencies.map((s) => (s.code === code ? { ...s, rateToMain } : s))
          : [...settings.subCurrencies, { code, symbol: getCurrencySymbol(code), rateToMain }];
      }
      return {
        data: withSettings(data, settings),
        result: {
          language: settings.language,
          theme: settings.theme,
          month_starts_on_day: settings.monthlyStartDay,
          rates: settings.subCurrencies.map((s) => ({ code: s.code, rate_to_main: s.rateToMain })),
        },
      };
    }),
};

export const changeMainCurrency: Tool = {
  name: 'change_main_currency',
  title: 'Change the main currency',
  description:
    'Makes another currency the main one and converts every total, budget and rate. It rewrites all entries, so ask the owner first. rate: how much 1 unit of the new currency is in the current main currency.',
  level: 'full',
  inputSchema: object({ code: str('ISO code'), rate: num() }, ['code', 'rate']),
  run: (env, args) =>
    edit(env, 'all', (data) => {
      const code = toText(args.code, 'code').toUpperCase();
      if (!/^[A-Z]{3}$/.test(code) || code === data.settings.mainCurrency) throw new ToolError(`"${code}" cannot become the main currency.`);
      const next = convertMainCurrency(data, code, toNumber(args.rate, 'rate', 1e-6, 1e9));
      return { data: next, result: { main_currency: code, converted_transactions: next.transactions.length } };
    }),
};
