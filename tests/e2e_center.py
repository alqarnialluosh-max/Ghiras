"""Centre phase 1 — foundation: create centre, classes, staff by job level, permission templates + owner overrides,
portal separation (/center vs /admin), end of employment, never-delete. Plain app on :3000."""
import asyncio, random, subprocess
from playwright.async_api import async_playwright, expect

BASE = "http://localhost:3000"
R = random.randint(10000, 99999)
def step(m): print("✓", m, flush=True)
def sql(q):
    r = subprocess.run(["psql", "-h", "/tmp", "-U", "postgres", "ghiras", "-tAc", q], capture_output=True, text=True)
    assert r.returncode == 0, r.stderr
    return r.stdout.strip()

async def login(b, email, pw, home):
    p = await (await b.new_context(viewport={"width": 1280, "height": 900})).new_page()
    await p.goto(f"{BASE}/login"); await p.fill("#f-email", email); await p.fill("#f-password", pw)
    await p.click("button[type=submit]"); await p.wait_for_url(f"**{home}")
    return p

async def add_staff(a, name, email, level, title):
    box = a.locator("details", has_text="إضافة موظفة")
    if await box.get_attribute("open") is None: await box.locator("summary").click()
    await box.locator("#f-full_name").fill(name); await box.locator("#f-email").fill(email)
    await box.locator(f"input[name=staff_role][value={level}]").check()
    await box.locator("#f-job_title").fill(title)
    await box.locator("button:has-text('إضافة الموظفة')").click()
    await expect(box.get_by_role("status")).to_contain_text(f"أُضيفت {name}")
    msg = await box.get_by_role("status").inner_text()
    if "كلمة المرور المؤقتة" not in msg: return None          # non-owner: the employee sets her own password
    return msg.split("كلمة المرور المؤقتة:")[1].split("·")[0].strip()

async def main():
    # isolate: archive any centre from earlier runs (never deleted)
    sql("UPDATE centers SET archived_at = now() WHERE archived_at IS NULL")
    async with async_playwright() as p:
        b = await p.chromium.launch(executable_path="/usr/bin/google-chrome", args=["--no-sandbox"])
        a = await login(b, "admin@ghiras.test", "AdminPass12345", "/admin")

        # ---------- 1) Owner creates the centre (validation first)
        await a.click("a:has-text('مركز غراس (الحضوري)')"); await a.wait_for_url(f"{BASE}/center")
        await a.click("a:has-text('إنشاء المركز')"); await a.wait_for_url("**/center/settings")
        await a.fill("#f-name", f"مركز غراس التعليمي {R}")
        await a.fill("#t-absence_cutoff", "12:30")                      # outside the morning period
        await a.click("button:has-text('إنشاء المركز')")
        await expect(a.get_by_text("وقت احتساب الغياب يكون داخل الفترة الصباحية")).to_be_visible()
        await a.fill("#t-absence_cutoff", "08:15"); await a.fill("#f-lat", "21.270000"); await a.fill("#f-lng", "40.415000")
        await a.click("button:has-text('إنشاء المركز')")
        await expect(a.get_by_text("أُنشئ المركز")).to_be_visible()
        cid = sql(f"SELECT id FROM centers WHERE name = 'مركز غراس التعليمي {R}'")
        assert sql(f"SELECT to_char(absence_cutoff,'HH24:MI') || '|' || radius_m || '|' || array_to_string(workdays, ',') FROM centers WHERE id='{cid}'") == "08:15|150|0,1,2,3,4"
        step("owner creates the centre; cutoff outside the morning period is refused")

        # ---------- 2) Staff by job level
        await a.goto(f"{BASE}/center/staff")
        tpw = await add_staff(a, f"معلمة الفراشات {R}", f"kgt{R}@test.sa", "center_teacher", "معلمة رياض أطفال")
        mpw = await add_staff(a, f"مديرة المركز {R}", f"kgm{R}@test.sa", "center_manager", "مديرة")
        apw = await add_staff(a, f"محاسبة المركز {R}", f"kga{R}@test.sa", "center_accountant", "محاسبة")
        assert sql(f"SELECT count(*) FROM center_staff WHERE center_id='{cid}' AND ended_on IS NULL") == "3"
        assert sql(f"SELECT permissions IS NULL FROM users WHERE email='kgt{R}@test.sa'") == "t"   # level defaults
        await a.goto(f"{BASE}/admin/staff")
        await expect(a.get_by_text(f"معلمة الفراشات {R}")).to_have_count(0)                   # not in the online team
        step("owner adds teacher, manager, accountant with level defaults; centre staff stay out of the online team page")

        # ---------- 3) Class with its teacher
        await a.goto(f"{BASE}/center/classes")
        box = a.locator("details", has_text="إضافة فصل")
        await box.locator("#f-name").fill("الفراشات"); await box.locator("select[name=teacher_id]").select_option(label=f"معلمة الفراشات {R}")
        await box.locator("button:has-text('إضافة الفصل')").click()
        await expect(box.get_by_role("status")).to_contain_text("أُضيف فصل الفراشات")
        await box.locator("#f-name").fill("الفراشات"); await box.locator("button:has-text('إضافة الفصل')").click()
        await expect(box.get_by_role("alert")).to_contain_text("يوجد فصل بهذا الاسم")
        step("class created with its teacher; duplicate name refused")

        # ---------- 4) Teacher lands in /center, sees only what her level allows, never /admin
        t = await login(b, f"kgt{R}@test.sa", tpw, "/center")
        await expect(t.get_by_text("وظيفتي")).to_be_visible()
        await expect(t.locator("nav a", has_text="الموظفات")).to_have_count(0)
        for path in ["/center/staff", "/center/settings", "/center/classes"]:
            await t.goto(BASE + path); await t.wait_for_url("**/center?denied=1")
        for path in ["/admin", "/admin/staff", "/admin/accounting"]:
            await t.goto(BASE + path); await t.wait_for_url(f"{BASE}/center*")
        step("teacher logs into /center; staff/settings/classes and every /admin page redirect her away")

        # ---------- 5) Manager: views staff, cannot add or edit; owner grants staff.manage → still no manager level, not herself
        m = await login(b, f"kgm{R}@test.sa", mpw, "/center")
        await m.goto(f"{BASE}/center/staff")
        await expect(m.get_by_text(f"محاسبة المركز {R}")).to_be_visible()
        await expect(m.locator("summary", has_text="إضافة موظفة")).to_have_count(0)
        await expect(m.locator("summary", has_text="تعديل")).to_have_count(0)
        await m.goto(f"{BASE}/center/settings"); await m.wait_for_url("**/center?denied=1")
        await m.goto(f"{BASE}/center/classes"); await expect(m.locator("ul > li", has_text="الفراشات").first).to_be_visible()   # managers run classes
        # owner grants a custom list = manager defaults + staff.manage
        await a.goto(f"{BASE}/center/staff")
        row = a.locator("li", has_text=f"مديرة المركز {R}")
        await row.locator("summary", has_text="تعديل").click()
        pf = row.locator("form", has_text="الصلاحيات")
        await pf.locator("input[name=custom]").check()
        await pf.locator("input[name=perms][value='center.staff.manage']").check()
        await pf.locator("button:has-text('حفظ الصلاحيات')").click()
        await expect(pf.get_by_role("status")).to_contain_text("حُفظت الصلاحيات المخصصة")
        assert "center.staff.manage" in sql(f"SELECT array_to_string(permissions, ',') FROM users WHERE email='kgm{R}@test.sa'")
        await m.goto(f"{BASE}/center/staff")
        await m.locator("summary", has_text="إضافة موظفة").click()
        await expect(m.locator("input[name=staff_role][value=center_manager]")).to_have_count(0)
        await expect(m.locator("input[name=staff_role][value=center_accountant]")).to_have_count(0)   # finance she does not hold
        await expect(m.get_by_text("كلمة المرور المؤقتة")).to_have_count(0)
        mine = m.locator("li", has_text=f"مديرة المركز {R}")
        await expect(mine.locator("summary", has_text="تعديل")).to_have_count(0)
        acc_row = m.locator("li", has_text=f"محاسبة المركز {R}")
        await expect(acc_row.locator("summary", has_text="تعديل")).to_have_count(0)                    # cannot touch a higher level
        rpw = await add_staff(m, f"استقبال المركز {R}", f"kgr{R}@test.sa", "reception", "موظفة استقبال")
        assert rpw is None, "a non-owner was shown a password"
        step("manager+staff.manage: adds reception only (no manager/accountant levels, no password shown), cannot edit herself or a higher level")

        # ---------- 5b) Level change resets a personal permission list; an ended/demoted teacher leaves her class
        await a.goto(f"{BASE}/center/staff")
        row = a.locator("li", has_text=f"معلمة الفراشات {R}")
        await row.locator("summary", has_text="تعديل").click()
        pf = row.locator("form", has_text="الصلاحيات")
        await pf.locator("input[name=custom]").check(); await pf.locator("input[name=perms][value='center.reports']").check()
        await pf.locator("button:has-text('حفظ الصلاحيات')").click(); await expect(pf.get_by_role("status")).to_be_visible()
        assert sql(f"SELECT permissions IS NOT NULL FROM users WHERE email='kgt{R}@test.sa'") == "t"
        ef = row.locator("form", has_text="حفظ البيانات الوظيفية")
        await ef.locator("input[name=staff_role][value=worker]").check()
        await ef.locator("button:has-text('حفظ البيانات الوظيفية')").click()
        await expect(ef.get_by_role("status")).to_contain_text("حُفظت")
        assert sql(f"SELECT coalesce(array_to_string(permissions, ','), 'NULL') FROM users WHERE email='kgt{R}@test.sa'") == "NULL"
        assert sql(f"SELECT teacher_id IS NULL FROM center_classes WHERE center_id='{cid}' AND name='الفراشات'") == "t"
        step("changing the level resets the personal permission list and removes her from her class")

        # ---------- 6) End of employment: account suspended + signed out, record kept
        acc = await login(b, f"kga{R}@test.sa", apw, "/center")
        row = a.locator("li", has_text=f"محاسبة المركز {R}")
        await a.goto(f"{BASE}/center/staff")
        row = a.locator("li", has_text=f"محاسبة المركز {R}")
        await row.locator("summary", has_text="تعديل").click()
        ef = row.locator("form", has_text="إنهاء الخدمة")
        await ef.locator("#f-reason").fill("انتهاء العقد المرن")
        await ef.locator("#f-ended_on").fill("2099-01-01")
        await ef.locator("button:has-text('إنهاء الخدمة')").click()
        await expect(ef.get_by_text("آخر يوم عمل لا يكون في المستقبل")).to_be_visible()
        await expect(ef.locator("#f-reason")).to_have_value("انتهاء العقد المرن")                  # kept after the error
        await ef.locator("#f-ended_on").fill(sql("SELECT to_char(now() AT TIME ZONE 'Asia/Riyadh','YYYY-MM-DD')"))
        await ef.locator("button:has-text('إنهاء الخدمة')").click()
        await a.wait_for_url("**/center/staff?done=ended")
        assert sql(f"SELECT status FROM users WHERE email='kga{R}@test.sa'") == "suspended"
        await acc.goto(f"{BASE}/center"); await acc.wait_for_url("**/login*")
        await a.goto(f"{BASE}/center/staff?ended=1")
        await expect(a.get_by_text("انتهاء العقد المرن")).to_be_visible()
        bad = subprocess.run(["psql", "-h", "/tmp", "-U", "postgres", "ghiras", "-tAc",
                              f"UPDATE center_staff SET ended_on = NULL, end_reason = NULL WHERE center_id='{cid}' AND ended_on IS NOT NULL"], capture_output=True, text=True)
        assert bad.returncode != 0, "ended employment was revived"
        step("ending employment (future date refused) suspends + signs out the account; record stays and cannot be revived")

        # ---------- 6b) Rehire: never by a non-owner (same answer as any taken email); owner rehires on the same account
        await m.goto(f"{BASE}/center/staff")
        box = m.locator("details", has_text="إضافة موظفة")
        if await box.get_attribute("open") is None: await box.locator("summary").click()
        await box.locator("#f-full_name").fill("اسم مختلف"); await box.locator("#f-email").fill(f"kga{R}@test.sa")
        await box.locator("input[name=staff_role][value=reception]").check(); await box.locator("#f-job_title").fill("استقبال")
        await box.locator("button:has-text('إضافة الموظفة')").click()
        await expect(box.get_by_role("alert")).to_contain_text("لا يمكن استخدام هذا البريد")
        assert sql(f"SELECT status FROM users WHERE email='kga{R}@test.sa'") == "suspended"
        await a.goto(f"{BASE}/center/staff")
        npw = await add_staff(a, f"اسم جديد {R}", f"kga{R}@test.sa", "reception", "استقبال")
        assert sql(f"SELECT full_name FROM users WHERE email='kga{R}@test.sa'") == f"محاسبة المركز {R}"   # name unchanged
        assert npw and sql(f"SELECT status || '|' || staff_role FROM users WHERE email='kga{R}@test.sa'") == "active|reception"
        assert sql(f"SELECT count(*) FROM center_staff cs JOIN users u ON u.id = cs.user_id WHERE u.email='kga{R}@test.sa'") == "2"
        await login(b, f"kga{R}@test.sa", npw, "/center")
        step("a former employee is rehired on the same account with a new employment row")

        # ---------- 7) Never deleted
        for tbl in ["centers", "center_staff", "center_classes"]:
            r = subprocess.run(["psql", "-h", "/tmp", "-U", "postgres", "ghiras", "-tAc", f"DELETE FROM {tbl}"], capture_output=True, text=True)
            assert r.returncode != 0, f"delete allowed on {tbl}"
        step("DELETE refused on centres, staff and classes")
        await a.screenshot(path="/tmp/s_center_staff.png", full_page=True)
        await b.close()
    print("\nALL CENTER CHECKS PASSED")

asyncio.run(main())
