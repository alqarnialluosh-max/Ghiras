import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { PolicyBody } from "@/components/PolicyBody";
import { publicPolicy } from "@/lib/center-policies";
import { keyLabel } from "@/lib/time";

export const dynamic = "force-dynamic";

export async function generateMetadata({ params }: { params: Promise<{ code: string }> }): Promise<Metadata> {
  const p = await publicPolicy((await params).code);
  return { title: p ? `${p.title} — مركز غِراس` : "سياسة غير موجودة" };
}

export default async function PublicPolicy({ params }: { params: Promise<{ code: string }> }) {
  const p = await publicPolicy((await params).code);
  if (!p) notFound();
  const v = p.versions[0];
  return (
    <section className="wrap max-w-3xl py-14 md:py-20">
      <p className="mb-3 text-sm"><Link href="/policies" className="text-muted hover:underline">← سياسات المركز</Link></p>
      <h1 className="text-4xl">{p.title}</h1>
      <p className="mt-2 text-sm text-muted"><span dir="ltr">{p.code} v{v.version}</span> · سارية من {keyLabel(v.effective_on)}{v.changes ? ` · آخر تغيير: ${v.changes}` : ""}</p>
      <article className="panel mt-8 p-6 md:p-8"><PolicyBody body={v.body} /></article>
      {p.versions.length > 1 && <p className="mt-4 text-sm text-muted">لهذه السياسة {p.versions.length} إصدارات؛ الإصدارات السابقة محفوظة لدى المركز ويمكن طلبها.</p>}
    </section>
  );
}
