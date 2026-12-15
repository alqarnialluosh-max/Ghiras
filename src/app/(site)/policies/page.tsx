import type { Metadata } from "next";
import Link from "next/link";
import { DEPARTMENTS, publicPolicies } from "@/lib/center-policies";
import { keyLabel } from "@/lib/time";

export const dynamic = "force-dynamic";
export const metadata: Metadata = {
  title: "سياسات مركز غِراس",
  description: "سياسات مركز غِراس في الطائف المعلنة: التسجيل والقبول، والرسوم، والسلامة وحماية الطفل، والخصوصية، وحقوق أولياء الأمور وواجباتهم.",
};

export default async function PublicPolicies() {
  const { center, policies } = await publicPolicies();
  const parents = policies.filter((p) => p.category === "PAR");
  const general = policies.filter((p) => p.category === "PUB");
  const List = ({ items }: { items: typeof policies }) => (
    <ul className="divide-y divide-line">
      {items.map((p) => (
        <li key={p.id} className="py-4">
          <Link href={`/policies/${p.code}`} className="text-lg font-medium hover:text-lav-700">{p.title}</Link>
          <p className="text-sm text-muted">{DEPARTMENTS[p.department] ?? ""} · الإصدار {p.version} · سارية من {keyLabel(p.effective_on!)}</p>
        </li>
      ))}
    </ul>
  );
  return (
    <section className="wrap py-14 md:py-20">
      <h1 className="text-4xl">سياسات {center?.name ?? "مركز غِراس"}</h1>
      <p className="mt-3 max-w-2xl text-lg text-muted">نعلن سياساتنا لأولياء الأمور قبل التسجيل، ويُقرّ بها وليّ الأمر عند التسجيل. كل سياسة لها إصدار وتاريخ سريان، والإصدارات السابقة محفوظة.</p>
      {policies.length === 0 ? (
        <p className="panel mt-10 p-8 text-center text-muted">تُنشر سياسات المركز هنا قبل الافتتاح بإذن الله.</p>
      ) : (
        <div className="mt-10 grid gap-8 lg:grid-cols-2">
          {parents.length > 0 && <div className="panel p-6"><h2 className="mb-2 text-2xl">لأولياء الأمور</h2><List items={parents} /></div>}
          {general.length > 0 && <div className="panel p-6"><h2 className="mb-2 text-2xl">سياسات عامة</h2><List items={general} /></div>}
        </div>
      )}
      <p className="mt-8 text-sm text-muted">لأي استفسار عن سياساتنا: <Link href="/taif#register" className="underline">تواصلوا معنا</Link>.</p>
    </section>
  );
}
