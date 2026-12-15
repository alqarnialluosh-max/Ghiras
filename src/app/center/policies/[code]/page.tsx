import Link from "next/link";
import { notFound } from "next/navigation";
import { requireCenterPerm } from "@/lib/auth";
import { currentCenter } from "@/lib/center";
import { canRead, CATEGORIES, DEPARTMENTS, getPolicy, myPolicies } from "@/lib/center-policies";
import { readFlash } from "@/lib/flash";
import { CENTER_ROLES, isCenterRole } from "@/lib/permissions";
import { keyLabel } from "@/lib/time";
import { PolicyBody } from "@/components/PolicyBody";
import { ackAction, archiveAction, refuseAction } from "../actions";

export default async function PolicyPage({ params, searchParams }: { params: Promise<{ code: string }>; searchParams: Promise<{ done?: string; v?: string; ver?: string }> }) {
  const user = await requireCenterPerm();
  const { code } = await params;
  const sp = await searchParams;
  const flash = await readFlash();
  const center = await currentCenter(user);
  if (!center) notFound();
  const p = await getPolicy(center.id, code);
  if (!p || (p.archived && user.role !== "admin") || !canRead(p, user)) notFound();
  const mine = (await myPolicies(user, center)).find((x) => x.id === p.id);
  const owner = user.role === "admin";
  const shown = p.versions.find((v) => v.version === sp.ver) ?? p.versions[0];
  const isLatest = shown.id === p.versions[0].id;
  return (
    <>
      <p className="mb-2 text-sm"><Link href="/center/policies" className="text-muted hover:underline">← السياسات والأنظمة</Link></p>
      <div className="mb-4 flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-3xl">{p.title}</h1>
          <p className="mt-1 text-sm text-muted"><span dir="ltr">{p.code} v{shown.version}</span> · {CATEGORIES[p.category]} · {DEPARTMENTS[p.department] ?? p.department}
            {p.category === "ROL" && ` (${p.roles.map((r) => (isCenterRole(r) ? CENTER_ROLES[r].label : r)).join("، ")})`}</p>
        </div>
        {owner && !p.archived && <Link href={`/center/policies/${p.code}/edit`} className="btn btn-primary btn-sm">إصدار جديد</Link>}
      </div>
      {sp.done === "created" && <p role="status" className="alert alert-ok mb-6">نُشرت السياسة (الإصدار 1.0).</p>}
      {sp.done === "version" && <p role="status" className="alert alert-ok mb-6">نُشر الإصدار {sp.v?.slice(0, 6)}.</p>}
      {sp.done === "refused" && <p role="status" className="alert alert-ok mb-6">سُجّل عدم إقرارك وسببه، ورُفع للمالك. لا يُعد ذلك مخالفة بذاته.</p>}
      {sp.done === "err" && <p role="alert" className="alert alert-error mb-6">{flash.m || "تعذّر الحفظ."}</p>}
      {p.archived && <p className="alert alert-error mb-6">هذه السياسة موقوفة ومحفوظة للرجوع إليها.</p>}

      <dl className="panel mb-6 grid gap-3 p-5 text-sm sm:grid-cols-4">
        <div><dt className="text-muted">مالك السياسة</dt><dd>{p.owner_title}</dd></div>
        <div><dt className="text-muted">سارية من</dt><dd>{keyLabel(shown.effective_on)}</dd></div>
        <div><dt className="text-muted">اعتمدها</dt><dd>{shown.by_name}</dd></div>
        <div><dt className="text-muted">الإقرار</dt><dd>{p.requires_ack && (p.category === "INT" || p.category === "ROL") ? "إلزامي للموظفات" : p.requires_ack ? "إلزامي لأولياء الأمور" : "للاطلاع"}</dd></div>
        {shown.changes && <div className="sm:col-span-4"><dt className="text-muted">ملخص التغييرات</dt><dd>{shown.changes}</dd></div>}
      </dl>
      {!isLatest && <p className="alert alert-error mb-4">تقرأ إصداراً سابقاً ({shown.version}). <Link className="underline" href={`/center/policies/${p.code}`}>الإصدار الحالي</Link></p>}

      <article className="panel mb-6 p-6 md:p-8" aria-label="نص السياسة"><PolicyBody body={shown.body} /></article>

      {mine?.required && isLatest && !mine.acked && (
        <section className="panel mb-6 p-5" aria-labelledby="ack-h">
          <h2 id="ack-h" className="mb-3 text-xl">إقرارك</h2>
          <form action={ackAction} className="space-y-3">
            <input type="hidden" name="version_id" value={shown.id} /><input type="hidden" name="code" value={p.code} />
            <label className="flex items-start gap-2"><input type="checkbox" name="confirm" value="yes" required className="mt-1.5" />
              <span>قرأتُ هذه السياسة (الإصدار {shown.version}) وفهمتُها، وألتزم بها.</span></label>
            <button className="btn btn-primary" type="submit">أُقرّ بالسياسة</button>
          </form>
          <details className="mt-4">
            <summary className="cursor-pointer text-sm text-muted">لا أوافق على هذه السياسة</summary>
            <form action={refuseAction} className="mt-2 space-y-2">
              <input type="hidden" name="version_id" value={shown.id} /><input type="hidden" name="code" value={p.code} />
              <label className="block text-sm">ما ملاحظتك؟ تُرفع للمالك ويُعقد معك لقاء لسماعها.
                <textarea name="reason" rows={3} maxLength={500} required className="input mt-1" /></label>
              <button className="btn btn-ghost btn-sm" type="submit">إرسال</button>
            </form>
          </details>
        </section>
      )}
      {mine?.required && mine.acked && <p className="alert alert-ok mb-6">أقررتِ بهذه السياسة.</p>}

      {p.versions.length > 1 && (
        <section className="panel mb-6 p-5" aria-labelledby="ver-h">
          <h2 id="ver-h" className="mb-2 text-xl">الإصدارات</h2>
          <ul className="divide-y divide-line text-sm">
            {p.versions.map((v) => (
              <li key={v.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
                <span><Link href={`/center/policies/${p.code}?ver=${v.version}`} className="font-medium hover:underline" dir="ltr">v{v.version}</Link>
                  <span className="text-muted"> · {v.major ? "تغيير جوهري" : "تحريري"} · سارٍ من {keyLabel(v.effective_on)}{v.changes ? ` · ${v.changes}` : ""}</span></span>
                {v.id === p.versions[0].id && <span className="chip chip-lav">الحالي</span>}
              </li>
            ))}
          </ul>
        </section>
      )}
      {owner && !p.archived && (
        <details className="text-sm">
          <summary className="cursor-pointer text-muted">إيقاف السياسة</summary>
          <form action={archiveAction} className="mt-2">
            <input type="hidden" name="code" value={p.code} />
            <p className="mb-2 text-muted">تختفي من القوائم ولا تُطلب، وتبقى إصداراتها وإقراراتها سجلاً.</p>
            <button className="btn btn-ghost btn-sm" type="submit">إيقاف السياسة</button>
          </form>
        </details>
      )}
    </>
  );
}
