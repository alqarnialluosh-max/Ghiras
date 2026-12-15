import Link from "next/link";
import { requireCenterPerm } from "@/lib/auth";
import { currentCenter } from "@/lib/center";
import { CATEGORIES, DEPARTMENTS, myPolicies } from "@/lib/center-policies";
import { readFlash } from "@/lib/flash";
import { canCenter } from "@/lib/permissions";
import { keyLabel } from "@/lib/time";

const DONE: Record<string, string> = { acked: "سُجّل إقرارك. شكراً لك.", archived: "أُوقفت السياسة؛ إصداراتها وإقراراتها محفوظة." };

export default async function Policies({ searchParams }: { searchParams: Promise<{ gate?: string; done?: string }> }) {
  const user = await requireCenterPerm();
  const sp = await searchParams;
  const flash = await readFlash();
  const center = await currentCenter(user);
  if (!center) return <p className="alert alert-error">لا يوجد مركز بعد.</p>;
  const list = await myPolicies(user, center);
  const owner = user.role === "admin";
  const pending = list.filter((p) => p.required && !p.acked);
  const done = list.filter((p) => p.required && p.acked);
  const read = list.filter((p) => !p.required);
  const Row = ({ p }: { p: (typeof list)[number] }) => (
    <li className="flex flex-wrap items-center justify-between gap-3 py-3">
      <div>
        <Link href={`/center/policies/${p.code}`} className="font-medium hover:underline">{p.title}</Link>
        <p className="text-xs text-muted" dir="auto">{p.code} · الإصدار {p.version} · {DEPARTMENTS[p.department] ?? p.department} · سارية من {keyLabel(p.effective_on!)}</p>
      </div>
      {p.required && !p.acked && <span className={`chip ${p.overdue ? "chip-bad" : "chip-warn"}`}>{p.refused ? "لم تُقرّي (مرفوعة للمالك)" : p.overdue ? "تجاوزتِ المهلة" : `أقرّي قبل ${keyLabel(p.due)}`}</span>}
      {p.required && p.acked && <span className="chip chip-ok">أقررتِ بها</span>}
      {owner && <span className="chip border border-line">{CATEGORIES[p.category]}{p.requires_ack ? " · إقرار إلزامي" : ""}</span>}
    </li>
  );
  return (
    <>
      <div className="mb-6 flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-3xl">السياسات والأنظمة</h1>
          <p className="mt-1 text-muted">المرجع المعتمد هو المنشور هنا؛ كل نسخة مطبوعة غير مضبوطة.</p>
        </div>
        <div className="flex flex-wrap gap-2">
          {owner && <Link href="/center/policies/new" className="btn btn-primary btn-sm">سياسة جديدة</Link>}
          {owner && <Link href="/center/policies/proposed" className="btn btn-ghost btn-sm">السياسات المقترحة</Link>}
          {(owner || canCenter(user, "center.staff.manage", "center.accountability")) && <Link href="/center/policies/record" className="btn btn-ghost btn-sm">سجل الإقرارات</Link>}
        </div>
      </div>
      {sp.gate === "1" && pending.length > 0 && (
        <p role="alert" className="alert alert-error mb-6">مضت مهلة الإقرار ببعض السياسات، فحسابك مقصور الآن على السياسات وتسجيل الحضور حتى تُقرّي بها.</p>
      )}
      {sp.done && DONE[sp.done] && <p role="status" className="alert alert-ok mb-6">{DONE[sp.done]}</p>}
      {sp.done === "err" && <p role="alert" className="alert alert-error mb-6">{flash.m || "تعذّر الحفظ."}</p>}

      {!owner && (
        <section className="panel mb-6 p-5" aria-labelledby="pending-h">
          <h2 id="pending-h" className="mb-2 text-xl">مطلوب إقرارك</h2>
          {pending.length === 0 ? <p className="text-muted">لا شيء مطلوب منك الآن.</p> : <ul className="divide-y divide-line">{pending.map((p) => <Row key={p.id} p={p} />)}</ul>}
        </section>
      )}
      {!owner && done.length > 0 && (
        <section className="panel mb-6 p-5" aria-labelledby="done-h">
          <h2 id="done-h" className="mb-2 text-xl">أقررتِ بها</h2>
          <ul className="divide-y divide-line">{done.map((p) => <Row key={p.id} p={p} />)}</ul>
        </section>
      )}
      {(owner ? list : read).length > 0 ? (
        <section className="panel p-5" aria-labelledby="all-h">
          <h2 id="all-h" className="mb-2 text-xl">{owner ? "كل السياسات" : "للاطلاع"}</h2>
          <ul className="divide-y divide-line">{(owner ? list : read).map((p) => <Row key={p.id} p={p} />)}</ul>
        </section>
      ) : owner ? (
        <p className="panel p-8 text-center text-muted">لا توجد سياسات منشورة بعد. ابدأ من «السياسات المقترحة».</p>
      ) : null}
    </>
  );
}
