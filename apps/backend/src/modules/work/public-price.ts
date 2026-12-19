/// <reference lib="es2022.intl" />
import type { Prisma } from "../../../generated/prisma/client";

// 與前端 workOffer 相同，資料庫欄位為 Decimal(12, 2)。
const currencies = new Set(typeof Intl.supportedValuesOf === "function"
  ? Intl.supportedValuesOf("currency") : ["TWD", "USD"]);

type Amount = Prisma.Decimal | number | null;
type Pricing = {
  isAvailable: boolean;
  currency: string;
  priceType: string;
  price: Amount;
  priceMin: Amount;
  priceMax: Amount;
};

function amount(value: Amount) {
  if (value == null) return;
  if (typeof value !== "number" && (typeof value.decimalPlaces !== "function" || value.decimalPlaces() > 2)) return;
  const n = Number(value);
  if (n > 0 && n < 1e10 && Number(n.toFixed(2)) === n) return n;
}

// 只建立可對外提供的欄位，不能把歷史價格或不完整區間交給瀏覽器。
export function publicPrice(work: Pricing): { price?: number; priceMin?: number; priceMax?: number } {
  if (work.isAvailable !== true || typeof work.currency !== "string"
    || !currencies.has(work.currency.trim().toUpperCase())) return {};
  if (work.priceType === "fixed") {
    const price = amount(work.price);
    if (price !== undefined) return { price };
  }
  if (work.priceType === "range") {
    const priceMin = amount(work.priceMin);
    const priceMax = amount(work.priceMax);
    if (priceMin !== undefined && priceMax !== undefined && priceMax >= priceMin) return { priceMin, priceMax };
  }
  return {};
}
