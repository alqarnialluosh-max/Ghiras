import type { Metadata } from "next";
import Link from "next/link";
import { localPhone } from "@/components/ContactLinks";
import { site } from "@/config/site";
import { PreregForm } from "./PreregForm";

export const metadata: Metadata = {
  title: "مركز غِراس — الطائف",
  description: "مركز غِراس في الطائف: رعاية وأنشطة تنموية صباحاً، وأنشطة مهارات مساءً، للأطفال حتى العاشرة. الافتتاح بعد عيد الفطر — التسجيل المبدئي متاح.",
};

const FEATURES: [string, string][] = [
  ["سوار برمز لكل طفل", "يُسجَّل حضور طفلكم وانصرافه بمسح سواره، ولا يحمل السوار أي بيانات عنه."],
  ["لا يُسلَّم إلا لمن تحددونه", "تحددون من يستلم طفلكم، ولا تُسلّمه المعلمة لغيرهم."],
  ["إشعار فوري عند الغياب", "إن لم يحضر طفلكم يصلكم إشعار، وتكتبون السبب برابط واحد."],
  ["تقارير منتظمة وشهرية", "ما تعلّمه طفلكم ومهاراته وملاحظات معلمته، تصلكم من منصة غِراس."],
  ["سلامة أولاً", "مسؤولة سلامة مدرّبة على الإسعافات الأولية، وخطة طوارئ وإخلاء نتدرّب عليها دورياً."],
  ["بياناتكم محمية", "البيانات مشفّرة، والمعلومات الصحية لا تُحفظ إلا بموافقتكم."],
];

export default function TaifCentre() {
  const wa = site.contact.phones[0];
  return (
    <>
      <section className="relative overflow-hidden">
        <div aria-hidden="true" className="pointer-events-none absolute -right-40 top-6 h-[480px] w-[480px] rounded-full bg-lav-100/70" />
        <div className="wrap relative py-14 md:py-20">
          <p className="mb-5 inline-flex items-center gap-2 rounded-full bg-sky-50 px-4 py-1.5 text-[.92rem] text-sky-700">
            قريباً في الطائف · الافتتاح بعد عيد الفطر بإذن الله
          </p>
          <h1 className="text-[2.6rem] leading-[1.25] md:text-[3.6rem]">مركز غِراس</h1>
          <p className="mt-5 max-w-[38rem] text-lg text-muted md:text-xl">
            مكان يومي آمن لطفلك: رعاية وأنشطة تنموية في الصباح، وأنشطة مهارات بعد المدرسة في المساء، مع معلمات متخصصات،
            ومنصة تطّلعون منها على حضوره وتقاريره.
          </p>
          <div className="mt-9 flex flex-wrap gap-3">
            <a href="#register" className="btn btn-primary">سجّل اهتمامك</a>
            <Link href="/#remote" className="btn btn-ghost">أفضّل التعليم عن بُعد</Link>
          </div>
        </div>
      </section>

      <section aria-labelledby="periods-h" className="bg-wash py-16 md:py-20">
        <div className="wrap">
          <h2 id="periods-h" className="text-3xl md:text-4xl">فترتان، وتختارون ما يناسبكم</h2>
          <div className="mt-8 grid gap-5 md:grid-cols-3">
            <article className="panel p-6">
              <h3 className="text-xl">الفترة الصباحية</h3>
              <p className="mt-1 text-sm text-muted">للأطفال من 3 إلى 6 سنوات</p>
              <p className="mt-4">رعاية وأنشطة تنموية وفق «منهج غِراس»: لغة وأرقام، ومهارات حركية واجتماعية، وقيم وعادات، ولعب هادف.</p>
            </article>
            <article className="panel p-6">
              <h3 className="text-xl">الفترة المسائية</h3>
              <p className="mt-1 text-sm text-muted">للأطفال حتى التاسعة</p>
              <p className="mt-4">أنشطة مهارات بعد المدرسة: قراءة وكتابة، ومهارات حساب، وتفكير وإبداع، في مجموعات صغيرة.</p>
            </article>
            <article className="panel p-6">
              <h3 className="text-xl">الفترتان</h3>
              <p className="mt-1 text-sm text-muted">يوم كامل</p>
              <p className="mt-4">لمن يحتاج طفله يوماً كاملاً معنا: صباحاً في برنامجه، ومساءً في أنشطة المهارات.</p>
            </article>
          </div>
        </div>
      </section>

      <section aria-labelledby="smart-h" className="wrap py-16 md:py-20">
        <h2 id="smart-h" className="max-w-2xl text-3xl md:text-4xl">مركز ذكي، وأنتم على اطّلاع دائم</h2>
        <ul className="mt-8 grid gap-x-8 gap-y-6 sm:grid-cols-2 lg:grid-cols-3">
          {FEATURES.map(([t, d]) => (
            <li key={t} className="border-r-[3px] border-lav-400 pr-4">
              <p className="font-medium">{t}</p>
              <p className="mt-1 text-[.97rem] text-muted">{d}</p>
            </li>
          ))}
        </ul>
      </section>

      <section id="register" aria-labelledby="register-h" className="scroll-mt-24 bg-wash py-16 md:py-20">
        <div className="wrap grid gap-10 md:grid-cols-[.8fr_1.2fr]">
          <div>
            <h2 id="register-h" className="text-3xl md:text-4xl">التسجيل المبدئي</h2>
            <p className="mt-4 text-lg text-muted">سجّلوا اهتمامكم الآن، ونتواصل معكم أولاً عند فتح التسجيل الرسمي.</p>
            <p className="mt-6 text-sm text-muted">
              لديكم سؤال؟ واتساب: <a href={`https://wa.me/${wa}`} target="_blank" rel="noopener noreferrer" dir="ltr" className="underline">{localPhone(wa)}</a>
            </p>
          </div>
          <div className="panel p-6 md:p-8"><PreregForm /></div>
        </div>
      </section>

      <section aria-labelledby="remote-h" className="wrap py-16">
        <div className="panel flex flex-wrap items-center justify-between gap-6 p-8">
          <div>
            <h2 id="remote-h" className="text-2xl">تسكنون خارج الطائف، أو تفضّلون التعليم من المنزل؟</h2>
            <p className="mt-2 text-muted">حصص غِراس الفردية عن بُعد في الرياضيات ولغتي والعلوم، من الأول الابتدائي إلى الثالث المتوسط.</p>
          </div>
          <Link href="/#remote" className="btn btn-primary">التعليم عن بُعد</Link>
        </div>
      </section>
    </>
  );
}
