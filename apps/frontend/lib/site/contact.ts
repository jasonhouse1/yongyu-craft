/**
 * 聯絡管道：穩定的非翻譯資料（#63／#64 About/Contact 掛載）。
 * 這些是業務事實（帳號、號碼），不屬於語言包——不隨語系改變、不經翻譯審核。
 * 原值來自 messages/zh.json revision 1 的 contact.emailValue／lineValue／whatsappValue（逐字搬移，未改值）；
 * 連結的產生方式與原 app/contact/page.tsx 完全相同（tests/i18n/contact-data.test.ts 守住）。
 */
export const CONTACT_EMAIL = "yongyucraft@gmail.com";
export const CONTACT_LINE = "@yongyucraft";
export const CONTACT_WHATSAPP = "+886 912 345 678";

export const CONTACT_LINKS = Object.freeze({
  email: `mailto:${CONTACT_EMAIL}`,
  line: null,
  whatsapp: `https://wa.me/${CONTACT_WHATSAPP.replace(/\D/g, "")}`,
});
