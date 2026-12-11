"use client";
import { useActionState, useState } from "react";
import { saveCenterAction } from "../actions";
import { Field, FieldErrorText, FormMessage, SubmitButton } from "@/components/forms";
import type { Center } from "@/lib/center";

const DAYS = ["الأحد", "الاثنين", "الثلاثاء", "الأربعاء", "الخميس", "الجمعة", "السبت"];

function TimeField({ name, label, value, state }: { name: string; label: string; value: string; state: Parameters<typeof FieldErrorText>[0]["state"] }) {
  return (
    <div className="field">
      <label htmlFor={`t-${name}`}>{label}</label>
      <input id={`t-${name}`} name={name} type="time" className="input" dir="ltr" defaultValue={state?.values?.[name] ?? value} required />
      <FieldErrorText state={state} name={name} />
    </div>
  );
}

export function CenterForm({ center }: { center: Center | null }) {
  const [state, action] = useActionState(saveCenterAction, {});
  const v = (k: keyof Center, d = "") => String(state.values?.[k] ?? (center?.[k] ?? d));
  const [lat, setLat] = useState(v("lat"));
  const [lng, setLng] = useState(v("lng"));
  const [geo, setGeo] = useState<string | null>(null);
  const days = state.values?.workdays !== undefined
    ? state.values.workdays.split(",").filter(Boolean).map(Number)
    : center?.workdays ?? [0, 1, 2, 3, 4];

  const locate = () => {
    if (!navigator.geolocation) return setGeo("المتصفح لا يدعم تحديد الموقع.");
    setGeo("جارٍ تحديد الموقع…");
    navigator.geolocation.getCurrentPosition(
      (p) => { setLat(p.coords.latitude.toFixed(6)); setLng(p.coords.longitude.toFixed(6)); setGeo(`تم. الدقة تقريباً ${Math.round(p.coords.accuracy)} متر.`); },
      () => setGeo("تعذّر تحديد الموقع. اسمح للمتصفح بالوصول إلى الموقع، أو أدخل الإحداثيات يدوياً."),
      { enableHighAccuracy: true, timeout: 15000 },
    );
  };

  return (
    <form action={action} className="space-y-6" noValidate>
      <FormMessage state={state} />
      {center && <input type="hidden" name="id" value={center.id} />}
      <div className="grid gap-4 sm:grid-cols-2">
        <Field name="name" label="اسم المركز" required state={state} defaultValue={v("name", "مركز غراس التعليمي")} />
        <Field name="city" label="المدينة" required state={state} defaultValue={v("city", "الطائف")} />
        <Field name="address" label="العنوان (اختياري)" state={state} defaultValue={v("address")} />
        <Field name="phone" label="هاتف المركز (اختياري)" dir="ltr" inputMode="tel" state={state} defaultValue={v("phone")} />
      </div>

      <fieldset className="rounded-xl bg-wash p-4">
        <legend className="font-medium">موقع المركز لتسجيل الحضور</legend>
        <p className="mb-3 text-sm text-muted">أسهل طريقة: افتح هذه الصفحة وأنت داخل المركز واضغط الزر.</p>
        <button type="button" onClick={locate} className="btn btn-ghost btn-sm mb-3">استخدم موقعي الحالي</button>
        {geo && <p className="mb-3 text-sm" role="status">{geo}</p>}
        <div className="grid gap-4 sm:grid-cols-3">
          <div className="field">
            <label htmlFor="f-lat">خط العرض</label>
            <input id="f-lat" name="lat" className="input" dir="ltr" inputMode="decimal" value={lat} onChange={(e) => setLat(e.target.value)} />
            <FieldErrorText state={state} name="lat" />
          </div>
          <div className="field">
            <label htmlFor="f-lng">خط الطول</label>
            <input id="f-lng" name="lng" className="input" dir="ltr" inputMode="decimal" value={lng} onChange={(e) => setLng(e.target.value)} />
            <FieldErrorText state={state} name="lng" />
          </div>
          <Field name="radius_m" label="نصف القطر المسموح (متر)" type="number" dir="ltr" required state={state} defaultValue={v("radius_m", "150")} />
        </div>
      </fieldset>

      <div className="grid gap-4 sm:grid-cols-3 lg:grid-cols-6">
        <TimeField name="morning_start" label="بداية الصباحية" value={v("morning_start", "07:00")} state={state} />
        <TimeField name="morning_end" label="نهاية الصباحية" value={v("morning_end", "11:00")} state={state} />
        <TimeField name="evening_start" label="بداية المسائية" value={v("evening_start", "16:00")} state={state} />
        <TimeField name="evening_end" label="نهاية المسائية" value={v("evening_end", "20:00")} state={state} />
        <TimeField name="absence_cutoff" label="غياب الصباحية بعد" value={v("absence_cutoff", "08:30")} state={state} />
        <TimeField name="evening_cutoff" label="غياب المسائية بعد" value={v("evening_cutoff", "16:30")} state={state} />
      </div>

      <fieldset>
        <legend className="mb-2 font-medium">أيام العمل</legend>
        <div className="flex flex-wrap gap-2">
          {DAYS.map((d, i) => (
            <label key={d} className="chip cursor-pointer border border-line bg-white has-[:checked]:border-lav-600 has-[:checked]:bg-lav-100">
              <input type="checkbox" name="workdays" value={i} defaultChecked={days.includes(i)} className="accent-lav-700" /> {d}
            </label>
          ))}
        </div>
        <FieldErrorText state={state} name="workdays" />
      </fieldset>

      <SubmitButton className="btn btn-primary" pending="جارٍ الحفظ...">{center ? "حفظ الإعدادات" : "إنشاء المركز"}</SubmitButton>
    </form>
  );
}
