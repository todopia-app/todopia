/** Every currency, and where people pay with it. Their names are in the planner's texts. */
export const CURRENCIES = {
  USD: ['US'],
  EUR: ['AD', 'AT', 'BE', 'BG', 'CY', 'DE', 'EE', 'ES', 'FI', 'FR', 'GR', 'HR', 'IE', 'IT', 'LT', 'LU', 'LV', 'MC', 'ME', 'MT', 'NL', 'PT', 'SI', 'SK', 'SM', 'VA', 'XK'],
  GBP: ['GB'],
  AED: ['AE'],
  AMD: ['AM'],
  ARS: ['AR'],
  AUD: ['AU'],
  AZN: ['AZ'],
  BAM: ['BA'],
  BRL: ['BR'],
  BYN: ['BY'],
  CAD: ['CA'],
  CHF: ['CH', 'LI'],
  CLP: ['CL'],
  COP: ['CO'],
  CZK: ['CZ'],
  DKK: ['DK'],
  GEL: ['GE'],
  HUF: ['HU'],
  ILS: ['IL'],
  INR: ['IN'],
  ISK: ['IS'],
  JPY: ['JP'],
  KGS: ['KG'],
  KRW: ['KR'],
  KZT: ['KZ'],
  MDL: ['MD'],
  MXN: ['MX'],
  NOK: ['NO'],
  NZD: ['NZ'],
  PEN: ['PE'],
  PLN: ['PL'],
  RON: ['RO'],
  RSD: ['RS'],
  RUB: ['RU'],
  SEK: ['SE'],
  SGD: ['SG'],
  TRY: ['TR'],
  UAH: ['UA'],
  UZS: ['UZ'],
  ZAR: ['ZA']
} satisfies Record<string, string[]>;
export type CurrencyId = keyof typeof CURRENCIES;
export const CURRENCY_IDS = Object.keys(CURRENCIES) as CurrencyId[];

/**
 * What a person most likely pays with, from the region of their language. A language alone means the country with most
 * of its speakers, `de` Germany; what is not in the list means dollars.
 */
export function currencyFor(locale: string): CurrencyId {
  let region: string | undefined;
  try {
    region = new Intl.Locale(locale).maximize().region;
  } catch {
    return 'USD';
  }
  return CURRENCY_IDS.find((id) => (CURRENCIES[id] as string[]).includes(region ?? '')) ?? 'USD';
}
