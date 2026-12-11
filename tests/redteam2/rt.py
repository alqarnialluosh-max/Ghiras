"""Red-team helpers: SQL, login, raw server-action invocation with an arbitrary session."""
import json, subprocess
from playwright.async_api import async_playwright

BASE = "http://localhost:3000"
ADMIN = ("admin@ghiras.test", "AdminPass12345")

# action ids from .next/server/server-reference-manifest.json (current build)
A = {
    "addChild": "60ff55d05e4164aae5d01f0f179a360d9bfcb5dceb",
    "updateChild": "60d912678dd541c0539048191fc3d372ada4b7b3e0",
    "withdrawChild": "603e363c96943355d43d9803a9454d56de2bbf6c5e",
    "addContact": "6079a630e809a203fe82dcbaf0c43ee8f7e2fd2d53",
    "contactOp": "40ca3e14a3f4ef778507de9a9b104580b3fc976c1f",
    "saveHealth": "60a534218908d3242d6200aa02ac5a0fdad0dec00e",
    "bracelet": "40fb1601c08ae130c581d52122201248479c04b39d",
    "addStaff": "60fbb21b6f1db4b0e48d3f82c59bf827bab70357b9",
    "updateStaff": "605ecc960b9955f47b98fc463906aec5a5b112dffc",
    "staffPermissions": "60646f20e814bd54ab4732afaf4720200f356758e0",
    "endEmployment": "605876d501aaf09f76ea99a093435a5cf3f4ccae16",
    "revealId": "60b5a884edd36b7c53b013ab07a58ad533b1363482",
    "saveCenter": "603f6f18031ffb56e72b028a61addad55d923a8491",
    "saveClass": "6049a6dd01298d77dcdf4bf8b6970ea669c4549025",
    "archiveClass": "405345c65f86023b351b92a1a0200238308ea2195b",
    # online admin
    "createTicket": "601ad0bf0961f0852cc31e73cf63c0a75b398e2649",
    "requestApproval": "607c2ba46b78a6446d56f012f63bf294f3d608fa2d",
    "decideApproval": "60c6b7d1c839ae1d6d651e802f0b8e38cce7f61d0a",
    "createClient": "603ef748ee6b354d1c9cfa52016a489de798df4274",
    "createStaffOnline": "60dc21d5d342a2ee7d68899b57a9ee8b00a4bbb1ef",
    "updateStaffOnline": "60dce8e96497928b40ecdaa3d639c8514e8ba45aaa",
    "setStaffStatusOnline": "402438013d92dead0c93fa3507f5882c281c187590",
    "addLedgerEntry": "60c9ddf5c83109be4e8905e28e5e06ada43b2cce49",
    "resetPasswordAdmin": "6009096bc81c4345ed47de2e6d749d78b513edb469",
    "createTeacher": "601886f47f3c4554cd2e866d2a99513cf3c59d9aff",
}


def sql(q):
    r = subprocess.run(["psql", "-h", "/tmp", "-U", "postgres", "ghiras", "-tAc", q], capture_output=True, text=True)
    if r.returncode != 0:
        raise RuntimeError(r.stderr)
    return r.stdout.strip()


async def browser(p):
    return await p.chromium.launch(executable_path="/usr/bin/google-chrome", args=["--no-sandbox"])


async def login(b, email, pw, home=None):
    sql("delete from rate_limits")
    ctx = await b.new_context(viewport={"width": 1280, "height": 900})
    pg = await ctx.new_page()
    await pg.goto(f"{BASE}/login")
    await pg.fill("#f-email", email)
    await pg.fill("#f-password", pw)
    await pg.click("button[type=submit]")
    if home:
        await pg.wait_for_url(f"**{home}", timeout=40000)
    else:
        await pg.wait_for_load_state("networkidle")
    return pg


def multipart(fields, state=True):
    import uuid as _u
    bnd = "----rt" + _u.uuid4().hex
    parts = [(f"_1_{k}", str(v)) for k, v in fields] + [("0", '[{},"$K1"]' if state else '["$K1"]')]
    body = b""
    for k, v in parts:
        body += f"--{bnd}\r\nContent-Disposition: form-data; name=\"{k}\"\r\n\r\n".encode() + v.encode() + b"\r\n"
    body += f"--{bnd}--\r\n".encode()
    return bnd, body


async def call(pg, action, fields, path="/center/staff", state=True, origin=BASE, extra_headers=None):
    """POST a server action as React's encodeReply does for (prevState, formData) actions, using the page's cookies.
    Returns dict(status, redirect, body)."""
    aid = A.get(action, action)
    bnd, body = multipart(fields, state)
    h = {"Next-Action": aid, "Accept": "text/x-component", "Content-Type": f"multipart/form-data; boundary={bnd}",
         "Origin": origin,
         "Next-Router-State-Tree": "%5B%22%22%2C%7B%22children%22%3A%5B%22__PAGE__%22%2C%7B%7D%5D%7D%2Cnull%2Cnull%2Ctrue%5D"}
    if extra_headers: h.update(extra_headers)
    r = await pg.context.request.post(BASE + path, data=body, headers=h, max_redirects=0, timeout=60000)
    txt = await r.text()
    return {"status": r.status, "redirect": r.headers.get("x-action-redirect") or r.headers.get("location"), "body": txt}


def summarize(r, n=260):
    body = r.get("body", "")
    # pull the ActionState json line (line starting with "1:")
    out = None
    for line in body.splitlines():
        if line.startswith("1:"):
            out = line[2:]
    return f"status={r['status']} redirect={r.get('redirect')} result={(out or body)[:n]}"
