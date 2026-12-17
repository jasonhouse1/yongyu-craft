import Link from "next/link";
import InnerNav from "@/components/ui/InnerNav";
import { getWork } from "@/lib/api";
import { workOffer } from "@/lib/workOffer";
import InquiryForm from "./_components/InquiryForm";
import "./inquiry.css";

export const metadata = { title: "作品與客製詢價" };

export default async function InquiryPage({
  searchParams,
}: {
  searchParams: Promise<{ workId?: string | string[]; work?: string | string[] }>;
}) {
  const { workId, work: legacyTitle } = await searchParams;
  // 舊連結可能帶作品名。只採用後端查到的名稱與識別碼，避免誤送給另一件作品。
  const record = typeof workId === "string" && workId.trim()
    ? await getWork(workId).catch(() => null)
    : null;
  const work = record?.id && record.titleZh ? record : null;

  return (
    <main className="inquiry-page">
      <InnerNav />
      <header>
        <p className="section-label">INQUIRY</p>
        <h1>作品與客製詢價</h1>
        <p>留下您的問題與電子郵件，方便我們回覆。送出詢價不會成立訂單。</p>
      </header>
      <InquiryForm
        key={JSON.stringify([work?.id, workId])}
        workId={work?.id}
        requestedWorkId={typeof workId === "string" && workId.trim() ? workId : undefined}
        workTitle={work?.titleZh}
        workContext={work ? (
          <Link className="inquiry-work" href={`/works/${encodeURIComponent(work.categoryId)}/${encodeURIComponent(work.id)}`}>
            正在詢問「{work.titleZh}」 · 查看作品
          </Link>
        ) : (workId || legacyTitle) ? (
          <p className="inquiry-work">
            暫時無法確認作品。請在需求說明中寫下作品名稱，或<Link href="/works">回型錄重新選擇</Link>。
          </p>
        ) : null}
        initialType={work ? workOffer(work).inquiryType : "artwork"}
      />
    </main>
  );
}
