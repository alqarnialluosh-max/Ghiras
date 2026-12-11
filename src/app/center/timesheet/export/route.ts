import { requireCenterPerm } from "@/lib/auth";
import { audit } from "@/lib/audit";
import { currentCenter } from "@/lib/center";
import { hm, LEAVE_KINDS, timesheet } from "@/lib/center-staff-time";
import { canCenter, roleLabel } from "@/lib/permissions";
import { riyadhDateKey } from "@/lib/time";

/** The month's timesheet as a CSV that opens in Excel (UTF-8 with BOM) — the input for payroll. */
export async function GET(req: Request) {
  const user = await requireCenterPerm("center.attendance.staff");
  const center = await currentCenter(user);
  if (!center) return new Response("no centre", { status: 404 });
  const m = new URL(req.url).searchParams.get("month") ?? "";
  const thisMonth = riyadhDateKey(new Date()).slice(0, 7);
  const month = /^\d{4}-(0[1-9]|1[0-2])$/.test(m) && m <= thisMonth && m >= "2024-01" ? m : thisMonth;
  const seeSalary = canCenter(user, "center.finance.view");
  const { rows } = await timesheet(center, month);
  const cell = (v: string | number) => {
    const s = String(v);
    // no formulas from data (CSV injection) and proper quoting
    const safe = /^\s*[=+\-@]/.test(s) || /^[\t\r\n]/.test(s) ? `'${s}` : s;
    return `"${safe.replace(/"/g, '""')}"`;
  };
  const head = ["الموظفة", "المسمى", "المستوى", ...(seeSalary ? ["الراتب الشهري"] : []), "ساعات اليوم", "أيام الدوام المطلوبة", "أيام الحضور", "منها خارج أيام الدوام", "أيام الغياب",
    ...Object.values(LEAVE_KINDS).filter((k) => k !== "استئذان"), "دقائق الاستئذان", "الساعات المطلوبة", "الساعات الفعلية", "أيام التأخر", "دقائق التأخر", "انصراف غير مسجّل", "تصحيحات", "تحضير للمراجعة"];
  const lines = rows.map((r) => [r.full_name, r.job_title, roleLabel({ role: "staff", staff_role: r.staff_role, permissions: null }), ...(seeSalary ? [r.monthly_salary] : []),
    r.daily_hours, r.expected_days, r.present_days, r.extra_days, r.absent_days,
    ...Object.keys(LEAVE_KINDS).filter((k) => k !== "permission").map((k) => r.leave_days[k] ?? 0), r.permission_min,
    hm(r.expected_min), hm(r.worked_min), r.late_count, r.late_min, r.missing_out, r.corrections, r.flagged].map(cell).join(","));
  await audit("center.timesheet.export", "center", center.id, user.id, { month });
  return new Response("﻿" + [head.map(cell).join(","), ...lines].join("\r\n"), {
    headers: { "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": `attachment; filename="timesheet-${month}.csv"`, "Cache-Control": "no-store" },
  });
}
