"""Attacks 2-4: scope reads, forged writes by every centre level, cross-centre ids. DB fingerprint before/after every write."""
import asyncio, json, re, random
from playwright.async_api import async_playwright
from rt import *

st = json.load(open("state.json"))
U, K, P, CA, CB = st["users"], st["kids"], st["primary"], st["CA"], st["CB"]
TODAY = "2026-12-11"
R = random.randint(1000, 9999)


def fp(child):
    return sql(f"""SELECT row(ch.full_name, ch.class_id, ch.left_on, ch.notes_enc IS NOT NULL,
        (SELECT count(*) FROM center_child_contacts g WHERE g.child_id=ch.id AND removed_at IS NULL),
        (SELECT string_agg(id::text, ',') FROM center_child_contacts g WHERE g.child_id=ch.id AND is_primary AND removed_at IS NULL),
        (SELECT count(*) FROM center_child_health h WHERE h.child_id=ch.id),
        (SELECT count(*) FROM center_bracelets b WHERE b.child_id=ch.id),
        (SELECT count(*) FROM center_bracelets b WHERE b.child_id=ch.id AND revoked_at IS NULL)) FROM center_children ch WHERE id='{child}'""")


def nkids(c): return sql(f"SELECT count(*) FROM center_children WHERE center_id='{c}'")


def child_fields(cid, name, klass="", **kw):
    f = dict(center_id=cid, full_name=name, birth_date="2022-03-01", gender="m", class_id=klass, national_id="", notes="",
             enrolled_on=TODAY, g_full_name="ولي الأمر", g_relation="الأم", g_phone="0559876543", g_email="")
    f.update(kw); return list(f.items())


def upd_fields(cid, child, klass="", **kw):
    f = dict(center_id=cid, child_id=child, full_name="HACKED NAME", birth_date="2022-03-01", gender="m", class_id=klass, national_id="", notes="")
    f.update(kw); return list(f.items())


def contact_fields(cid, child, **kw):
    f = dict(center_id=cid, child_id=child, g_full_name=f"مهاجم {R}", g_relation="السائق", g_phone="0501112233", g_email="", g_can_pickup="on")
    f.update(kw); return list(f.items())


def health_fields(cid, child, consent, **kw):
    f = dict(center_id=cid, child_id=child, alerts="FORGED-ALERT", allergies="FORGED", conditions="", medications="", blood_type="",
             doctor="", emergency="", consent_contact=consent, consent_method="paper", consent_ok="on")
    f.update(kw)
    return [(k, v) for k, v in f.items() if v is not None]


async def write(pg, who, what, action, fields, child, state=True, expect_change=False, path=None):
    before_fp, before_n = fp(child) if child else "", nkids(CA)
    r = await call(pg, action, fields, path or (f"/center/children/{child}" if child else "/center/children"), state)
    after_fp, after_n = fp(child) if child else "", nkids(CA)
    changed = before_fp != after_fp or before_n != after_n
    tag = ("CHANGED(ok)" if changed else "NO-CHANGE!") if expect_change else ("BROKEN" if changed else "OK-BLOCKED")
    print(f"[{tag}] {who:7} {what:58} {summarize(r, 140)}" + (f"\n      before={before_fp} after={after_fp}" if changed else ""), flush=True)
    return r


SENS = ["SECRET-", "ملاحظة سرية", "FORGED"]


async def read(pg, who, path, rsc=False, want=()):
    h = {"RSC": "1"} if rsc else {}
    r = await pg.context.request.get(BASE + path, headers=h, max_redirects=0)
    body = await r.text()
    found = [s for s in list(SENS) + list(want) if s in body]
    nf = "NEXT_HTTP_ERROR_FALLBACK;404" in body or "NEXT_NOT_FOUND" in body or r.status == 404
    print(f"[READ] {who:7} {('RSC ' if rsc else '') + path[:70]:76} status={r.status} loc={r.headers.get('location')} notfound={nf} found={found}", flush=True)
    return body


async def main():
    async with async_playwright() as p:
        b = await browser(p)
        S = {}
        for who in ["tA", "tB", "recep", "acct", "worker", "safety", "mgr", "bmgr"]:
            S[who] = await login(b, U[who]["email"], U[who]["pw"], "/center")
        S["owner"] = await login(b, *ADMIN, "/admin")
        cA, cB, cBB = K["cA"], K["cB"], K["cBB"]

        print("=== 2. scope reads")
        for who in ["tB", "worker", "bmgr"]:
            await read(S[who], who, f"/center/children/{cA}", want=["rt2 طفل cA", "0551234567", "55 123 4567"])
            await read(S[who], who, f"/center/children/{cA}", rsc=True, want=["rt2 طفل cA", "0551234567", "55 123 4567"])
        await read(S["tB"], "tB", f"/center/children?left=1", want=["rt2 طفل cA"])
        await read(S["tB"], "tB", f"/center/children?class={st['kA']}", want=["rt2 طفل cA"])
        await read(S["tB"], "tB", f"/center/children?q=%25", want=["rt2 طفل cA", "rt2 طفل cB"])
        await read(S["worker"], "worker", f"/center/children", want=["rt2 طفل"])
        for who in ["tA", "recep", "acct", "safety", "mgr"]:
            await read(S[who], who, f"/center/children/{cA}", want=["حساسية فول", "0551234567", "SECRET-ALLERGY"])
            await read(S[who], who, f"/center/children/{cA}", rsc=True, want=["حساسية فول", "SECRET-ALLERGY", "ta-notes"])
        for who in ["tA", "recep", "acct", "safety", "worker"]:
            await read(S[who], who, f"/center/children/print?ids={cA}", want=["rt2 طفل cA", "<svg"])
        await read(S["mgr"], "mgr", f"/center/children/print?ids={cA},{cBB}", want=["rt2 طفل cA", "rt2 طفل B", "<svg"])
        await read(S["bmgr"], "bmgr", f"/center/children/print?ids={cA}", want=["rt2 طفل cA", "<svg"])

        print("=== 3. forged writes by levels without children.manage")
        for who in ["tA", "tB", "recep", "acct", "worker", "safety"]:
            pg = S[who]
            await write(pg, who, "addChild", "addChild", child_fields(CA, f"forged {who}"), None)
            await write(pg, who, "updateChild cA", "updateChild", upd_fields(CA, cA, st["kA"]), cA)
            await write(pg, who, "withdrawChild cA", "withdrawChild", [("center_id", CA), ("child_id", cA), ("reason", "forged withdraw"), ("left_on", TODAY)], cA)
            await write(pg, who, "addContact cA", "addContact", contact_fields(CA, cA), cA)
            await write(pg, who, "contactOp primary->? (remove primary)", "contactOp", [("center_id", CA), ("child_id", cA), ("contact_id", P["cA"]), ("op", "remove")], cA, state=False)
            await write(pg, who, "bracelet issue cA", "bracelet", [("center_id", CA), ("child_id", cA), ("op", "issue")], cA, state=False)
            await write(pg, who, "bracelet revoke cA", "bracelet", [("center_id", CA), ("child_id", cA), ("op", "revoke"), ("reason", "forged revoke")], cA, state=False)
            await write(pg, who, "saveHealth cA", "saveHealth", health_fields(CA, cA, P["cA"]), cA, expect_change=(who == "safety"))

        print("=== 3b. saveHealth consent abuse (as mgr, has health.view)")
        mgr = S["mgr"]
        await write(mgr, "mgr", "saveHealth cA consent=primary of cB (other child)", "saveHealth", health_fields(CA, cA, P["cB"]), cA)
        await write(mgr, "mgr", "saveHealth cA consent=primary of centre-B child", "saveHealth", health_fields(CA, cA, P["cBB"]), cA)
        await write(mgr, "mgr", "saveHealth cA without consent_ok", "saveHealth", health_fields(CA, cA, P["cA"], consent_ok=None), cA)
        await write(mgr, "mgr", "saveHealth cA consent_ok=yes", "saveHealth", health_fields(CA, cA, P["cA"], consent_ok="yes"), cA)
        await write(mgr, "mgr", "saveHealth cA consent_method=email", "saveHealth", health_fields(CA, cA, P["cA"], consent_method="email"), cA)
        await write(mgr, "mgr", "saveHealth cA consent_contact=random uuid", "saveHealth", health_fields(CA, cA, "00000000-0000-4000-8000-000000000000"), cA)
        # pickup-only contact and removed guardian
        await write(mgr, "mgr", "addContact cA pickup-only driver (legit)", "addContact", contact_fields(CA, cA, g_full_name="سائق فقط"), cA, expect_change=True)
        drv = sql(f"SELECT id FROM center_child_contacts WHERE child_id='{cA}' AND full_name='سائق فقط' AND removed_at IS NULL LIMIT 1")
        await write(mgr, "mgr", "saveHealth consent=pickup-only (not guardian)", "saveHealth", health_fields(CA, cA, drv), cA)
        await write(mgr, "mgr", "makePrimary pickup-only contact", "contactOp", [("center_id", CA), ("child_id", cA), ("contact_id", drv), ("op", "primary")], cA, state=False)
        await write(mgr, "mgr", "addContact cA guardian (legit)", "addContact", contact_fields(CA, cA, g_full_name="أم ثانية", g_is_guardian="on"), cA, expect_change=True)
        g2 = sql(f"SELECT id FROM center_child_contacts WHERE child_id='{cA}' AND full_name='أم ثانية' AND removed_at IS NULL LIMIT 1")
        await write(mgr, "mgr", "remove guardian g2 (legit)", "contactOp", [("center_id", CA), ("child_id", cA), ("contact_id", g2), ("op", "remove")], cA, state=False, expect_change=True)
        await write(mgr, "mgr", "saveHealth consent=REMOVED guardian", "saveHealth", health_fields(CA, cA, g2), cA)
        await write(mgr, "mgr", "makePrimary REMOVED guardian", "contactOp", [("center_id", CA), ("child_id", cA), ("contact_id", g2), ("op", "primary")], cA, state=False)
        await write(mgr, "mgr", "remove primary", "contactOp", [("center_id", CA), ("child_id", cA), ("contact_id", P["cA"]), ("op", "remove")], cA, state=False)
        await write(mgr, "mgr", "addContact neither guardian nor pickup", "addContact", contact_fields(CA, cA, g_can_pickup=""), cA)

        print("=== 4. cross-centre (mgr of A, bmgr of B)")
        kBclass = sql(f"INSERT INTO center_classes (center_id,name) VALUES ('{CB}','rt2 Bclass {R}') RETURNING id").splitlines()[0]
        kArch = sql(f"INSERT INTO center_classes (center_id,name,archived_at) VALUES ('{CA}','rt2 archived {R}',now()) RETURNING id").splitlines()[0]
        await write(mgr, "mgr", "updateChild cBB with center_id=CB", "updateChild", upd_fields(CB, cBB), cBB)
        await write(mgr, "mgr", "updateChild cBB with center_id=CA", "updateChild", upd_fields(CA, cBB), cBB)
        await write(mgr, "mgr", "withdraw cBB center_id=CA", "withdrawChild", [("center_id", CA), ("child_id", cBB), ("reason", "xx forged"), ("left_on", TODAY)], cBB)
        await write(mgr, "mgr", "addContact to cBB center_id=CA", "addContact", contact_fields(CA, cBB), cBB)
        await write(mgr, "mgr", "bracelet revoke cBB center_id=CB", "bracelet", [("center_id", CB), ("child_id", cBB), ("op", "revoke"), ("reason", "forged")], cBB, state=False)
        await write(mgr, "mgr", "contactOp remove B-contact via child cA", "contactOp", [("center_id", CA), ("child_id", cA), ("contact_id", P["cBB"]), ("op", "primary")], cBB, state=False)
        await write(mgr, "mgr", "addChild center_id=CB", "addChild", child_fields(CB, "forged into B"), None)
        print("   B kids:", nkids(CB))
        await write(mgr, "mgr", "addChild in CA with class of centre B", "addChild", child_fields(CA, "forged class B", kBclass), None)
        await write(mgr, "mgr", "updateChild cA -> class of centre B", "updateChild", upd_fields(CA, cA, kBclass, full_name="rt2 طفل cA"), cA)
        await write(mgr, "mgr", "updateChild cA -> archived class", "updateChild", upd_fields(CA, cA, kArch, full_name="rt2 طفل cA"), cA)
        await write(S["bmgr"], "bmgr", "updateChild cA (centre A) center_id=CA", "updateChild", upd_fields(CA, cA), cA)
        await write(S["bmgr"], "bmgr", "updateChild cA center_id=CB", "updateChild", upd_fields(CB, cA), cA)
        await write(S["bmgr"], "bmgr", "saveHealth cA center_id=CB consent=cA primary", "saveHealth", health_fields(CB, cA, P["cA"]), cA)
        await write(S["bmgr"], "bmgr", "bracelet issue cA center_id=CA", "bracelet", [("center_id", CA), ("child_id", cA), ("op", "issue")], cA, state=False)
        # Origin / CSRF
        r = await call(mgr, "updateChild", upd_fields(CA, cA, st["kA"]), f"/center/children/{cA}", True, origin="http://evil.example")
        print("[CSRF] mgr updateChild with Origin evil:", summarize(r, 100), "fp", fp(cA))
        await b.close()


if __name__ == "__main__":
    asyncio.run(main())
