"use client";
import QRCode from "qrcode";
import { useEffect, useState } from "react";
import { kioskCodeAction } from "../me/actions";

/** Big QR that changes every 30 s. Staff scan it from their phone to check in or out. */
export function KioskCode({ base }: { base: string }) {
  const [svg, setSvg] = useState<string | null>(null);
  const [left, setLeft] = useState(30);
  const [error, setError] = useState(false);
  const [code, setCode] = useState<string | null>(null);

  useEffect(() => {
    let stop = false, timer: ReturnType<typeof setTimeout> | undefined;
    const load = async () => {
      try {
        const r = await kioskCodeAction();
        if (stop) return;
        if (!r) { setError(true); return; }
        setCode(r.code);
        setSvg(await QRCode.toString(`${base}/center/me?c=${r.code}`, { type: "svg", margin: 1, errorCorrectionLevel: "M" }));
        setError(false);
        const until = Date.now() + r.expiresIn;
        const tick = () => { const s = Math.max(0, Math.ceil((until - Date.now()) / 1000)); setLeft(s); if (s > 0 && !stop) timer = setTimeout(tick, 500); };
        tick();
        timer = setTimeout(load, r.expiresIn + 300);
      } catch {
        setError(true);
        if (!stop) timer = setTimeout(load, 5000);   // keep trying after a network blip
      }
    };
    load();
    return () => { stop = true; if (timer) clearTimeout(timer); };
  }, [base]);

  return (
    <div className="flex flex-col items-center gap-4">
      {/* the svg comes from our own QR library, not from user input */}
      {svg ? <div role="img" aria-label="رمز التحضير" data-code={code ?? ""} className="w-full max-w-md rounded-2xl bg-white p-4" dangerouslySetInnerHTML={{ __html: svg }} />
        : <div className="grid aspect-square w-full max-w-md place-items-center rounded-2xl bg-wash text-muted">جارٍ التحميل…</div>}
      <p className="text-lg" aria-live="polite">{error ? <span className="text-bad">انقطع الاتصال، جارٍ إعادة المحاولة…</span> : <>يتغير بعد <span className="font-display text-2xl">{left}</span> ثانية</>}</p>
    </div>
  );
}
