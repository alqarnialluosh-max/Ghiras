import Link from "next/link";
import { getSessionUser, homeFor } from "@/lib/auth";
import { Logo } from "./Logo";
import { SiteMenu } from "./SiteMenu";

export async function SiteHeader() {
  const user = await getSessionUser().catch(() => null);
  return (
    <header className="sticky top-0 z-30 border-b border-line/70 bg-white/90 backdrop-blur">
      <div className="wrap flex h-[72px] items-center justify-between gap-4">
        <Logo height={46} />
        <SiteMenu />
        <div className="flex items-center gap-2">
          {user ? (
            <Link href={homeFor(user.role, user.staff_role)} className="btn btn-primary btn-sm">لوحتي</Link>
          ) : (
            <>
              <Link href="/login" className="btn btn-ghost btn-sm">دخول</Link>
              <Link href="/register" className="btn btn-primary btn-sm hidden sm:inline-flex">حساب جديد</Link>
            </>
          )}
        </div>
      </div>
    </header>
  );
}
