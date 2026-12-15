import Link from "next/link";
import { notFound } from "next/navigation";
import { requireCenterPerm } from "@/lib/auth";
import { currentCenter } from "@/lib/center";
import { CASE_STATUS, getCase, openText, PENALTY_KIND, RULES } from "@/lib/center-accountability";
import { readFlash } from "@/lib/flash";
import { canCenter } from "@/lib/permissions";
import { addDaysKey, keyLabel, riyadhDateKey } from "@/lib/time";
import { answerAction, appealAction, appealDecisionAction, decideCaseAction, receiptAction, refusedReceiptAction, withdrawAction } from "../actions";

const DONE: Record<string, string> = {
  opened: "أُرسل الإشعار.", answered: "سُجّل ردّك.", decided: "صدر القرار وأُبلغت الموظفة.", withdrawn: "سُحبت الحالة وبقيت في السجل.",
  received: "سُجّل الاستلام.", receipt_refused: "سُجّل امتناعها عن التوقيع بالاستلام.", appealed: "أُرسل التظلم.", appeal_decided: "صدر قرار التظلم.",
};

export default async function CasePage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ done?: string }> }) {
  const user = await requireCenterPerm();
  const { id } = await params;
  const sp = await searchParams;
  const flash = await readFlash();
  const center = await currentCenter(user);
  const k = center ? await getCase(user, center, id) : null;
  if (!k) notFound();
  const back = `/center/accountability/${k.id}`;
  const today = riyadhDateKey(new Date());
  const final = k.appeal_result === "changed" ? k.appeal_penalty : k.appeal_result === "cancelled" ? null : k.penalty;
  const appealOpen = k.self && k.status === "decided" && k.decision === "penalty" && !k.appeal_enc && k.decided_at && today <= addDaysKey(riyadhDateKey(k.decided_at), RULES.appealDays);
  return (
    <>
      <p className="mb-2 text-sm"><Link href={k.self ? "/center/record" : "/center/accountability"} className="text-muted hover:underline">← {k.self ? "سجلّي" : "المساءلة والتقدير"}</Link></p>
      <h1 className="text-3xl">الحالة #{k.number}</h1>
      <p className="mb-6 mt-1 text-muted">{k.full_name} · {k.type_title} <span dir="ltr">({k.type_code})</span> · المرة {k.occurrence} خلال {RULES.repeatDays} يوماً · {CASE_STATUS[k.status]}{k.owner_only ? " · يقرر المالك" : ""}</p>
      {sp.done && DONE[sp.done] && <p role="status" className="alert alert-ok mb-6">{DONE[sp.done]}</p>}
      {sp.done === "err" && <p role="alert" className="alert alert-error mb-6">{flash.m || "تعذّر الحفظ."}</p>}

      <section className="panel mb-4 p-5"><h2 className="mb-2 text-lg">1. الإشعار</h2>
        <p className="text-sm text-muted">رصدتها {k.reporter} · الواقعة {keyLabel(k.incident_on)} · اكتُشفت {keyLabel(k.detected_on)}</p>
        <p className="mt-2 whitespace-pre-line">{openText(k.details_enc)}</p>
        <p className="mt-2 text-sm text-muted">الجزاء المقرر في الجدول لهذه المرة: {k.proposed?.text}</p>
      </section>

      <section className="panel mb-4 p-5"><h2 className="mb-2 text-lg">2. ردّ الموظفة</h2>
        {k.response_enc ? <p className="whitespace-pre-line">{openText(k.response_enc)}</p>
          : k.self && k.status === "notified" ? (
            <form action={answerAction} className="space-y-2">
              <input type="hidden" name="case_id" value={k.id} /><input type="hidden" name="back" value={back} />
              <p className="text-sm text-muted">لكِ حق الرد قبل أي قرار، حتى {keyLabel(k.response_due)}.</p>
              <textarea name="answer" rows={4} required maxLength={2000} className="input" />
              <button className="btn btn-primary btn-sm" type="submit">إرسال ردّي</button>
            </form>
          ) : <p className="text-muted">{k.status === "notified" ? `لها حق الرد حتى ${keyLabel(k.response_due)}.` : "لم تردّ خلال المهلة."}</p>}
      </section>

      <section className="panel mb-4 p-5"><h2 className="mb-2 text-lg">3. القرار</h2>
        {k.status === "decided" ? (
          <>
            <p><b>{k.decision === "no_violation" ? "لا مخالفة" : k.penalty?.text}</b>{k.fine_amount && (k.self || user.role === "admin" || canCenter(user, "center.finance.view")) ? ` (${Number(k.fine_amount).toLocaleString("en-US")} ريال)` : ""} · {k.decider} · {k.decided_at && keyLabel(riyadhDateKey(k.decided_at))}</p>
            <p className="mt-2 whitespace-pre-line text-sm">{openText(k.reason_enc)}</p>
            <p className="mt-2 text-sm text-muted">{k.receipt === "acknowledged" ? "استلمت الموظفة القرار." : k.receipt === "refused" ? "امتنعت عن التوقيع بالاستلام (سُجّل ذلك)." : "لم تُسجّل الموظفة استلامها بعد."}</p>
            {k.self && !k.receipt && (
              <form action={receiptAction} className="mt-2"><input type="hidden" name="case_id" value={k.id} /><input type="hidden" name="back" value={back} />
                <button className="btn btn-primary btn-sm" type="submit">استلمتُ القرار</button><span className="mr-2 text-xs text-muted">الاستلام لا يعني الموافقة.</span></form>
            )}
            {!k.self && k.canDecide && !k.receipt && (
              <form action={refusedReceiptAction} className="mt-2"><input type="hidden" name="case_id" value={k.id} /><input type="hidden" name="back" value={back} />
                <button className="btn btn-ghost btn-sm" type="submit">تسجيل امتناعها عن الاستلام</button></form>
            )}
          </>
        ) : k.status === "withdrawn" ? <p className="text-muted">سُحبت الحالة.</p>
          : k.canDecide ? (
            <>
              <form action={decideCaseAction} className="grid gap-3 sm:grid-cols-3">
                <input type="hidden" name="case_id" value={k.id} /><input type="hidden" name="back" value={back} />
                <label className="text-sm">القرار<select name="decision" className="input mt-1"><option value="penalty">ثبتت المخالفة</option><option value="no_violation">لا مخالفة</option></select></label>
                <label className="text-sm">الجزاء<select name="kind" className="input mt-1" defaultValue={k.proposed?.kind}>{Object.entries(PENALTY_KIND).map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></label>
                <label className="text-sm">الأيام (للحسم أو الإيقاف)<input name="days" type="number" step="0.01" min={0.01} max={RULES.maxFineDays} defaultValue={k.proposed?.days} className="input mt-1" /></label>
                <label className="text-sm sm:col-span-3">أسباب القرار<textarea name="reason" rows={3} required maxLength={2000} className="input mt-1" /></label>
                <p className="text-xs text-muted sm:col-span-3">يصدر القرار خلال {RULES.decideDays} يوماً من الاكتشاف (حتى {keyLabel(addDaysKey(k.detected_on, RULES.decideDays))})، بعد ردّها أو بعد مهلته. الحسم لا يتجاوز {RULES.maxFineDays} أيام عن المخالفة ولا في الشهر.</p>
                <button className="btn btn-primary btn-sm w-fit" type="submit">إصدار القرار</button>
              </form>
              <form action={withdrawAction} className="mt-3"><input type="hidden" name="case_id" value={k.id} /><input type="hidden" name="back" value={back} />
                <button className="text-sm text-muted hover:underline" type="submit">سحب الحالة</button></form>
            </>
          ) : <p className="text-muted">{k.owner_only ? "يقرر فيها المالك." : "لم يصدر القرار بعد."}</p>}
      </section>

      {(k.appeal_enc || appealOpen) && (
        <section className="panel mb-4 p-5"><h2 className="mb-2 text-lg">4. التظلم</h2>
          {k.appeal_enc ? (
            <>
              <p className="whitespace-pre-line">{openText(k.appeal_enc)}</p>
              {k.appeal_result ? (
                <p className="mt-3"><b>{k.appeal_result === "upheld" ? "أُيّد القرار" : k.appeal_result === "cancelled" ? "أُلغي الجزاء" : `خُفّف إلى: ${k.appeal_penalty?.text}`}</b>{k.appeal_result === "changed" && k.appeal_fine_amount && Number(k.appeal_fine_amount) > 0 && (k.self || user.role === "admin" || canCenter(user, "center.finance.view")) ? ` (${Number(k.appeal_fine_amount).toLocaleString("en-US")} ريال)` : ""}
                  <span className="block whitespace-pre-line text-sm">{openText(k.appeal_reason_enc)}</span></p>
              ) : user.role === "admin" ? (
                <form action={appealDecisionAction} className="mt-3 grid gap-3 sm:grid-cols-3">
                  <input type="hidden" name="case_id" value={k.id} /><input type="hidden" name="back" value={back} />
                  <label className="text-sm">النتيجة<select name="result" className="input mt-1"><option value="upheld">تأييد</option><option value="changed">تخفيف</option><option value="cancelled">إلغاء</option></select></label>
                  <label className="text-sm">الجزاء البديل<select name="kind" className="input mt-1"><option value="">—</option><option value="note">{PENALTY_KIND.note}</option><option value="warning">{PENALTY_KIND.warning}</option><option value="fine">{PENALTY_KIND.fine}</option></select></label>
                  <label className="text-sm">الأيام<input name="days" type="number" step="0.01" min={0.01} max={RULES.maxFineDays} className="input mt-1" /></label>
                  <label className="text-sm sm:col-span-3">الأسباب<textarea name="reason" rows={3} required maxLength={2000} className="input mt-1" /></label>
                  <button className="btn btn-primary btn-sm w-fit" type="submit">البت في التظلم</button>
                </form>
              ) : <p className="mt-2 text-sm text-muted">بانتظار بتّ المالك (خلال {RULES.appealDecideDays} يوماً).</p>}
            </>
          ) : (
            <form action={appealAction} className="space-y-2">
              <input type="hidden" name="case_id" value={k.id} /><input type="hidden" name="back" value={back} />
              <p className="text-sm text-muted">لكِ التظلم للمالك خلال {RULES.appealDays} يوماً من القرار.</p>
              <textarea name="appeal" rows={4} required maxLength={2000} className="input" />
              <button className="btn btn-ghost btn-sm" type="submit">تقديم التظلم</button>
            </form>
          )}
        </section>
      )}
      {final && k.status === "decided" && <p className="text-sm text-muted">الجزاء النافذ: {final.text}</p>}
    </>
  );
}
