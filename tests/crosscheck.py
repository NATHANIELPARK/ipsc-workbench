"""robot.js의 예상값(estimate)이 실제로 생성한 프로토콜의 Opentrons 실행 기록과 맞는지 확인한다.
실행: python tests/crosscheck.py   (node, opentrons 필요. Flex는 opentrons 10, OT-2까지 보려면 opentrons 8)
replay.py 는 culture-automation 저장소의 build.py(well_of)를 쓴다: PYTHONPATH에 그 폴더를 넣는다.
"""
import json, subprocess, pathlib, sys, tempfile
ROOT = pathlib.Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "tests"))
from replay import check
JS = r'''
require(process.argv[1]); const R = globalThis.WBRobot, fs = require("fs"), out = [];
for (const [v, c] of [["6-well", 6], ["6-well", 3], ["6-well", 1], ["12-well", 12], ["24-well", 24]]) for (const kind of ["feed", "harvest", "seed"]) {
  const o = { batch: "demo", title: "t", vessel: v, count: c, nextVessel: v, nextCount: c, density: 20000 }, f = `${process.argv[2]}/x_${v}_${c}_${kind}.py`;
  fs.writeFileSync(f, R[kind]("Flex", o)); out.push({ f, kind, v, c, est: R.estimate(kind, o) });
}
console.log(JSON.stringify(out));
'''
tmp = tempfile.mkdtemp()
items = json.loads(subprocess.run(["node", "-e", JS, str(ROOT / "docs/robot.js"), tmp], capture_output=True, text=True, check=True).stdout)
bad = 0
for it in items:
    r, e = check(it["f"]), it["est"]
    rows = [("분", r["min"], e["minutes"], 0.06), ("팁", r["tips"], e["tips"], 0)]
    if r.get("empty"): rows.append(("빈 시간 최대 s", r["empty"][1], e["emptyMax"], 0.10))
    if r.get("expo"): rows += [("노출 최소 s", r["expo"][0], e["exposure"][0], 0.06), ("노출 최대 s", r["expo"][1], e["exposure"][1], 0.06)]
    msgs = []
    for name, a, b, tol in rows:
        ok = (a == b) if tol == 0 else abs(a - b) <= max(tol * a, 3)
        bad += not ok; msgs.append(f"{name} {a}/{b:.1f}{'' if ok else ' ✗'}")
    print(f"{it['v']:8s} {it['c']:2d} {it['kind']:8s} " + " · ".join(msgs))
print("불일치", bad); sys.exit(1 if bad else 0)
