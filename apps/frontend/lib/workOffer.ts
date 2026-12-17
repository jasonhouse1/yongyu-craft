import type { WorkSnapshot } from "./api";
import messages from "../messages/zh.json";

type Offer = Partial<Pick<WorkSnapshot,
  "isAvailable" | "isCustomizable" | "priceType" | "price" | "priceMin" | "priceMax" | "currency"
>>;

const amount = new Intl.NumberFormat("zh-TW", { maximumFractionDigits: 2 });
const currencies = new Set(typeof Intl.supportedValuesOf === "function"
  ? Intl.supportedValuesOf("currency") : ["TWD", "USD"]);

function validPrice(value?: number): value is number {
  // 對齊 Work 的 Decimal(12, 2)，避免把異常資料四捨五入成 0 或錯誤報價。
  return typeof value === "number" && value > 0 && value < 1e10 && Number(value.toFixed(2)) === value;
}

function priceLabel(work: Offer) {
  if (work.isAvailable === false) return "暫不販售";
  if (work.isAvailable !== true) return "供應狀態待確認";
  const currency = typeof work.currency === "string" ? work.currency.trim().toUpperCase() : "";
  if (!currencies.has(currency)) return messages.works.inquiryLabel;
  const prefix = currency === "TWD" ? messages.works.pricePrefix : currency;
  if (work.priceType === "fixed" && validPrice(work.price)) {
    return `${prefix} ${amount.format(work.price)}`;
  }
  if (work.priceType === "range" && validPrice(work.priceMin) && validPrice(work.priceMax)
    && work.priceMax >= work.priceMin) {
    return `${prefix} ${amount.format(work.priceMin)} – ${amount.format(work.priceMax)}`;
  }
  return messages.works.inquiryLabel;
}

export function workOffer(work: Offer) {
  const customizable = work.isCustomizable === true;
  const customOnly = work.isAvailable === false && customizable;
  return {
    summary: [priceLabel(work), customizable && messages.works.customizable].filter(Boolean).join(" · "),
    action: work.isAvailable === true ? messages.works.inquiryBtn : customOnly ? "洽詢客製" : "詢問作品細節",
    inquiryType: customOnly ? "custom" : "artwork",
  } as const;
}
