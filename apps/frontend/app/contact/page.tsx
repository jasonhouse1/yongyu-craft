import Link from "next/link";
import InnerNav from "@/components/ui/InnerNav";
import messages from "@/messages/zh.json";
import "./contact.css";

const contact = messages.contact;

export const metadata = {
  title: contact.title,
  description: contact.subtitle,
};

export default function ContactPage() {
  return (
    <main className="contact-page">
      <InnerNav />
      <div className="contact-content">
        <header>
          <p className="section-label">CONTACT</p>
          <h1>{contact.title}</h1>
          <p>{contact.subtitle}</p>
          <Link href="/inquiry" className="btn-cta-outline">{contact.inquiryBtn}</Link>
        </header>
        <aside>
          <h2>{contact.workTitle}</h2>
          <p>{contact.workHint}</p>
          <Link href="/works" className="nav-link-hero">{messages.works.pageTitle} →</Link>
        </aside>
      </div>
    </main>
  );
}
