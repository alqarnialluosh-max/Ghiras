import { DashShell } from "@/components/DashShell";
import type { NavItem } from "@/components/SideNav";
import { redirect } from "next/navigation";
import { requireRole } from "@/lib/auth";
import { can, isCenterRole, type Permission } from "@/lib/permissions";

export const dynamic = "force-dynamic";

type L = { href: string; label: string; perm?: Permission; ownerOnly?: boolean };
/** The side menu, by section. Each link shows only to people holding its permission (the owner sees everything); empty sections disappear. */
const NAV: (L | { label: string; items: L[] })[] = [
  { href: "/admin", label: "الرئيسية" },
  { label: "العمليات اليومية", items: [
    { href: "/admin/approvals", label: "الاعتمادات" },
    { href: "/admin/requests", label: "طلبات الحجز", perm: "requests.manage" },
    { href: "/admin/bookings", label: "الحصص", perm: "sessions.view" },
    { href: "/admin/tickets", label: "الدعم الفني", perm: "tickets.handle" },
  ] },
  { label: "العملاء", items: [
    { href: "/admin/subscribers", label: "المشتركين", perm: "parents.view" },
    { href: "/admin/parents", label: "أولياء الأمور", perm: "parents.view" },
    { href: "/admin/subscriptions", label: "الاشتراكات", perm: "subscriptions.manage" },
    { href: "/admin/clients/new", label: "إنشاء حساب عميل", perm: "parents.manage" },
    { href: "/admin/insights", label: "استبيان التسجيل", perm: "insights.view" },
  ] },
  { label: "المعلمات", items: [
    { href: "/admin/teachers", label: "المعلمات", perm: "teachers.view" },
    { href: "/admin/teachers/stats", label: "حصص ومستحقات المعلمات", perm: "finance.view" },
  ] },
  { label: "المالية", items: [
    { href: "/admin/accounting", label: "المحاسبة", perm: "finance.view" },
    { href: "/admin/payments", label: "مدفوعات سلة", perm: "subscriptions.manage" },
    { href: "/admin/payouts", label: "صرف الأجور", perm: "finance.view" },
  ] },
  { label: "الإعدادات", items: [
    { href: "/admin/plans", label: "الأسعار والباقات", perm: "settings.manage" },
    { href: "/admin/staff", label: "فريق العمل", ownerOnly: true },
    { href: "/admin/salla", label: "ربط سلة", perm: "settings.manage" },
    { href: "/admin/teams", label: "الاجتماعات", perm: "settings.manage" },
    { href: "/admin/emails", label: "البريد", perm: "settings.manage" },
    { href: "/admin/audit", label: "السجل", perm: "audit.view" },
  ] },
  { href: "/center", label: "مركز غراس (الحضوري)", ownerOnly: true },
];

export default async function AdminLayout({ children }: { children: React.ReactNode }) {
  const user = await requireRole("admin", "staff");
  if (isCenterRole(user.staff_role)) redirect("/center");
  const shows = (n: L) => (n.ownerOnly ? user.role === "admin" : !n.perm || can(user, n.perm));
  const pick = (n: L) => ({ href: n.href, label: n.label });
  const nav = NAV.flatMap((n): NavItem[] => {
    if (!("items" in n)) return shows(n) ? [pick(n)] : [];
    const items = n.items.filter(shows).map(pick);
    return items.length === 0 ? [] : items.length === 1 ? items : [{ label: n.label, items }];
  });
  return <DashShell user={user} nav={nav}>{children}</DashShell>;
}
