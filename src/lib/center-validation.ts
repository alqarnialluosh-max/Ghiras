import { z } from "zod";

/** Arabic-Indic digits → ASCII. */
export const asciiDigits = (v: string) => v.replace(/[٠-٩]/g, (c) => String("٠١٢٣٤٥٦٧٨٩".indexOf(c))).replace(/[۰-۹]/g, (c) => String("۰۱۲۳۴۵۶۷۸۹".indexOf(c)));
/** Names and titles: no invisible or direction-override characters, single spaces — so look-alike duplicates can't exist. */
/** Invisible, filler and direction-control characters (incl. Hangul fillers and the Arabic letter mark). */
export const INVISIBLE = /[\u00AD\u034F\u061C\u115F\u1160\u17B4\u17B5\u180B-\u180F\u200B-\u200F\u202A-\u202E\u2060-\u2064\u2066-\u206F\u3164\uFE00-\uFE0F\uFEFF\uFFA0]/g;
// control characters (NUL breaks Postgres text) go too; newlines are handled by cleanLines
const CONTROL = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g;
export const clean = (v: string) => v.replace(CONTROL, "").replace(INVISIBLE, "").replace(/[\s\u00A0]+/g, " ").trim();
/** Length in characters as the database counts them (an emoji is one, not two UTF-16 units). */
export const chars = (v: string) => [...v].length;
/** Names and titles: cleaned, measured in characters, and made of at least `min` real letters or digits. */
export const cleanText = (min: number, max: number, msg: string) => z.string().transform(clean)
  .refine((v) => chars(v) >= min && (v.match(/[\p{L}\p{N}]/gu)?.length ?? 0) >= Math.min(min, 2), msg)
  .refine((v) => chars(v) <= max, "النص طويل جداً");
/** Multi-line text: same cleaning, but line breaks survive (CRLF → LF, at most one blank line). */
export const cleanLines = (v: string) => v.replace(/\r\n?/g, "\n").split("\n")
  .map((l) => l.replace(CONTROL, "").replace(INVISIBLE, "").replace(/[ \t\u00A0]+/g, " ").trim())
  .join("\n").replace(/\n{3,}/g, "\n\n").trim();
/** Plain decimal only (no hex, exponents or blanks), Arabic digits allowed. */
export const decimal = (msg: string) => z.union([z.string(), z.number()]).transform((v) => asciiDigits(String(v)).trim())
  .refine((v) => /^-?\d+(\.\d+)?$/.test(v), msg).transform(Number);
export const integer = (msg: string) => z.union([z.string(), z.number()]).transform((v) => asciiDigits(String(v)).trim())
  .refine((v) => /^\d+$/.test(v), msg).transform(Number);


/** A real calendar date (rejects 2026-02-30) inside sane bounds; "today" is Riyadh's. */
export const realDate = (msg: string) => z.string().regex(/^\d{4}-\d{2}-\d{2}$/, msg).refine((v) => {
  const d = new Date(`${v}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === v && v >= "2000-01-01";
}, msg);

/** Optional free text, cleaned, capped. */
export const optClean = (max: number) => z.string().optional().transform((v) => (v ? clean(v) : "") || null)
  .refine((v) => v === null || chars(v) <= max, "النص طويل جداً");
/** Optional multi-line text (notes, health), line breaks kept, capped in characters. */
export const optLines = (max: number) => z.string().optional().transform((v) => (v ? cleanLines(v) : "") || null)
  .refine((v) => v === null || chars(v) <= max, `${max} حرف كحد أقصى`);
