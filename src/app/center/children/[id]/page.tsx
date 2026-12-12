import Link from "next/link";
import { notFound } from "next/navigation";
import { Disclosure } from "@/components/Disclosure";
import { requireCenterPerm } from "@/lib/auth";
import { currentCenter, listClasses } from "@/lib/center";
import { ageLabel, childPrivate, getChild, listContacts, readHealth, classesLabel } from "@/lib/center-children";
import { one } from "@/lib/db";
import { displayPhone } from "@/lib/phone";
import { canCenter } from "@/lib/permissions";
import { dateTimeLabel, riyadhDateKey } from "@/lib/time";
import { braceletAction, contactOpAction, withdrawConsentAction } from "../actions";
import { AddContactForm, EditChildForm, HealthForm, WithdrawForm, EditContactForm } from "../ChildForms";

const DONE: Record<string, [string, string]> = {
  created: ["alert-ok", "سُجّل الطفل. أصدر له سواراً، وأضف بقية الأهل والملف الصحي."],
  withdrawn: ["alert-ok", "سُجّل الانسحاب وتوقف السوار. الملف محفوظ."],
  contact_removed: ["alert-ok", "أُزيل الشخص من قائمة الطفل (يبقى في السجل)."],
  primary_set: ["alert-ok", "تغيّر ولي الأمر الأساسي."],
  contact_error: ["alert-error", "تعذّر تنفيذ العملية على هذا الشخص."],
  bracelet_issued: ["alert-ok", "أُصدر سوار جديد. اطبعه وألبسه للطفل؛ أي سوار سابق توقف."],
  bracelet_revoked: ["alert-ok", "أُوقف السوار. لن يفتح شيئاً بعد الآن."],
  consent_withdrawn: ["alert-ok", "سُجّل سحب الموافقة. لم تعد البيانات الصحية تظهر لأحد حتى تُحفظ نسخة جديدة بموافقة."],
  err_child_left: ["alert-error", "انسحب هذا الطفل، وملفه للاطلاع فقط."],
  err_reason: ["alert-error", "اكتب سبب إيقاف السوار (3 أحرف على الأقل)."],
  err_no_bracelet: ["alert-error", "لا يوجد سوار فعّال لهذا الطفل."],
  err_primary_remove: ["alert-error", "لا يمكن إزالة ولي الأمر الأساسي. اجعل غيره أساسياً أولاً."],
  err_not_guardian: ["alert-error", "اختر ولي أمر مسجلاً ومخوّلاً بالاستلام."],
  err_not_found: ["alert-error", "الشخص أو الطفل غير موجود."],
  err_too_many: ["alert-error", "10 أشخاص كحد أقصى لكل طفل."],
  err_error: ["alert-error", "تعذّرت العملية. حدّث الصفحة وحاول مرة أخرى."],
};
const METHOD: Record<string, string> = { paper: "نموذج ورقي", in_person: "حضورياً", portal: "عبر البوابة" };

export default async function ChildPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ done?: string; c?: string }> }) {
  const user = await requireCenterPerm();
  const { id } = await params;
  const { done, c } = await searchParams;
  const center = await currentCenter(user, c);          // the owner may arrive from a scan of another centre's bracelet
  if (!center) notFound();
  const child = await getChild(user, center.id, id);
  if (!child) notFound();                       // not in this centre, or not in her classes
  const manage = canCenter(user, "center.children.manage") && !child.left_on;
  const [contacts, health, priv, classes, bracelet] = await Promise.all([
    listContacts(child.id), readHealth(user, child.id), childPrivate(user, center.id, child.id), manage ? listClasses(center.id) : Promise.resolve([]),
    one<{ issued_at: Date }>(`SELECT issued_at FROM center_bracelets WHERE child_id = $1 AND revoked_at IS NULL`, [child.id]),
  ]);
  const today = riyadhDateKey(new Date());
  const guardians = contacts.filter((c) => c.is_guardian).map((c) => ({ id: c.id, name: `${c.full_name} (${c.relation})` }));
  const h = health.health;

  return (
    <>
      <Link href="/center/children" className="text-sm text-lav-700 hover:underline">← الأطفال</Link>
      <div className="mb-6 mt-2">
        <h1 className="text-3xl">{child.full_name}
          {child.left_on && <span className="chip chip-bad ms-3 align-middle text-sm">منسحب منذ {child.left_on}</span>}
        </h1>
        <p className="mt-1 text-muted">{child.gender === "m" ? "ذكر" : "أنثى"} · {ageLabel(child.birth_date, today)} · {classesLabel(child)} · مسجّل منذ <span dir="ltr">{child.enrolled_on}</span></p>
        {priv?.left_reason && <p className="mt-1 text-sm">سبب الانسحاب: {priv.left_reason}</p>}
        {canCenter(user, "center.development") && (
          <Link href={`/center/children/${child.id}/growth`} className="btn btn-sky btn-sm mt-3">النمو والمهارات والتقارير</Link>
        )}
      </div>
      {done && DONE[done] && <p role="status" className={`alert ${DONE[done][0]} mb-6`}>{DONE[done][1]}</p>}

      {h?.alerts && (
        <p role="note" className="alert alert-error mb-6"><strong>تنبيه صحي:</strong> {h.alerts}</p>
      )}

      <div className="grid gap-6 lg:grid-cols-2">
        <section className="panel p-5" aria-labelledby="contacts-h">
          <h2 id="contacts-h" className="text-lg">الأهل والمخوّلون بالاستلام</h2>
          <ul className="mt-3 divide-y divide-line">
            {contacts.map((c) => (
              <li key={c.id} className="py-3">
                <p className="font-medium">{c.full_name} <span className="text-sm text-muted">({c.relation})</span>
                  {c.is_primary && <span className="chip chip-lav ms-2">الأساسي</span>}
                  {c.is_guardian && !c.is_primary && <span className="chip chip-sky ms-2">ولي أمر</span>}
                  {c.can_pickup ? <span className="chip chip-ok ms-2">يستلم الطفل</span> : <span className="chip chip-warn ms-2">لا يستلم</span>}
                </p>
                <p className="mt-1 text-sm"><a href={`tel:+${c.phone}`} dir="ltr" className="text-lav-700 hover:underline">{displayPhone(c.phone)}</a>
                  {c.email && <> · <span dir="ltr">{c.email}</span></>}</p>
                {manage && <Disclosure summary="تعديل البيانات" className="mt-2 text-sm"><EditContactForm centerId={center.id} childId={child.id} v={c} /></Disclosure>}
                {manage && !c.is_primary && (
                  <div className="mt-2 flex gap-2">
                    {c.is_guardian && (
                      <form action={contactOpAction}>
                        <input type="hidden" name="center_id" value={center.id} /><input type="hidden" name="child_id" value={child.id} />
                        <input type="hidden" name="contact_id" value={c.id} /><input type="hidden" name="op" value="primary" />
                        <button className="btn btn-ghost btn-sm" type="submit">اجعله الأساسي</button>
                      </form>
                    )}
                    <form action={contactOpAction}>
                      <input type="hidden" name="center_id" value={center.id} /><input type="hidden" name="child_id" value={child.id} />
                      <input type="hidden" name="contact_id" value={c.id} /><input type="hidden" name="op" value="remove" />
                      <button className="btn btn-ghost btn-sm text-bad" type="submit">إزالة</button>
                    </form>
                  </div>
                )}
              </li>
            ))}
          </ul>
          {manage && (
            <Disclosure summary="إضافة شخص" className="mt-3 border-t border-line pt-3">
              <AddContactForm centerId={center.id} childId={child.id} />
            </Disclosure>
          )}
        </section>

        <section className="panel p-5" aria-labelledby="health-h">
          <h2 id="health-h" className="text-lg">الملف الصحي</h2>
          {health.level === "none" && <p className="mt-2 text-sm text-muted">ليست لديك صلاحية الاطلاع على الملف الصحي.</p>}
          {health.level === "alerts" && <p className="mt-2 text-sm text-muted">{h?.alerts ? "يظهر لك التنبيه المختصر فقط." : "لا توجد تنبيهات صحية."}</p>}
          {health.withdrawn && (
            <p className="mt-2 text-sm">سحب {health.withdrawn.name} الموافقة في {dateTimeLabel(health.withdrawn.at)}. البيانات محفوظة ولا تُعرض.</p>
          )}
          {health.level === "full" && !health.withdrawn && (
            h ? (
              <>
                <dl className="mt-3 grid gap-3 text-[.95rem] sm:grid-cols-2">
                  {([["الحساسية", h.allergies], ["الحالات الصحية", h.conditions], ["الأدوية", h.medications], ["في الطوارئ", h.emergency],
                    ["الطبيب", h.doctor], ["فصيلة الدم", h.blood_type]] as const).map(([k, val]) => (
                    <div key={k}><dt className="text-sm text-muted">{k}</dt><dd className="whitespace-pre-line">{val || "—"}</dd></div>
                  ))}
                </dl>
                <p className="mt-3 text-xs text-muted">آخر تحديث {dateTimeLabel(h.created_at)} بواسطة {h.by} · موافقة {h.consent_name} ({METHOD[h.consent_method]})</p>
              </>
            ) : <p className="mt-2 text-sm text-muted">لا يوجد ملف صحي بعد.</p>
          )}
          {health.level === "full" && !child.left_on && (
            guardians.length ? (
              <>
                <Disclosure summary={h ? "تحديث الملف الصحي" : "إضافة الملف الصحي"} className="mt-3 border-t border-line pt-3">
                  <HealthForm centerId={center.id} childId={child.id} guardians={guardians} v={h} />
                </Disclosure>
                {h && (
                  <Disclosure summary="سحب الموافقة (بطلب ولي الأمر)" className="mt-3 border-t border-line pt-3">
                    <form action={withdrawConsentAction} className="flex flex-wrap items-end gap-2">
                      <input type="hidden" name="center_id" value={center.id} /><input type="hidden" name="child_id" value={child.id} />
                      <label className="sr-only" htmlFor="wc-contact">ولي الأمر</label>
                      <select id="wc-contact" name="contact_id" className="input max-w-xs" defaultValue="">
                        <option value="" disabled>ولي الأمر الذي سحب الموافقة</option>
                        {guardians.map((g) => <option key={g.id} value={g.id}>{g.name}</option>)}
                      </select>
                      <button className="btn btn-ghost btn-sm text-bad" type="submit">تسجيل سحب الموافقة</button>
                    </form>
                    <p className="mt-2 text-xs text-muted">تبقى البيانات محفوظة (لا تُحذف) ولا تظهر لأحد حتى تُحفظ نسخة جديدة بموافقة.</p>
                  </Disclosure>
                )}
              </>
            ) : <p className="mt-3 text-sm text-muted">أضف ولي أمر أولاً، فالموافقة تكون منه.</p>
          )}
        </section>

        <section className="panel p-5" aria-labelledby="bracelet-h">
          <h2 id="bracelet-h" className="text-lg">السوار</h2>
          <p className="mt-2 text-sm">{bracelet ? `فعّال منذ ${dateTimeLabel(bracelet.issued_at)}.` : "لا يوجد سوار فعّال."}</p>
          <p className="mt-1 text-xs text-muted">السوار لا يحمل أي معلومة عن الطفل؛ من يمسحه دون صلاحية يرى اسم المركز ورقم الطوارئ فقط.</p>
          {manage && (
            <div className="mt-3 flex flex-wrap items-end gap-3">
              {bracelet && <Link href={`/center/children/print?ids=${child.id}`} className="btn btn-primary btn-sm">طباعة السوار</Link>}
              <form action={braceletAction}>
                <input type="hidden" name="center_id" value={center.id} /><input type="hidden" name="child_id" value={child.id} />
                <input type="hidden" name="op" value="issue" />
                <button className="btn btn-ghost btn-sm" type="submit">{bracelet ? "إصدار سوار بديل (مفقود/تالف)" : "إصدار سوار"}</button>
              </form>
              {bracelet && (
                <form action={braceletAction} className="flex flex-wrap items-end gap-2">
                  <input type="hidden" name="center_id" value={center.id} /><input type="hidden" name="child_id" value={child.id} />
                  <input type="hidden" name="op" value="revoke" />
                  <input name="reason" className="input max-w-[12rem]" placeholder="سبب الإيقاف" aria-label="سبب إيقاف السوار" />
                  <button className="btn btn-ghost btn-sm text-bad" type="submit">إيقاف السوار</button>
                </form>
              )}
            </div>
          )}
        </section>

        {manage && (
          <section className="panel p-5" aria-labelledby="edit-h">
            <h2 id="edit-h" className="text-lg">بيانات الطفل</h2>
            {priv?.national_id && <p className="mt-2 text-sm">رقم الهوية: <span dir="ltr">••••••{priv.national_id.slice(-4)}</span></p>}
            <Disclosure summary="تعديل" className="mt-3">
              <EditChildForm centerId={center.id} childId={child.id}
                classes={[...classes.map((k) => ({ id: k.id, name: k.name, period: k.period })),
                  ...(child.class_id && child.class_archived ? [{ id: child.class_id, name: `${child.class_name} (مؤرشف)`, period: child.class_period ?? "morning" }] : [])]}
                v={{ full_name: child.full_name, birth_date: child.birth_date, gender: child.gender,
                     morning_class: child.class_period === "morning" ? child.class_id : child.class2_period === "morning" ? child.class2_id : null,
                     evening_class: child.class_period === "evening" ? child.class_id : child.class2_period === "evening" ? child.class2_id : null,
                     notes: priv?.notes ?? null }} />
            </Disclosure>
            <div className="mt-4"><WithdrawForm centerId={center.id} childId={child.id} today={today} /></div>
          </section>
        )}
      </div>
    </>
  );
}
