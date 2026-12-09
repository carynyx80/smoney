import type { Bank, Country, RequiredField } from '../types';

/** Mock market FX: units of local currency per 1 USD. */
export const MOCK_FX: Record<string, number> = {
  USD: 1, EUR: 0.92, GBP: 0.79, NGN: 1550, GHS: 15.2, KES: 129.5, ZAR: 18.3, MXN: 17.1, BRL: 5.05, INR: 83.2, PHP: 56.5, CAD: 1.36, AUD: 1.52,
};

export interface CountryInfo extends Country { banks: Bank[]; fields: RequiredField[]; etaMinutes: number }

const accountName: RequiredField = { key: 'accountName', label: 'Account holder name', placeholder: 'Full name as on the account', pattern: "^[\\p{L} .'-]{2,80}$" };
const iban = (prefix: string, len: number): RequiredField => ({ key: 'iban', label: 'IBAN', placeholder: `${prefix}00 0000 0000 0000 0000 00`, pattern: `^${prefix}\\d{2}[A-Z0-9]{${len - 4}}$` });
const euBanks = (names: string[], cc: string): Bank[] => names.map((n) => ({ id: `${cc.toLowerCase()}_${n.toLowerCase().replace(/[^a-z0-9]+/g, '_')}`, name: n, type: 'bank' as const }));
const banks = (cc: string, list: [string, Bank['type']?][]): Bank[] =>
  list.map(([n, t]) => ({ id: `${cc.toLowerCase()}_${n.toLowerCase().replace(/[^a-z0-9]+/g, '_')}`, name: n, type: t ?? 'bank' }));

/** Mock cash-out coverage. Real coverage comes from each provider's listCountries(). */
export const MOCK_COUNTRIES: CountryInfo[] = [
  {
    code: 'NG', name: 'Nigeria', currency: 'NGN', flag: '🇳🇬', etaMinutes: 5,
    banks: banks('NG', [['Access Bank'], ['GTBank'], ['Zenith Bank'], ['First Bank'], ['UBA'], ['Kuda'], ['OPay', 'mobile_money'], ['PalmPay', 'mobile_money'], ['Moniepoint', 'mobile_money']]),
    fields: [accountName, { key: 'accountNumber', label: 'Account number (NUBAN)', placeholder: '0123456789', pattern: '^\\d{10}$' }],
  },
  {
    code: 'GH', name: 'Ghana', currency: 'GHS', flag: '🇬🇭', etaMinutes: 10,
    banks: banks('GH', [['GCB Bank'], ['Ecobank Ghana'], ['Stanbic Bank'], ['Fidelity Bank'], ['MTN MoMo', 'mobile_money'], ['Telecel Cash', 'mobile_money'], ['AirtelTigo Money', 'mobile_money']]),
    fields: [accountName, { key: 'accountNumber', label: 'Account or mobile money number', placeholder: '0241234567', pattern: '^\\d{9,16}$' }],
  },
  {
    code: 'KE', name: 'Kenya', currency: 'KES', flag: '🇰🇪', etaMinutes: 5,
    banks: banks('KE', [['M-Pesa', 'mobile_money'], ['Airtel Money', 'mobile_money'], ['Equity Bank'], ['KCB Bank'], ['Co-operative Bank']]),
    fields: [accountName, { key: 'accountNumber', label: 'M-Pesa number or account number', placeholder: '0712345678', pattern: '^\\d{9,16}$' }],
  },
  {
    code: 'ZA', name: 'South Africa', currency: 'ZAR', flag: '🇿🇦', etaMinutes: 60,
    banks: banks('ZA', [['FNB'], ['Standard Bank'], ['Absa'], ['Capitec'], ['Nedbank'], ['TymeBank']]),
    fields: [accountName, { key: 'accountNumber', label: 'Account number', placeholder: '62000000000', pattern: '^\\d{7,13}$' }, { key: 'branchCode', label: 'Branch code', placeholder: '250655', pattern: '^\\d{6}$' }],
  },
  {
    code: 'US', name: 'United States', currency: 'USD', flag: '🇺🇸', etaMinutes: 1440,
    banks: banks('US', [['Chase'], ['Bank of America'], ['Wells Fargo'], ['Citi'], ['Capital One'], ['Other US bank (ACH)']]),
    fields: [accountName, { key: 'routingNumber', label: 'Routing number', placeholder: '021000021', pattern: '^\\d{9}$' }, { key: 'accountNumber', label: 'Account number', placeholder: '000123456789', pattern: '^\\d{4,17}$' }],
  },
  {
    code: 'GB', name: 'United Kingdom', currency: 'GBP', flag: '🇬🇧', etaMinutes: 30,
    banks: banks('GB', [['Barclays'], ['HSBC UK'], ['Lloyds'], ['NatWest'], ['Monzo'], ['Revolut'], ['Starling']]),
    fields: [accountName, { key: 'sortCode', label: 'Sort code', placeholder: '12-34-56', pattern: '^\\d{2}-?\\d{2}-?\\d{2}$' }, { key: 'accountNumber', label: 'Account number', placeholder: '12345678', pattern: '^\\d{8}$' }],
  },
  { code: 'DE', name: 'Germany', currency: 'EUR', flag: '🇩🇪', etaMinutes: 60, banks: euBanks(['Deutsche Bank', 'Commerzbank', 'Sparkasse', 'N26', 'ING Germany'], 'DE'), fields: [accountName, iban('DE', 22)] },
  { code: 'FR', name: 'France', currency: 'EUR', flag: '🇫🇷', etaMinutes: 60, banks: euBanks(['BNP Paribas', 'Société Générale', 'Crédit Agricole', 'La Banque Postale', 'Boursorama'], 'FR'), fields: [accountName, iban('FR', 27)] },
  { code: 'ES', name: 'Spain', currency: 'EUR', flag: '🇪🇸', etaMinutes: 60, banks: euBanks(['Santander', 'BBVA', 'CaixaBank', 'Sabadell', 'Bankinter'], 'ES'), fields: [accountName, iban('ES', 24)] },
  {
    code: 'MX', name: 'Mexico', currency: 'MXN', flag: '🇲🇽', etaMinutes: 15,
    banks: banks('MX', [['BBVA México'], ['Banorte'], ['Santander México'], ['Banamex'], ['Nu México']]),
    fields: [accountName, { key: 'clabe', label: 'CLABE', placeholder: '012180001234567897', pattern: '^\\d{18}$' }],
  },
  {
    code: 'BR', name: 'Brazil', currency: 'BRL', flag: '🇧🇷', etaMinutes: 5,
    banks: banks('BR', [['Nubank'], ['Itaú'], ['Bradesco'], ['Banco do Brasil'], ['Caixa'], ['Inter']]),
    fields: [accountName, { key: 'pixKey', label: 'PIX key (CPF, email, phone or random key)', placeholder: '123.456.789-09', pattern: '^.{5,77}$' }],
  },
  {
    code: 'IN', name: 'India', currency: 'INR', flag: '🇮🇳', etaMinutes: 30,
    banks: banks('IN', [['HDFC Bank'], ['ICICI Bank'], ['State Bank of India'], ['Axis Bank'], ['Kotak Mahindra']]),
    fields: [accountName, { key: 'accountNumber', label: 'Account number', placeholder: '50100123456789', pattern: '^\\d{9,18}$' }, { key: 'ifsc', label: 'IFSC code', placeholder: 'HDFC0001234', pattern: '^[A-Z]{4}0[A-Z0-9]{6}$' }],
  },
  {
    code: 'PH', name: 'Philippines', currency: 'PHP', flag: '🇵🇭', etaMinutes: 15,
    banks: banks('PH', [['BDO'], ['BPI'], ['Metrobank'], ['UnionBank'], ['GCash', 'mobile_money'], ['Maya', 'mobile_money']]),
    fields: [accountName, { key: 'accountNumber', label: 'Account or mobile number', placeholder: '09171234567', pattern: '^\\d{10,16}$' }],
  },
];

export function countryInfo(code: string): CountryInfo | undefined {
  return MOCK_COUNTRIES.find((c) => c.code === code.toUpperCase());
}
export function toCountry(c: CountryInfo): Country {
  return { code: c.code, name: c.name, currency: c.currency, flag: c.flag };
}
