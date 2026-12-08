/**
 * K13 訊息格式化（#63 S1；#64 R04 修正：限定迷你文法、完整消耗輸入、未支援句型 fail closed）。
 *
 * 支援的文法（不是完整 ICU，不宣稱 ICU 相容）：
 *   message := plural | simple
 *   simple  := ( text | "{" name "}" )*            text 不得含 "{" 或 "}"
 *   plural  := "{" name "," ws "plural" ws "," branches "}"   必須佔滿整個訊息
 *   branches:= ( ws selector ws "{" btext "}" )+ ws  selector ∈ =N|zero|one|two|few|many|other，不得重複，必含 other
 *   btext   := 不含 "{" "}" 的文字，"#" 代入數字
 *   name    := [A-Za-z_][A-Za-z0-9_]*
 * 其他任何大括號用法（巢狀、select、錯拼 plural、殘餘文字）一律拋錯。
 *
 * 輸出：
 *   formatText → 純文字，只給 React 文字節點／aria 屬性（React 會 escape）。
 *   formatHtml → 只限「HTML 文字節點」context（郵件內文等）；靜態文字與參數全 escape。
 *                不可用於 URL、<script>、<style>、屬性名或任意 HTML 片段。
 */

export type Params = Readonly<Record<string, string | number>>;

export class MessageFormatError extends Error {
  readonly code = "MESSAGE_FORMAT";
}

export function escapeHtml(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");
}

const NAME = /^[A-Za-z_][A-Za-z0-9_]*$/;
const SELECTOR = /^(=\d+|zero|one|two|few|many|other)$/;

export type Ast =
  | { readonly kind: "simple"; readonly parts: readonly ({ readonly text: string } | { readonly param: string })[] }
  | { readonly kind: "plural"; readonly param: string; readonly branches: Readonly<Record<string, string>> };

const cache = new Map<string, Ast>();

/** 回傳深凍結的 AST（含快取中的同一物件），呼叫端無法改動已解析的語意 */
export function parseMessage(template: string): Ast {
  if (typeof template !== "string") throw new MessageFormatError("模板須為字串");
  const hit = cache.get(template);
  if (hit) return hit;
  const ast = parseUncached(template);
  if (cache.size > 2000) cache.clear();
  cache.set(template, ast);
  return ast;
}

function parseUncached(t: string): Ast {
  const plural = t.match(/^\{\s*([^,{}\s]+)\s*,\s*plural\s*,([\s\S]*)\}$/);
  if (plural) {
    const name = plural[1];
    if (!NAME.test(name)) throw new MessageFormatError(`參數名稱無效：${name}`);
    const body = plural[2];
    const branches: Record<string, string> = {};
    let i = 0;
    const ws = () => { while (i < body.length && /\s/.test(body[i])) i++; };
    ws();
    if (i >= body.length) throw new MessageFormatError("複數缺分支");
    while (i < body.length) {
      const selStart = i;
      while (i < body.length && !/[\s{}]/.test(body[i])) i++;
      const sel = body.slice(selStart, i);
      if (!SELECTOR.test(sel)) throw new MessageFormatError(`未支援的複數選擇器：${sel || "(空)"}`);
      if (Object.hasOwn(branches, sel)) throw new MessageFormatError(`複數選擇器重複：${sel}`);
      ws();
      if (body[i] !== "{") throw new MessageFormatError(`複數分支缺 "{"：${sel}`);
      const close = body.indexOf("}", i + 1);
      if (close < 0) throw new MessageFormatError(`複數分支未閉合：${sel}`);
      const text = body.slice(i + 1, close);
      if (text.includes("{")) throw new MessageFormatError(`複數分支內不支援巢狀：${sel}`);
      branches[sel] = text;
      i = close + 1;
      ws();
    }
    if (!Object.hasOwn(branches, "other")) throw new MessageFormatError("複數分支須含 other");
    return Object.freeze({ kind: "plural" as const, param: name, branches: Object.freeze(branches) });
  }
  const parts: ({ text: string } | { param: string })[] = [];
  let i = 0;
  while (i < t.length) {
    const open = t.indexOf("{", i);
    const strayClose = t.indexOf("}", i);
    if (strayClose >= 0 && (open < 0 || strayClose < open)) throw new MessageFormatError(`多餘的 "}"（位置 ${strayClose}）`);
    if (open < 0) { parts.push({ text: t.slice(i) }); break; }
    if (open > i) parts.push({ text: t.slice(i, open) });
    const close = t.indexOf("}", open + 1);
    if (close < 0) throw new MessageFormatError(`"{" 未閉合（位置 ${open}）`);
    const name = t.slice(open + 1, close);
    if (!NAME.test(name)) throw new MessageFormatError(`未支援的佔位符：{${name}}`);
    parts.push({ param: name });
    i = close + 1;
  }
  return Object.freeze({ kind: "simple" as const, parts: Object.freeze(parts.map((p) => Object.freeze(p))) });
}

/** 模板宣告的參數：name → "plural"（須非負整數）| "value"（字串或數字） */
export function paramsOf(template: string): ReadonlyMap<string, "plural" | "value"> {
  const ast = parseMessage(template);
  const m = new Map<string, "plural" | "value">();
  if (ast.kind === "plural") m.set(ast.param, "plural");
  else for (const p of ast.parts) if ("param" in p) m.set(p.param, "value");
  return m;
}

/** 譯文與來源的參數集合與型別必須一致（缺參數、多參數、型別不同都拒） */
export function sameParams(source: string, translated: string): boolean {
  const a = paramsOf(source), b = paramsOf(translated);
  if (a.size !== b.size) return false;
  for (const [k, v] of a) if (b.get(k) !== v) return false;
  return true;
}

function checkParam(params: Params, name: string): string | number {
  if (!Object.hasOwn(params, name)) throw new MessageFormatError(`缺必填參數：${name}`);
  const v = params[name];
  if (typeof v !== "string" && typeof v !== "number") throw new MessageFormatError(`參數型別須為字串或數字：${name}`);
  if (typeof v === "number" && !Number.isFinite(v)) throw new MessageFormatError(`參數須為有限數字：${name}`);
  return v;
}

type Piece = { text: string } | { value: string };

function render(template: string, params: Params, locale: string): Piece[] {
  const ast = parseMessage(template);
  if (ast.kind === "plural") {
    const count = checkParam(params, ast.param);
    if (typeof count !== "number" || !Number.isSafeInteger(count) || count < 0) throw new MessageFormatError(`複數參數須為非負整數：${ast.param}`);
    const cat = new Intl.PluralRules(locale).select(count);
    const chosen = ast.branches[`=${count}`] ?? ast.branches[cat] ?? ast.branches.other;
    return chosen.split("#").flatMap((txt, i) => (i === 0 ? [{ text: txt }] : [{ value: String(count) }, { text: txt }]));
  }
  return ast.parts.map((p) => ("text" in p ? { text: p.text } : { value: String(checkParam(params, p.param)) }));
}

/** 純文字輸出（React 文字節點／aria） */
export function formatText(template: string, params: Params = {}, locale = "zh-TW"): string {
  return render(template, params, locale).map((p) => ("text" in p ? p.text : p.value)).join("");
}

/** 只限 HTML 文字節點 context：模板靜態文字與參數一律 escape */
export function formatHtml(template: string, params: Params = {}, locale = "zh-TW"): string {
  return render(template, params, locale).map((p) => escapeHtml("text" in p ? p.text : p.value)).join("");
}
