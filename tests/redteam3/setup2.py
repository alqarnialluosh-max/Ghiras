import sys, secrets
sys.path.insert(0, "/home/claude/ghiras/tests/redteam3")
from common import *
st = load(); CA = st["CA"]; admin = st["admin"]; R = st["R"]
sql(f"UPDATE centers SET archived_at=NULL, morning_start='00:00', morning_end='23:40', evening_start='23:41', evening_end='23:58', absence_cutoff='00:01', evening_cutoff='23:50', workdays='{{0,1,2,3,4,5,6}}' WHERE id='{CA}'")
sql(f"UPDATE center_holidays SET cancelled_at=now(), cancelled_by='{admin}' WHERE center_id='{CA}' AND cancelled_at IS NULL")
for i in range(8, 20):
    k = f"k{i}"
    st[k] = sql(f"INSERT INTO center_children (center_id,class_id,full_name,birth_date,gender,created_by) VALUES ('{CA}','{st['Y']}','طفل {k} {R}','2021-01-01','m','{admin}') RETURNING id").splitlines()[0]
    st[k+"g"] = sql(f"INSERT INTO center_child_contacts (child_id,full_name,relation,phone_enc,phone_hash,email,is_guardian,is_primary,added_by) VALUES ('{st[k]}','ولي {k} {R}','الأم','{enc('0550001111')}','{secrets.token_hex(8)}','rt3{k}{R}@test.sa',true,true,'{admin}') RETURNING id").splitlines()[0]
    tok = secrets.token_urlsafe(16)
    sql(f"INSERT INTO center_bracelets (child_id,token_hash,token_enc,issued_by) VALUES ('{st[k]}','{sha(tok)}','{enc(tok)}','{admin}')"); st[k+"tok"] = tok
save(st); print("ok", sql("SELECT now() AT TIME ZONE 'Asia/Riyadh'"))
