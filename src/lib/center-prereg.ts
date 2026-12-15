import "server-only";
import { recordGuardianAcks } from "./center-policies";
import { audit } from "./audit";
import type { SessionUser } from "./auth";
import { CenterError, isUuid } from "./center";
import { decrypt, encrypt, normalizeSaudiPhone, phoneHash } from "./crypto";
import { one, q, tx } from "./db";
import { enqueueAdmin } from "./email";
import { absUrl } from "./email-templates";
import { canCenter } from "./permissions";

export const PREREG_PERIODS: Record<string, string> = { morning: "الفترة الصباحية", evening: "الفترة المسائية", both: "الفترتان" };
export const PREREG_STATUS: Record<string, string> = { new: "جديد", contacted: "تم التواصل", enrolled: "سُجّل في المركز", declined: "لم يُكمل" };

export type PreregInput = {
  guardian_name: string; phone: string; email: string | null; child_name: string; birth_date: string; gender: "m" | "f";
  period: "morning" | "evening" | "both"; district: string | null; notes: string | null;
};

/** From the public page. The same phone + child name twice is one request (the family is told it's already in). */
export async function submitPrereg(d: PreregInput, ipHash: string | null) {
  const ph = phoneHash(d.phone)!;
  return tx(async (c) => {
    // one submission per phone at a time: the duplicate check and the daily cap can't be raced
    await c.query(`SELECT pg_advisory_xact_lock(hashtext('prereg:' || $1))`, [ph]);
    const dup = await c.query<{ number: string }>(
      `SELECT number::text FROM center_preregistrations
        WHERE phone_hash = $1 AND lower(replace(child_name, 'ـ', '')) = lower(replace($2, 'ـ', '')) AND status <> 'declined'`, [ph, d.child_name]);
    if (dup.rows[0]) return { number: null, duplicate: true };   // no number: don't confirm details to whoever knows a phone
    // a generous cap per phone: siblings are welcome, floods are not
    const n = await c.query<{ n: number }>(`SELECT count(*)::int AS n FROM center_preregistrations WHERE phone_hash = $1 AND created_at > now() - interval '1 day'`, [ph]);
    if (n.rows[0].n >= 6) throw new CenterError("وصلنا عدد كبير من الطلبات من هذا الرقم اليوم. تواصلوا معنا عبر واتساب.");
    const { rows } = await c.query<{ id: string; number: string }>(
      `INSERT INTO center_preregistrations (guardian_name, phone_enc, phone_hash, email, child_name, birth_date, gender, period, district, notes_enc, ip_hash)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) RETURNING id, number::text`,
      [d.guardian_name, encrypt(normalizeSaudiPhone(d.phone)), ph, d.email, d.child_name, d.birth_date, d.gender, d.period, d.district,
       d.notes ? encrypt(d.notes) : null, ipHash]);
    await c.query(`INSERT INTO center_prereg_events (prereg_id, status) VALUES ($1, 'new')`, [rows[0].id]);
    // the guardian accepted the centre's published registration policies on the form: recorded per policy version (GH-INT-QMS-002)
    const ctr = await c.query<{ id: string }>(`SELECT id FROM centers WHERE archived_at IS NULL ORDER BY created_at LIMIT 1`);
    if (ctr.rows[0]) await recordGuardianAcks(c, ctr.rows[0].id, { preregId: rows[0].id, name: d.guardian_name, method: "online", ip: ipHash ?? undefined });
    // the owner is told, but at most 10 emails an hour (a flood can't fill the inbox; the list always has everything)
    const recent = await c.query<{ n: number }>(`SELECT count(*)::int AS n FROM center_preregistrations WHERE created_at > now() - interval '1 hour'`);
    if (recent.rows[0].n <= 10)
      await enqueueAdmin(c, "center_prereg", { child: d.child_name, period: PREREG_PERIODS[d.period], link: absUrl("/center/registrations") }, `center_prereg:${rows[0].id}`);
    return { number: rows[0].number, duplicate: false };
  });
}

export type PreregRow = {
  id: string; number: string; guardian_name: string; phone_enc: string; email: string | null; child_name: string; birth_date: string;
  gender: string; period: string; district: string | null; notes_enc: string | null; status: string; child_id: string | null; created_at: Date;
};

export async function listPrereg(actor: SessionUser, status?: string) {
  if (!canCenter(actor, "center.children.manage")) throw new CenterError("التسجيلات المبدئية للإدارة.");
  const params: unknown[] = [];
  let where = "";
  if (status && Object.hasOwn(PREREG_STATUS, status)) { params.push(status); where = `WHERE status = $1`; }
  return q<PreregRow>(
    `SELECT id, number::text, guardian_name, phone_enc, email, child_name, to_char(birth_date,'YYYY-MM-DD') AS birth_date, gender, period,
            district, notes_enc, status, child_id, created_at
       FROM center_preregistrations ${where} ORDER BY status = 'new' DESC, created_at DESC LIMIT ${LIST_MAX + 1}`, params);
}

export const LIST_MAX = 300;

export async function getPrereg(actor: SessionUser, id: string) {
  if (!canCenter(actor, "center.children.manage") || !isUuid(id)) return null;
  return one<PreregRow>(
    `SELECT id, number::text, guardian_name, phone_enc, email, child_name, to_char(birth_date,'YYYY-MM-DD') AS birth_date, gender, period,
            district, notes_enc, status, child_id, created_at FROM center_preregistrations WHERE id = $1 AND status IN ('new','contacted')`, [id]);
}

export async function preregCounts() {
  return one<{ new: number }>(`SELECT count(*) FILTER (WHERE status = 'new')::int AS new FROM center_preregistrations`);
}

export async function setPreregStatus(actor: SessionUser, id: string, status: "contacted" | "declined" | "new", note: string | null) {
  if (!canCenter(actor, "center.children.manage")) throw new CenterError("التسجيلات المبدئية للإدارة.");
  if (!isUuid(id)) throw new CenterError("الطلب غير موجود.");
  return tx(async (c) => {
    const r = await c.query(`UPDATE center_preregistrations SET status = $2 WHERE id = $1 AND status <> 'enrolled' RETURNING id`, [id, status]);
    if (!r.rows.length) throw new CenterError("الطلب غير موجود أو سُجّل الطفل.", "stale");
    await c.query(`INSERT INTO center_prereg_events (prereg_id, status, note_enc, by_user) VALUES ($1,$2,$3,$4)`, [id, status, note ? encrypt(note) : null, actor.id]);
    await audit(`center.prereg.${status}`, "center_prereg", id, actor.id, {}, c);
  });
}

/** Called inside the add-child transaction: links the request to the new child. */
export async function markPreregEnrolled(c: import("pg").PoolClient, actorId: string, id: string, childId: string) {
  const { rows } = await c.query<{ status: string }>(`SELECT status FROM center_preregistrations WHERE id = $1 FOR UPDATE`, [id]);
  if (!rows[0]) throw new CenterError("الطلب المبدئي غير موجود. افتحي التسجيل من صفحة التسجيلات المبدئية.", "prereg");
  if (rows[0].status === "enrolled") throw new CenterError("سُجّل طفل هذا الطلب مسبقاً. حدّثي الصفحة.", "stale");
  if (rows[0].status === "declined") throw new CenterError("هذا الطلب مُعلَّم «لم تُكمل». أعيديه جديداً أولاً.", "prereg");
  await c.query(`UPDATE center_preregistrations SET status = 'enrolled', child_id = $2 WHERE id = $1`, [id, childId]);
  await c.query(`INSERT INTO center_prereg_events (prereg_id, status, by_user) VALUES ($1,'enrolled',$2)`, [id, actorId]);
}

export const openPrereg = (enc: string | null) => decrypt(enc);
