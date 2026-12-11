import { requireCenterPerm } from "@/lib/auth";
import { currentCenter } from "@/lib/center";
import { site } from "@/config/site";
import { KioskCode } from "./KioskCode";

export default async function Kiosk() {
  const user = await requireCenterPerm("center.attendance.children", "center.attendance.staff");
  const center = await currentCenter(user);
  if (!center) return <p className="alert alert-error">لا يوجد مركز بعد.</p>;
  return (
    <div className="mx-auto max-w-xl text-center">
      <h1 className="text-3xl">شاشة التحضير</h1>
      <p className="mt-2 text-muted">اتركي هذه الصفحة مفتوحة على جهاز الاستقبال. تمسح الموظفة الرمز من «حضوري» في جوالها عند الحضور والانصراف.</p>
      <div className="panel mt-6 p-6"><KioskCode base={site.url.replace(/\/$/, "")} /></div>
      <p className="mt-4 text-sm text-muted">الرمز صالح دقيقة واحدة فقط، فتصويره وإرساله لا يفيد.</p>
    </div>
  );
}
