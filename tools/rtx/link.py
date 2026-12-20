"""Optional local solver for the KinoCam page. No server or network access."""
import base64, json, time, traceback, uuid
from pathlib import Path
import numpy as np
from engine import simulate, device

ROOT = Path(__file__).resolve().parent

def code(a):
    return base64.b64encode(np.asarray(a,dtype='<f4').tobytes()).decode('ascii')
def serialize(args):
    d,o,m,x,h,w,info=simulate(args)
    for k in ['paths','im','across','along']:o[k]=np.round(o[k].astype(float),7).tolist()
    obj=dict(d=d,op=o,info=info,boxes=m.items.round(4).tolist(),temp=code(x),
             hist=h.round(6).tolist(),led=w.round(5).tolist(),glass=m.glass.tolist(),board=m.board.tolist(),rod=m.rod,
             effi=m.effi.tolist() if m.effi is not None else None,lands=getattr(m,'lands',[]),effGrid=getattr(m,'eData',None))
    return json.dumps(obj,allow_nan=False,separators=(',',':')).encode()

def main():
    link = ROOT / "GPU-link"
    link.mkdir(exist_ok=True)
    (link / "KinoCam-R2.txt").write_text("KinoCam GPU link. Only input.json and output.json are exchanged here.")
    incoming = link / "input.json"
    last = incoming.stat().st_mtime_ns if incoming.exists() else 0
    print("Device", device(), flush=True)
    print("In KinoCam choose Connect local RTX, then select only", link, flush=True)
    while True:
        time.sleep(.15)
        try:
            stat = incoming.stat()
            if last == stat.st_mtime_ns or stat.st_size > 5000:
                continue
            req = json.loads(incoming.read_text(encoding="utf-8"))
            token = str(uuid.UUID(req["token"]))
            if not isinstance(req["params"], dict):
                continue
            last = stat.st_mtime_ns
        except (OSError, KeyError, TypeError, ValueError, AttributeError):
            continue
        try:
            print("Computing", token[:8], flush=True)
            output = serialize(req["params"])
        except Exception:
            traceback.print_exc()
            output = json.dumps(dict(error="RTX solve failed. Check inputs and local console.")).encode()
        tmp = link / "output.tmp"
        tmp.write_bytes(b'{"token":"' + token.encode() + b'","result":' + output + b'}')
        for attempt in range(40):
            try:
                tmp.replace(link / "output.json")
                break
            except PermissionError:
                time.sleep(.05)
        else:
            print("Close the output file and retry.", flush=True)

if __name__ == "__main__":
    main()
