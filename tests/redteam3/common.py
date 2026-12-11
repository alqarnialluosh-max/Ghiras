import base64, json, os, subprocess, hashlib, secrets, urllib.request
from cryptography.hazmat.primitives.ciphers.aead import AESGCM
BASE = "http://localhost:3000"
ROOT = "/home/claude/ghiras"
ENV = dict(l.strip().split("=", 1) for l in open(f"{ROOT}/.env.local") if "=" in l and not l.startswith("#"))
KEY = base64.b64decode(ENV["ENCRYPTION_KEY"].strip('"'))
ACT = {"scan": "60be1b6382b98866f7dc6ad1171474580c737600ca", "manual": "408c0ed887fbc7582a056266ffccac1ee75c04523e",
       "absent": "6012647132df7ae5d5c749503ae9405025f6441645", "pickup": "6096a434c180652b36ddda06f49fb8dc63559fdf34",
       "exception": "70127776624152279a8a32a5797b104b623e90513f", "holiday": "4045bf997a2baa03f2224745302c06bec57453124c",
       "reply": "60512777346a536ac5efd381385939a70bc395b435"}
def sql(q):
    r = subprocess.run(["psql", "-h", "/tmp", "-U", "postgres", "ghiras", "-tAc", q], capture_output=True, text=True)
    if r.returncode: raise RuntimeError(r.stderr)
    return r.stdout.strip()
def b64u(b): return base64.urlsafe_b64encode(b).decode().rstrip("=")
def enc(s):
    iv = os.urandom(12); ct = AESGCM(KEY).encrypt(iv, s.encode(), None)
    return ".".join(["v1", b64u(iv), b64u(ct[-16:]), b64u(ct[:-16])])
def dec(payload):
    v, iv, tag, ct = payload.split("."); b = lambda s: base64.urlsafe_b64decode(s + "=" * (-len(s) % 4))
    return AESGCM(KEY).decrypt(b(iv), b(ct) + b(tag), None).decode()
def sha(s): return hashlib.sha256(s.encode()).hexdigest()
STATE = f"{ROOT}/tests/redteam3/state.json"
def load(): return json.load(open(STATE))
def save(d): json.dump(d, open(STATE, "w"), ensure_ascii=False, indent=1)
async def login(b, email, pw):
    ctx = await b.new_context(viewport={"width": 1280, "height": 900}); p = await ctx.new_page()
    await p.goto(f"{BASE}/login"); await p.fill("#f-email", email); await p.fill("#f-password", pw)
    await p.click("button[type=submit]"); await p.wait_for_load_state("networkidle")
    return p
async def call(page, name, *args, path="/center/attendance", headers=None):
    """Invoke a server action from the logged-in page's cookie jar; returns (status, text)."""
    h = {"Next-Action": ACT[name], "Content-Type": "text/plain;charset=UTF-8", "Accept": "text/x-component"}
    if headers: h.update(headers)
    r = await page.request.post(f"{BASE}{path}", headers=h, data=json.dumps(list(args)))
    return r.status, await r.text()
def result(text):
    for line in text.splitlines():
        if line.startswith("1:"): return line[2:]
    return text[-400:]
