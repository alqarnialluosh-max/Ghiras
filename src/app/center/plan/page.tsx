import { requireCenterPerm } from "@/lib/auth";
import { currentCenter } from "@/lib/center";
import { myPlan } from "@/lib/center-staff-dev";
import { readFlash } from "@/lib/flash";
import { GoalCard } from "./GoalCard";

const DONE: Record<string, string> = { submitted: "أُرسل الدليل لمن تشرف عليك للتحقق." };

export default async function MyPlan({ searchParams }: { searchParams: Promise<{ done?: string }> }) {
  const user = await requireCenterPerm();
  const sp = await searchParams;
  const flash = await readFlash();
  const center = await currentCenter(user);
  if (!center) return <p className="alert alert-error">لا يوجد مركز بعد.</p>;
  if (user.role === "admin") return <p className="panel p-8 text-center text-muted">خطط التطوير للموظفات. افتح «التطوير المهني» من قسم الموظفات.</p>;
  const goals = await myPlan(user, center);
  const open = goals.filter((g) => g.status === "open" || g.status === "submitted");
  const closed = goals.filter((g) => g.status === "achieved" || g.status === "waived");
  const pct = goals.length ? Math.round((goals.filter((g) => g.status === "achieved").length / goals.length) * 100) : 0;
  return (
    <>
      <h1 className="text-3xl">خطتي التطويرية</h1>
      <p className="mb-6 mt-1 text-muted">أهداف مسماكِ المهنية والإدارية، ولكل هدف موعد نهائي. الإلزامي منها شرط للترخيص أو النظام.</p>
      {sp.done && DONE[sp.done] && <p role="status" className="alert alert-ok mb-6">{DONE[sp.done]}</p>}
      {sp.done === "err" && <p role="alert" className="alert alert-error mb-6">{flash.m || "تعذّر الحفظ."}</p>}
      <div className="panel mb-6 p-5">
        <div className="mb-2 flex items-center justify-between text-sm"><span>تحقق {pct}% من خطتك</span><span className="text-muted">{goals.length} أهداف</span></div>
        <div className="h-2 overflow-hidden rounded-full bg-wash" role="progressbar" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100} aria-label="نسبة التحقق">
          <div className="h-full rounded-full bg-lav-600" style={{ width: `${pct}%` }} /></div>
      </div>
      {goals.length === 0 ? <p className="panel p-8 text-center text-muted">لا توجد أهداف لمسماكِ بعد.</p> : (
        <>
          <ul className="space-y-3">{open.map((g) => <GoalCard key={g.id} g={g} back="/center/plan" mine canDecide={false} />)}</ul>
          {closed.length > 0 && (<><h2 className="mb-3 mt-8 text-xl">ما أنجزتِه</h2><ul className="space-y-3">{closed.map((g) => <GoalCard key={g.id} g={g} back="/center/plan" mine canDecide={false} />)}</ul></>)}
        </>
      )}
    </>
  );
}
