import { Logo } from "@/components/Logo";
import { noticeByToken } from "@/lib/center-attendance";
import { rateLimit } from "@/lib/rate-limit";
import { ipHash } from "@/lib/request";
import { ReasonForm } from "./ReasonForm";

export const dynamic = "force-dynamic";
export const metadata = { title: "سبب الغياب", robots: { index: false, follow: false } };

/** The link in the absence email: the guardian picks the reason. No account needed; the link is single-use and expires. */
export default async function AbsenceReply({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const ok = await rateLimit(`absence:${await ipHash()}`, 60, 600);
  const n = ok ? await noticeByToken(token) : null;
  // once answered, expired or overtaken, the page says nothing about the child (the email may have been forwarded)
  return (
    <main className="grid min-h-dvh place-items-center bg-wash/60 p-6">
      <div className="panel w-full max-w-md p-8">
        <div className="mb-6 flex justify-center"><Logo href="/" /></div>
        {!ok && <p className="text-center">محاولات كثيرة. حاول بعد قليل.</p>}
        {ok && !n && <p className="text-center">الرابط غير صالح. تواصل مع المركز مباشرة.</p>}
        {n && n.replied && <p className="text-center">وصلنا ردك. شكراً لك.</p>}
        {n && !n.replied && n.arrived && <p className="text-center">سُجّل حضور طفلك بعد ذلك، فلا حاجة لذكر سبب. شكراً لك.</p>}
        {n && !n.replied && !n.arrived && n.expired && <p className="text-center">انتهت صلاحية الرابط. تواصل مع المركز مباشرة.</p>}
        {n && !n.replied && !n.arrived && !n.expired && (
          <>
            <h1 className="text-center text-xl">غياب {n.child} يوم {n.day}</h1>
            <p className="mt-2 text-center text-muted">{n.center} · {n.period === "morning" ? "الفترة الصباحية" : "الفترة المسائية"}</p>
            <ReasonForm token={token} />
          </>
        )}
      </div>
    </main>
  );
}
