"use client";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, useTransition } from "react";
import { punchAction, type PunchReply } from "./actions";

type Zone = { lat: number; lng: number; radius: number } | null;
type Fix = { lat: number; lng: number; accuracy: number; at: number };

const MAX_ACCURACY = 100, SLACK = 30;
function distance(a: { lat: number; lng: number }, b: { lat: number; lng: number }) {
  const R = 6371000, rad = (x: number) => (x * Math.PI) / 180;
  const h = Math.sin(rad(b.lat - a.lat) / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(rad(b.lng - a.lng) / 2) ** 2;
  return Math.round(2 * R * Math.asin(Math.min(1, Math.sqrt(h))));
}

/**
 * The check-in button opens only inside the centre's zone. The phone's position is watched while the page is open;
 * the server checks it again and records its own time — this button is a convenience, not the guard.
 */
export function Punch({ zone, open }: { zone: Zone; open: boolean }) {
  const router = useRouter();
  const [fix, setFix] = useState<Fix | null>(null);
  const [geoError, setGeoError] = useState<string | null>(null);
  const [reply, setReply] = useState<PunchReply | null>(null);
  const [pending, start] = useTransition();
  const last = useRef<Fix | null>(null);

  useEffect(() => {
    if (!zone) return;
    if (!("geolocation" in navigator)) { setGeoError("هذا المتصفح لا يدعم تحديد الموقع."); return; }
    const id = navigator.geolocation.watchPosition(
      (p) => { const f = { lat: p.coords.latitude, lng: p.coords.longitude, accuracy: p.coords.accuracy, at: Date.now() }; last.current = f; setFix(f); setGeoError(null); },
      (e) => setGeoError(e.code === e.PERMISSION_DENIED
        ? "اسمحي لغراس بالوصول إلى موقعك (من إعدادات المتصفح ← الموقع) ثم حدّثي الصفحة."
        : "تعذّر تحديد موقعك. فعّلي «الموقع الدقيق» في الجوال."),
      { enableHighAccuracy: true, maximumAge: 0, timeout: 20000 });
    return () => navigator.geolocation.clearWatch(id);
  }, [zone]);

  if (!zone) return <p className="alert alert-error">لم يُحدَّد موقع المركز بعد، فلا يمكن التحضير. تحدّده الإدارة من إعدادات المركز.</p>;

  const d = fix ? distance(fix, zone) : null;
  const inside = !!fix && fix.accuracy <= MAX_ACCURACY && d !== null && d <= zone.radius + Math.min(fix.accuracy, SLACK);
  const label = open ? "سجّلي انصرافك" : "سجّلي حضورك";

  return (
    <div className="space-y-3">
      <div aria-live="polite" className="text-sm">
        {geoError ? <p className="text-bad">{geoError}</p>
          : !fix ? <p className="text-muted">جارٍ تحديد موقعك…</p>
          : fix.accuracy > MAX_ACCURACY ? <p className="text-bad">دقة الموقع ضعيفة (±{Math.round(fix.accuracy)} م). فعّلي «الموقع الدقيق».</p>
          : inside ? <p className="text-ok">أنتِ داخل نطاق المركز.</p>
          : <p className="text-bad">أنتِ خارج نطاق المركز (على بعد {d} م تقريباً). يفتح الزر عند دخولك.</p>}
      </div>
      <button type="button" disabled={!inside || pending} className="btn btn-primary w-full py-4 text-lg disabled:opacity-50"
        onClick={() => start(async () => {
          const f = last.current;
          if (!f) return;
          const r = await punchAction({ lat: f.lat, lng: f.lng, accuracy: f.accuracy }).catch((): PunchReply => ({ ok: false, error: "انقطع الاتصال. حاولي مرة أخرى." }));
          setReply(r);
          if (r.ok) router.refresh();
        })}>
        {pending ? "جارٍ التسجيل…" : label}
      </button>
      {reply && !reply.ok && <p role="alert" className="alert alert-error">{reply.error}</p>}
      {reply && reply.ok && (
        <p role="status" className="alert alert-ok">
          {reply.kind === "in" ? "سُجّل حضورك" : "سُجّل انصرافك"} الساعة {new Date(reply.at).toLocaleTimeString("ar-SA-u-nu-latn", { hour: "numeric", minute: "2-digit", timeZone: "Asia/Riyadh" })}
          {reply.kind === "in" && reply.late_min > 0 ? ` (متأخرة ${reply.late_min} دقيقة)` : ""}.
        </p>
      )}
    </div>
  );
}
