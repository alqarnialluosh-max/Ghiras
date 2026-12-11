import { redirect } from "next/navigation";
import { getSessionUser } from "@/lib/auth";
import { currentCenter } from "@/lib/center";
import { getChild, logScan, resolveBracelet } from "@/lib/center-children";
import { isCenterRole } from "@/lib/permissions";
import { rateLimit } from "@/lib/rate-limit";
import { ipHash } from "@/lib/request";
import { Logo } from "@/components/Logo";

export const dynamic = "force-dynamic";
export const metadata = { title: "سوار غراس", robots: { index: false, follow: false } };

function Card({ children }: { children: React.ReactNode }) {
  return (
    <main className="grid min-h-dvh place-items-center bg-wash/60 p-6">
      <div className="panel w-full max-w-sm p-8 text-center">
        <div className="mb-6 flex justify-center"><Logo href="/" /></div>
        {children}
      </div>
    </main>
  );
}

/**
 * The address inside every bracelet QR. Signed-in staff of that centre go to the child's file (as far as their
 * permissions reach). Everyone else sees only the centre's name and emergency number — never anything about the child.
 */
export default async function BraceletScan({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const ip = await ipHash();
  const user = await getSessionUser();
  const staff = user && (user.role === "admin" || (user.role === "staff" && isCenterRole(user.staff_role)));
  // Signed-in centre staff are never throttled here (they scan all day, and a flood must not lock them out).
  // Everyone else: per address, plus a global ceiling so a flood can't grow the undeletable scan log without bound.
  if (!staff && (!(await rateLimit(`scan:${ip}`, 30, 60)) || !(await rateLimit("scan:public", 600, 60)))) {
    return <Card><p>محاولات كثيرة. حاول بعد دقيقة.</p></Card>;
  }
  const b = await resolveBracelet(token);
  if (!b) {
    await logScan(null, user?.id ?? null, "unknown", ip);
    return <Card><h1 className="text-xl">رمز غير معروف</h1><p className="mt-2 text-muted">هذا الرمز لا يخص أي سوار من أسوار غراس.</p></Card>;
  }
  if (b.revoked) {
    await logScan(b.id, user?.id ?? null, "revoked", ip);
    return (
      <Card>
        <h1 className="text-xl">{b.center_name}</h1>
        <p className="mt-2 text-muted">هذا السوار موقوف.</p>
        {b.center_phone && <a href={`tel:${b.center_phone}`} dir="ltr" className="btn btn-primary mt-6">{b.center_phone}</a>}
      </Card>
    );
  }
  if (staff) {
    const center = await currentCenter(user, b.center_id);
    if (center?.id === b.center_id) {
      const child = await getChild(user, center.id, b.child_id);
      if (child) {
        await logScan(b.id, user.id, "staff", ip);
        redirect(`/center/children/${child.id}?via=scan&c=${center.id}`);
      }
      await logScan(b.id, user.id, "limited", ip);
      return (
        <Card>
          <h1 className="text-xl">طفل من {center.name}</h1>
          <p className="mt-2 text-muted">هذا الطفل ليس ضمن فصلك. سلّميه للإدارة أو الاستقبال.</p>
        </Card>
      );
    }
  }
  await logScan(b.id, user?.id ?? null, "public", ip);
  return (
    <Card>
      <h1 className="text-xl">{b.center_name}</h1>
      <p className="mt-3 text-muted">هذا الطفل من أطفال المركز. إن وجدته وحده، فاتصل بالمركز وابقَ معه في مكان آمن.</p>
      {b.center_phone && <a href={`tel:${b.center_phone}`} dir="ltr" className="btn btn-primary mt-6">اتصل بالمركز {b.center_phone}</a>}
    </Card>
  );
}
