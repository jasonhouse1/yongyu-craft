// 同一分頁重新整理可沿用送出識別。只保存隨機識別或成功標記，不寫入個資或詢價內容。
const lifetime = 30 * 60 * 1000;

export function readAttempt(scope: string): string | undefined {
  try {
    const record = JSON.parse(window.sessionStorage.getItem(scope) ?? "null");
    if (record?.expires > Date.now() && typeof record.value === "string") return record.value;
    window.sessionStorage.removeItem(scope);
  } catch { /* 禁用儲存時，仍可在本頁重試。 */ }
}

export function saveAttempt(scope: string, value?: string) {
  try {
    if (value) window.sessionStorage.setItem(scope, JSON.stringify({ value, expires: Date.now() + lifetime }));
    else window.sessionStorage.removeItem(scope);
  } catch { /* 以元件內的識別繼續送出。 */ }
}
