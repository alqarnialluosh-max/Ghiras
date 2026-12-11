"use client";
import { useCallback, useEffect, useRef, useState, useTransition } from "react";
import { timeLabel } from "@/lib/time";
import { absentAction, exceptionPickupAction, manualAction, pickupAction, scanAction, type StationReply } from "./actions";

type Props = { canException: boolean; roster: { id: string; name: string; status: string | null }[] };

/** Short feedback a person at the door notices without looking: a beep and, on phones, a vibration. */
function feedback(good: boolean) {
  try {
    const ctx = new (window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext)();
    const o = ctx.createOscillator(); const g = ctx.createGain();
    o.frequency.value = good ? 880 : 220; g.gain.value = 0.08;
    o.connect(g); g.connect(ctx.destination); o.start(); o.stop(ctx.currentTime + (good ? 0.12 : 0.35));
  } catch { /* no audio */ }
  try { navigator.vibrate?.(good ? 60 : [80, 60, 80]); } catch { /* no vibration */ }
}

type Item = { id: number; r: StationReply };
const isOpenPickup = (r: StationReply) => r.ok && "result" in r && r.result.kind === "pickup";
const childOf = (r: StationReply) => (r.ok && "result" in r ? r.result.child_id : null);
const LOST: StationReply = { ok: false, error: "انقطع الاتصال. امسحي السوار مرة أخرى." };

export function Station({ canException, roster }: Props) {
  // newest first: the latest message plus any pickup cards still waiting for a choice (a busy door scans several children)
  const [items, setItems] = useState<Item[]>([]);
  const [waiting, setWaiting] = useState(0);
  const [camera, setCamera] = useState(false);
  const [manual, setManual] = useState("");
  const input = useRef<HTMLInputElement>(null);
  const video = useRef<HTMLVideoElement>(null);
  const queue = useRef<(() => Promise<StationReply>)[]>([]);
  const busy = useRef(false);
  const seq = useRef(0);

  const push = useCallback((r: StationReply) => {
    feedback(r.ok && !("result" in r && r.result.kind === "already_out"));
    // one card per child: a new scan of the same child replaces (and moves up) the old card; other waiting cards stay
    const cid = childOf(r);
    setItems((xs) => [{ id: ++seq.current, r }, ...xs.filter((x) => isOpenPickup(x.r) && childOf(x.r) !== cid)]);
    setTimeout(() => input.current?.focus(), 50);
  }, []);
  const replace = useCallback((id: number, r: StationReply) => {
    feedback(r.ok);
    setItems((xs) => xs.map((x) => (x.id === id ? { id, r } : x)).filter((x) => x.id === id || isOpenPickup(x.r) || x === xs[0]));
    setTimeout(() => input.current?.focus(), 50);
  }, []);

  // one request at a time, in the order scanned; a failure never blocks the next scan
  const pump = useCallback(async () => {
    if (busy.current) return;
    busy.current = true;
    try {
      for (let job = queue.current.shift(); job; job = queue.current.shift()) {
        setWaiting(queue.current.length + 1);
        let r: StationReply;
        try { r = await job(); } catch { r = LOST; }
        push(r);
      }
    } finally { busy.current = false; setWaiting(0); }
  }, [push]);
  const enqueue = useCallback((job: () => Promise<StationReply>) => {
    if (queue.current.length >= 10) { push({ ok: false, error: "انتظري لحظة حتى تُسجَّل المسحات السابقة." }); return; }
    queue.current.push(job); void pump();
  }, [pump, push]);
  const submit = useCallback((raw: string, method: "scanner" | "camera") => {
    if (raw.trim()) enqueue(() => scanAction(raw, method));
  }, [enqueue]);

  // Keep the scanner field focused: scanners type into whatever has focus.
  useEffect(() => {
    const keep = () => { if (!camera && document.activeElement?.tagName !== "INPUT" && document.activeElement?.tagName !== "SELECT" && document.activeElement?.tagName !== "TEXTAREA") input.current?.focus(); };
    const t = setInterval(keep, 1500);
    return () => clearInterval(t);
  }, [camera]);

  // Camera scanning (works on iPhone and Android): decode frames with jsQR.
  useEffect(() => {
    if (!camera) return;
    let stream: MediaStream | null = null;
    let stop = false;
    const seen = new Map<string, number>();   // the same bracelet held in front of the camera counts once per 15 s
    (async () => {
      try {
        const { default: jsQR } = await import("jsqr");
        stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: "environment" }, audio: false });
        if (!video.current) return;
        video.current.srcObject = stream;
        await video.current.play();
        const canvas = document.createElement("canvas");
        const ctx = canvas.getContext("2d", { willReadFrequently: true });
        const tick = () => {
          if (stop || !video.current || !ctx) return;
          const v = video.current;
          if (v.videoWidth) {
            const w = 480, h = Math.round((v.videoHeight / v.videoWidth) * w);
            canvas.width = w; canvas.height = h;
            ctx.drawImage(v, 0, 0, w, h);
            const code = jsQR(ctx.getImageData(0, 0, w, h).data, w, h, { inversionAttempts: "dontInvert" });
            const now = Date.now();
            if (code?.data && now - (seen.get(code.data) ?? 0) > 15_000) { seen.set(code.data, now); submit(code.data, "camera"); }
          }
          setTimeout(tick, 220);
        };
        tick();
      } catch {
        push({ ok: false, error: "تعذّر فتح الكاميرا. اسمحي للمتصفح بالكاميرا، أو استخدمي قارئ الباركود أو التسجيل اليدوي." });
        setCamera(false);
      }
    })();
    return () => { stop = true; stream?.getTracks().forEach((t) => t.stop()); };
  }, [camera, submit, push]);

  return (
    <div className="space-y-4">
      <div className="panel p-5">
        <label htmlFor="scan" className="font-medium">امسحي السوار بقارئ الباركود</label>
        <input id="scan" ref={input} autoFocus autoComplete="off" spellCheck={false} dir="ltr" placeholder="جاهز للمسح…"
          className="input mt-2 text-center font-mono"
          onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); const v = e.currentTarget.value; e.currentTarget.value = ""; submit(v, "scanner"); } }} />
        <div className="mt-3 flex flex-wrap gap-2">
          <button type="button" className="btn btn-ghost btn-sm" onClick={() => setCamera((c) => !c)}>{camera ? "إيقاف الكاميرا" : "المسح بكاميرا الجوال"}</button>
          <form className="flex flex-wrap gap-2" onSubmit={(e) => { e.preventDefault(); if (manual) { const id = manual; setManual(""); enqueue(() => manualAction(id)); } }}>
            <label htmlFor="manual-child" className="sr-only">تسجيل يدوي</label>
            <select id="manual-child" className="input min-w-[16rem] flex-1 sm:max-w-sm" value={manual} onChange={(e) => setManual(e.target.value)}>
              <option value="">تسجيل يدوي (بدون سوار)</option>
              {roster.map((c) => <option key={c.id} value={c.id}>{c.name}{c.status ? ` · ${c.status}` : ""}</option>)}
            </select>
            <button className="btn btn-ghost btn-sm" type="submit" disabled={!manual}>تسجيل</button>
          </form>
        </div>
        {camera && <video ref={video} playsInline muted className="mt-3 w-full max-w-sm rounded-xl bg-black" aria-label="الكاميرا" />}
        {waiting > 0 && <p className="mt-3 text-sm text-muted" role="status">جارٍ التسجيل…{waiting > 1 ? ` (${waiting} بالانتظار)` : ""}</p>}
      </div>

      {items.map(({ id, r }) => (
        <div key={id}>
          {!r.ok && <p role="alert" className="alert alert-error text-lg">{r.error}</p>}
          {r.ok && "done" in r && <p role="status" className="alert alert-ok text-lg">{r.done}</p>}
          {r.ok && "result" in r && <ResultCard r={r.result} canException={canException} onDone={(x) => replace(id, x)} />}
        </div>
      ))}
    </div>
  );
}

function ResultCard({ r, canException, onDone }: { r: Extract<StationReply, { result: unknown }>["result"]; canException: boolean; onDone: (x: StationReply) => void }) {
  const [pending, start] = useTransition();
  const [other, setOther] = useState(false);
  const [receiver, setReceiver] = useState("");
  const [note, setNote] = useState("");
  const time = (d: Date) => timeLabel(new Date(d));

  if (r.kind === "checked_in") {
    return (
      <div role="status" className="panel border-[#9fd8bd] bg-[#e3f4ec] p-5">
        <p className="text-2xl font-medium">✓ {r.name}</p>
        <p className="mt-1">سُجّل الحضور{r.late ? " (متأخر)" : ""}.</p>
        {r.alert && <p className="alert alert-error mt-3"><strong>تنبيه صحي:</strong> {r.alert}</p>}
      </div>
    );
  }
  if (r.kind === "already_out") {
    return <p role="alert" className="alert alert-error text-lg">{r.name}: سُجّل انصرافه الساعة {time(r.at)}{r.by ? ` بواسطة ${r.by}` : ""}.</p>;
  }
  return (
    <div className="panel p-5" role="region" aria-label="تسليم الطفل">
      <p className="text-2xl font-medium">{r.name}</p>
      <p className="mt-1 text-muted">حاضر منذ {time(r.since)}. من يستلمه؟ اختاري الشخص الواقف أمامك فقط.</p>
      {r.alert && <p className="alert alert-error mt-3"><strong>تنبيه صحي:</strong> {r.alert}</p>}
      <div className="mt-4 grid gap-2 sm:grid-cols-2">
        {r.contacts.map((c) => (
          <button key={c.id} type="button" disabled={pending} className="btn btn-ghost justify-start border-[1.5px] border-line py-3 text-start"
            onClick={() => start(async () => onDone(await pickupAction(r.child_id, c.id).catch(() => LOST)))}>
            <span className="font-medium">{c.name}</span> <span className="text-sm text-muted">({c.relation})</span>
          </button>
        ))}
        <button type="button" className="btn btn-ghost justify-start py-3 text-bad" onClick={() => setOther(true)}>شخص غير موجود في القائمة</button>
      </div>
      {other && (
        <div className="mt-4 rounded-xl border border-[#f0c9cd] p-4">
          <p className="font-medium text-bad">لا تسلّمي الطفل لشخص غير مخوّل.</p>
          <p className="mt-1 text-sm">اتصلي بولي الأمر الأساسي من ملف الطفل. {canException ? "إذا وافق هاتفياً، سجّلي التسليم الاستثنائي:" : "إذا وافق، تسجّل الإدارة التسليم الاستثنائي."}</p>
          {canException && (
            <form className="mt-3 grid gap-2 sm:grid-cols-3" onSubmit={(e) => { e.preventDefault(); start(async () => onDone(await exceptionPickupAction(r.child_id, receiver, note).catch(() => LOST))); }}>
              <label className="sr-only" htmlFor="ex-r">اسم المستلم</label>
              <input id="ex-r" className="input" placeholder="اسم المستلم" value={receiver} onChange={(e) => setReceiver(e.target.value)} />
              <label className="sr-only" htmlFor="ex-n">كيف تم التأكد</label>
              <input id="ex-n" className="input" placeholder="من وافق ومتى (مثال: الأم هاتفياً 12:40)" value={note} onChange={(e) => setNote(e.target.value)} />
              <button className="btn btn-sm bg-bad text-white" type="submit" disabled={pending}>تسجيل تسليم استثنائي</button>
            </form>
          )}
        </div>
      )}
    </div>
  );
}

/** Register row: mark absent with an optional note (e.g. "the mother called"), notifying the primary guardian. */
export function AbsentButton({ childId, onDone }: { childId: string; onDone?: (r: StationReply) => void }) {
  const [pending, start] = useTransition();
  const [open, setOpen] = useState(false);
  const [note, setNote] = useState("");
  const [msg, setMsg] = useState<StationReply | null>(null);
  const report = (r: StationReply) => { setMsg(r); onDone?.(r); };
  if (!open) return <button type="button" className="btn btn-ghost btn-sm" onClick={() => setOpen(true)}>غياب</button>;
  return (
    <form className="inline-flex flex-wrap items-center gap-2" onSubmit={(e) => { e.preventDefault(); start(async () => report(await absentAction(childId, note).catch(() => LOST))); }}>
      <label className="sr-only" htmlFor={`an-${childId}`}>ملاحظة الغياب</label>
      <input id={`an-${childId}`} className="input h-9 max-w-[12rem] text-sm" placeholder="ملاحظة (اختياري)" value={note} onChange={(e) => setNote(e.target.value)} maxLength={200} />
      <button className="btn btn-ghost btn-sm text-bad" type="submit" disabled={pending}>تأكيد الغياب</button>
      {msg && !onDone && <span role={msg.ok ? "status" : "alert"} className={`text-sm ${msg.ok ? "text-ok" : "text-bad"}`}>{msg.ok ? ("done" in msg ? msg.done : "تم") : msg.error}</span>}
    </form>
  );
}

/** Register row actions for today: arrive / leave (with the pickup list) / late arrival — same rules as the station. */
export function RowActions({ childId, state, canException }: { childId: string; state: "none" | "present" | "absent" | "out"; canException: boolean }) {
  const [pending, start] = useTransition();
  const [reply, setReply] = useState<StationReply | null>(null);
  if (state === "out" && !reply) return null;
  const label = state === "none" ? "حضور" : state === "absent" ? "وصل متأخراً" : "انصراف";
  return (
    <div className="space-y-2">
      <span className="inline-flex flex-wrap gap-2">
        {state !== "out" && <button type="button" disabled={pending} className="btn btn-ghost btn-sm" onClick={() => start(async () => setReply(await manualAction(childId).catch(() => LOST)))}>{label}</button>}
        {state === "none" && <AbsentButton childId={childId} onDone={setReply} />}
      </span>
      {reply && !reply.ok && <p role="alert" className="text-sm text-bad">{reply.error}</p>}
      {reply && reply.ok && "done" in reply && <p role="status" className="text-sm text-ok">{reply.done}</p>}
      {reply && reply.ok && "result" in reply && reply.result.kind === "pickup" && <ResultCard r={reply.result} canException={canException} onDone={setReply} />}
      {reply && reply.ok && "result" in reply && reply.result.kind === "checked_in" && <p className="text-sm text-ok">سُجّل الحضور{reply.result.late ? " (متأخر)" : ""}.</p>}
    </div>
  );
}
