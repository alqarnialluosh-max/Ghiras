"use client";
import { useActionState, useState } from "react";
import { FormMessage, SubmitButton } from "@/components/forms";
import { leaveAction } from "./actions";

const KINDS: [string, string][] = [["annual", "إجازة اعتيادية"], ["sick", "إجازة مرضية"], ["emergency", "إجازة اضطرارية"], ["unpaid", "إجازة بدون راتب"], ["permission", "استئذان (ساعات)"]];

export function LeaveForm({ today }: { today: string }) {
  const [state, action] = useActionState(leaveAction, {});
  const [kind, setKind] = useState("annual");
  const err = (n: string) => state.fieldErrors?.[n] ? <span className="text-sm text-bad">{state.fieldErrors[n]}</span> : null;
  return (
    <form action={action} className="space-y-3">
      <FormMessage state={state} />
      <label className="field"><span>نوع الطلب</span>
        <select name="kind" className="input" value={kind} onChange={(e) => setKind(e.target.value)}>
          {KINDS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}
        </select></label>
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="field"><span>{kind === "permission" ? "اليوم" : "من"}</span>
          <input name="from_day" type="date" dir="ltr" className="input" defaultValue={today} required />{err("from_day")}</label>
        {kind === "permission" ? (
          <div className="grid grid-cols-2 gap-2">
            <label className="field"><span>من الساعة</span><input name="from_time" type="time" dir="ltr" className="input" required />{err("from_time")}</label>
            <label className="field"><span>إلى الساعة</span><input name="to_time" type="time" dir="ltr" className="input" required />{err("to_time")}</label>
          </div>
        ) : (
          <label className="field"><span>إلى</span><input name="to_day" type="date" dir="ltr" className="input" defaultValue={today} required />{err("to_day")}</label>
        )}
      </div>
      <label className="field"><span>السبب</span>
        <textarea name="reason" rows={2} maxLength={300} className="input" required placeholder="مثال: موعد في المستشفى" />{err("reason")}</label>
      <SubmitButton pending="جارٍ الإرسال…" className="btn btn-primary">رفع الطلب</SubmitButton>
    </form>
  );
}
