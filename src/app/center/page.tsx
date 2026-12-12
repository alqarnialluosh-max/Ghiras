import Link from "next/link";
import { requireCenterPerm } from "@/lib/auth";
import { currentCenter, levelLabel, listClasses, listStaff, myEmployment } from "@/lib/center";
import { canCenter, centerPermissionsOf, CENTER_PERMISSIONS } from "@/lib/permissions";
import { preregCounts } from "@/lib/center-prereg";

const SHIFT: Record<string, string> = { morning: "الفترة الصباحية", evening: "الفترة المسائية", both: "الفترتان" };

export default async function CenterHome({ searchParams }: { searchParams: Promise<{ denied?: string }> }) {
  const user = await requireCenterPerm();
  const { denied } = await searchParams;
  const center = await currentCenter(user);

  if (!center) {
    return (
      <div className="panel mx-auto max-w-xl p-8 text-center">
        <h1 className="text-2xl">مركز غراس</h1>
        {user.role === "admin" ? (
          <>
            <p className="mt-3 text-muted">لم يُنشأ المركز بعد. ابدأ ببياناته وأوقاته وموقعه، ثم أضف الموظفات والفصول.</p>
            <Link href="/center/settings" className="btn btn-primary mt-6">إنشاء المركز</Link>
          </>
        ) : (
          <p className="mt-3 text-muted">حسابك غير مرتبط بمركز حالياً. تواصلي مع إدارة المركز.</p>
        )}
      </div>
    );
  }

  const emp = user.role === "admin" ? null : await myEmployment(user.id);
  const [staff, classes, prereg] = await Promise.all([
    canCenter(user, "center.staff.view") ? listStaff(center.id) : Promise.resolve(null),
    listClasses(center.id),
    canCenter(user, "center.children.manage") ? preregCounts() : Promise.resolve(null),
  ]);
  const mine = centerPermissionsOf(user);

  return (
    <>
      {denied && <p role="status" className="alert alert-error mb-6">ليست لديك صلاحية لهذه الصفحة. تواصلي مع المالك إن احتجتها.</p>}
      <div className="mb-8">
        <h1 className="text-3xl">{center.name}</h1>
        <p className="mt-1 text-muted">
          {center.city} · الصباحية {center.morning_start}–{center.morning_end} · المسائية {center.evening_start}–{center.evening_end}
        </p>
      </div>

      {emp && (
        <section className="panel mb-6 p-5">
          <h2 className="text-lg">وظيفتي</h2>
          <p className="mt-1">{emp.job_title} · {levelLabel(user.staff_role ?? "")} · {SHIFT[emp.shift]}</p>
          <p className="mt-3 text-sm text-muted">صلاحياتي: {mine.length ? mine.map((p) => CENTER_PERMISSIONS[p]).join("، ") : "حضوري وطلباتي فقط"}</p>
        </section>
      )}

      {prereg && prereg.new > 0 && (
        <Link href="/center/registrations?status=new" className="alert alert-ok mb-6 block">
          {prereg.new === 1 ? "تسجيل مبدئي جديد" : `${prereg.new} تسجيلات مبدئية جديدة`} من صفحة المركز في الموقع — تواصلي مع الأسر.
        </Link>
      )}
      {canCenter(user, "center.view") && <div className="grid gap-4 sm:grid-cols-3">
        {staff && (
          <Link href="/center/staff" className="panel p-5 hover:border-lav-300">
            <p className="text-sm text-muted">الموظفات على رأس العمل</p>
            <p className="mt-1 font-display text-3xl">{staff.length}</p>
          </Link>
        )}
        <div className="panel p-5">
          <p className="text-sm text-muted">الفصول</p>
          <p className="mt-1 font-display text-3xl">{classes.length}</p>
        </div>
        {user.role === "admin" && (center.lat === null) && (
          <Link href="/center/settings" className="panel border-[#e8cf9c] bg-[#fbf0dc] p-5">
            <p className="font-medium">حدّد موقع المركز</p>
            <p className="mt-1 text-sm text-muted">بدونه لا تستطيع الموظفات تسجيل الحضور من الجوال.</p>
          </Link>
        )}
      </div>}
    </>
  );
}
