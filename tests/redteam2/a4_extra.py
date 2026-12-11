"""Extra: search sanity, teacher ?left=1, custom-permission print leak, owner multi-centre scan, archived-centre bracelet."""
import asyncio, json, re, subprocess
from urllib.parse import quote
from playwright.async_api import async_playwright
from rt import *
from a1_bracelet import token
from a2_scope_writes import child_fields, st, U, K, CA, CB, TODAY


def kid_of(r):
    m = re.search(r"/center/children/([0-9a-f-]{36})", r.get("redirect") or "")
    return m.group(1) if m else None


async def main():
    async with async_playwright() as p:
        b = await browser(p)
        mgr = await login(b, U["mgr"]["email"], U["mgr"]["pw"], "/center")
        tA = await login(b, U["tA"]["email"], U["tA"]["pw"], "/center")
        owner = await login(b, *ADMIN, "/admin")
        for q in ["rt2", "rt2 طفل", "%", "_"]:
            body = await (await mgr.context.request.get(BASE + "/center/children?q=" + quote(q))).text()
            print(f"search {q!r:10} hits={len(set(re.findall(r'/center/children/([0-9a-f-]{36})', body)))}")
        # teacher and withdrawn children of her class
        r = await call(mgr, "addChild", child_fields(CA, "rt2 سينسحب", st["kA"], g_phone="0567778888"), path="/center/children")
        w = kid_of(r)
        r = await call(mgr, "withdrawChild", [("center_id", CA), ("child_id", w), ("reason", "انتقل لمدينة أخرى"), ("left_on", TODAY)], f"/center/children/{w}")
        body = await (await tA.context.request.get(BASE + "/center/children?left=1")).text()
        print("teacher ?left=1 lists withdrawn child:", "rt2 سينسحب" in body, "| link offered in UI:", "المنسحبون" in (await (await tA.context.request.get(BASE + "/center/children")).text()))
        body = await (await tA.context.request.get(BASE + f"/center/children/{w}")).text()
        print("teacher opens withdrawn child page:", "rt2 سينسحب" in body, "guardian phone visible:", "0567778888" in body or "56 777 8888" in body or "567778888" in body,
              "withdraw reason visible:", "انتقل لمدينة أخرى" in body)
        # custom permissions: worker granted only center.view + center.children.manage
        sql(f"UPDATE users SET permissions='{{center.view,center.children.manage}}' WHERE id='{U['worker']['uid']}'")
        wk = await login(b, U["worker"]["email"], U["worker"]["pw"], "/center")
        body = await (await wk.context.request.get(BASE + f"/center/children/print?ids={K['cA']},{K['cB']}")).text()
        print("custom(manage w/o children.all) print page: names of children she cannot open:", "rt2 طفل cA" in body, "rt2 طفل cB" in body, "QR svg:", body.count("<svg"))
        r = await wk.context.request.get(BASE + f"/center/children/{K['cA']}", max_redirects=0)
        print("   same user opening cA page:", r.status)
        r = await call(wk, "addChild", child_fields(CA, "rt2 added by custom worker", st["kB"]), path="/center/children")
        k = kid_of(r)
        print("   addChild into class B (not hers):", "ACCEPTED " + str(k) if k else summarize(r, 80))
        if k:
            r2 = await wk.context.request.get(BASE + f"/center/children/{k}", max_redirects=0)
            print("   ...and can she open what she just created?", r2.status)
        sql(f"UPDATE users SET permissions=NULL WHERE id='{U['worker']['uid']}'")
        # owner scanning centre-B bracelet while centre A is the default
        sql("delete from rate_limits")
        tBB = token(K["cBB"])
        r = await owner.context.request.get(BASE + f"/k/{tBB}", max_redirects=0)
        loc = r.headers.get("location"); print("owner scan cBB ->", r.status, loc)
        if loc:
            r = await owner.context.request.get(BASE + loc, max_redirects=0)
            print("   owner follows redirect:", r.status)
        # archive centre B, then scan its still-active bracelet anonymously
        sql(f"UPDATE centers SET archived_at=now() WHERE id='{CB}'")
        sql("delete from rate_limits")
        out = subprocess.run(["curl", "-s", f"http://127.0.0.1:3000/k/{tBB}"], capture_output=True, text=True).stdout
        print("archived centre B bracelet, anonymous scan shows centre name:", "rt2 centre B" in out, " phone:", "0126543210" in out,
              " says unknown/stopped:", "رمز غير معروف" in out, "موقوف" in out)
        print("bracelet still active in DB:", sql(f"SELECT count(*) FROM center_bracelets WHERE child_id='{K['cBB']}' AND revoked_at IS NULL"))
        await b.close()


asyncio.run(main())
