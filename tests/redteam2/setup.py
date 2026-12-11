"""Red-team 2 cast: owner creates staff in the active centre via the UI; classes, centre B, parent/online users via SQL;
children + contacts + health + bracelets via real server actions. Writes state.json."""
import asyncio, json, random, base64, re
from playwright.async_api import async_playwright, expect
from rt import *

R = random.randint(10000, 99999)
TODAY = "2026-12-11"


async def add_staff(a, name, email, level, title):
    await a.goto(f"{BASE}/center/staff")
    box = a.locator("details", has_text="إضافة موظفة")
    if await box.get_attribute("open") is None:
        await box.locator("summary").click()
    await box.locator("#f-full_name").fill(name); await box.locator("#f-email").fill(email)
    await box.locator(f"input[name=staff_role][value={level}]").check()
    await box.locator("#f-job_title").fill(title)
    await box.locator("#f-monthly_salary").fill("3000")
    await box.locator("button:has-text('إضافة الموظفة')").click()
    await expect(box.get_by_role("status")).to_contain_text("كلمة المرور المؤقتة", timeout=15000)
    msg = await box.get_by_role("status").inner_text()
    return msg.split("كلمة المرور المؤقتة:")[1].split("·")[0].strip()


def child_fields(cid, name, klass="", **kw):
    f = dict(center_id=cid, full_name=name, birth_date="2022-03-01", gender="f", class_id=klass, national_id="", notes="ملاحظة سرية إدارية",
             enrolled_on=TODAY, g_full_name="ولي " + name, g_relation="الأب", g_phone="0551234567", g_email="")
    f.update(kw); return list(f.items())


def health_fields(cid, child, consent, **kw):
    f = dict(center_id=cid, child_id=child, alerts="حساسية فول سوداني", allergies="SECRET-ALLERGY", conditions="SECRET-CONDITION",
             medications="SECRET-MED", blood_type="O+", doctor="SECRET-DOCTOR", emergency="SECRET-EMERG", consent_contact=consent,
             consent_method="paper", consent_ok="on")
    f.update(kw); return list(f.items())


async def main():
    CA = sql("SELECT id FROM centers WHERE archived_at IS NULL ORDER BY created_at LIMIT 1")
    admin_id = sql("SELECT id FROM users WHERE email='admin@ghiras.test'")
    st = {"R": R, "CA": CA, "users": {}}
    cast = [("tA", "center_teacher"), ("tB", "center_teacher"), ("recep", "reception"), ("acct", "center_accountant"),
            ("worker", "worker"), ("safety", "safety_officer"), ("mgr", "center_manager"), ("ended", "center_teacher")]
    async with async_playwright() as p:
        b = await browser(p)
        a = await login(b, *ADMIN, "/admin")
        for key, level in cast:
            email = f"rt2_{key}{R}@test.sa"
            pw = await add_staff(a, f"rt2 {key} {R}", email, level, f"وظيفة {key}")
            uid = sql(f"SELECT id FROM users WHERE email='{email}'")
            emp = sql(f"SELECT id FROM center_staff WHERE user_id='{uid}' AND ended_on IS NULL")
            st["users"][key] = {"email": email, "pw": pw, "uid": uid, "emp": emp}
            print("staff", key, email)
        U = st["users"]
        kA = sql(f"INSERT INTO center_classes (center_id,name,capacity,teacher_id) VALUES ('{CA}','rt2 A {R}',2,'{U['tA']['emp']}') RETURNING id").splitlines()[0]
        kB = sql(f"INSERT INTO center_classes (center_id,name,teacher_id) VALUES ('{CA}','rt2 B {R}','{U['tB']['emp']}') RETURNING id").splitlines()[0]
        # ended teacher teaches class A too? no - give her class E
        kE = sql(f"INSERT INTO center_classes (center_id,name,teacher_id) VALUES ('{CA}','rt2 E {R}','{U['ended']['emp']}') RETURNING id").splitlines()[0]
        st.update(kA=kA, kB=kB, kE=kE)
        # children via the real action
        kids = {}
        for key, k in [("cA", kA), ("cB", kB), ("cE", kE), ("cW", kA)]:
            r = await call(a, "addChild", child_fields(CA, f"rt2 طفل {key} {R}", k), path="/center/children")
            m = re.search(r"/center/children/([0-9a-f-]{36})", r.get("redirect") or "")
            print("addChild", key, summarize(r, 120))
            kids[key] = m.group(1)
        st["kids"] = kids
        for key, cid in kids.items():
            g = sql(f"SELECT id FROM center_child_contacts WHERE child_id='{cid}' AND is_primary")
            st.setdefault("primary", {})[key] = g
            r = await call(a, "saveHealth", health_fields(CA, cid, g), path=f"/center/children/{cid}")
            print("health", key, summarize(r, 100))
            r = await call(a, "bracelet", [("center_id", CA), ("child_id", cid), ("op", "issue")], path=f"/center/children/{cid}", state=False)
            print("bracelet", key, summarize(r, 100))
        await b.close()
    # centre B + manager with every centre permission (SQL)
    h = sql("SELECT password_hash FROM users WHERE email='admin@ghiras.test'")
    CB = sql(f"INSERT INTO centers (name, city, phone, created_by) VALUES ('rt2 centre B {R}', 'جدة', '0126543210', '{admin_id}') RETURNING id").splitlines()[0]
    ub = sql(f"""INSERT INTO users (role,status,full_name,email,password_hash,staff_role,created_by,email_verified_at)
      VALUES ('staff','active','rt2 B mgr {R}','rt2_bmgr{R}@test.sa','{h}','center_manager','{admin_id}',now()) RETURNING id""").splitlines()[0]
    eb = sql(f"INSERT INTO center_staff (center_id,user_id,job_title,created_by) VALUES ('{CB}','{ub}','مديرة B','{admin_id}') RETURNING id").splitlines()[0]
    st["CB"] = CB
    st["users"]["bmgr"] = {"email": f"rt2_bmgr{R}@test.sa", "pw": ADMIN[1], "uid": ub, "emp": eb}
    for key, role, srole in [("parent", "parent", "NULL"), ("online", "staff", "'manager'")]:
        uid = sql(f"""INSERT INTO users (role,status,full_name,email,password_hash,staff_role,created_by,email_verified_at)
          VALUES ('{role}','active','rt2 {key} {R}','rt2_{key}{R}@test.sa','{h}',{srole},'{admin_id}',now()) RETURNING id""").splitlines()[0]
        st["users"][key] = {"email": f"rt2_{key}{R}@test.sa", "pw": ADMIN[1], "uid": uid}
    # child in centre B via B manager's own session
    async with async_playwright() as p:
        b = await browser(p)
        pb = await login(b, st["users"]["bmgr"]["email"], ADMIN[1], "/center")
        r = await call(pb, "addChild", child_fields(CB, f"rt2 طفل B {R}"), path="/center/children")
        print("addChild B", summarize(r, 120))
        cbid = re.search(r"/center/children/([0-9a-f-]{36})", r.get("redirect") or "").group(1)
        st["kids"]["cBB"] = cbid
        st["primary"]["cBB"] = sql(f"SELECT id FROM center_child_contacts WHERE child_id='{cbid}' AND is_primary")
        r = await call(pb, "bracelet", [("center_id", CB), ("child_id", cbid), ("op", "issue")], path=f"/center/children/{cbid}", state=False)
        print("bracelet B", summarize(r, 100))
        await b.close()
    json.dump(st, open("state.json", "w"), ensure_ascii=False, indent=1)
    print(json.dumps(st, ensure_ascii=False, indent=1))

asyncio.run(main())
