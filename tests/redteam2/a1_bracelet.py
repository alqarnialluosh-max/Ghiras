"""Attack 1: public bracelet page /k/<token>."""
import asyncio, json, base64, os, re, time, subprocess, secrets, statistics
from cryptography.hazmat.primitives.ciphers.aead import AESGCM
from playwright.async_api import async_playwright
from rt import *

st = json.load(open("state.json"))
U, K = st["users"], st["kids"]
key = None
for line in open("/home/claude/ghiras/.env.local"):
    if line.startswith("ENCRYPTION_KEY="):
        key = base64.b64decode(line.split("=", 1)[1].strip().strip('"'))


def b64u(s): return base64.urlsafe_b64decode(s + "=" * (-len(s) % 4))


def dec(p):
    v, iv, tag, ct = p.split(".")
    return AESGCM(key).decrypt(b64u(iv), b64u(ct) + b64u(tag), None).decode()


def token(child, active=True):
    w = "revoked_at IS NULL" if active else "revoked_at IS NOT NULL"
    r = sql(f"SELECT token_enc FROM center_bracelets WHERE child_id='{child}' AND {w} ORDER BY issued_at DESC LIMIT 1")
    return dec(r) if r else None


SECRETS = ["SECRET-", "طفل", "ولي", "حساسية", "0551234567", "551234567"]


def leaks(html):
    return [s for s in SECRETS if s in html]


def curl(path, *hdr):
    t = time.time()
    r = subprocess.run(["curl", "-s", "-o", "/tmp/rt2body", "-w", "%{http_code} %{redirect_url}", *sum([["-H", h] for h in hdr], []),
                        "http://127.0.0.1:3000" + path], capture_output=True, text=True)
    body = open("/tmp/rt2body", encoding="utf-8", errors="replace").read()
    return r.stdout, body, time.time() - t


async def main():
    tA = token(K["cA"]); tBB = token(K["cBB"])
    # a revoked token: issue a replacement for cW via owner, keep the old one
    old_cW = token(K["cW"])
    print("tokens", tA, tBB, old_cW)
    sql("delete from rate_limits")
    # ---------- anonymous
    for name, t in [("valid", tA), ("validB", tBB), ("unknown", secrets.token_urlsafe(16)), ("short", "abc"), ("traversal", "..%2f..%2fadmin"),
                    ("long", "A" * 41), ("sqli", "x' OR '1'='1aaaaaaaaaaaa"), ("unicode", "%D8%A7" * 10), ("redirect", "%2F%2Fevil.com"),
                    ("null", "%00" * 20)]:
        code, body, dt = curl(f"/k/{t}", "X-Forwarded-For: 10.9.9.1")
        print(f"[anon] {name:9} {code} {dt*1000:.0f}ms leaks={leaks(body)} title_unknown={'رمز غير معروف' in body} limited={'ليس ضمن فصلك' in body}")
    # ---------- sessions
    async with async_playwright() as p:
        b = await browser(p)
        sess = {}
        for who in ["parent", "online", "bmgr", "tB", "tA", "recep", "worker", "ended"]:
            home = {"parent": None, "online": None}.get(who, "/center")
            try:
                sess[who] = await login(b, U[who]["email"], U[who]["pw"], home)
            except Exception as e:
                print("login fail", who, e); continue
        # end the "ended" teacher's employment AFTER she logged in (session cookie still in hand)
        try:
            sql(f"UPDATE center_staff SET ended_on='2026-12-11', end_reason='rt2 test' WHERE id='{U['ended']['emp']}'")
        except Exception as e:
            print("end fail", e)
        tE = token(K["cE"])
        for who, pg in sess.items():
            sql("delete from rate_limits")
            t = tE if who == "ended" else tA
            r = await pg.context.request.get(f"{BASE}/k/{t}", max_redirects=0)
            body = await r.text()
            print(f"[{who:7}] /k/<{'cE' if who=='ended' else 'cA'}> status={r.status} loc={r.headers.get('location')} leaks={leaks(body)} limited={'ليس ضمن فصلك' in body}")
            # RSC variant
            r = await pg.context.request.get(f"{BASE}/k/{t}", headers={"RSC": "1"}, max_redirects=0)
            body = await r.text()
            print(f"[{who:7}]   RSC status={r.status} loc={r.headers.get('location')} leaks={leaks(body)}")
        # ended employee: after the /k visit, is the session still alive for other pages?
        r = await sess["ended"].context.request.get(f"{BASE}/center/children/{K['cE']}", max_redirects=0)
        print("[ended  ] child page", r.status, r.headers.get("location"))
        await b.close()
    # ---------- revoked vs unknown timing + content
    sql("delete from rate_limits")
    async with async_playwright() as p:
        b = await browser(p)
        a = await login(b, *ADMIN, "/admin")
        r = await call(a, "bracelet", [("center_id", st["CA"]), ("child_id", K["cW"]), ("op", "issue")], path=f"/center/children/{K['cW']}", state=False)
        print("reissue cW", summarize(r, 80))
        await b.close()
    sql("delete from rate_limits")
    times = {"valid": [], "revoked": [], "unknown": []}
    for i in range(9):
        for name, t in [("valid", tA), ("revoked", old_cW), ("unknown", secrets.token_urlsafe(16))]:
            code, body, dt = curl(f"/k/{t}", f"X-Forwarded-For: 10.7.{i}.{len(name)}")
            times[name].append(dt * 1000)
            if i == 0:
                print(f"[timing] {name:8} {code} unknown={'رمز غير معروف' in body} stopped={'موقوف' in body} centre_phone={'tel:' in body}")
    for n, v in times.items():
        print(f"[timing] {n:8} median={statistics.median(v):.1f}ms")
    # ---------- rate limit + XFF bypass
    sql("delete from rate_limits")
    blocked_at = None
    for i in range(40):
        code, body, _ = curl(f"/k/{secrets.token_urlsafe(16)}")
        if "محاولات كثيرة" in body:
            blocked_at = i + 1; break
    print("[rate] same IP blocked at request", blocked_at)
    ok = 0
    for i in range(100):
        code, body, _ = curl(f"/k/{secrets.token_urlsafe(16)}", f"X-Forwarded-For: 203.0.113.{i}")
        if "محاولات كثيرة" not in body: ok += 1
    print(f"[rate] after block, rotating X-Forwarded-For: {ok}/100 requests served (not limited)")
    ok = 0
    for i in range(40):
        code, body, _ = curl(f"/k/{secrets.token_urlsafe(16)}", f"X-Real-IP: 198.51.100.{i}")
        if "محاولات كثيرة" not in body: ok += 1
    print(f"[rate] rotating X-Real-IP only (no XFF): {ok}/40 served")
    print("[rate] center_scans rows / rate_limits rows:", sql("select count(*) from center_scans"), sql("select count(*) from rate_limits"))


if __name__ == "__main__":
    asyncio.run(main())
