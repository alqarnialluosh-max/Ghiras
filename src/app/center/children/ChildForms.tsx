"use client";
import { useActionState } from "react";
import { addChildAction, addContactAction, saveHealthAction, updateChildAction, updateContactAction, withdrawChildAction } from "./actions";
import { Field, FieldErrorText, FormMessage, SubmitButton } from "@/components/forms";
import type { ActionState } from "@/lib/validation";

type Opt = { id: string; name: string; period?: string };
const RELATIONS = ["الأب", "الأم", "الجد", "الجدة", "الأخ", "الأخت", "العم", "العمة", "الخال", "الخالة", "السائق", "أخرى"];

function Select({ name, label, value, state, children }: { name: string; label: string; value?: string; state: ActionState; children: React.ReactNode }) {
  return (
    <div className="field">
      <label htmlFor={`sel-${name}`}>{label}</label>
      {/* key: React keeps a select's first defaultValue after a form reset; remount when the value we expect changes */}
      <select key={state.values?.[name] ?? value ?? ""} id={`sel-${name}`} name={name} className="input" defaultValue={state.values?.[name] ?? value ?? ""}>{children}</select>
      <FieldErrorText state={state} name={name} />
    </div>
  );
}

type ChildValues = { full_name: string; birth_date: string; gender: string; morning_class: string | null; evening_class: string | null; notes?: string | null };
function ChildFields({ state, classes, v }: { state: ActionState; classes: Opt[]; v?: ChildValues }) {
  return (
    <div className="grid gap-4 sm:grid-cols-3">
      <Field name="full_name" label="اسم الطفل الكامل" required state={state} defaultValue={v?.full_name} />
      <Field name="birth_date" label="تاريخ الميلاد" type="date" dir="ltr" required state={state} defaultValue={v?.birth_date} />
      <Select name="gender" label="الجنس" value={v?.gender} state={state}>
        <option value="" disabled>اختر</option><option value="m">ذكر</option><option value="f">أنثى</option>
      </Select>
      {/* a child attends the morning period, the evening period, or both: one class in each period she attends */}
      <Select name="morning_class" label="الفترة الصباحية — الفصل" value={v?.morning_class ?? ""} state={state}>
        <option value="">لا يحضر الفترة الصباحية</option>
        {classes.filter((k) => k.period !== "evening").map((k) => <option key={k.id} value={k.id}>{k.name}</option>)}
      </Select>
      <Select name="evening_class" label="الفترة المسائية — الفصل" value={v?.evening_class ?? ""} state={state}>
        <option value="">لا يحضر الفترة المسائية</option>
        {classes.filter((k) => k.period === "evening").map((k) => <option key={k.id} value={k.id}>{k.name}</option>)}
      </Select>
      <Field name="national_id" label="رقم الهوية (اختياري، يُحفظ مشفّراً)" dir="ltr" inputMode="numeric" state={state} />
      <div className="field sm:col-span-3">
        <label htmlFor="ta-notes">ملاحظات إدارية خاصة (اختياري، مشفّرة)</label>
        <textarea id="ta-notes" name="notes" rows={2} className="input" defaultValue={state.values?.notes ?? v?.notes ?? ""} maxLength={1000} />
        <FieldErrorText state={state} name="notes" />
      </div>
    </div>
  );
}

function ContactFields({ state, fixedGuardian }: { state: ActionState; fixedGuardian?: boolean }) {
  return (
    <div className="grid gap-4 sm:grid-cols-4">
      <Field name="g_full_name" label="الاسم" required state={state} />
      <div className="field">
        <label htmlFor="g-rel">صلة القرابة</label>
        <input id="g-rel" name="g_relation" list="relations" className="input" defaultValue={state.values?.g_relation ?? ""} required />
        <datalist id="relations">{RELATIONS.map((r) => <option key={r} value={r} />)}</datalist>
        <FieldErrorText state={state} name="g_relation" />
      </div>
      <Field name="g_phone" label="الجوال" dir="ltr" inputMode="tel" required state={state} />
      <Field name="g_email" label="البريد (لإشعارات الغياب والفواتير)" type="email" dir="ltr" state={state} />
      {!fixedGuardian && (
        <div className="flex flex-wrap gap-4 sm:col-span-4">
          <label className="flex items-center gap-2"><input type="checkbox" name="g_is_guardian" className="accent-lav-700" defaultChecked={state.values?.g_is_guardian === "on"} /> ولي أمر (يستلم الإشعارات ويعطي الموافقات)</label>
          <label className="flex items-center gap-2"><input type="checkbox" name="g_can_pickup" className="accent-lav-700" defaultChecked={state.values ? state.values.g_can_pickup === "on" : true} /> مخوّل باستلام الطفل</label>
        </div>
      )}
    </div>
  );
}

/** prefill: from a pre-registration (the family's details, ready to complete with a class and the enrolment date). */
export function AddChildForm({ centerId, classes, today, prefill }: { centerId: string; classes: Opt[]; today: string; prefill?: Record<string, string> }) {
  const [state, action] = useActionState(addChildAction, prefill ? { values: prefill } : {});
  return (
    <form action={action} className="space-y-6" noValidate>
      <FormMessage state={state} />
      <input type="hidden" name="center_id" value={centerId} />
      {prefill?.prereg_id && <input type="hidden" name="prereg_id" value={prefill.prereg_id} />}
      <ChildFields state={state} classes={classes} />
      <Field name="enrolled_on" label="تاريخ التسجيل" type="date" dir="ltr" required state={state} defaultValue={today} />
      <fieldset className="rounded-xl bg-wash p-4">
        <legend className="font-medium">ولي الأمر الأساسي</legend>
        <p className="mb-3 text-sm text-muted">يستلم رسائل الغياب والفواتير، ومخوّل باستلام الطفل. تضيف بقية الأهل والمفوضين من ملف الطفل.</p>
        <ContactFields state={state} fixedGuardian />
      </fieldset>
      <SubmitButton className="btn btn-primary" pending="جارٍ التسجيل...">تسجيل الطفل</SubmitButton>
    </form>
  );
}

export function EditChildForm({ centerId, childId, classes, v }: { centerId: string; childId: string; classes: Opt[]; v: ChildValues }) {
  const [state, action] = useActionState(updateChildAction, {});
  return (
    <form action={action} className="space-y-4" noValidate>
      <FormMessage state={state} />
      <input type="hidden" name="center_id" value={centerId} />
      <input type="hidden" name="child_id" value={childId} />
      <ChildFields state={state} classes={classes} v={v} />
      <SubmitButton className="btn btn-primary btn-sm" pending="جارٍ الحفظ...">حفظ</SubmitButton>
    </form>
  );
}

export function AddContactForm({ centerId, childId }: { centerId: string; childId: string }) {
  const [state, action] = useActionState(addContactAction, {});
  return (
    <form action={action} className="space-y-4" noValidate>
      <FormMessage state={state} />
      <input type="hidden" name="center_id" value={centerId} />
      <input type="hidden" name="child_id" value={childId} />
      <ContactFields state={state} />
      <SubmitButton className="btn btn-primary btn-sm" pending="جارٍ الإضافة...">إضافة</SubmitButton>
    </form>
  );
}

export function HealthForm({ centerId, childId, guardians, v }: {
  centerId: string; childId: string; guardians: Opt[];
  v: { alerts: string | null; allergies: string | null; conditions: string | null; medications: string | null; blood_type: string | null; doctor: string | null; emergency: string | null } | null;
}) {
  const [state, action] = useActionState(saveHealthAction, {});
  const ta = (name: keyof NonNullable<typeof v>, label: string, max = 800) => (
    <div className="field">
      <label htmlFor={`h-${name}`}>{label}</label>
      <textarea id={`h-${name}`} name={name} rows={2} maxLength={max} className="input" defaultValue={state.values?.[name] ?? v?.[name] ?? ""} />
      <FieldErrorText state={state} name={name} />
    </div>
  );
  return (
    <form action={action} className="space-y-4" noValidate>
      <FormMessage state={state} />
      <input type="hidden" name="center_id" value={centerId} />
      <input type="hidden" name="child_id" value={childId} />
      {ta("alerts", "تنبيه مختصر تراه معلمة الفصل (مثال: حساسية فول سوداني شديدة)", 200)}
      <div className="grid gap-4 sm:grid-cols-2">
        {ta("allergies", "الحساسية")}
        {ta("conditions", "الحالات الصحية")}
        {ta("medications", "الأدوية ومواعيدها")}
        {ta("emergency", "ماذا نفعل في الطوارئ")}
        {ta("doctor", "الطبيب أو المستشفى المعتاد")}
        <Select name="blood_type" label="فصيلة الدم (اختياري)" value={v?.blood_type ?? ""} state={state}>
          <option value="">غير معروفة</option>
          {["A+", "A-", "B+", "B-", "AB+", "AB-", "O+", "O-"].map((b) => <option key={b} value={b}>{b}</option>)}
        </Select>
      </div>
      <fieldset className="rounded-xl bg-wash p-4">
        <legend className="font-medium">موافقة ولي الأمر</legend>
        <div className="grid gap-4 sm:grid-cols-2">
          <Select name="consent_contact" label="ولي الأمر الذي وافق" state={state}>
            <option value="">اختر</option>
            {guardians.map((g) => <option key={g.id} value={g.id}>{g.name}</option>)}
          </Select>
          <Select name="consent_method" label="طريقة الموافقة" state={state}>
            <option value="">اختر</option><option value="paper">نموذج ورقي موقّع</option><option value="in_person">حضورياً في المركز</option>
          </Select>
        </div>
        <label className="mt-3 flex items-start gap-2 text-[.95rem]">
          <input type="checkbox" name="consent_ok" className="mt-1 accent-lav-700" />
          وافق ولي الأمر صراحةً على أن يحفظ المركز هذه البيانات الصحية ويطّلع عليها المخوّلون فقط لرعاية الطفل.
        </label>
        <FieldErrorText state={state} name="consent_ok" />
      </fieldset>
      <SubmitButton className="btn btn-primary btn-sm" pending="جارٍ الحفظ...">حفظ الملف الصحي</SubmitButton>
    </form>
  );
}

export function WithdrawForm({ centerId, childId, today }: { centerId: string; childId: string; today: string }) {
  const [state, action] = useActionState(withdrawChildAction, {});
  return (
    <form action={action} className="space-y-3 rounded-xl border border-[#f0c9cd] p-4" noValidate>
      <FormMessage state={state} />
      <input type="hidden" name="center_id" value={centerId} />
      <input type="hidden" name="child_id" value={childId} />
      <p className="font-medium text-bad">انسحاب الطفل</p>
      <p className="text-sm text-muted">يتوقف سواره فوراً، ويبقى ملفه وسجلاته محفوظة. لا يمكن التراجع.</p>
      <div className="grid gap-3 sm:grid-cols-3">
        <Field name="left_on" label="تاريخ الانسحاب" type="date" dir="ltr" required state={state} defaultValue={today} />
        <div className="sm:col-span-2"><Field name="reason" label="السبب" required state={state} /></div>
      </div>
      <SubmitButton className="btn btn-sm bg-bad text-white" pending="...">تسجيل الانسحاب</SubmitButton>
    </form>
  );
}

export function EditContactForm({ centerId, childId, v }: { centerId: string; childId: string;
  v: { id: string; full_name: string; relation: string; phone: string; email: string | null; is_guardian: boolean; can_pickup: boolean; is_primary: boolean } }) {
  const [state, action] = useActionState(updateContactAction, {});
  const val = (n: string, d: string) => state.values?.[n] ?? d;
  return (
    <form action={action} className="mt-3 space-y-3" noValidate>
      <FormMessage state={state} />
      <input type="hidden" name="center_id" value={centerId} /><input type="hidden" name="child_id" value={childId} />
      <input type="hidden" name="contact_id" value={v.id} />
      <div className="grid gap-3 sm:grid-cols-2">
        <Field name="g_full_name" label="الاسم" required state={state} defaultValue={val("g_full_name", v.full_name)} />
        <Field name="g_relation" label="صلة القرابة" required state={state} defaultValue={val("g_relation", v.relation)} />
        <Field name="g_phone" label="الجوال" dir="ltr" inputMode="tel" required state={state} defaultValue={val("g_phone", "0" + v.phone.replace(/^966/, ""))} />
        <Field name="g_email" label="البريد" type="email" dir="ltr" state={state} defaultValue={val("g_email", v.email ?? "")} />
      </div>
      {v.is_primary ? (
        <><input type="hidden" name="g_is_guardian" value="on" /><input type="hidden" name="g_can_pickup" value="on" />
          <p className="text-sm text-muted">ولي الأمر الأساسي: يبقى ولي أمر مخوّلاً بالاستلام.</p></>
      ) : (
        <div className="flex flex-wrap gap-4 text-sm">
          <label className="flex items-center gap-2"><input type="checkbox" name="g_is_guardian" className="accent-lav-700" defaultChecked={state.values ? state.values.g_is_guardian === "on" : v.is_guardian} /> ولي أمر</label>
          <label className="flex items-center gap-2"><input type="checkbox" name="g_can_pickup" className="accent-lav-700" defaultChecked={state.values ? state.values.g_can_pickup === "on" : v.can_pickup} /> مخوّل باستلام الطفل</label>
        </div>
      )}
      <SubmitButton className="btn btn-primary btn-sm" pending="جارٍ الحفظ...">حفظ</SubmitButton>
    </form>
  );
}
