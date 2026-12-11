import QRCode from "qrcode";
import { requireCenterPerm } from "@/lib/auth";
import { currentCenter } from "@/lib/center";
import { braceletsForPrint, PRINT_LIMIT } from "@/lib/center-children";
import { site } from "@/config/site";
import { PrintButton } from "./PrintButton";

export const metadata = { title: "طباعة الأسوار", robots: { index: false } };

/**
 * Printable bracelet labels. The part that goes on the child carries only the QR, the centre's name and its emergency
 * number. The child's name is on a stub above the cut line, for the team to match labels to children, and is thrown away.
 */
export default async function PrintBracelets({ searchParams }: { searchParams: Promise<{ ids?: string; class?: string }> }) {
  const user = await requireCenterPerm("center.children.manage");
  const center = await currentCenter(user);
  if (!center) return <p className="alert alert-error">لا يوجد مركز.</p>;
  const sp = await searchParams;
  const { rows, truncated } = await braceletsForPrint(user, center.id, { ids: (sp.ids ?? "").split(",").slice(0, PRINT_LIMIT), classId: sp.class });
  const base = site.url.replace(/\/$/, "");
  const labels = await Promise.all(rows.map(async (r) => ({
    ...r,
    svg: await QRCode.toString(`${base}/k/${r.token}`, { type: "svg", margin: 1, errorCorrectionLevel: "M", color: { dark: "#1d1b2e", light: "#ffffff" } }),
  })));

  return (
    <div>
      <div className="mb-6 flex flex-wrap items-center justify-between gap-3 print:hidden">
        <div>
          <h1 className="text-2xl">طباعة الأسوار ({labels.length})</h1>
          <p className="mt-1 text-sm text-muted">قصّ على الخط المتقطع: الجزء العلوي فيه اسم الطفل للفريق فقط ولا يُلصق على السوار.</p>
        </div>
        <PrintButton />
      </div>
      {labels.length === 0 && <p className="panel p-8 text-center text-muted">لا توجد أسوار فعّالة للطباعة.</p>}
      {truncated && <p role="status" className="alert alert-error mb-4 print:hidden">تظهر أول {PRINT_LIMIT} سوار فقط. اطبع فصلاً فصلاً.</p>}
      <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 print:grid-cols-3 print:gap-2">
        {labels.map((l) => (
          <div key={l.child_id} className="break-inside-avoid rounded-lg border border-line bg-white text-center">
            <p className="px-2 pt-2 text-sm font-medium">{l.full_name}</p>
            <p className="px-2 pb-2 text-xs text-muted">{l.class_name ?? "بدون فصل"} · للفريق فقط</p>
            <div className="border-t-2 border-dashed border-line p-3">
              {/* eslint-disable-next-line react/no-danger -- SVG generated server-side from our own URL, no user input */}
              <div className="mx-auto w-32 [&_svg]:h-auto [&_svg]:w-full" dangerouslySetInnerHTML={{ __html: l.svg }} />
              <p className="mt-1 text-xs font-medium">{center.name}</p>
              {center.phone && <p className="text-xs" dir="ltr">{center.phone}</p>}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
