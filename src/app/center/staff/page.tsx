import { Disclosure } from "@/components/Disclosure";
import { requireCenterPerm } from "@/lib/auth";
import { currentCenter, levelLabel, listStaff, mayAssignLevel } from "@/lib/center";
import { CENTER_ROLE_KEYS, centerPermissionsOf } from "@/lib/permissions";
import { riyadhDateKey } from "@/lib/time";
import { canCenter } from "@/lib/permissions";
import { AddCenterStaffForm, EditCenterStaffForm, EndEmploymentForm, PermissionsForm, RevealIdForm } from "./StaffForms";

const CONTRACT: Record<string, string> = { flexible: "مرن", full_time: "دوام كامل", part_time: "دوام جزئي" };
const SHIFT: Record<string, string> = { morning: "صباحية", evening: "مسائية", both: "الفترتان" };

export default async function CenterStaffPage({ searchParams }: { searchParams: Promise<{ done?: string; ended?: string }> }) {
  const user = await requireCenterPerm("center.staff.view");
  const { done, ended } = await searchParams;
  const center = await currentCenter(user);
  if (!center) return <p className="alert alert-error">لا يوجد مركز بعد.</p>;
  const staff = await listStaff(center.id, ended === "1");
  const manage = canCenter(user, "center.staff.manage");
  const owner = user.role === "admin";
  const levels = CENTER_ROLE_KEYS.filter((k) => mayAssignLevel(user, k));
  const seeSalary = canCenter(user, "center.finance.view");
  const today = riyadhDateKey(new Date());
  const mine = centerPermissionsOf(user) as string[];
  const mayEdit = (s: { staff_role: string; permissions: string[] | null }) => owner ||
    (mayAssignLevel(user, s.staff_role) && centerPermissionsOf({ role: "staff", staff_role: s.staff_role, permissions: s.permissions }).every((p) => mine.includes(p)));

  return (
    <>
      <div className="mb-8 flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-3xl">الموظفات</h1>
          <p className="mt-1 text-muted">كل موظفة تأخذ صلاحيات مستواها الوظيفي تلقائياً، ويستطيع المالك وحده تخصيصها لكل شخص. تغيير المستوى يعيد صلاحياتها إلى قالب المستوى الجديد.</p>
        </div>
        <a href={ended === "1" ? "/center/staff" : "/center/staff?ended=1"} className="btn btn-ghost btn-sm">
          {ended === "1" ? "إخفاء من انتهت خدمتهن" : "عرض من انتهت خدمتهن"}
        </a>
      </div>
      {done === "ended" && <p role="status" className="alert alert-ok mb-6">أُنهيت الخدمة وأُوقف الحساب. سجلها محفوظ ويظهر في «من انتهت خدمتهن».</p>}

      {manage && (
        <Disclosure summary="إضافة موظفة" initialOpen={staff.length === 0}>
          {levels.length ? <AddCenterStaffForm centerId={center.id} owner={owner} levels={levels} today={today} />
            : <p className="text-sm text-muted">لا يوجد مستوى وظيفي يمكنك إسناده بصلاحياتك الحالية. الإضافة عن طريق المالك.</p>}
        </Disclosure>
      )}

      {staff.length === 0 ? (
        <p className="panel p-8 text-center text-muted">لا توجد موظفات بعد.</p>
      ) : (
        <ul className="space-y-3">
          {staff.map((s) => (
            <li key={s.id} className="panel p-5">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <p className="font-medium">{s.full_name} <span className="chip chip-lav ms-2">{levelLabel(s.staff_role)}</span>
                    {s.permissions && <span className="chip chip-sky ms-2">صلاحيات مخصصة</span>}
                    {s.ended_on && <span className="chip chip-bad ms-2">انتهت الخدمة</span>}
                  </p>
                  <p className="mt-1 text-sm text-muted" dir="auto">{s.job_title} · {CONTRACT[s.contract_type]} · {SHIFT[s.shift]} · {Number(s.daily_hours)} ساعات يومياً · <span dir="ltr">{s.email}</span></p>
                  <p className="mt-1 text-sm">
                    {seeSalary && <>الراتب: {Number(s.monthly_salary).toLocaleString("en-US")} ريال · </>}المباشرة <span dir="ltr">{s.hired_on}</span>
                    {s.ended_on && <> · انتهت <span dir="ltr">{s.ended_on}</span>: {s.end_reason}</>}
                  </p>
                </div>
              </div>
              {manage && !s.ended_on && s.user_id !== user.id && mayEdit(s) && (
                <details className="mt-4 border-t border-line pt-3">
                  <summary className="cursor-pointer text-sm font-medium text-lav-700">تعديل</summary>
                  <div className="mt-4 space-y-6">
                    <EditCenterStaffForm centerId={center.id} s={s} levels={levels} />
                    {owner && <PermissionsForm centerId={center.id} id={s.id} level={s.staff_role} custom={s.permissions} />}
                    {s.has_national_id && <RevealIdForm centerId={center.id} id={s.id} />}
                    <EndEmploymentForm centerId={center.id} id={s.id} today={today} />
                  </div>
                </details>
              )}
            </li>
          ))}
        </ul>
      )}
    </>
  );
}
