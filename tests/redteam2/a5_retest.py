"""Retest of findings 1-7 after fixes + probes of the new code (consent withdrawal, capacity race, invisible chars, global scan cap)."""
import asyncio, json, re, subprocess, secrets
from urllib.parse import quote
from playwright.async_api import async_playwright
from rt import *
from a1_bracelet import token
from a2_scope_writes import fp, child_fields, upd_fields, contact_fields, health_fields, st, U, K, P, CA, CB, TODAY


def kid_of(r):
    m = re.search(r"/center/children/([0-9a-f-]{36})", r.get("redirect") or "")
    return m.group(1) if m else None


def scan(t, *hdr):
    out = subprocess.run(["curl", "-s", *sum([["-H", h] for h in hdr], []), f"http://127.0.0.1:3000/k/{t}"], capture_output=True, text=True).stdout
    return out


async def main():
    async with async_playwright() as p:
        b = await browser(p)
        mgr = await login(b, U["mgr"]["email"], U["mgr"]["pw"], "/center")
        tA = await login(b, U["tA"]["email"], U["tA"]["pw"], "/center")
        safety = await login(b, U["safety"]["email"], U["safety"]["pw"], "/center")
        owner = await login(b, *ADMIN, "/admin")

        print("=== F2 capacity / age / dates (class A cap 2 already holds cA,cW)")
        kA = st["kA"]
        for what, kw in [("3rd child into full class A", {}), ("2005 birth (21y)", {"birth_date": "2005-01-01", "class_id": ""}),
                         ("2011-12-12 birth (<=15y edge)", {"birth_date": "2011-12-12", "class_id": ""}),
                         ("enrolled before birth", {"enrolled_on": "2021-01-01", "class_id": ""})]:
            f = child_fields(CA, f"rt2 r2 {what[:12]}", kA, **{k: v for k, v in kw.items() if k != "class_id"})
            if "class_id" in kw: f = [(k, (kw["class_id"] if k == "class_id" else v)) for k, v in f]
            r = await call(mgr, "addChild", f, path="/center/children")
            print(f"  [{'ACCEPTED' if kid_of(r) else 'rejected'}] {what:32} {summarize(r, 110) if not kid_of(r) else kid_of(r)}")
        kB = st["kB"]
        sql(f"UPDATE center_classes SET capacity=(SELECT count(*) FROM center_children WHERE class_id='{kB}' AND left_on IS NULL)+1 WHERE id='{kB}'")
        rs = await asyncio.gather(*[call(mgr, "addChild", child_fields(CA, f"rt2 capRace {i}", kB), path="/center/children") for i in range(8)])
        print("  capacity race (1 slot, 8 parallel addChild): accepted =", sum(1 for r in rs if kid_of(r)),
              " class B active/capacity:", sql(f"SELECT (SELECT count(*) FROM center_children WHERE class_id='{kB}' AND left_on IS NULL)||'/'||capacity FROM center_classes WHERE id='{kB}'"))
        sql(f"UPDATE center_classes SET capacity=50 WHERE id='{kB}'")
        r = await call(mgr, "addChild", child_fields(CA, "rt2 infant", kB, birth_date="2026-10-01"), path="/center/children")
        print("  infant into 3-6 class:", summarize(r, 110))
        # move child into a full class via updateChild
        r = await call(mgr, "updateChild", upd_fields(CA, K["cB"], kA, full_name="rt2 طفل cB"), f"/center/children/{K['cB']}")
        print("  updateChild cB -> full class A:", summarize(r, 110))

        print("=== F3 teacher + withdrawn child")
        r = await call(mgr, "withdrawChild", [("center_id", CA), ("child_id", K["cW"]), ("reason", "سبب سري للانسحاب"), ("left_on", TODAY)], f"/center/children/{K['cW']}")
        print("  withdraw cW:", (r.get("redirect") or "")[-30:], " reason column encrypted:", sql(f"SELECT left_reason_enc LIKE 'v1.%' FROM center_children WHERE id='{K['cW']}'"))
        body = await (await tA.context.request.get(BASE + "/center/children?left=1")).text()
        r2 = await tA.context.request.get(BASE + f"/center/children/{K['cW']}", max_redirects=0)
        print("  teacher ?left=1 lists cW:", "rt2 طفل cW" in body, " teacher opens cW page:", r2.status)
        print("=== F5 withdrawn-child bracelet")
        tW = token(K["cW"], False)
        sql("delete from rate_limits")
        out = scan(tW)
        print("  scan of withdrawn child's bracelet: stopped =", "موقوف" in out, " public-child text =", "من أطفال المركز" in out)

        print("=== F4 print scope (custom manage without children.all)")
        sql(f"UPDATE users SET permissions='{{center.view,center.children.manage}}' WHERE id='{U['tB']['uid']}'")
        tB = await login(b, U["tB"]["email"], U["tB"]["pw"], "/center")
        for q in [f"ids={K['cA']}", f"class={kA}", f"ids={K['cB']}"]:
            body = await (await tB.context.request.get(BASE + f"/center/children/print?{q}")).text()
            print(f"  tB(custom) print ?{q[:12]}: svg={body.count('<svg')} cA-name={'rt2 طفل cA' in body}")
        r = await call(tB, "addChild", child_fields(CA, "rt2 by custom tB into A", kA), path="/center/children")
        print("  tB(custom) addChild into class A (not hers):", summarize(r, 100))
        r = await call(tB, "updateChild", upd_fields(CA, K["cB"], kA, full_name="rt2 طفل cB"), f"/center/children/{K['cB']}")
        print("  tB(custom) move her child cB -> class A:", summarize(r, 100))
        r = await call(tB, "updateChild", upd_fields(CA, K["cB"], "", full_name="rt2 طفل cB"), f"/center/children/{K['cB']}")
        print("  tB(custom) set her child cB -> no class:", summarize(r, 100), "| class now:", sql(f"SELECT coalesce(class_id::text,'NULL') FROM center_children WHERE id='{K['cB']}'"))
        sql(f"UPDATE users SET permissions=NULL WHERE id='{U['tB']['uid']}'")

        print("=== F6 owner scan of centre-B bracelet")
        sql("delete from rate_limits")
        r = await owner.context.request.get(BASE + f"/k/{token(K['cBB'])}", max_redirects=0)
        loc = r.headers.get("location"); print("  owner scan ->", r.status, loc)
        if loc:
            r = await owner.context.request.get(BASE + loc, max_redirects=0); print("  follow:", r.status)
        r = await mgr.context.request.get(BASE + f"/center/children/{K['cBB']}?c={CB}", max_redirects=0)
        print("  centre-A manager forging ?c=<CB> on cBB page:", r.status)

        print("=== F7 bidi / invisible chars")
        x = K["cA"]; g = P["cA"]
        payload = "‮RLO؜ALM⁠WJㅤHFᅟx᠎MVS͏CGJ\nسطر2"
        r = await call(mgr, "saveHealth", health_fields(CA, x, g, alerts="تنبيه" + payload, conditions=payload), f"/center/children/{x}")
        print("  saveHealth:", summarize(r, 60))
        html = await (await mgr.context.request.get(BASE + f"/center/children/{x}")).text()
        for name, ch in [("U+202E RLO", "‮"), ("U+061C ALM", "؜"), ("U+2060 WJ", "⁠"), ("U+3164 Hangul filler", "ㅤ"),
                         ("U+115F", "ᅟ"), ("U+180E", "᠎"), ("U+034F", "͏")]:
            print(f"    {name:22} survives in health view: {ch in html}")
        for nm in ["ㅤㅤㅤ", "⁠⁠ab", "ᅟᅟ"]:
            r = await call(mgr, "addChild", child_fields(CA, nm, ""), path="/center/children")
            print(f"  child name {nm.encode('unicode_escape').decode():22} -> {'ACCEPTED (invisible name)' if kid_of(r) else 'rejected'}")
        r = await call(mgr, "addContact", contact_fields(CA, x, g_full_name="ㅤㅤ", g_relation="ㅤㅤ"), f"/center/children/{x}")
        print("  contact name/relation = 2x U+3164:", summarize(r, 80))

        print("=== NEW consent withdrawal")
        def cw(ctr, child, contact): return [("center_id", ctr), ("child_id", child), ("contact_id", contact)]
        for who, pg in [("tA", tA), ("mgr", mgr)]:
            pass
        r = await call(tA, "withdrawConsentAction" if False else "40c2710f38ba4a6c3273c22a70c8dce66fd430d08e", cw(CA, x, g), f"/center/children/{x}", False)
        print("  tA (alerts only) withdraw consent:", r.get("redirect"))
        recep = await login(b, U["recep"]["email"], U["recep"]["pw"], "/center")
        r = await call(recep, "40c2710f38ba4a6c3273c22a70c8dce66fd430d08e", cw(CA, x, g), f"/center/children/{x}", False)
        print("  recep withdraw consent:", r.get("redirect"))
        for what, f in [("contact of other child cB", cw(CA, x, P["cB"])), ("contact of centre B child", cw(CA, x, P["cBB"])),
                        ("centre B child via CB", cw(CB, K["cBB"], P["cBB"])), ("pickup-only driver", cw(CA, x, sql(f"SELECT id FROM center_child_contacts WHERE child_id='{x}' AND full_name='سائق فقط' LIMIT 1") or g)),
                        ("removed guardian", cw(CA, x, sql(f"SELECT id FROM center_child_contacts WHERE child_id='{x}' AND removed_at IS NOT NULL LIMIT 1") or g)),
                        ("withdrawn child cW", cw(CA, K["cW"], P["cW"]))]:
            n0 = sql("SELECT count(*) FROM center_health_withdrawals")
            r = await call(safety, "40c2710f38ba4a6c3273c22a70c8dce66fd430d08e", f, f"/center/children/{x}", False)
            print(f"  safety withdraw consent: {what:28} -> {r.get('redirect')} rows+{int(sql('SELECT count(*) FROM center_health_withdrawals')) - int(n0)}")
        r = await call(safety, "40c2710f38ba4a6c3273c22a70c8dce66fd430d08e", cw(CA, x, g), f"/center/children/{x}", False)
        print("  safety legit withdraw:", r.get("redirect"))
        for who, pg in [("tA", tA), ("safety", safety), ("mgr", mgr)]:
            html = await (await pg.context.request.get(BASE + f"/center/children/{x}")).text()
            print(f"    after withdrawal {who:6} sees alert={'تنبيه' in html and 'RLO' in html} SECRET={'SECRET-' in html or 'FORGED' in html}")
        # race: saveHealth and withdraw concurrently, several times
        bad = 0
        for i in range(5):
            await asyncio.gather(call(mgr, "saveHealth", health_fields(CA, x, g, alerts=f"RACE{i}"), f"/center/children/{x}"),
                                 call(safety, "40c2710f38ba4a6c3273c22a70c8dce66fd430d08e", cw(CA, x, g), f"/center/children/{x}", False))
            last_h = sql(f"SELECT created_at FROM center_child_health WHERE child_id='{x}' ORDER BY created_at DESC LIMIT 1")
            last_w = sql(f"SELECT created_at FROM center_health_withdrawals WHERE child_id='{x}' ORDER BY created_at DESC LIMIT 1")
            same = last_h == last_w
            if same: bad += 1
        print("  save/withdraw race: identical timestamps", bad, "/5")
        r = await call(mgr, "saveHealth", health_fields(CA, x, g, consent_method="portal"), f"/center/children/{x}")
        print("  consent_method=portal:", summarize(r, 90))
        await b.close()

    print("=== F1 rate limiting")
    sql("delete from rate_limits")
    blocked = next((i + 1 for i in range(40) if "محاولات كثيرة" in scan(secrets.token_urlsafe(16), "X-Real-IP: 192.0.2.1")), None)
    print("  same X-Real-IP blocked at", blocked)
    ok = sum("محاولات كثيرة" not in scan(secrets.token_urlsafe(16), "X-Real-IP: 192.0.2.1", f"X-Forwarded-For: 203.0.113.{i}") for i in range(30))
    print(f"  fixed X-Real-IP, rotating XFF: {ok}/30 served")
    ok = sum("محاولات كثيرة" not in scan(secrets.token_urlsafe(16), f"X-Forwarded-For: 203.0.113.{i}") for i in range(30))
    print(f"  NO X-Real-IP header, rotating XFF (fallback path): {ok}/30 served")
    sql("delete from rate_limits")
    n = 0; first_block = None
    for i in range(700):
        o = scan(secrets.token_urlsafe(16), f"X-Real-IP: 10.{i // 250}.{i % 250}.7")
        n += 1
        if "محاولات كثيرة" in o: first_block = i + 1; break
    print("  rotating X-Real-IP: global cap hit at request", first_block)
    valid = token(K["cA"])
    o = scan(valid, "X-Real-IP: 198.51.100.200")
    print("  then a DIFFERENT client scanning a VALID bracelet gets:", "blocked" if "محاولات كثيرة" in o else "served")
    print("  rate_limits rows now:", sql("SELECT count(*) FROM rate_limits"))
    sql("delete from rate_limits")
    print("=== F5b archived centre B")
    tBB = token(K["cBB"])
    sql(f"UPDATE centers SET archived_at=now() WHERE id='{CB}'")
    o = scan(tBB)
    print("  archived centre scan: stopped =", "موقوف" in o, " phone shown =", "0126543210" in o, " name shown =", "rt2 centre B" in o)
    sql("delete from rate_limits")


asyncio.run(main())
