// 同一分頁重新整理可沿用送出識別。只保存重試識別、送出模式、必要的作品編號與有效期限，不寫入表單內容。
const lifetime = 30 * 60 * 1000;

export function readAttempt(scope: string): { value: string; detached: boolean; workId?: string | null } | undefined {
  try {
    const record = JSON.parse(window.sessionStorage.getItem(scope) ?? "null");
    if (record?.expires > Date.now() && typeof record.value === "string") {
      return {
        value: record.value,
        detached: record.detached === true,
        // 舊版缺欄位時，只有明確改送一般詢價或原本就沒有作品參數才能還原。
        workId: record.detached === true || scope === "yyc-inquiry:general" || record.workId === null
          ? null : typeof record.workId === "string" && record.workId.trim() ? record.workId : undefined,
      };
    }
    window.sessionStorage.removeItem(scope);
  } catch { /* 禁用儲存時，仍可在本頁重試。 */ }
}

export function saveAttempt(scope: string, value?: string, detached = false, workId: string | null = null) {
  try {
    if (value) window.sessionStorage.setItem(scope, JSON.stringify({ value, detached, workId, expires: Date.now() + lifetime }));
    else window.sessionStorage.removeItem(scope);
    return true;
  } catch { return false; }
}
