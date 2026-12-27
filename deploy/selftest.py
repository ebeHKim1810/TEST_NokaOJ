"""Sandbox checks through the real socket. Run on the VPS with: hkkd selftest"""
import os
import sys
import time
from concurrent.futures import ThreadPoolExecutor

from judge.remote import call_runner

SOCK = os.environ["JUDGE_RUNNER_LISTEN"]
H = "#include <bits/stdc++.h>\n#include <unistd.h>\n#include <sys/socket.h>\n#include <arpa/inet.h>\nusing namespace std;\n"
SUM = H + "int main(){long long a,b;cin>>a>>b;cout<<a+b;}"


def judge(src, lang="cpp17", tl=1000, ml=256):
    tc = {"testcase_id": 1, "name": "1", "input_data": "2 3\n", "expected_output": "5"}
    return call_runner(SOCK, "judge_submission", {
        "source_code": src, "language_id": lang, "testcases": [tc],
        "time_limit_ms": tl, "memory_limit_mb": ml})


def body(code):
    return H + "int main(){" + code + "}"


CASES = [
    ("C++17 accepted", SUM, "cpp17", "AC"),
    ("C++20 accepted", H + "#include <ranges>\nint main(){int a,b;cin>>a>>b;cout<<a+b;}", "cpp20", "AC"),
    ("Python accepted", "print(sum(map(int,input().split())))", "python3", "AC"),
    ("wrong answer", body("cout<<4;"), "cpp17", "WA"),
    ("compile error", "int main(){", "cpp17", "CE"),
    ("runtime error", body("abort();"), "cpp17", "RE"),
    ("infinite loop", body("for(volatile int i=0;;i++);"), "cpp17", "TLE"),
    ("sleep forever", body("sleep(100);"), "cpp17", "TLE"),
    ("too much memory", body("vector<char>v(900u<<20,1);cout<<v[5];"), "cpp17", "MLE"),
    ("endless output", body("for(;;)puts(\"xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx\");"), "cpp17", ("OLE", "TLE")),
    ("fork bomb", body("for(;;)fork();"), "cpp17", ("TLE", "RE")),
    # These print 5 (=> AC) only when the attack is blocked.
    ("not root", body("cout<<(getuid()>=20001&&setuid(0)!=0?5:0);"), "cpp17", "AC"),
    ("no network", body("int s=socket(AF_INET,SOCK_STREAM,0);sockaddr_in a{};a.sin_family=AF_INET;a.sin_port=htons(53);inet_pton(AF_INET,\"1.1.1.1\",&a.sin_addr);cout<<(connect(s,(sockaddr*)&a,sizeof a)?5:0);"), "cpp17", "AC"),
    ("cannot read runner process", body("bool leak=false;for(int p=1;p<400;p++){string b=\"/proc/\"+to_string(p);if(p==getpid()||p==getppid())continue;ifstream f(b+\"/environ\");string s;if(getline(f,s)&&s.size())leak=true;}ifstream g(\"/proc/\"+to_string(getppid())+\"/environ\");string s;if(getline(g,s)&&s.size())leak=true;cout<<(leak?0:5);"), "cpp17", "AC"),
    ("cannot list other jobs", body("error_code e;filesystem::directory_iterator d(\"/work\",e);cout<<(e?5:0);"), "cpp17", "AC"),
    ("cannot write outside", body("int bad=0;for(auto p:{\"/work/x\",\"/tmp/x\",\"/dev/shm/x\",\"/app/x\",\"/run/judge/x\"}){ofstream f(p);bad+=f.good();}cout<<(bad?0:5);"), "cpp17", "AC"),
    ("cannot submit jobs itself", body("cout<<(access(\"/run/judge/judge.sock\",W_OK)?5:0);"), "cpp17", "AC"),
    ("compile-time file theft", "#include \"/proc/1/environ\"\nint main(){}", "cpp17", "CE"),
]

failed = 0


def report(name, ok, info):
    global failed
    failed += not ok
    print(("PASS " if ok else "FAIL ") + f"{name}: {info}", flush=True)


for name, src, lang, want in CASES:
    r = judge(src, lang)
    ok = r.verdict in ((want,) if isinstance(want, str) else want)
    report(name, ok, f"{r.verdict} {r.execution_time_ms}ms {r.memory_kb}KB {'' if ok else r.compile_output[:300]}")

# A detached child must be gone before the next job on that slot runs.
judge(H + "int main(){if(!fork()){setsid();if(!fork())for(;;);_exit(0);}cout<<5;}")
time.sleep(0.5)
alive = [p for p in os.listdir("/proc") if p.isdigit() and os.path.exists(f"/proc/{p}")
         and os.stat(f"/proc/{p}").st_uid >= 20001]
report("detached processes are killed", not alive, f"{len(alive)} left")

start = time.monotonic()
with ThreadPoolExecutor(30) as pool:
    verdicts = [r.verdict for r in pool.map(lambda _: judge(SUM), range(30))]
report("30 simultaneous submissions", verdicts == ["AC"] * 30,
       f"{verdicts.count('AC')}/30 AC in {time.monotonic() - start:.1f}s")
sys.exit(1 if failed else 0)
