import { DashShell } from "@/components/DashShell";
import type { NavItem } from "@/components/SideNav";
import { requireCenterPerm } from "@/lib/auth";
import { canCenter, type CenterPermission } from "@/lib/permissions";

export const dynamic = "force-dynamic";
export const metadata = { title: "مركز غراس" };

type Link_ = { href: string; label: string; perm?: CenterPermission; any?: CenterPermission[]; ownerOnly?: boolean; staffOnly?: boolean };
/** The side menu, by section. Each link shows only to people holding its permission (the owner sees everything); empty sections disappear. */
const NAV: (Link_ | { label: string; items: Link_[] })[] = [
  { href: "/center", label: "الرئيسية" },
  { label: "أنا", items: [
    { href: "/center/me", label: "حضوري", staffOnly: true },
    { href: "/center/plan", label: "خطتي التطويرية", staffOnly: true },
    { href: "/center/record", label: "سجلّي", staffOnly: true },
  ] },
  { label: "اليوم", items: [
    { href: "/center/attendance", label: "حضور الأطفال", perm: "center.attendance.children" },
    { href: "/center/kiosk", label: "شاشة التحضير", any: ["center.attendance.children", "center.attendance.staff"] },
  ] },
  { label: "الأطفال", items: [
    { href: "/center/children", label: "ملفات الأطفال", any: ["center.children.all", "center.children.manage", "center.attendance.children", "center.health.alerts"] },
    { href: "/center/registrations", label: "التسجيلات المبدئية", perm: "center.children.manage" },
    { href: "/center/classes", label: "الفصول", perm: "center.classes" },
  ] },
  { label: "النمو والتقارير", items: [
    { href: "/center/weekly", label: "التقرير الأسبوعي", perm: "center.development" },
    { href: "/center/monthly", label: "التقارير الشهرية", perm: "center.development" },
    { href: "/center/development/guide", label: "دليل المهارات", perm: "center.development.publish" },
  ] },
  { label: "الموظفات", items: [
    { href: "/center/staff", label: "الموظفات", perm: "center.staff.view" },
    { href: "/center/timesheet", label: "دوام الموظفات", perm: "center.attendance.staff" },
    { href: "/center/requests", label: "الطلبات", any: ["center.leave.decide", "center.staff.manage"] },
    { href: "/center/staff/development", label: "التطوير المهني", perm: "center.staff.view" },
    { href: "/center/accountability", label: "المساءلة والتقدير", perm: "center.accountability" },
  ] },
  { label: "الحوكمة والجودة", items: [
    { href: "/center/policies", label: "السياسات والأنظمة" },
    { href: "/center/structure", label: "الهيكل التنظيمي" },
    { href: "/center/policies/record", label: "سجل الإقرارات", any: ["center.staff.manage", "center.accountability"] },
    { href: "/center/accountability/catalog", label: "جدول المخالفات والمكافآت" },
  ] },
  { label: "الإدارة", items: [
    { href: "/center/settings", label: "إعدادات المركز", perm: "center.settings" },
    { href: "/admin", label: "المنصة الأونلاين", ownerOnly: true },
  ] },
];

export default async function CenterLayout({ children }: { children: React.ReactNode }) {
  const user = await requireCenterPerm();
  const shows = (n: Link_) => (n.ownerOnly ? user.role === "admin" : n.staffOnly ? user.role !== "admin"
    : n.any ? canCenter(user, ...n.any) : !n.perm || canCenter(user, n.perm));
  const pick = (n: Link_) => ({ href: n.href, label: n.label });
  const nav = NAV.flatMap((n): NavItem[] => {
    if (!("items" in n)) return shows(n) ? [pick(n)] : [];
    const items = n.items.filter(shows).map(pick);
    return items.length === 0 ? [] : items.length === 1 ? items : [{ label: n.label, items }];
  });
  return <DashShell user={user} nav={nav}>{children}</DashShell>;
}
