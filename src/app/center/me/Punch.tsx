"use client";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState, useTransition } from "react";
import { punchAction, type PunchReply } from "./actions";

type Zone = { lat: number; lng: number; radius: number } | null;
type Fix = { lat: number; lng: number; accuracy: number; at: number };
type Mode = "none" | "open" | "done";

const MAX_ACCURACY = 100, SLACK = 30, FIX_MAX_AGE = 30_000, CODE_MAX_AGE = 50_000;
function distance(a: { lat: number; lng: number }, b: { lat: number; lng: number }) {
  const R = 6371000, rad = (x: number) => (x * Math.PI) / 180;
  const h = Math.sin(rad(b.lat - a.lat) / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(rad(b.lng - a.lng) / 2) ** 2;
  return Math.round(2 * R * Math.asin(Math.min(1, Math.sqrt(h))));
}
const codeFrom = (raw: string) => raw.match(/[?&]c=([A-Za-z0-9_-]{16})(?:&|$)/)?.[1] ?? (/^[A-Za-z0-9_-]{16}$/.test(raw.trim()) ? raw.trim() : null);
const minutesAr = (n: number) => (n === 1 ? "دقيقة" : n === 2 ? "دقيقتان" : n <= 10 ? `${n} دقائق` : `${n} دقيقة`);

/**
 * Check-in/out: opens inside the centre's zone, then needs the reception screen's code (scanned here, or by the phone's
 * camera app which opens this page with it). The server checks device, code and position again and records its own time.
 */
export function Punch({ zone, mode: initialMode, lastOut, initialCode }: { zone: Zone; mode: Mode; lastOut: string | null; initialCode: string | null }) {
  const router = useRouter();
  const [fix, setFix] = useState<Fix | null>(null);
  const [geoError, setGeoError] = useState<string | null>(null);
  const [watchKey, setWatchKey] = useState(0);
  const [reply, setReply] = useState<PunchReply | null>(null);
  const [mode, setMode] = useState<Mode>(initialMode);
  const [scanning, setScanning] = useState(false);
  const [pending, start] = useTransition();
  const last = useRef<Fix | null>(null);
  const code = useRef<{ value: string; at: number } | null>(initialCode ? { value: initialCode, at: Date.now() } : null);
  const video = useRef<HTMLVideoElement>(null);
  const [, force] = useState(0);
  useEffect(() => setMode(initialMode), [initialMode]);
  const zLat = zone?.lat, zLng = zone?.lng;

  useEffect(() => {
    if (zLat === undefined) return;
    if (!("geolocation" in navigator)) { setGeoError("هذا المتصفح لا يدعم تحديد الموقع."); return; }
    const id = navigator.geolocation.watchPosition(
      (p) => { const f = { lat: p.coords.latitude, lng: p.coords.longitude, accuracy: p.coords.accuracy, at: Date.now() }; last.current = f; setFix(f); setGeoError(null); },
      (e) => { last.current = null; setFix(null); setGeoError(e.code === e.PERMISSION_DENIED
        ? "اسمحي لغراس بالوصول إلى موقعك: في الآيفون من الإعدادات ← الخصوصية ← خدمات الموقع ← Safari ← «أثناء الاستخدام»، وفي أندرويد من إعدادات الموقع في المتصفح."
        : "تعذّر تحديد موقعك. فعّلي «الموقع الدقيق» ثم أعيدي المحاولة."); },
      { enableHighAccuracy: true, maximumAge: 0, timeout: 20000 });
    return () => navigator.geolocation.clearWatch(id);
  }, [zLat, zLng, watchKey]);

  const send = useCallback((value: string) => {
    const f = last.current;
    const pos = f && Date.now() - f.at < FIX_MAX_AGE ? { lat: f.lat, lng: f.lng, accuracy: f.accuracy } : zone ? null : { lat: 0, lng: 0, accuracy: 9999 };
    if (!pos) { setReply({ ok: false, error: "انتظري حتى يُحدَّد موقعك ثم حاولي." }); return; }
    const intent = mode === "open" ? "out" : "in";
    start(async () => {
      const r = await punchAction(pos, intent, value).catch((): PunchReply => ({ ok: false, error: "انقطع الاتصال. حاولي مرة أخرى." }));
      code.current = null;
      setReply(r);
      if (r.ok) { setMode(r.kind === "in" ? "open" : "done"); router.refresh(); }
      else if (r.code === "stale") router.refresh();
    });
  }, [mode, zone, router]);

  // the in-page scanner (camera) for the reception code
  useEffect(() => {
    if (!scanning) return;
    let stream: MediaStream | null = null, stop = false;
    (async () => {
      try {
        const { default: jsQR } = await import("jsqr");
        stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: "environment" }, audio: false });
        if (!video.current) return;
        video.current.srcObject = stream; await video.current.play();
        const canvas = document.createElement("canvas"), ctx = canvas.getContext("2d", { willReadFrequently: true });
        const tick = () => {
          if (stop || !video.current || !ctx) return;
          const v = video.current;
          if (v.videoWidth) {
            const w = 480, h = Math.round((v.videoHeight / v.videoWidth) * w);
            canvas.width = w; canvas.height = h; ctx.drawImage(v, 0, 0, w, h);
            const qr = jsQR(ctx.getImageData(0, 0, w, h).data, w, h, { inversionAttempts: "dontInvert" });
            const c = qr?.data ? codeFrom(qr.data) : null;
            if (c) { setScanning(false); send(c); return; }
          }
          setTimeout(tick, 200);
        };
        tick();
      } catch {
        setScanning(false);
        setReply({ ok: false, error: "تعذّر فتح الكاميرا. امسحي رمز الشاشة بكاميرا الجوال العادية، فيفتح لك هذه الصفحة جاهزة." });
      }
    })();
    return () => { stop = true; stream?.getTracks().forEach((t) => t.stop()); };
  }, [scanning, send]);

  // a code that came in the link expires: re-render once it's too old so the button falls back to scanning
  useEffect(() => { const t = setTimeout(() => force((n) => n + 1), CODE_MAX_AGE); return () => clearTimeout(t); }, []);

  const fresh = !!fix && Date.now() - fix.at < FIX_MAX_AGE;
  const d = fresh && zone ? distance(fix!, zone) : null;
  const weak = fresh && fix!.accuracy > MAX_ACCURACY;
  const inside = !zone || (fresh && (weak || (d !== null && d <= zone.radius + Math.min(fix!.accuracy, SLACK))));
  const haveCode = !!code.current && Date.now() - code.current.at < CODE_MAX_AGE;

  if (mode === "done") {
    return (
      <div className="space-y-3">
        <p role="status" className="alert alert-ok">انصرفتِ{lastOut ? ` الساعة ${lastOut}` : ""}. يوماً طيباً!</p>
        <button type="button" className="btn btn-ghost btn-sm" onClick={() => { setReply(null); setMode("none"); }}>بدء دوام آخر اليوم</button>
      </div>
    );
  }
  const label = mode === "open" ? "سجّلي انصرافك" : "سجّلي حضورك";
  return (
    <div className="space-y-3">
      <div aria-live="polite" className="text-sm">
        {!zone ? <p className="text-muted">موقع المركز غير محدد؛ يكفي رمز شاشة التحضير.</p>
          : geoError ? <p className="text-bad">{geoError} <button type="button" className="underline" onClick={() => { setGeoError(null); setWatchKey((k) => k + 1); }}>إعادة المحاولة</button></p>
          : !fresh ? <p className="text-muted">جارٍ تحديد موقعك…</p>
          : weak ? <p className="text-muted">دقة الموقع ضعيفة داخل المبنى؛ يكفي مسح رمز شاشة التحضير.</p>
          : inside ? <p className="text-ok">أنتِ داخل نطاق المركز.</p>
          : <p className="text-bad">أنتِ خارج نطاق المركز (على بعد {d} م تقريباً). يفتح الزر عند دخولك.</p>}
        {haveCode && <p className="text-ok">رمز شاشة التحضير جاهز.</p>}
      </div>
      <button type="button" disabled={!inside || pending} className="btn btn-primary w-full py-4 text-lg disabled:opacity-50"
        onClick={() => { setReply(null); if (haveCode) send(code.current!.value); else setScanning(true); }}>
        {pending ? "جارٍ التسجيل…" : label}
      </button>
      {!haveCode && !pending && <p className="text-center text-sm text-muted">يفتح الكاميرا لتمسحي رمز «شاشة التحضير» في الاستقبال.</p>}
      {scanning && (
        <div className="space-y-2">
          <video ref={video} playsInline muted className="w-full rounded-xl bg-black" aria-label="الكاميرا" />
          <button type="button" className="btn btn-ghost btn-sm" onClick={() => setScanning(false)}>إلغاء</button>
        </div>
      )}
      {reply && !reply.ok && <p role="alert" className="alert alert-error">{reply.error}</p>}
      {reply && reply.ok && reply.kind === "in" && (
        <p role="status" className="alert alert-ok">
          سُجّل حضورك الساعة {new Date(reply.at).toLocaleTimeString("ar-SA-u-nu-latn", { hour: "numeric", minute: "2-digit", timeZone: "Asia/Riyadh" })}
          {reply.late_min > 0 ? ` (متأخرة ${minutesAr(reply.late_min)})` : ""}.
        </p>
      )}
    </div>
  );
}
