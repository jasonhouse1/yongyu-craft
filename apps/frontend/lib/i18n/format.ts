/**
 * K13 數值格式（#63 S1；K13 §5 F04）：語系只影響呈現，不改原始值／幣別。
 * 金額一律收 Decimal 字串（不轉 Number，避免大額失準），交由執行環境 Intl/ICU 格式化。
 */

export interface MoneyDisplay {
  readonly display: string;
  readonly rawValue: string;
  readonly currency: string;
}

const DECIMAL = /^-?\d+(\.\d{1,4})?$/;

export function formatMoney(amount: string, currency: string, locale: string, fractionDigits = 0): MoneyDisplay {
  if (typeof amount !== "string" || !DECIMAL.test(amount)) throw new Error(`金額須為 Decimal 字串：${String(amount)}`);
  if (!/^[A-Z]{3}$/.test(currency)) throw new Error(`幣別須為 ISO 4217 三碼：${currency}`);
  const nf = new Intl.NumberFormat(locale, {
    style: "currency", currency, currencyDisplay: "code",
    minimumFractionDigits: fractionDigits, maximumFractionDigits: fractionDigits,
  });
  // Intl.NumberFormat.format 接受 Decimal 字串（ES2023 Intl.NumberFormat v3），不經 Number 轉換
  return Object.freeze({ display: nf.format(amount as unknown as number), rawValue: amount, currency });
}
