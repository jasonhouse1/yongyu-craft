import type { WorkSnapshot } from "./api";
import messages from "../messages/zh.json";

type Offer = Pick<WorkSnapshot,
  "isAvailable" | "isCustomizable" | "priceType" | "price" | "priceMin" | "priceMax" | "currency"
>;

const amount = new Intl.NumberFormat("zh-TW", { maximumFractionDigits: 2 });

function validPrice(value?: number): value is number {
  return typeof value === "number" && Number.isFinite(value) && value > 0;
}

function priceLabel(work: Offer) {
  if (!work.isAvailable) return "暫不販售";
  const currency = work.currency?.trim().toUpperCase();
  if (!/^[A-Z]{3}$/.test(currency)) return messages.works.inquiryLabel;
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
  const customOnly = !work.isAvailable && work.isCustomizable;
  return {
    summary: [priceLabel(work), work.isCustomizable && messages.works.customizable].filter(Boolean).join(" · "),
    action: work.isAvailable ? messages.works.inquiryBtn : customOnly ? "洽詢客製" : "詢問作品細節",
    inquiryType: customOnly ? "custom" : "artwork",
  } as const;
}
