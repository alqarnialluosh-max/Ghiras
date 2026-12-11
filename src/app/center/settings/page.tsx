import { requireCenterPerm } from "@/lib/auth";
import { currentCenter } from "@/lib/center";
import { CenterForm } from "./CenterForm";

export default async function CenterSettings() {
  const user = await requireCenterPerm("center.settings");
  const center = await currentCenter(user);
  if (!center && user.role !== "admin") {
    return <p className="alert alert-error">لا يوجد مركز مرتبط بحسابك.</p>;
  }
  return (
    <>
      <h1 className="text-3xl">{center ? "إعدادات المركز" : "إنشاء المركز"}</h1>
      <p className="mb-8 mt-1 text-muted">الأوقات بتوقيت السعودية. الموقع ونصف القطر يحددان أين تستطيع الموظفات تسجيل حضورهن من الجوال.</p>
      <div className="panel p-6"><CenterForm center={center} /></div>
    </>
  );
}
