"""Screenshots of the centre features (demo data in a fresh demo centre). Output: /tmp/shots/*.png"""
import asyncio, os, random, re, subprocess
from playwright.async_api import async_playwright, expect

BASE = "http://localhost:3000"
R = random.randint(100, 999)
OUT = "/tmp/shots"; os.makedirs(OUT, exist_ok=True)
CENTRE = {"latitude": 21.270300, "longitude": 40.415800}
INSIDE = {"latitude": 21.270650, "longitude": 40.415900, "accuracy": 15}
def sql(q):
    r = subprocess.run(["psql", "-h", "/tmp", "-U", "postgres", "ghiras", "-tAc", q], capture_output=True, text=True)
    assert r.returncode == 0, r.stderr
    return r.stdout.strip()

async def main():
    sql("UPDATE centers SET archived_at = now() WHERE archived_at IS NULL")
    admin = sql("SELECT id FROM users WHERE email='admin@ghiras.test'")
    cid = sql(f"""INSERT INTO centers (name, phone, lat, lng, radius_m, morning_start, morning_end, evening_start, evening_end, absence_cutoff, evening_cutoff, workdays, created_by)
                  VALUES ('مركز غراس — الطائف', '0127000000', {CENTRE['latitude']}, {CENTRE['longitude']}, 150, '00:00', '11:59', '12:00', '23:58', '11:58', '23:57', '{{0,1,2,3,4,5,6}}', '{admin}') RETURNING id""").splitlines()[0]
    async with async_playwright() as p:
        b = await p.chromium.launch(executable_path="/usr/bin/google-chrome", args=["--no-sandbox"])
        a = await (await b.new_context(viewport={"width": 1366, "height": 900}, locale="ar-SA")).new_page()
        await a.goto(f"{BASE}/login"); await a.fill("#f-email", "admin@ghiras.test"); await a.fill("#f-password", "AdminPass12345")
        await a.click("button[type=submit]"); await a.wait_for_url("**/admin")
        await a.goto(f"{BASE}/center/staff")
        box = a.locator("details", has_text="إضافة موظفة")
        async def staff(name, email, level, title):
            if await box.get_attribute("open") is None: await box.locator("summary").click()
            await box.locator("#f-full_name").fill(name); await box.locator("#f-email").fill(email)
            await box.locator(f"input[name=staff_role][value={level}]").check(); await box.locator("#f-job_title").fill(title)
            await box.locator("button:has-text('إضافة الموظفة')").click(); await expect(box.get_by_role("status")).to_contain_text(f"أُضيفت {name}")
            return (await box.get_by_role("status").inner_text()).split("كلمة المرور المؤقتة:")[1].split("·")[0].strip()
        tpw = await staff("نورة الشهري", f"demo.t{R}@test.sa", "center_teacher", "معلمة الفصل")
        await staff("هيا العتيبي", f"demo.e{R}@test.sa", "center_teacher", "معلمة المساء")
        sql(f"SET session_replication_role = replica; UPDATE center_staff SET hired_on = date_trunc('month', now() AT TIME ZONE 'Asia/Riyadh')::date WHERE center_id='{cid}'")
        emp = lambda e: sql(f"SELECT cs.id FROM center_staff cs JOIN users u ON u.id = cs.user_id WHERE u.email='{e}'")
        sql(f"INSERT INTO center_classes (center_id, name, period, age_from, age_to, teacher_id) VALUES ('{cid}', 'الزهور', 'morning', 3, 6, '{emp(f'demo.t{R}@test.sa')}')")
        sql(f"INSERT INTO center_classes (center_id, name, period, age_from, age_to, teacher_id) VALUES ('{cid}', 'القمر', 'evening', 3, 6, '{emp(f'demo.e{R}@test.sa')}')")
        names = [("ليان", "f", "الزهور", "القمر"), ("عبدالله", "m", "الزهور", ""), ("جود", "f", "", "القمر"), ("فيصل", "m", "الزهور", "القمر")]
        kids = []
        for n, g, morning, evening in names:
            await a.goto(f"{BASE}/center/children")
            d = a.locator("details", has_text="تسجيل طفل")
            if await d.get_attribute("open") is None: await d.locator("summary").click()
            await d.locator("#f-full_name").fill(f"{n} القرني"); await d.locator("#f-birth_date").fill("2021-04-04")
            await d.locator("select[name=gender]").select_option(g)
            if morning: await d.locator("select[name=morning_class]").select_option(label=morning)
            if evening: await d.locator("select[name=evening_class]").select_option(label=evening)
            await d.locator("input[name=enrolled_on]").fill("2026-12-01")
            await d.locator("#f-g_full_name").fill(f"والد {n}"); await d.locator("#g-rel").fill("الأب"); await d.locator("#f-g_phone").fill(f"05512345{len(kids)}{len(kids)}")
            await d.locator("#f-g_email").fill(f"p{len(kids)}{R}@test.sa")
            await d.locator("button:has-text('تسجيل الطفل')").click(); await a.wait_for_url("**done=created")
            kids.append(a.url.split("/children/")[1].split("?")[0])
        await a.goto(f"{BASE}/center/children"); await a.screenshot(path=f"{OUT}/01_children_periods.png", full_page=True)
        await a.goto(f"{BASE}/center/children/{kids[0]}")
        await a.get_by_role("region", name="بيانات الطفل").locator("details").first.locator("summary").click()
        await a.screenshot(path=f"{OUT}/02_child_both_periods_edit.png", full_page=True)

        # attendance: a few check-ins (station), the register
        await a.goto(f"{BASE}/center/attendance")
        sel = a.locator("#manual-child")
        for k in kids[:2]:
            await sel.select_option(k); await a.get_by_role("button", name="تسجيل", exact=True).click(); await a.wait_for_timeout(1200)
        await a.goto(f"{BASE}/center/attendance")
        await a.screenshot(path=f"{OUT}/03_attendance_station_register.png", full_page=True)
        row = a.locator("tr").filter(has=a.locator("summary", has_text="تصحيح")).first
        await row.locator("summary", has_text="تصحيح").click()
        await a.screenshot(path=f"{OUT}/04_attendance_correction.png", full_page=True)

        # kiosk screen
        await a.goto(f"{BASE}/center/kiosk"); await expect(a.get_by_role("img", name="رمز التحضير")).to_be_visible()
        await a.screenshot(path=f"{OUT}/05_kiosk_code.png", full_page=True)
        code = await a.get_by_role("img", name="رمز التحضير").get_attribute("data-code")

        # the teacher's phone: check in with the code
        ctx = await b.new_context(viewport={"width": 400, "height": 860}, geolocation={"latitude": INSIDE["latitude"], "longitude": INSIDE["longitude"], "accuracy": 15},
                                  permissions=["geolocation"], locale="ar-SA", is_mobile=True, device_scale_factor=2)
        t = await ctx.new_page()
        await t.goto(f"{BASE}/login"); await t.fill("#f-email", f"demo.t{R}@test.sa"); await t.fill("#f-password", tpw)
        await t.click("button[type=submit]"); await t.wait_for_url("**/center")
        await t.goto(f"{BASE}/center/me?c={code}"); await expect(t.get_by_text("رمز شاشة التحضير جاهز")).to_be_visible()
        await t.screenshot(path=f"{OUT}/06_phone_before_checkin.png", full_page=False)
        await t.get_by_role("button", name="سجّلي حضورك").click(); await expect(t.get_by_role("status").filter(has_text="سُجّل حضورك")).to_be_visible()
        await t.screenshot(path=f"{OUT}/07_phone_checked_in.png", full_page=False)
        f = t.locator("form", has_text="رفع الطلب")
        tomorrow = sql("SELECT to_char((now() AT TIME ZONE 'Asia/Riyadh')::date + 2,'YYYY-MM-DD')")
        await f.locator("select[name=kind]").select_option("permission"); await f.locator("input[name=from_day]").fill(tomorrow)
        await f.locator("input[name=from_time]").fill("09:00"); await f.locator("input[name=to_time]").fill("10:30")
        await f.locator("textarea[name=reason]").fill("موعد في المستشفى"); await f.get_by_role("button", name="رفع الطلب").click()
        await expect(f.get_by_role("status")).to_contain_text("رُفع طلبك"); await t.wait_for_timeout(500)
        await t.screenshot(path=f"{OUT}/08_phone_leave_devices.png", full_page=True)

        # requests + timesheet for the administration
        await a.goto(f"{BASE}/center/requests"); await a.screenshot(path=f"{OUT}/09_requests.png", full_page=True)
        await a.goto(f"{BASE}/center/timesheet"); await a.screenshot(path=f"{OUT}/10_timesheet.png", full_page=True)
        await a.locator("tr", has_text="نورة الشهري").get_by_role("link").click(); await a.wait_for_url("**staff=*")
        await a.screenshot(path=f"{OUT}/11_timesheet_employee.png", full_page=False)
        # guardian absence reply page
        await a.goto(f"{BASE}/center/attendance")
        await b.close()
    print("done", os.listdir(OUT))

asyncio.run(main())
