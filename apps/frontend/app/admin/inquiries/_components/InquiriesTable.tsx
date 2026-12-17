"use client";

import { useEffect, useRef, useState } from "react";
import { listInquiries, readInquiry } from "../actions";
import { labels, limit, localDate, statuses, typeLabel, type Detail, type Failure, type Page, type Status } from "../model";
import InquiryDetail from "./InquiryDetail";

type View = { page: number; status: Status | ""; review?: boolean; id?: string };
type State = { list: Page } | { item: Detail } | { error: Failure };
const messages = {
  denied: "權限不足或登入已失效，請重新登入後再查看詢價。",
  missing: "找不到這筆詢價，請返回列表重新確認。",
  limited: "操作過於頻繁，請稍後再讀取。",
  error: "讀取失敗，無法確認詢價資料。請稍後重試。",
  changed: "詢價已更新，請重新讀取。",
};

export default function InquiriesTable() {
  const [view, setView] = useState<View>({ page: 1, status: "" });
  const [state, setState] = useState<State>();
  const [saved, setSaved] = useState(false);
  const content = useRef<HTMLDivElement>(null);
  const { page, status, id, review = false } = view;
  function go(next: View, success = false) {
    setSaved(success);
    setState(undefined);
    setView({ ...next });
    content.current?.focus();
    window.scrollTo(0, 0);
  }

  useEffect(() => {
    let active = true;
    async function load() {
      if (view.id) {
        const result = await readInquiry(view.id);
        if (active) setState("data" in result ? { item: result.data } : result);
        return;
      }
      const result = await listInquiries(view.page, view.status, !!view.review);
      if (!active) return;
      if ("error" in result) return setState(result);
      const last = Math.max(1, Math.ceil(result.data.total / limit));
      if (view.page > last) return setView({ ...view, page: last });
      setState({ list: result.data });
    }
    load().catch(() => { if (active) setState({ error: "error" }); });
    return () => { active = false; };
  }, [view]);

  const list = state && "list" in state ? state.list : undefined;
  const pages = list && Math.ceil(list.total / limit);
  return (
    <div className="iq" ref={content} tabIndex={-1}>
      {!id && <header>
        <div>
          <h1>詢價管理</h1>
          {list && <p role="status">{status ? labels[status] + " · " : ""}共 {list.total} 筆
            {list.total > 0 && `　顯示第 ${(page - 1) * limit + 1}–${(page - 1) * limit + list.items.length} 筆`}</p>}
        </div>
        <div className="iq-actions">
          <select aria-label="依處理狀態篩選" value={status} onChange={e => go({ page: 1, review, status: e.target.value as View["status"] })}>
            <option value="">全部狀態</option>
            {statuses.map(s => <option key={s} value={s}>{labels[s]}</option>)}
          </select>
          <button aria-pressed={review} onClick={() => go({ page: 1, status, review: !review })}>
            {review ? "✓ 只看通知待核對" : "只看通知待核對"}
          </button>
          <button onClick={() => go(view)} disabled={!state}>重新整理</button>
        </div>
      </header>}
      {saved && <p role="status">已儲存處理紀錄，未寄出回覆。</p>}
      {!state && <section role="status">{id ? "正在載入詢價詳情…" : "正在載入詢價清單…"}</section>}
      {state && "error" in state && <section role="alert">
        <p>{messages[state.error === "missing" && !id ? "error" : state.error]}</p>
        {state.error === "denied" ? <a href="/admin/login">重新登入</a> : <>
          {id && <button onClick={() => go({ page, status, review })}>返回列表</button>}
          <button onClick={() => go(view)}>重試</button>
        </>}
      </section>}
      {state && "item" in state && <InquiryDetail item={state.item} onBack={success => go({ page, status, review }, success)}
        onDenied={() => setState({ error: "denied" })} reload={() => go(view)} />}
      {list && (list.total === 0 ? <section>
        <h2>{review ? "沒有待核對的通知" : status ? "沒有符合此狀態的詢價" : "尚無詢價"}</h2>
        <p>{review ? "可切換至全部詢價查看其他收件紀錄。" : status ? "可切換至其他狀態或查看全部詢價。" : "收到新詢價後，會依收件時間由新到舊顯示在這裡。"}</p>
        {(review || status) && <button onClick={() => go({ page: 1, status: "" })}>查看全部</button>}
      </section> : <>
        <table>
          <thead><tr><th>客戶</th><th>類型</th><th>收件時間（台灣）</th><th>狀態</th><th>操作</th></tr></thead>
          <tbody>{list.items.map(row => (
            <tr key={row.id}>
              <th scope="row">{row.name}</th><td>{typeLabel(row)}</td>
              <td><time dateTime={row.createdAt}>{localDate(row.createdAt)}</time></td>
              <td><span data-status={row.status}>{labels[row.status]}</span>
                {row.notifications.review && <small className="iq-review">通知待核對</small>}
              </td>
              <td><button aria-label={`查看 ${row.name} 的詳情`} onClick={() => go({ ...view, id: row.id })}>詳情 →</button></td>
            </tr>
          ))}</tbody>
        </table>
        <nav aria-label="詢價分頁">
          <button disabled={page <= 1} onClick={() => go({ page: page - 1, status, review })}>上一頁</button>
          <span>第 {page} / {pages} 頁</span>
          <button disabled={page === pages} onClick={() => go({ page: page + 1, status, review })}>下一頁</button>
        </nav>
      </>)}
    </div>
  );
}
