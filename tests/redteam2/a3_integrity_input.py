"""Attacks 5-6: integrity (races, withdrawn child, capacity, dates) and input abuse (XSS, bidi, huge, digits, search)."""
import asyncio, json, re, random
from playwright.async_api import async_playwright
from rt import *
from a2_scope_writes import fp, child_fields, upd_fields, contact_fields, health_fields, st, U, K, P, CA, TODAY

R = random.randint(1000, 9999)


def kid_of(r):
    m = re.search(r"/center/children/([0-9a-f-]{36})", r.get("redirect") or "")
    return m.group(1) if m else None


async def main():
    async with async_playwright() as p:
        b = await browser(p)
        mgr = await login(b, U["mgr"]["email"], U["mgr"]["pw"], "/center")
        tA = await login(b, U["tA"]["email"], U["tA"]["pw"], "/center")

        print("=== 5a. concurrency: 15 parallel addContact on a fresh child")
        r = await call(mgr, "addChild", child_fields(CA, f"rt2 race {R}"), path="/center/children")
        race = kid_of(r); print("race child", race)
        rs = await asyncio.gather(*[call(mgr, "addContact", contact_fields(CA, race, g_full_name=f"قريب {i}", g_is_guardian="on"), f"/center/children/{race}") for i in range(15)])
        print("  ok responses:", sum('"ok"' in x["body"] for x in rs), " active contacts:", sql(f"SELECT count(*) FROM center_child_contacts WHERE child_id='{race}' AND removed_at IS NULL"))
        gs = sql(f"SELECT id FROM center_child_contacts WHERE child_id='{race}' AND removed_at IS NULL AND NOT is_primary ORDER BY added_at LIMIT 6").split()
        print("=== 5b. concurrent makePrimary x6 different guardians + remove-of-new-primary race")
        ops = [call(mgr, "contactOp", [("center_id", CA), ("child_id", race), ("contact_id", g), ("op", "primary")], f"/center/children/{race}", False) for g in gs]
        ops += [call(mgr, "contactOp", [("center_id", CA), ("child_id", race), ("contact_id", g), ("op", "remove")], f"/center/children/{race}", False) for g in gs[:3]]
        await asyncio.gather(*ops)
        print("  primaries:", sql(f"SELECT count(*) FROM center_child_contacts WHERE child_id='{race}' AND is_primary AND removed_at IS NULL"),
              " removed primaries:", sql(f"SELECT count(*) FROM center_child_contacts WHERE child_id='{race}' AND is_primary AND removed_at IS NOT NULL"))
        print("=== 5c. concurrent bracelet issue x8")
        await asyncio.gather(*[call(mgr, "bracelet", [("center_id", CA), ("child_id", race), ("op", "issue")], f"/center/children/{race}", False) for _ in range(8)])
        print("  active bracelets:", sql(f"SELECT count(*) FROM center_bracelets WHERE child_id='{race}' AND revoked_at IS NULL"),
              " total:", sql(f"SELECT count(*) FROM center_bracelets WHERE child_id='{race}'"))
        print("=== 5d. concurrent withdraw + bracelet issue + addContact")
        sql(f"UPDATE center_child_contacts SET removed_at=now(), removed_by='{U['mgr']['uid']}' WHERE child_id='{race}' AND NOT is_primary AND removed_at IS NULL")
        await asyncio.gather(
            call(mgr, "withdrawChild", [("center_id", CA), ("child_id", race), ("reason", "race withdraw"), ("left_on", TODAY)], f"/center/children/{race}"),
            *[call(mgr, "bracelet", [("center_id", CA), ("child_id", race), ("op", "issue")], f"/center/children/{race}", False) for _ in range(4)],
            *[call(mgr, "addContact", contact_fields(CA, race, g_full_name=f"بعد {i}"), f"/center/children/{race}") for i in range(4)])
        print("  left_on:", sql(f"SELECT left_on FROM center_children WHERE id='{race}'"),
              " active bracelets after withdraw:", sql(f"SELECT count(*) FROM center_bracelets WHERE child_id='{race}' AND revoked_at IS NULL"),
              " contacts added after left_on:", sql(f"SELECT count(*) FROM center_child_contacts g JOIN center_children c ON c.id=g.child_id WHERE child_id='{race}' AND g.full_name LIKE 'بعد%'"))
        print("=== 5e. writes on a withdrawn child")
        w = race
        for what, act, f, s in [
            ("updateChild (revive attempt)", "updateChild", upd_fields(CA, w, st["kA"]), True),
            ("withdraw again other date", "withdrawChild", [("center_id", CA), ("child_id", w), ("reason", "again again"), ("left_on", "2026-12-01")], True),
            ("addContact", "addContact", contact_fields(CA, w), True),
            ("saveHealth", "saveHealth", health_fields(CA, w, sql(f"SELECT id FROM center_child_contacts WHERE child_id='{w}' AND is_primary")), True),
            ("bracelet issue (reactivate)", "bracelet", [("center_id", CA), ("child_id", w), ("op", "issue")], False),
            ("contactOp primary", "contactOp", [("center_id", CA), ("child_id", w), ("contact_id", sql(f"SELECT id FROM center_child_contacts WHERE child_id='{w}' AND is_primary")), ("op", "primary")], False),
        ]:
            before = fp(w)
            r = await call(mgr, act, f, f"/center/children/{w}", s)
            print(f"  [{'BROKEN' if fp(w) != before else 'OK-BLOCKED'}] {what:32} {summarize(r, 110)}")
        print("=== 5f. capacity / age / dates")
        print("  class A capacity:", sql(f"SELECT capacity, age_from, age_to FROM center_classes WHERE id='{st['kA']}'"),
              " active kids in A:", sql(f"SELECT count(*) FROM center_children WHERE class_id='{st['kA']}' AND left_on IS NULL"))
        for what, kw in [("3rd child into cap-2 class A", {}), ("infant (born 2026-11-01) into 3-6y class", {"birth_date": "2026-11-01"}),
                         ("21-year-old (2005-01-01)", {"birth_date": "2005-01-01"}),
                         ("enrolled 2001 before birth 2022", {"enrolled_on": "2001-01-01"}),
                         ("enrolled +90 days", {"enrolled_on": "2027-03-11"}),
                         ("impossible 2026-02-30", {"birth_date": "2026-02-30"}), ("future birth", {"birth_date": "2027-01-01"}),
                         ("Arabic-Indic national id + phone", {"national_id": "١٠٢٣٤٥٦٧٨٩", "g_phone": "٠٥٥١٢٣٤٥٦٧"}),
                         ("Persian digits id", {"national_id": "۱۰۲۳۴۵۶۷۸۹"}), ("fullwidth digits id", {"national_id": "１０２３４５６７８９"})]:
            r = await call(mgr, "addChild", child_fields(CA, f"rt2 dates {what[:20]}", st["kA"], **kw), path="/center/children")
            k = kid_of(r)
            print(f"  [{'ACCEPTED' if k else 'rejected'}] {what:40} {summarize(r, 100) if not k else k}")
        print("  active kids in A now:", sql(f"SELECT count(*) FROM center_children WHERE class_id='{st['kA']}' AND left_on IS NULL"))

        print("=== 6. input abuse")
        xss = '<img src=x onerror=alert(1)><script>alert(2)</script>"\'><svg/onload=alert(3)>'
        bidi = "‮admin‬​⁦x⁩"
        r = await call(mgr, "addChild", child_fields(CA, "XSS" + xss[:100], st["kA"], notes=xss, g_full_name="G" + xss[:100], g_relation="R" + xss[:30]), path="/center/children")
        x = kid_of(r); print("  xss child:", x, summarize(r, 80) if not x else "")
        if x:
            g = sql(f"SELECT id FROM center_child_contacts WHERE child_id='{x}' AND is_primary")
            r = await call(mgr, "saveHealth", health_fields(CA, x, g, alerts=xss[:190], allergies=xss, conditions=bidi + "مرض", doctor="د" * 800), f"/center/children/{x}")
            print("  xss health:", summarize(r, 80))
            r = await call(mgr, "bracelet", [("center_id", CA), ("child_id", x), ("op", "issue")], f"/center/children/{x}", False)
            r = await call(mgr, "addContact", contact_fields(CA, x, g_full_name=bidi + "اسم", g_relation=bidi + "قريب", g_email='"<script>"@x.sa'), f"/center/children/{x}")
            print("  bidi/xss email contact:", summarize(r, 120))
            r = await call(mgr, "addContact", contact_fields(CA, x, g_full_name=bidi + "اسم", g_relation=bidi + "قريب"), f"/center/children/{x}")
            print("  bidi contact:", summarize(r, 80))
            print("  stored contact names:", repr(sql(f"SELECT string_agg(full_name || '|' || relation, ' ; ') FROM center_child_contacts WHERE child_id='{x}'")))
            dialogs = []
            for who, pg in [("mgr", mgr), ("tA", tA)]:
                pg.on("dialog", lambda d, who=who: (dialogs.append((who, d.message)), asyncio.ensure_future(d.dismiss())))
                for path in [f"/center/children/{x}", "/center/children", f"/center/children/print?ids={x}"]:
                    await pg.goto(BASE + path); await pg.wait_for_timeout(800)
                    html = await pg.content()
                    raw = "<img src=x" in html or "<script>alert" in html
                    print(f"  {who:4} {path[:40]:40} raw-tag-in-DOM={raw} escaped={'&lt;img' in html}")
                # open the health disclosure to render textarea defaults
                await pg.goto(BASE + f"/center/children/{x}")
                for s in await pg.locator("summary").all():
                    try: await s.click()
                    except Exception: pass
                await pg.wait_for_timeout(500)
            print("  dialogs fired:", dialogs)
            txt = await tA.goto(BASE + f"/center/children/{x}")
            body = await tA.content()
            print("  teacher alert banner contains bidi override U+202E:", "‮" in body, " RLO in health conditions (mgr view):", "‮" in await mgr.content())
        # huge strings
        for what, kw in [("name 121 chars", {"full_name": "ا" * 121}), ("notes 1001", {"notes": "x" * 1001}),
                         ("notes 990 + 50 ZWSP", {"notes": "x" * 990 + "​" * 50}), ("name only ZWSP/RLO", {"full_name": "​‮​‮"})]:
            r = await call(mgr, "addChild", child_fields(CA, "rt2 huge", **kw) if "full_name" not in kw else child_fields(CA, kw.pop("full_name"), **kw), path="/center/children")
            print(f"  [{'ACCEPTED' if kid_of(r) else 'rejected'}] {what:24} {summarize(r, 90)}")
        r = await call(mgr, "addChild", child_fields(CA, "rt2 big body", notes="x" * 3_000_000), path="/center/children")
        print("  3MB notes:", r["status"], r["body"][:100])
        # search wildcards / SQL
        for q in ["%", "_", "\\", "%25", "' OR 1=1--", "rt2%طفل", "r_2"]:
            from urllib.parse import quote
            r = await mgr.context.request.get(BASE + "/center/children?q=" + quote(q))
            body = await r.text()
            print(f"  search {q!r:14} status={r.status} hits={body.count('href=\"/center/children/') }")
        await b.close()


asyncio.run(main())
