import { DashShell } from "@/components/DashShell";
import { requireCenterPerm } from "@/lib/auth";
import { canCenter, type CenterPermission } from "@/lib/permissions";

export const dynamic = "force-dynamic";
export const metadata = { title: "مركز غراس" };

/** Each item shows only to people holding its permission (the owner sees everything). */
const NAV: { href: string; label: string; perm?: CenterPermission; any?: CenterPermission[]; ownerOnly?: boolean; staffOnly?: boolean }[] = [
  { href: "/center", label: "الرئيسية" },
  { href: "/center/me", label: "حضوري", staffOnly: true },
  { href: "/center/attendance", label: "الحضور", perm: "center.attendance.children" },
  { href: "/center/kiosk", label: "شاشة التحضير", any: ["center.attendance.children", "center.attendance.staff"] },
  { href: "/center/registrations", label: "التسجيلات المبدئية", perm: "center.children.manage" },
  { href: "/center/children", label: "الأطفال", any: ["center.children.all", "center.children.manage", "center.attendance.children", "center.health.alerts"] },
  { href: "/center/weekly", label: "التقرير الأسبوعي", perm: "center.development" },
  { href: "/center/monthly", label: "التقارير الشهرية", perm: "center.development" },
  { href: "/center/development/guide", label: "دليل المهارات", perm: "center.development.publish" },
  { href: "/center/staff", label: "الموظفات", perm: "center.staff.view" },
  { href: "/center/timesheet", label: "دوام الموظفات", perm: "center.attendance.staff" },
  { href: "/center/requests", label: "الطلبات", any: ["center.leave.decide", "center.staff.manage"] },
  { href: "/center/classes", label: "الفصول", perm: "center.classes" },
  { href: "/center/settings", label: "إعدادات المركز", perm: "center.settings" },
  { href: "/admin", label: "المنصة الأونلاين", ownerOnly: true },
];

export default async function CenterLayout({ children }: { children: React.ReactNode }) {
  const user = await requireCenterPerm();
  const nav = NAV.filter((n) => (n.ownerOnly ? user.role === "admin" : n.staffOnly ? user.role !== "admin"
    : n.any ? canCenter(user, ...n.any) : !n.perm || canCenter(user, n.perm)))
    .map(({ href, label }) => ({ href, label }));
  return <DashShell user={user} nav={nav}>{children}</DashShell>;
}
