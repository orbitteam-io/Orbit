"""End-to-end USB frame test using an in-memory 1 s tone. The ESP32 is not required."""
from pathlib import Path
import subprocess
import sys
import json
from websockets.sync.client import connect
from connect import encode, decode, check_url

assert decode(encode(b"\x01\x02")) == b"\x01\x02"
assert decode(encode('{"text":"olá"}')) == '{"text":"olá"}'
for bad in ["ws://example.com/api/charm/v1/socket","wss://user:pass@example.com/api/charm/v1/socket"]:
    try:
        check_url(bad)
    except ValueError:
        pass
    else:
        sys.exit("Unsafe address accepted")

raw = subprocess.check_output([
    "ffmpeg","-v","error","-f","lavfi","-i","sine=frequency=440:sample_rate=16000:duration=1",
    "-ac","1","-c:a","libopus","-b:a","20k","-application","voip","-frame_duration","20","-f","ogg","pipe:1"
])
pos=0
packets=[]
while pos < len(raw):
    assert raw[pos:pos+4]==b"OggS"
    seg=raw[pos+26]
    lace=raw[pos+27:pos+27+seg]
    pos+=27+seg
    piece=b""
    for length in lace:
        piece+=raw[pos:pos+length]
        pos+=length
        if length<255:
            packets.append(piece)
            piece=b""
packets=packets[2:52]
assert len(packets)==50
proc=subprocess.Popen(["bun","--no-env-file","tools/charm/bench.ts"],cwd=Path(__file__).resolve().parents[2],stdin=subprocess.PIPE,stdout=subprocess.PIPE,text=True,encoding="utf-8")
try:
    for line in proc.stdout:
        if "Enter the six" in line:
            break
    assert proc.poll() is None
    with connect("ws://127.0.0.1:37383/api/charm/v1/socket",proxy=None) as s:
        code=json.loads(s.recv(4))["code"]
        print(code,file=proc.stdin,flush=True)
        agent=None
        crew=set()
        while True:
            item=json.loads(s.recv(6))
            if item["type"]=="ready":
                break
            agent=item["id"]
            crew.add(item["orbi"])
        assert crew.issuperset({"kepler", "argo", "vega", "lyra", "orion", "nova", "cosmo"}),crew
        s.send(json.dumps({"type":"begin","codec":"opus","agent":agent}))
        for p in packets:
            s.send(decode(encode(p)))
        s.send('{"type":"finish"}')
        assert json.loads(s.recv(10))["type"]=="stored"
        msg=json.loads(s.recv(15))
        assert msg["type"]=="reply",msg
        n=0
        while True:
            part=s.recv(10)
            if isinstance(part,str):
                assert json.loads(part)=={"type":"done","sound":True}
                break
            n+=len(part)
        assert 47000<n<=48000,n
        print("Passed. 50 Opus packets, real DM path, PCM bytes",n)
finally:
    if proc.poll() is None:
        print("exit",file=proc.stdin,flush=True)
    print(proc.communicate(timeout=10)[0])
