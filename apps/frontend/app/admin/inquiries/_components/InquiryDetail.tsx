"use client";

import { useRef, useState } from "react";
import { markInquiry } from "../actions";
import { mailLabels, labels, localDate, statuses, typeLabel, type Detail, type Failure, type Status } from "../model";

type Props = {
  item: Detail;
  onBack: (saved?: boolean) => void;
  onDenied: () => void;
  reload: () => void;
};

export default function InquiryDetail({ item, onBack, onDenied, reload }: Props) {
  const [status, setStatus] = useState(item.status);
  const [note, setNote] = useState(item.adminNote ?? "");
  const [failure, setFailure] = useState<Failure>();
  const [saving, setSaving] = useState(false);
  const lock = useRef(false);
  const noteChanged = note !== (item.adminNote ?? "");
  const { work } = item;
  const fields = [
    ["電子郵件", item.email], ["電話", item.phone], ["LINE", item.lineId], ["WhatsApp", item.whatsapp],
    ["聯絡偏好", item.contactPreference], ["國家或地區", item.country],
    ["預算", item.budgetRange], ["用途", item.purpose], ["寄送需求", item.needsShipping ? "需要寄送" : "未勾選"],
  ];

  async function save() {
    if (lock.current) return;
    lock.current = true;
    setSaving(true);
    setFailure(undefined);
    try {
      const result = await markInquiry(item.id, status, item.updatedAt, noteChanged ? note : undefined);
      if ("data" in result) return onBack(true);
      if (result.error === "denied") return onDenied();
      setFailure(result.error);
    } catch {
      setFailure("error");
    } finally {
      lock.current = false;
      setSaving(false);
    }
  }

  return (
    <>
      <button disabled={saving} onClick={() => onBack()}>← 返回列表</button>
      <header>
        <div><h1>{item.name}</h1><p>{typeLabel(item)} · {localDate(item.createdAt)}（台灣）</p></div>
        <strong>{labels[item.status]}</strong>
      </header>
      <div className="iq-columns">
        <div>
          <section>
            <h2>客戶需求</h2>
            <p className="iq-message">{item.message}</p>
            {!!item.products?.length && (
              <>
                <h3>來客填寫的品項</h3>
                <ol>
                  {item.products.map(({ id, name }, index) => (
                    <li key={index}>{name}{id && <>（{id}）</>}</li>
                  ))}
                </ol>
              </>
            )}
            <dl>
              <dt>關聯作品</dt>
              <dd>{work ? <a href={`/works/${encodeURIComponent(work.categoryId)}/${encodeURIComponent(work.id)}`}
                target="_blank" rel="noreferrer">{work.titleZh} ↗</a>
                : item.workId ? "目前無公開作品頁" : "未指定作品"}
                {item.workId && <small>作品編號　{item.workId}</small>}</dd>
              {fields.slice(6).map(([key, value]) => <div key={key}><dt>{key}</dt><dd>{value || "未提供"}</dd></div>)}
              <dt>詢價編號</dt><dd>{item.id}</dd>
            </dl>
          </section>
          <section>
            <h2>聯絡資料</h2>
            <dl>{fields.slice(0, 6).map(([key, value]) => <div key={key}><dt>{key}</dt><dd>{value || "未提供"}</dd></div>)}</dl>
          </section>
        </div>
        <div>
          <section>
            <h2>收件通知</h2>
            <dl>
              <dt>工作室</dt><dd>{mailLabels[item.notifications.studio]}</dd>
              <dt>客戶確認</dt><dd>{mailLabels[item.notifications.customer]}</dd>
            </dl>
            {item.notifications.review && <p className="iq-review">請逐封核對寄件紀錄，保留原詢價，勿直接補寄。</p>}
            <small>服務商接受寄件後仍可能退信。確認信不代表工作室已回覆。</small>
          </section>
          <section>
            <h2>處理紀錄</h2>
            <p>請先透過工作室核准的管道回覆客戶，再標記進度。這裡只儲存紀錄，不會寄信。</p>
            <label>處理狀態
              <select aria-label="處理狀態" disabled={saving} value={status} onChange={e => setStatus(e.target.value as Status)}>
                {statuses.map(s => <option key={s} value={s}>{labels[s]}</option>)}
              </select>
            </label>
            <label>內部備註（僅後台可見）
              <textarea rows={4} maxLength={4000} value={note} disabled={saving} onChange={e => setNote(e.target.value)} />
            </label>
            {failure && <p role="alert">{failure === "changed" ? "其他人已更新這筆詢價。請保留草稿後重新載入。"
              : failure === "limited" ? "操作過於頻繁，請稍後再試。" : "無法確認是否已儲存。請先重新載入核對。"}</p>}
            {failure && <button onClick={reload}>重新載入詳情</button>}
            <button className="iq-primary" onClick={save}
              disabled={saving || !!failure || (!noteChanged && status === item.status)}>
              {saving ? "儲存中…" : status === "contacted" && status !== item.status ? "標記已聯繫" : "儲存紀錄"}
            </button>
          </section>
        </div>
      </div>
    </>
  );
}
