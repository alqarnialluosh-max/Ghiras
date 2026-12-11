import { DashShell } from "@/components/DashShell";
import { requireCenterPerm } from "@/lib/auth";
import { canCenter, type CenterPermission } from "@/lib/permissions";

export const dynamic = "force-dynamic";
export const metadata = { title: "مركز غراس" };

/** Each item shows only to people holding its permission (the owner sees everything). */
const NAV: { href: string; label: string; perm?: CenterPermission; any?: CenterPermission[]; ownerOnly?: boolean }[] = [
  { href: "/center", label: "الرئيسية" },
  { href: "/center/attendance", label: "الحضور", perm: "center.attendance.children" },
  { href: "/center/children", label: "الأطفال", any: ["center.children.all", "center.children.manage", "center.attendance.children", "center.health.alerts"] },
  { href: "/center/staff", label: "الموظفات", perm: "center.staff.view" },
  { href: "/center/classes", label: "الفصول", perm: "center.classes" },
  { href: "/center/settings", label: "إعدادات المركز", perm: "center.settings" },
  { href: "/admin", label: "المنصة الأونلاين", ownerOnly: true },
];

export default async function CenterLayout({ children }: { children: React.ReactNode }) {
  const user = await requireCenterPerm();
  const nav = NAV.filter((n) => (n.ownerOnly ? user.role === "admin" : n.any ? canCenter(user, ...n.any) : !n.perm || canCenter(user, n.perm)))
    .map(({ href, label }) => ({ href, label }));
  return <DashShell user={user} nav={nav}>{children}</DashShell>;
}
