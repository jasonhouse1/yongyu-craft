/**
 * K13 數值格式（#63 S1；#64 R04 修正）：語系只影響呈現，不改原始值／幣別。
 * - 金額只收 Decimal 字串（不轉 Number，避免大額失準），交給執行環境 Intl/ICU。
 * - 預設「不捨入」：顯示的小數位數＝原始值的小數位數（92.50 → 92.50；0.01 → 0.01）。
 * - 需要捨入展示時必須明確傳 { round: { fractionDigits, mode } }，且結果標記 rounded=true，原始值照舊保留。
 * - 幣別須為執行環境 Intl 支援的 ISO 4217 代碼（不只看三個大寫字母）。
 */

export interface MoneyDisplay {
  readonly display: string;
  readonly rawValue: string;
  readonly currency: string;
  readonly rounded: boolean;
}

export interface MoneyOptions {
  readonly round?: { readonly fractionDigits: number; readonly mode: "halfExpand" | "trunc" };
}

const DECIMAL = /^-?(0|[1-9]\d*)(\.\d{1,6})?$/;
let currencies: ReadonlySet<string> | null = null;

export function isSupportedCurrency(code: string): boolean {
  if (!/^[A-Z]{3}$/.test(code)) return false;
  currencies ??= new Set(Intl.supportedValuesOf("currency"));
  return currencies.has(code);
}

export function formatMoney(amount: string, currency: string, locale: string, opts: MoneyOptions = {}): MoneyDisplay {
  if (typeof amount !== "string" || !DECIMAL.test(amount)) throw new Error(`金額須為 Decimal 字串（最多 6 位小數）：${String(amount)}`);
  if (!isSupportedCurrency(currency)) throw new Error(`幣別須為支援的 ISO 4217 代碼：${currency}`);
  const rawDigits = amount.includes(".") ? amount.split(".")[1].length : 0;
  const round = opts.round;
  if (round && (!Number.isInteger(round.fractionDigits) || round.fractionDigits < 0 || round.fractionDigits > 6)) throw new Error("fractionDigits 須為 0–6 整數");
  const digits = round ? round.fractionDigits : rawDigits;
  const nf = new Intl.NumberFormat(locale, {
    style: "currency", currency, currencyDisplay: "code",
    minimumFractionDigits: digits, maximumFractionDigits: digits,
    ...(round ? { roundingMode: round.mode } : {}),
  } as Intl.NumberFormatOptions);
  // Intl.NumberFormat.format 接受 Decimal 字串（ES2023 Intl.NumberFormat v3），不經 Number 轉換
  return Object.freeze({ display: nf.format(amount as unknown as number), rawValue: amount, currency, rounded: !!round && digits < rawDigits });
}
