/**
 * K13 訊息格式化（#63 S1；K13 §5、F03 輸出安全契約）。
 * - 具名參數 {name}；參數只收 string/number，缺參數直接拋錯（不默默留空）。
 * - 複數 {count, plural, =0 {...} one {...} other {...}}：類別由 Intl.PluralRules(locale) 決定（完整 CLDR 類別：zero/one/two/few/many/other），# 代入 count。
 * - 輸出是「純文字」：給 React 文字節點／aria 屬性使用（React 會 escape）。
 *   非 React 的 HTML sink（郵件、dangerouslySetInnerHTML 等）一律用 formatHtml（模板靜態文字與參數全部 escape）。
 *   不支援富文案／任意 HTML（另立契約）。
 */

export type Params = Readonly<Record<string, string | number>>;

export class MessageFormatError extends Error {
  readonly code = "MESSAGE_FORMAT";
}

export function escapeHtml(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");
}

const PLURAL = /^\{(\w+),\s*plural,\s*([\s\S]+)\}$/;
const CATEGORY = /(=\d+|zero|one|two|few|many|other)\s*\{([^{}]*)\}/g;

function checkParam(params: Params, name: string): string | number {
  if (!Object.hasOwn(params, name)) throw new MessageFormatError(`缺必填參數：${name}`);
  const v = params[name];
  if (typeof v !== "string" && typeof v !== "number") throw new MessageFormatError(`參數型別須為字串或數字：${name}`);
  if (typeof v === "number" && !Number.isFinite(v)) throw new MessageFormatError(`參數須為有限數字：${name}`);
  return v;
}

type Piece = { text: string } | { param: string };

function parse(template: string, params: Params, locale: string): Piece[] {
  if (typeof template !== "string") throw new MessageFormatError("模板須為字串");
  const plural = template.match(PLURAL);
  if (plural) {
    const name = plural[1];
    const count = checkParam(params, name);
    if (typeof count !== "number" || !Number.isInteger(count) || count < 0) throw new MessageFormatError(`複數參數須為非負整數：${name}`);
    const branches: Record<string, string> = {};
    for (const m of plural[2].matchAll(CATEGORY)) branches[m[1]] = m[2];
    if (!Object.hasOwn(branches, "other")) throw new MessageFormatError("複數分支須含 other");
    const cat = new Intl.PluralRules(locale).select(count);
    const chosen = branches[`=${count}`] ?? branches[cat] ?? branches.other;
    // 分支內的 # → count；分支內不再巢狀參數（簡化，需要時另立契約）
    return chosen.split("#").flatMap((t, i) => (i === 0 ? [{ text: t }] : [{ param: name }, { text: t }]));
  }
  return template.split(/(\{\w+\})/).filter((p) => p !== "").map((p) => {
    const ph = p.match(/^\{(\w+)\}$/);
    if (!ph) return { text: p };
    checkParam(params, ph[1]);
    return { param: ph[1] };
  });
}

/** 純文字輸出（React 文字節點／aria） */
export function formatText(template: string, params: Params = {}, locale = "zh-TW"): string {
  return parse(template, params, locale).map((p) => ("text" in p ? p.text : String(params[p.param]))).join("");
}

/** HTML sink 輸出：模板靜態文字與參數一律 escape */
export function formatHtml(template: string, params: Params = {}, locale = "zh-TW"): string {
  return parse(template, params, locale).map((p) => escapeHtml("text" in p ? p.text : String(params[p.param]))).join("");
}
