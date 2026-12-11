import asyncio, sys, json
sys.path.insert(0, "/home/claude/ghiras/tests/redteam3")
from common import *
from playwright.async_api import async_playwright
st = load()
def tok_of(child):
    att = sql(f"SELECT id FROM center_attendance WHERE child_id='{child}' ORDER BY created_at DESC LIMIT 1")
    return att, json.loads(sql(f"SELECT params FROM email_outbox WHERE dedupe_key='center_absence:{att}'"))["link"].rsplit("/", 1)[1]
async def main():
    async with async_playwright() as p:
        b = await p.chromium.launch(executable_path="/usr/bin/google-chrome", args=["--no-sandbox"])
        rc = await login(b, st["RC"]["email"], st["RC"]["pw"])
        for k in ["k2", "k3", "k4"]:
            s, t = await call(rc, "absent", st[k], "<img src=x onerror=alert(1)>‮RTL"); print(k, result(t))
        g = await (await b.new_context()).new_page(); await g.goto(BASE + "/")
        for k in ["k2", "k3", "k4"]:
            att, tok = tok_of(st[k]); st[k + "ntok"] = tok; st[k + "att"] = att
        save(st)
        async def reply(tok, kind, text, hdr=None):
            s, t = await call(g, "reply", "$K1", path=f"/absence/{tok}", headers=hdr) if False else (None, None)
        # server action with FormData: replyAbsenceAction(prevState, fd) -> multipart body
        async def reply(tok, kind, text, ip="1.1.1.1"):
            r = await g.request.post(f"{BASE}/absence/{tok}", headers={"Next-Action": ACT["reply"], "Accept": "text/x-component", "x-real-ip": ip},
                multipart={"1_$ACTION_ID_" + ACT["reply"]: "", "1_token": tok, "1_kind": kind, "1_text": text, "0": json.dumps(["$K1"])} if False else
                {"1_token": tok, "1_kind": kind, "1_text": text, "0": '[{},"$K1"]'})
            return r.status, result(await r.text())[:250]
        print("constructor:", await reply(st["k2ntok"], "constructor", "hi"))
        print("__proto__:", await reply(st["k2ntok"], "__proto__", "hi"))
        print("toString:", await reply(st["k2ntok"], "toString", "hi"))
        payload = "<script>alert(1)</script>‮⁦" + "A" * 50 + "\n\n\n\nline"
        # concurrent replies on k3
        res = await asyncio.gather(*[reply(st["k3ntok"], kind, f"{kind} {payload}") for kind in ["sick", "travel", "family", "other", "appointment"]])
        print("concurrent:", res)
        print("db k3:", sql(f"SELECT reason_kind, replied_at FROM center_absence_notices WHERE attendance_id='{st['k3att']}'"))
        print("events k3 reason:", sql(f"SELECT count(*) FROM center_attendance_events WHERE attendance_id='{st['k3att']}' AND kind='reason'"))
        # modified token
        t2 = st["k4ntok"][:-1] + ("A" if st["k4ntok"][-1] != "A" else "B")
        print("modified token:", await reply(t2, "sick", "x"))
        # rate limit with rotating x-real-ip
        oks = 0
        for i in range(25):
            s, r = await reply(t2, "sick", "x", ip=f"9.9.9.{i}")
            oks += "محاولات كثيرة" not in r
        print("rotating IP, non-limited responses out of 25:", oks)
        oks = 0
        for i in range(15):
            s, r = await reply(t2, "sick", "x", ip="8.8.8.8")
            oks += "محاولات كثيرة" not in r
        print("fixed IP, non-limited out of 15:", oks)
        await b.close()
asyncio.run(main())
