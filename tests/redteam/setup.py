"""Owner creates the red-team cast in the active centre (A) through the UI; centre B + its manager via SQL.
Writes state.json with ids and passwords."""
import asyncio, json, random
from playwright.async_api import async_playwright, expect
from rt import *

R = random.randint(10000, 99999)

async def add_staff(a, name, email, level, title, nid=None, salary="3000"):
    await a.goto(f"{BASE}/center/staff")
    box = a.locator("details", has_text="إضافة موظفة")
    if await box.get_attribute("open") is None:
        await box.locator("summary").click()
    await box.locator("#f-full_name").fill(name); await box.locator("#f-email").fill(email)
    await box.locator(f"input[name=staff_role][value={level}]").check()
    await box.locator("#f-job_title").fill(title)
    await box.locator("#f-monthly_salary").fill(salary)
    if nid: await box.locator("#f-national_id").fill(nid)
    await box.locator("button:has-text('إضافة الموظفة')").click()
    await expect(box.get_by_role("status")).to_contain_text("كلمة المرور المؤقتة", timeout=15000)
    msg = await box.get_by_role("status").inner_text()
    return msg.split("كلمة المرور المؤقتة:")[1].split("·")[0].strip()

async def main():
    cid = sql("SELECT id FROM centers WHERE archived_at IS NULL ORDER BY created_at LIMIT 1")
    admin_id = sql("SELECT id FROM users WHERE email='admin@ghiras.test'")
    st = {"R": R, "centerA": cid, "admin_id": admin_id, "users": {}}
    cast = [("teacher", "center_teacher", None), ("worker", "worker", None), ("recep", "reception", None),
            ("acct", "center_accountant", None), ("mgr", "center_manager", "1000000001"),
            ("mgr2", "center_manager", "1000000002"), ("victim", "worker", "2000000003")]
    async with async_playwright() as p:
        b = await browser(p)
        a = await login(b, *ADMIN, "/admin")
        for key, level, nid in cast:
            email = f"rt_{key}{R}@test.sa"
            pw = await add_staff(a, f"rt {key} {R}", email, level, f"وظيفة {key}", nid, salary="7777" if key == "mgr2" else "3000")
            uid = sql(f"SELECT id FROM users WHERE email='{email}'")
            emp = sql(f"SELECT id FROM center_staff WHERE user_id='{uid}'")
            st["users"][key] = {"email": email, "pw": pw, "uid": uid, "emp": emp, "level": level}
            print("added", key, email)
        # owner grants mgr custom perms incl. center.staff.manage via the UI
        await a.goto(f"{BASE}/center/staff")
        li = a.locator("li", has_text=f"rt mgr {R}").first
        await li.locator("summary:has-text('تعديل')").click()
        form = li.locator("form", has_text="الصلاحيات")
        await form.locator("input[name=custom]").check()
        await form.locator("input[name=perms][value='center.staff.manage']").check()
        await form.locator("button:has-text('حفظ الصلاحيات')").click()
        await expect(form.get_by_role("status")).to_contain_text("حُفظت", timeout=10000)
        print("mgr perms:", sql(f"SELECT permissions FROM users WHERE id='{st['users']['mgr']['uid']}'"))
        # a class in centre A
        await a.goto(f"{BASE}/center/classes")
        await b.close()
    # centre B by SQL + a manager with every centre permission there
    cb = sql(f"INSERT INTO centers (name, city, created_by) VALUES ('rt centre B {R}', 'جدة', '{admin_id}') RETURNING id").splitlines()[0]
    h = sql("SELECT password_hash FROM users WHERE email='admin@ghiras.test'")
    allp = "{center.view,center.settings,center.classes,center.staff.view,center.staff.manage,center.children.all,center.reports}"
    ub = sql(f"""INSERT INTO users (role,status,full_name,email,password_hash,staff_role,permissions,created_by,email_verified_at)
      VALUES ('staff','active','rt B mgr {R}','rt_bmgr{R}@test.sa','{h}','center_manager','{allp}','{admin_id}',now()) RETURNING id""").splitlines()[0]
    eb = sql(f"""INSERT INTO center_staff (center_id,user_id,job_title,created_by) VALUES ('{cb}','{ub}','مديرة B','{admin_id}') RETURNING id""").splitlines()[0]
    st["centerB"] = cb
    st["users"]["bmgr"] = {"email": f"rt_bmgr{R}@test.sa", "pw": ADMIN[1], "uid": ub, "emp": eb, "level": "center_manager"}
    kA = sql(f"INSERT INTO center_classes (center_id,name) VALUES ('{cid}','rt class A {R}') RETURNING id").splitlines()[0]
    kB = sql(f"INSERT INTO center_classes (center_id,name) VALUES ('{cb}','rt class B {R}') RETURNING id").splitlines()[0]
    st["classA"], st["classB"] = kA, kB
    # an online-team user to target
    st["online_mgr"] = sql("SELECT id FROM users WHERE staff_role='manager' AND status='active' LIMIT 1")
    json.dump(st, open("state.json", "w"), ensure_ascii=False, indent=1)
    print(json.dumps(st, ensure_ascii=False, indent=1))

asyncio.run(main())
