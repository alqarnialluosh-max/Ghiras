import { Logo } from "@/components/Logo";
import { LEVELS, monthLabel, openDev, reportByToken, weekLabel } from "@/lib/center-development";
import { rateBlocked, rateLimit } from "@/lib/rate-limit";
import { ipHash } from "@/lib/request";

export const dynamic = "force-dynamic";
export const metadata = { title: "التقرير الشهري", robots: { index: false, follow: false }, referrer: "no-referrer" };

/** The family's private link from the email: a read-only monthly report. No health data, first name only. */
export default async function MonthlyReport({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  // only wrong links count (families behind a shared carrier IP can open theirs freely); once over, nothing is looked up
  const key = `report:miss:${await ipHash()}`;
  const ok = !(await rateBlocked(key, 20));
  const r = ok ? await reportByToken(token) : null;
  if (ok && !r) await rateLimit(key, 20, 600);
  if (!r) {
    return (
      <main className="grid min-h-dvh place-items-center bg-wash/60 p-6">
        <div className="panel w-full max-w-md p-8 text-center">
          <div className="mb-6 flex justify-center"><Logo href="/" /></div>
          <p>{ok ? "الرابط غير صالح أو انتهت صلاحيته. تواصل مع المركز مباشرة." : "محاولات كثيرة. حاول بعد قليل."}</p>
        </div>
      </main>
    );
  }
  const s = r.snapshot;
  const domains = [...new Set(s.skills.map((k) => k.domain))];
  const notes = s.notes.slice(-6);
  return (
    <main className="min-h-dvh bg-wash/60 px-4 py-10">
      <article className="mx-auto max-w-2xl space-y-6">
        <header className="panel p-8 text-center">
          <div className="mb-5 flex justify-center"><Logo href="/" /></div>
          <h1 className="text-3xl">تقرير {r.child} — {monthLabel(r.month)}</h1>
          <p className="mt-2 text-muted">{r.center}</p>
        </header>

        <section className="panel p-6" aria-labelledby="att">
          <h2 id="att" className="mb-4 text-xl">الحضور</h2>
          <dl className="grid grid-cols-3 gap-3 text-center">
            <div><dt className="text-sm text-muted">أيام الحضور</dt><dd className="font-display text-3xl">{s.attendance.present}</dd></div>
            <div><dt className="text-sm text-muted">أيام الغياب</dt><dd className="font-display text-3xl">{s.attendance.absent}</dd></div>
            <div><dt className="text-sm text-muted">أيام التأخر</dt><dd className="font-display text-3xl">{s.attendance.late}</dd></div>
          </dl>
        </section>

        <section className="panel p-6" aria-labelledby="sk">
          <h2 id="sk" className="mb-1 text-xl">المهارات هذا الشهر</h2>
          <p className="mb-4 text-sm text-muted">المستويات: {Object.values(LEVELS).join(" ← ")}</p>
          {s.skills.length === 0 ? <p className="text-muted">لم تُقيَّم مهارات هذا الشهر.</p> : domains.map((d) => (
            <div key={d} className="mb-4 last:mb-0">
              <h3 className="mb-2 font-medium">{d}</h3>
              <ul className="space-y-1.5">
                {s.skills.filter((k) => k.domain === d).map((k) => (
                  <li key={k.name} className="flex flex-wrap items-center justify-between gap-2 text-sm">
                    <span>{k.name}</span>
                    <span>
                      {k.before && k.before < k.level && <span className="text-muted">{LEVELS[k.before]} ← </span>}
                      <span className="chip chip-lav">{LEVELS[k.level]}</span>
                      {k.before && k.before < k.level && <span className="mr-1 text-ok">تقدّم</span>}
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </section>

        <section className="panel p-6" aria-labelledby="cm">
          <h2 id="cm" className="mb-3 text-xl">كلمة المعلمة</h2>
          <p className="whitespace-pre-line leading-8">{openDev(r.comment_enc)}</p>
        </section>

        {notes.length > 0 && (
          <section className="panel p-6" aria-labelledby="nt">
            <h2 id="nt" className="mb-3 text-xl">من التقارير الأسبوعية</h2>
            <ul className="space-y-2 text-sm">
              {notes.map((n) => <li key={n.day} className="whitespace-pre-line"><span className="text-muted">{weekLabel(n.day)}: </span>{openDev(n.note_enc)}</li>)}
            </ul>
          </section>
        )}
        <p className="text-center text-xs text-muted">هذا الرابط خاص بأسرة الطفل. لا تشاركه مع غيرك.</p>
      </article>
    </main>
  );
}
