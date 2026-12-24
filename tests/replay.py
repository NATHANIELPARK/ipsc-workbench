"""ipsc-workbench가 만든 프로토콜을 Opentrons 시뮬레이터로 돌리고 실행 기록에서 시간을 잰다.
시간은 추정: 위치가 바뀌는 동작마다 이동 1.2 s + 거리/350 mm/s, 흡인·분주는 부피/유속(실행 기록의 유속) + 0.4 s,
팁 집기 3.5 s, 버리기 2.5 s, 제자리에 두기 3.0 s, blow out 0.5 s. mix 안의 흡인·분주도 센다.
"""
import sys, math, io, contextlib, json, re
import opentrons.simulate as sim
from build import well_of

def check(path):
    init = 500.0 if "24-well" in path else 1000.0 if "12-well" in path else 2000.0
    with contextlib.redirect_stderr(io.StringIO()):
        runlog, _ = sim.simulate(open(path), file_name=path.split("/")[-1])
    t, pos, vol, dry0, drymax, picked = 0.0, None, {}, {}, {}, set()
    dis, neu, last_src, paused = {}, {}, None, None
    for e in runlog:
        pl = e["payload"]; text = pl.get("text", "")
        if text.startswith("Picking up tip"): t += 3.5; picked.add(text.split(" on ")[0] + text.split(" on ")[-1]); continue
        if text.startswith("Returning tip"): t += 3.0; continue
        if text.startswith("Dropping tip"):
            if e["level"] == 0: t += 2.5
            continue
        if text.startswith("Blowing out"): t += 0.5; continue
        if text.startswith("Pausing"): paused = t; continue
        if not (text.startswith("Aspirating") or text.startswith("Dispensing")): continue
        loc = pl["location"]; w = well_of(loc); v = float(pl["volume"]); flow = float(re.search(r"at ([\d.]+) uL/sec", text).group(1))
        p = (round(loc.point.x, 2), round(loc.point.y, 2), round(loc.point.z, 2))
        if p != pos:
            t += 1.2 + (math.hypot(p[0] - pos[0], p[1] - pos[1]) / 350 if pos else 0.3); pos = p
        t += v / flow + 0.4
        asp = text.startswith("Asp")
        if "reservoir_15ml" in w.parent.load_name and asp: last_src = w.well_name
        if "wellplate" not in w.parent.load_name: continue
        k = w.well_name; vol.setdefault(k, init)
        if asp:
            vol[k] = max(0.0, vol[k] - v)
            if vol[k] < 50 and k not in dry0: dry0[k] = t
        else:
            vol[k] += v
            if last_src == "A7": dis.setdefault(k, t)
            if last_src == "A1" and k in dis: neu.setdefault(k, t)
            if k in dry0: drymax[k] = max(drymax.get(k, 0), t - dry0.pop(k))
    out = dict(file=path.split("/")[-1], min=round(t / 60, 1), tips=len(picked), empty=[round(min(drymax.values())), round(max(drymax.values()))] if drymax else None)
    if neu:
        ex = [neu[k] - dis[k] for k in neu]; out.update(expo=[round(min(ex)), round(max(ex))], before_pause=round(paused / 60, 1))
    return out

if __name__ == "__main__":
    res = [check(p) for p in sys.argv[1:]]
    for r in res: print(json.dumps(r, ensure_ascii=False))
