import asyncio, sys
sys.path.insert(0, "/home/claude/ghiras/tests/redteam3")
from common import *
from playwright.async_api import async_playwright
st = load()
async def main():
    async with async_playwright() as p:
        b = await p.chromium.launch(executable_path="/usr/bin/google-chrome", args=["--no-sandbox"])
        rc = await login(b, st["RC"]["email"], st["RC"]["pw"]); print("RC url", rc.url)
        t = await login(b, st["T"]["email"], st["T"]["pw"]); print("T url", t.url)
        async def go(pg, label, *a):
            s, txt = await call(pg, *a); print(f"[{label}] {s} {result(txt)[:300]}")
        await go(rc, "rc scan other-centre bracelet", "scan", f"https://ghirasedu.site/k/{st['kBtok']}", "scanner")
        await go(rc, "rc manual other-centre child", "manual", st["kB"])
        await go(rc, "rc absent other-centre child", "absent", st["kB"], "x")
        await go(rc, "rc exception pickup", "exception", st["k2"], "شخص ما", "اتصلت الام الآن")
        await go(t, "teacher manual child in other class", "manual", st["k2"])
        await go(t, "teacher absent child in other class", "absent", st["k2"], None)
        await go(rc, "rc scan evil domain", "scan", f"https://evil.com/k/{st['k1tok']}?x=1", "scanner")
        await go(rc, "rc pickup removed contact", "pickup", st["k1"], st["k1rm"])
        await go(rc, "rc pickup contact of other child", "pickup", st["k1"], st["k2g"])
        await go(rc, "rc pickup other-centre contact", "pickup", st["k1"], st["kBg"])
        await go(rc, "rc scan method injection", "scan", st["k3tok"], "manual")
        await go(rc, "rc scan non-string", "scan", {"a": 1}, "scanner")
        await go(rc, "rc scan 401 chars", "scan", "a" * 401, "scanner")
        await go(rc, "rc holiday via action (no settings perm)", "holiday", "x")
        await b.close()
asyncio.run(main())
