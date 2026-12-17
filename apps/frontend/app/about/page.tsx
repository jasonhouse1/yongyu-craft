import Link from "next/link";
import InnerNav from "@/components/ui/InnerNav";
import messages from "@/messages/zh.json";
import "./about.css";

const { about } = messages;

export const metadata = { title: about.title, description: about.subtitle };

export default function AboutPage() {
  return (
    <main className="about-page">
      <InnerNav />
      <header>
        <h1>{about.title}</h1>
        <p>{about.subtitle}</p>
      </header>
      <section aria-labelledby="about-craft">
        <h2 id="about-craft">{about.craftsmanship}</h2>
        <p>{about.craftBody}</p>
        <Link href="/works" className="btn-cta-outline">探索作品</Link>
      </section>
      <section aria-labelledby="about-inquiry">
        <h2 id="about-inquiry">作品與客製洽詢</h2>
        <p>對某件作品的材質、寶石或尺寸有疑問，或想討論客製構想，歡迎透過詢價單告訴我們。</p>
        <Link href="/inquiry" className="btn-cta-outline">填寫詢價單</Link>
      </section>
    </main>
  );
}
