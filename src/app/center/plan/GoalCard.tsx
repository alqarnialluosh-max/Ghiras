import { KINDS, METHODS, openEvidence, STATUS, type GoalRow } from "@/lib/center-staff-dev";
import { keyLabel } from "@/lib/time";
import { decideAction, evidenceAction } from "./actions";

const CHIP: Record<string, string> = { open: "border border-line", submitted: "chip-lav", achieved: "chip-ok", waived: "border border-line" };

/** One goal: what, by when, how it's proven; her evidence form, or the overseer's decision. */
export function GoalCard({ g, back, mine, canDecide }: { g: GoalRow; back: string; mine: boolean; canDecide: boolean }) {
  const ev = openEvidence(g.evidence_enc);
  return (
    <li className="panel p-5" aria-label={g.title}>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <p className="font-medium">{g.title}{g.mandatory && <span className="chip chip-bad mr-2 align-middle text-xs">إلزامي</span>}</p>
          <p className="mt-1 text-sm text-muted">{KINDS[g.kind]} · {METHODS[g.method]}{g.provider ? ` · ${g.provider}` : ""}</p>
        </div>
        <div className="text-left">
          <span className={`chip ${g.overdue ? "chip-bad" : CHIP[g.status]}`}>{g.overdue ? "متأخر" : g.returned && g.status === "open" ? "أُعيد للاستكمال" : STATUS[g.status]}</span>
          <p className="mt-1 text-xs text-muted">الموعد النهائي {keyLabel(g.due_on)}</p>
        </div>
      </div>
      <p className="mt-2 text-sm"><span className="text-muted">الدليل المطلوب: </span>{g.evidence_hint}</p>
      {ev && <p className="mt-2 whitespace-pre-line rounded-lg bg-wash p-3 text-sm"><span className="text-muted">الدليل المرسل: </span>{ev}</p>}
      {g.decision_note && <p className="mt-2 text-sm"><span className="text-muted">ملاحظة {g.decided_name ?? "المشرفة"}: </span>{g.decision_note}</p>}
      {mine && g.status === "open" && (
        <details className="mt-3">
          <summary className="cursor-pointer text-sm text-lav-700">{g.returned ? "أعيدي إرسال الدليل" : "أنجزتُه — أرسل الدليل"}</summary>
          <form action={evidenceAction} className="mt-2 space-y-2">
            <input type="hidden" name="goal_id" value={g.id} /><input type="hidden" name="back" value={back} />
            <textarea name="evidence" rows={3} maxLength={1000} required className="input text-sm" placeholder="اسم الدورة والجهة وتاريخها، ورقم الشهادة أو رابط التحقق" />
            <button className="btn btn-primary btn-sm" type="submit">إرسال للتحقق</button>
          </form>
        </details>
      )}
      {canDecide && (g.status === "submitted" || g.status === "open") && (
        <form action={decideAction.bind(null, "achieve")} className="mt-3 flex flex-wrap items-end gap-2 border-t border-line pt-3">
          <input type="hidden" name="goal_id" value={g.id} /><input type="hidden" name="back" value={back} />
          <label className="text-sm">ملاحظة<input name="note" maxLength={500} className="input mt-1 h-9 w-72 text-sm" /></label>
          {g.status === "submitted" && <button className="btn btn-primary btn-sm" type="submit">تحقق الهدف</button>}
          {g.status === "submitted" && <button className="btn btn-ghost btn-sm" formAction={decideAction.bind(null, "return")} type="submit">إعادة للاستكمال</button>}
          {!g.mandatory && <button className="btn btn-ghost btn-sm" formAction={decideAction.bind(null, "waive")} type="submit">إعفاء (بسبب)</button>}
        </form>
      )}
    </li>
  );
}
