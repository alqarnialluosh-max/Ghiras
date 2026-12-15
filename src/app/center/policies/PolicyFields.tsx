import { CENTER_ROLES, CENTER_ROLE_KEYS } from "@/lib/permissions";
import { DEPARTMENTS } from "@/lib/center-policies";

export const FORMAT_HINT = "التنسيق: سطر يبدأ بـ ## عنوان، و1. للبنود المرقّمة، و- للنقاط، و**نص** للتغليظ، والجداول بخط |.";

export function MetaFields() {
  return (
    <div className="grid gap-4 sm:grid-cols-2">
      <label className="text-sm">الرمز<input name="code" required dir="ltr" pattern="GH-(PUB|PAR|INT|ROL)-[A-Z]{2,4}-[0-9]{3}" placeholder="GH-INT-HR-001" className="input mt-1" /></label>
      <label className="text-sm">العنوان<input name="title" required minLength={3} maxLength={120} className="input mt-1" /></label>
      <label className="text-sm">القسم
        <select name="department" required className="input mt-1">{Object.entries(DEPARTMENTS).map(([k, l]) => <option key={k} value={k}>{l} ({k})</option>)}</select></label>
      <label className="text-sm">مالك السياسة (المسمى)<input name="owner_title" required maxLength={60} defaultValue="مديرة المركز" className="input mt-1" /></label>
      <fieldset className="text-sm sm:col-span-2">
        <legend className="mb-1">المسميات (للسياسات الخاصة بمسمى، الرمز GH-ROL-…)</legend>
        <div className="flex flex-wrap gap-3">{CENTER_ROLE_KEYS.map((r) => <label key={r} className="flex items-center gap-1.5"><input type="checkbox" name="roles" value={r} />{CENTER_ROLES[r].label}</label>)}</div>
      </fieldset>
      <label className="flex items-center gap-2 text-sm"><input type="checkbox" name="requires_ack" value="yes" defaultChecked />الإقرار إلزامي</label>
    </div>
  );
}
