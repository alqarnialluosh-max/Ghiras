"""Centre governance: policies (adopt, publish, acknowledge, gate, public page), development plans (goals per job title, evidence,
verification), accountability (notice → answer → decision → receipt → appeal) and Ghiras points (second approval). Plain app on :3000."""
import asyncio, random, subprocess
from playwright.async_api import async_playwright, expect

BASE = "http://localhost:3000"
R = random.randint(10000, 99999)
def step(m): print("✓", m, flush=True)
def sql(q):
    r = subprocess.run(["psql", "-h", "/tmp", "-U", "postgres", "ghiras", "-tAc", q], capture_output=True, text=True)
    assert r.returncode == 0, r.stderr
    return r.stdout.strip()
def sql_fails(q): return subprocess.run(["psql", "-h", "/tmp", "-U", "postgres", "ghiras", "-tAc", q], capture_output=True, text=True).returncode != 0

async def main():
    sql("UPDATE centers SET archived_at = now() WHERE archived_at IS NULL")
    admin = sql("SELECT id FROM users WHERE email='admin@ghiras.test'")
    cid = sql(f"""INSERT INTO centers (name, phone, workdays, created_by) VALUES ('مركز الحوكمة {R}', '0127000000', '{{0,1,2,3,4,5,6}}', '{admin}') RETURNING id""").splitlines()[0]
    async with async_playwright() as p:
        b = await p.chromium.launch(executable_path="/usr/bin/google-chrome", args=["--no-sandbox"])
        a = await (await b.new_context(viewport={"width": 1366, "height": 900})).new_page()
        await a.goto(f"{BASE}/login"); await a.fill("#f-email", "admin@ghiras.test"); await a.fill("#f-password", "AdminPass12345")
        await a.click("button[type=submit]"); await a.wait_for_url("**/admin")
        await a.goto(f"{BASE}/center/staff")
        box = a.locator("details", has_text="إضافة موظفة")
        async def staff(name, email, role, title):
            if await box.get_attribute("open") is None: await box.locator("summary").click()
            await box.locator("#f-full_name").fill(name); await box.locator("#f-email").fill(email)
            await box.locator(f"input[name=staff_role][value={role}]").check(); await box.locator("#f-job_title").fill(title)
            await box.locator("button:has-text('إضافة الموظفة')").click(); await expect(box.get_by_role("status")).to_contain_text(f"أُضيفت {name}")
            return (await box.get_by_role("status").inner_text()).split("كلمة المرور المؤقتة:")[1].split("·")[0].strip()
        mpw = await staff(f"مديرة {R}", f"gm{R}@test.sa", "center_manager", "مديرة المركز")
        step("setup: centre and a director (hired before the policies)")

        # ---------- 1) the owner adopts the proposed policies; the public sees PUB and PAR only
        await a.goto(f"{BASE}/center/policies/proposed")
        n_ready = int((await a.get_by_role("button", name="لا تحتاج تحققاً").inner_text()).split("ونشر ")[1].split(" ")[0])
        await a.locator("input[name=effective_on]").first.fill(sql("SELECT to_char((now() AT TIME ZONE 'Asia/Riyadh')::date,'YYYY-MM-DD')"))
        await a.get_by_role("button", name="لا تحتاج تحققاً").click(); await a.wait_for_url("**done=adopted**")
        assert int(sql(f"SELECT count(*) FROM center_policies WHERE center_id='{cid}'")) == n_ready >= 10
        assert sql_fails(f"DELETE FROM center_policies WHERE center_id='{cid}'") and sql_fails(f"UPDATE center_policy_versions SET body = 'x' WHERE policy_id IN (SELECT id FROM center_policies WHERE center_id='{cid}')")
        pub = await (await b.new_context()).new_page()
        await pub.goto(f"{BASE}/policies")
        pub_n = int(sql(f"SELECT count(*) FROM center_policies WHERE center_id='{cid}' AND category IN ('PUB','PAR')"))
        assert await pub.locator("main li a").count() == pub_n
        int_code = sql(f"SELECT code FROM center_policies WHERE center_id='{cid}' AND category='INT' LIMIT 1")
        r = await pub.goto(f"{BASE}/policies/{int_code}"); assert r.status == 404
        step(f"owner adopted {n_ready} policies (immutable); the public page lists the {pub_n} public/parents' ones, internal ones 404")
        await a.goto(f"{BASE}/center/staff"); box = a.locator("details", has_text="إضافة موظفة")
        tpw = await staff(f"معلمة {R}", f"gt{R}@test.sa", "center_teacher", "معلمة")
        tsid = sql(f"SELECT cs.id FROM center_staff cs JOIN users u ON u.id = cs.user_id WHERE u.email='gt{R}@test.sa'")
        # the director was there before: she has the grace days, so she is not limited yet
        assert sql(f"SELECT count(*) FROM center_policy_acks a JOIN users u ON u.id=a.user_id WHERE u.email='gm{R}@test.sa'") == "0"

        # ---------- 2) a new teacher owes acknowledgements before her first shift: limited to policies and check-in
        t = await (await b.new_context(viewport={"width": 1280, "height": 900})).new_page()
        await t.goto(f"{BASE}/login"); await t.fill("#f-email", f"gt{R}@test.sa"); await t.fill("#f-password", tpw)
        await t.click("button[type=submit]"); await t.wait_for_url("**/center**")
        await t.goto(f"{BASE}/center/weekly"); await t.wait_for_url("**/center/policies?gate=1")
        await expect(t.locator("main [role=alert]")).to_contain_text("مقصور الآن على السياسات")
        r = await t.goto(f"{BASE}/center/me"); assert "/center/me" in t.url
        owed = sql(f"""SELECT string_agg(p.code, ' ') FROM center_policies p JOIN users u ON u.email='gt{R}@test.sa'
                       WHERE p.center_id='{cid}' AND p.requires_ack AND (p.category='INT' OR (p.category='ROL' AND 'center_teacher' = ANY(p.roles)))""").split()
        assert owed, "no internal policies to acknowledge"
        # one refused with a reason, the rest acknowledged
        await t.goto(f"{BASE}/center/policies/{owed[0]}")
        await t.locator("details", has_text="لا أوافق").locator("summary").click()
        await t.locator("textarea[name=reason]").fill("أحتاج توضيحاً لبند ساعات العمل قبل الإقرار")
        await t.get_by_role("button", name="إرسال").click(); await t.wait_for_url("**done=refused")
        for code in owed:
            await t.goto(f"{BASE}/center/policies/{code}")
            await t.locator("input[name=confirm]").check(); await t.get_by_role("button", name="أُقرّ بالسياسة").click()
            await t.wait_for_url("**done=acked")
        await t.goto(f"{BASE}/center/weekly"); assert "/center/weekly" in t.url
        assert sql(f"SELECT count(*) FROM center_policy_acks a JOIN users u ON u.id=a.user_id WHERE u.email='gt{R}@test.sa' AND decision='ack'") == str(len(owed))
        assert sql_fails(f"DELETE FROM center_policy_acks WHERE center_id='{cid}'")
        await a.goto(f"{BASE}/center/policies/record")
        await expect(a.locator("tr", has_text=f"معلمة {R}").locator("td.text-ok").first).to_be_visible()
        await expect(a.get_by_text("أحتاج توضيحاً لبند ساعات العمل")).to_be_visible()
        step(f"teacher gated until she acknowledged {len(owed)} policies (check-in stayed open); a refusal with its reason reached the owner")

        # ---------- 3) a substantive new version needs a new acknowledgement; an editorial one doesn't
        await a.goto(f"{BASE}/center/policies/{owed[1]}/edit")
        await a.locator("input[name=major][value=no]").check(); await a.locator("input[name=changes]").fill("تصحيح لغوي")
        body = a.locator("textarea[name=body]"); await body.fill((await body.input_value()) + "\n\nملاحظة تحريرية.")
        await a.get_by_role("button", name="اعتماد ونشر الإصدار").click(); await a.wait_for_url("**done=version**")
        await t.goto(f"{BASE}/center/policies"); await expect(t.locator("section", has_text="مطلوب إقرارك").get_by_text("لا شيء مطلوب منك الآن")).to_be_visible()
        await a.goto(f"{BASE}/center/policies/{owed[1]}/edit")
        await a.locator("input[name=major][value=yes]").check(); await a.locator("input[name=changes]").fill("بند جديد")
        body = a.locator("textarea[name=body]"); await body.fill((await body.input_value()) + "\n\n1. بند جوهري جديد.")
        await a.get_by_role("button", name="اعتماد ونشر الإصدار").click(); await a.wait_for_url("**done=version**")
        assert sql(f"SELECT string_agg(version, ',' ORDER BY published_at) FROM center_policy_versions v JOIN center_policies p ON p.id=v.policy_id WHERE p.center_id='{cid}' AND p.code='{owed[1]}'") == "1.0,1.1,2.0"
        await t.goto(f"{BASE}/center/policies"); await expect(t.locator("section", has_text="مطلوب إقرارك").get_by_role("link")).to_have_count(1)
        step("editorial v1.1 needs no new acknowledgement; substantive v2.0 does (7 days' grace, so no gate yet)")

        # ---------- 4) development plan: her job title's goals with deadlines; evidence; verification
        await t.goto(f"{BASE}/center/plan")
        cards = t.locator("main li.panel")
        n_goals = await cards.count(); assert n_goals >= 6, n_goals
        first = cards.first
        await expect(first.get_by_text("إلزامي")).to_be_visible()
        await first.locator("summary").click(); await first.locator("textarea[name=evidence]").fill("دورة الإسعافات الأولية — الهلال الأحمر — شهادة رقم 12345")
        await first.get_by_role("button", name="إرسال للتحقق").click(); await t.wait_for_url("**done=submitted")
        gid = sql(f"SELECT id FROM center_dev_goals WHERE staff_id='{tsid}' AND status='submitted'")
        assert "12345" not in sql(f"SELECT evidence_enc FROM center_dev_goals WHERE id='{gid}'")
        await a.goto(f"{BASE}/center/staff/development"); await expect(a.locator("tr", has_text=f"معلمة {R}")).to_be_visible()
        await a.goto(f"{BASE}/center/staff/{tsid}/plan")
        card = a.locator("li.panel", has=a.get_by_text("الهلال الأحمر — شهادة رقم 12345"))
        await card.get_by_role("button", name="تحقق الهدف").click(); await a.wait_for_url("**done=achieved")
        assert sql(f"SELECT status FROM center_dev_goals WHERE id='{gid}'") == "achieved"
        assert sql_fails(f"UPDATE center_dev_goals SET status='open' WHERE id='{gid}'") and sql_fails(f"DELETE FROM center_dev_goals WHERE id='{gid}'")
        mand = sql(f"SELECT id FROM center_dev_goals WHERE staff_id='{tsid}' AND mandatory AND status='open' LIMIT 1")
        if mand: assert sql_fails(f"UPDATE center_dev_goals SET status='waived', decided_by='{admin}', decided_at=now(), decision_note='x' WHERE id='{mand}'")
        r = await t.goto(f"{BASE}/center/staff/{tsid}/plan"); assert "/plan" not in t.url or r.status == 404 or "/center/staff" not in t.url
        step(f"teacher has {n_goals} goals (mandatory first); evidence encrypted; owner verified; a closed or mandatory goal can't be reopened/waived")

        # ---------- 5) accountability: notice → answer → decision (part of a day's wage) → receipt → appeal → owner's ruling
        await a.goto(f"{BASE}/center/accountability")
        d = a.locator("details", has_text="رصد مخالفة"); await d.locator("summary").click()
        await d.locator("select[name=staff_id]").select_option(tsid)
        tid = sql(f"SELECT id FROM center_violation_types WHERE center_id='{cid}' AND verified AND penalties->0->>'kind' = 'fine' AND (penalties->0->>'days')::numeric = 0.25 ORDER BY code LIMIT 1")
        await d.locator("select[name=type_id]").select_option(tid)
        await d.locator("textarea[name=details]").fill("تأخرت عن بداية الدوام 20 دقيقة دون إذن، حسب سجل الحضور.")
        await d.get_by_role("button", name="إرسال الإشعار للموظفة").click(); await a.wait_for_url("**done=opened")
        kid = sql(f"SELECT id FROM center_cases WHERE staff_id='{tsid}'")
        await a.goto(f"{BASE}/center/accountability/{kid}")
        await a.locator("textarea[name=reason]").fill("ثبت التأخر من سجل الحضور.")
        await a.get_by_role("button", name="إصدار القرار").click(); await a.wait_for_url("**done=err")
        await expect(a.locator("main [role=alert]")).to_contain_text("لها حق الرد")
        await t.goto(f"{BASE}/center/record"); await t.get_by_role("link", name=f"#").first.click()
        await t.locator("textarea[name=answer]").fill("كان هناك زحام شديد في الطريق، وسأحرص على التبكير."); await t.get_by_role("button", name="إرسال ردّي").click()
        await t.wait_for_url("**done=answered")
        # heavier than the approved table for a first time: refused
        await a.goto(f"{BASE}/center/accountability/{kid}")
        await a.locator("select[name=kind]").select_option("fine"); await a.locator("input[name=days]").fill("0.5")
        await a.locator("textarea[name=reason]").fill("ثبت التأخر من سجل الحضور.")
        await a.get_by_role("button", name="إصدار القرار").click(); await a.wait_for_url("**done=err")
        await expect(a.locator("main [role=alert]")).to_contain_text("الجدول المعتمد")
        print("✓ decision capped at the approved table")
        await a.goto(f"{BASE}/center/accountability/{kid}")
        await a.locator("select[name=kind]").select_option("fine"); await a.locator("input[name=days]").fill("0.25")
        await a.locator("textarea[name=reason]").fill("ثبت التأخر من سجل الحضور، والرد لا يغيّر الواقعة.")
        await a.get_by_role("button", name="إصدار القرار").click(); await a.wait_for_url("**done=decided")
        assert sql(f"SELECT penalty->>'days' FROM center_cases WHERE id='{kid}'") == "0.25"
        await t.goto(f"{BASE}/center/accountability/{kid}")
        await t.get_by_role("button", name="استلمتُ القرار").click(); await t.wait_for_url("**done=received")
        await t.locator("textarea[name=appeal]").fill("أطلب تخفيف الجزاء لأنها المرة الأولى وكان ظرفاً طارئاً."); await t.get_by_role("button", name="تقديم التظلم").click()
        await t.wait_for_url("**done=appealed")
        await a.goto(f"{BASE}/center/accountability/{kid}")
        await a.locator("select[name=result]").select_option("changed"); await a.locator("select[name=kind]").last.select_option("warning")
        await a.locator("textarea[name=reason]").last.fill("خُفّف لأنها المرة الأولى."); await a.get_by_role("button", name="البت في التظلم").click()
        await a.wait_for_url("**done=appeal_decided")
        assert sql(f"SELECT appeal_result || '|' || (appeal_penalty->>'kind') FROM center_cases WHERE id='{kid}'") == "changed|warning"
        assert sql_fails(f"UPDATE center_cases SET decision='no_violation' WHERE id='{kid}'") and sql_fails(f"DELETE FROM center_cases WHERE id='{kid}'")
        step("case: notice, no decision before her answer, fine of 25% of a day's wage, receipt, appeal, reduced to a warning; record immutable")

        # ---------- 6) points: proposed by one, approved by another; never self
        m = await (await b.new_context()).new_page()
        await m.goto(f"{BASE}/login"); await m.fill("#f-email", f"gm{R}@test.sa"); await m.fill("#f-password", mpw)
        await m.click("button[type=submit]"); await m.wait_for_url("**/center**")
        await m.goto(f"{BASE}/center/policies")   # the director owes acknowledgements too; ack all to get past the gate
        dcodes = sql(f"""SELECT string_agg(p.code, ' ') FROM center_policies p WHERE p.center_id='{cid}' AND p.archived_at IS NULL AND p.requires_ack
                         AND (p.category='INT' OR (p.category='ROL' AND 'center_manager' = ANY(p.roles)))""").split()
        for code in dcodes:
            await m.goto(f"{BASE}/center/policies/{code}")
            if await m.locator("input[name=confirm]").count():
                await m.locator("input[name=confirm]").check(); await m.get_by_role("button", name="أُقرّ بالسياسة").click(); await m.wait_for_url("**done=acked")
        await m.goto(f"{BASE}/center/accountability")
        await m.locator("select[name=staff_id]").last.select_option(tsid)
        await m.locator("input[name=note]").fill("بادرت بتنظيم ركن القراءة")
        await m.get_by_role("button", name="اقتراح النقاط").click(); await m.wait_for_url("**done=points_proposed")
        await expect(m.get_by_text("يعتمدها شخص آخر").first).to_be_visible()
        await a.goto(f"{BASE}/center/accountability"); await a.get_by_role("button", name="اعتماد").first.click(); await a.wait_for_url("**done=points_approved")
        pts = int(sql(f"SELECT points FROM center_points WHERE staff_id='{tsid}' AND status='approved'"))
        await t.goto(f"{BASE}/center/record"); await expect(t.get_by_role("heading", name=f"نقاط غِراس: {pts}")).to_be_visible()
        step(f"points proposed by the director, approved by the owner (+{pts}), shown on the teacher's record")

        await a.goto(f"{BASE}/center/structure"); await expect(a.get_by_text("مديرة المركز").first).to_be_visible()
        await a.goto(f"{BASE}/center/accountability/catalog"); await expect(a.get_by_text("نقاط غِراس")).to_be_visible()
        step("structure and catalog pages render")
        await b.close()
    print("ALL OK")

asyncio.run(main())
