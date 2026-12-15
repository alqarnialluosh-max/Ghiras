import Link from "next/link";
import { notFound } from "next/navigation";
import { requireCenterPerm } from "@/lib/auth";
import { currentCenter } from "@/lib/center";
import { KINDS, METHODS, planFor } from "@/lib/center-staff-dev";
import { readFlash } from "@/lib/flash";
import { addDaysKey, riyadhDateKey } from "@/lib/time";
import { addGoalAction } from "../../../plan/actions";
import { GoalCard } from "../../../plan/GoalCard";

const DONE: Record<string, string> = { achieved: "سُجّل تحقق الهدف.", returned: "أُعيد الهدف للموظفة مع ملاحظتك.", waived: "سُجّل الإعفاء وسببه.", added: "أُضيف الهدف." };

export default async function StaffPlan({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ done?: string }> }) {
  const user = await requireCenterPerm("center.staff.view");
  const { id } = await params;
  const sp = await searchParams;
  const flash = await readFlash();
  const center = await currentCenter(user);
  const plan = center ? await planFor(user, center, id) : null;
  if (!plan) notFound();
  const back = `/center/staff/${id}/plan`;
  return (
    <>
      <p className="mb-2 text-sm"><Link href="/center/staff/development" className="text-muted hover:underline">← التطوير المهني</Link></p>
      <h1 className="text-3xl">خطة {plan.employee.full_name}</h1>
      <p className="mb-6 mt-1 text-muted">{plan.employee.job_title}</p>
      {sp.done && DONE[sp.done] && <p role="status" className="alert alert-ok mb-6">{DONE[sp.done]}</p>}
      {sp.done === "err" && <p role="alert" className="alert alert-error mb-6">{flash.m || "تعذّر الحفظ."}</p>}
      <ul className="space-y-3">{plan.goals.map((g) => <GoalCard key={g.id} g={g} back={back} mine={false} canDecide={plan.canDecide} />)}</ul>
      <details className="panel mt-6 p-5">
        <summary className="cursor-pointer font-medium">هدف إضافي لها</summary>
        <form action={addGoalAction} className="mt-4 grid gap-3 sm:grid-cols-2">
          <input type="hidden" name="staff_id" value={id} /><input type="hidden" name="back" value={back} />
          <label className="text-sm sm:col-span-2">الهدف<input name="title" required maxLength={200} className="input mt-1" /></label>
          <label className="text-sm">النوع<select name="kind" className="input mt-1">{Object.entries(KINDS).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></label>
          <label className="text-sm">الوسيلة<select name="method" className="input mt-1">{Object.entries(METHODS).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></label>
          <label className="text-sm">الجهة (اختياري)<input name="provider" maxLength={200} className="input mt-1" /></label>
          <label className="text-sm">الموعد النهائي<input type="date" name="due_on" required defaultValue={addDaysKey(riyadhDateKey(new Date()), 90)} className="input mt-1" /></label>
          <label className="text-sm sm:col-span-2">الدليل المطلوب<input name="evidence" required maxLength={300} className="input mt-1" /></label>
          <button className="btn btn-primary btn-sm w-fit" type="submit">إضافة</button>
        </form>
      </details>
    </>
  );
}
