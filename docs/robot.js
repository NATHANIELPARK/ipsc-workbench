// robot.js — 확정된 작업 지시 → 분주 로봇(Opentrons OT-2 / Flex) Python 프로토콜 (브라우저와 node 공용)
// 만든 프로토콜은 Opentrons App에 올리기 전에 시뮬레이터로 확인한다(opentrons_simulate). 무균 작업대 안에서 쓰는 것을 전제로 한다.
(function (root) {
  "use strict";
  const PLATES = { "6-well": "corning_6_wellplate_16.8ml_flat", "12-well": "corning_12_wellplate_6.9ml_flat", "24-well": "corning_24_wellplate_3.4ml_flat" };
  const WELLS = { "6-well": ["A1", "A2", "A3", "B1", "B2", "B3"], "12-well": "A1 A2 A3 A4 B1 B2 B3 B4 C1 C2 C3 C4".split(" "), "24-well": "ABCD".split("").flatMap((r) => [1, 2, 3, 4, 5, 6].map((c) => r + c)) };
  // 웰당 부피(µL): 배지는 rules.js VESSELS와 같고, DPBS·해리 시약은 배지의 절반(일반적인 값 — 실험실 SOP로 바꿀 것)
  const VOL = { "6-well": { medium: 2000, dpbs: 1000, dissoc: 1000 }, "12-well": { medium: 1000, dpbs: 500, dissoc: 500 }, "24-well": { medium: 500, dpbs: 250, dissoc: 250 } };
  const AREA = { "6-well": 9.6, "12-well": 3.8, "24-well": 1.9 };
  const ROBOT = {
    "OT-2": { api: "2.20", requirements: "", pipette: '"p1000_single_gen2", "right"', tips: "opentrons_96_filtertiprack_1000ul", slots: { tips: "1", plate: "2", newplate: "3", reagents: "4", waste: "5", tubes: "6" }, trash: "" },
    "Flex": { api: "2.20", requirements: 'requirements = {"robotType": "Flex", "apiLevel": "2.20"}\n', pipette: '"flex_1channel_1000", "left"', tips: "opentrons_flex_96_filtertiprack_1000ul", slots: { tips: "C1", plate: "D2", newplate: "D3", reagents: "C2", waste: "B2", tubes: "B3" }, trash: '    protocol.load_trash_bin("A3")\n' },
  };
  const supported = (vessel) => !!PLATES[vessel];
  const py = (s) => JSON.stringify(String(s));          // 파이썬 문자열 리터럴(JSON과 호환되는 범위)

  function header(robot, title, desc) {
    const R = ROBOT[robot];
    return `# ${title}
# iPSC 배양·QC 워크벤치에서 만든 프로토콜 (${(() => { const d = new Date(); return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10); })()}). ${desc}
# 무균 작업대(BSC) 안에서 쓰고, 처음 쓸 때는 물로 한 번 돌려 높이·속도를 확인하세요.
# 부피와 흡인 높이는 일반적인 값입니다. 실험실 SOP에 맞게 확인하세요.
from opentrons import protocol_api
from opentrons.types import Point

metadata = {"protocolName": ${py(title)}, "author": "ipsc-workbench", "description": ${py(desc)}${R.requirements ? "" : `, "apiLevel": "${R.api}"`}}
${R.requirements}`;
  }
  // 웰 가장자리에서 흡인·분주(세포층을 덜 건드리게)
  const helpers = `
def edge(well, z, side=1, frac=0.6):
    r = (well.diameter or 10) / 2 * frac
    return well.bottom(z).move(Point(x=side * r))

def remove_liquid(p, well, vol, waste, z=1.0):
    """세포층을 건드리지 않게 가장자리 바닥 가까이에서 천천히 빼서 폐액 통에 버린다."""
    left = vol
    while left > 0:
        v = min(left, 950)
        p.aspirate(v, edge(well, z))
        p.dispense(v, waste.top(-5))
        p.blow_out(waste.top(-5))
        left -= v

def add_liquid(p, src, well, vol, z_src=1.0):
    """벽을 타고 흐르도록 웰 가장자리 위쪽에 천천히 분주한다."""
    left = vol
    while left > 0:
        v = min(left, 950)
        p.aspirate(v, src.bottom(z_src))
        p.dispense(v, edge(well, 6, side=-1))
        left -= v
`;
  function setup(robot, extra) {
    const R = ROBOT[robot], S = R.slots;
    return `
def run(protocol: protocol_api.ProtocolContext):
${R.trash}    tips = protocol.load_labware("${R.tips}", "${S.tips}")
    p = protocol.load_instrument(${R.pipette}, tip_racks=[tips])
    p.flow_rate.aspirate = 100   # µL/s — 세포층 보호를 위해 기본보다 느리게
    p.flow_rate.dispense = 150
    reagents = protocol.load_labware("nest_12_reservoir_15ml", "${S.reagents}", label="시약 (A1~A3 배지, A5 DPBS, A7 해리 시약)")
    waste = protocol.load_labware("nest_1_reservoir_195ml", "${S.waste}", label="폐액").wells()[0]
${extra}`;
  }
  const mediumWells = (needUl) => { const n = Math.min(3, Math.max(1, Math.ceil((needUl + 2000) / 13000))); return ["A1", "A2", "A3"].slice(0, n); };

  // 1) 배지 교체
  function feed(robot, o) {
    const v = VOL[o.vessel], wells = WELLS[o.vessel].slice(0, o.count), need = v.medium * wells.length, mw = mediumWells(need);
    const title = `배지 교체 — ${o.batch} ${o.vessel} ${wells.length}개`;
    return header(robot, title, `${o.title}. 웰당 헌 배지 제거 후 새 배지 ${v.medium} µL.`) + helpers + setup(robot, `    plate = protocol.load_labware("${PLATES[o.vessel]}", "${ROBOT[robot].slots.plate}", label="배양 plate")
    medium = [reagents[w] for w in ${JSON.stringify(mw)}]   # 데운 배지를 저장조당 최대 13 mL씩 (필요 ${(need / 1000).toFixed(1)} mL + 여유)
    wells = ${JSON.stringify(wells)}
    # 웰 하나씩: 헌 배지를 빼고 바로 새 배지를 넣는다. 전부 뺀 뒤에 넣으면 먼저 뺀 웰이 몇 분씩 말라 있게 된다.
    media_tip = tips.wells()[0]                       # 새 배지 전용 팁: 쓰고 제자리에 두었다가 다시 집는다(웰 속 액체에 닿지 않음)
    per = ${Math.ceil(wells.length / mw.length)}
    for i, w in enumerate(wells):
        p.pick_up_tip(tips.wells()[i + 1])       # 폐액 팁은 웰마다 새로
        remove_liquid(p, plate[w], ${v.medium + 200}, waste)
        p.drop_tip()
        p.pick_up_tip(media_tip)
        add_liquid(p, medium[min(i // per, len(medium) - 1)], plate[w], ${v.medium})
        p.return_tip()
    p.pick_up_tip(media_tip)
    p.drop_tip()
    protocol.comment("끝: plate를 인큐베이터로")
`);
  }

  // 2) 계대 1부: 수확 (배지 제거 → DPBS 세척 → 해리 시약 → [인큐베이터] → 배지로 중화·수거)
  function harvest(robot, o) {
    const v = VOL[o.vessel], wells = WELLS[o.vessel].slice(0, o.count), stop = v.medium;
    const title = `계대 1부 수확 — ${o.batch} ${o.vessel} ${wells.length}개`;
    return header(robot, title, `${o.title}. 배지 제거 → DPBS ${v.dpbs} µL 세척 → 해리 시약 ${v.dissoc} µL → 인큐베이터 → 배지 ${stop} µL로 중화·수거 → 50 mL 튜브.`) + helpers + setup(robot, `    plate = protocol.load_labware("${PLATES[o.vessel]}", "${ROBOT[robot].slots.plate}", label="계대할 plate")
    tubes = protocol.load_labware("opentrons_10_tuberack_falcon_4x50ml_6x15ml_conical", "${ROBOT[robot].slots.tubes}", label="수거 튜브 (A3: 50 mL)")
    collect = tubes["A3"]
    medium, dpbs, dissoc = reagents["A1"], reagents["A5"], reagents["A7"]
    wells = ${JSON.stringify(wells)}
    # 1) 웰 하나씩: 헌 배지를 빼고 바로 DPBS를 넣는다(웰이 마르지 않게). 폐액 팁은 웰마다 하나, 2)에서 같은 웰에 다시 쓴다.
    dpbs_tip, dissoc_tip = tips.wells()[0], tips.wells()[1]   # 시약 전용 팁(A1, B1): 웰 속 액체에 닿지 않는 높이에서만 분주. 폐액 팁은 그다음 자리부터
    for i, w in enumerate(wells):
        p.pick_up_tip(tips.wells()[i + 2])
        remove_liquid(p, plate[w], ${v.medium + 200}, waste)
        p.return_tip()
        p.pick_up_tip(dpbs_tip)
        add_liquid(p, dpbs, plate[w], ${v.dpbs})
        p.return_tip()
    # 2) 웰 하나씩: DPBS를 빼고 바로 해리 시약을 넣는다. 웰마다 해리 시약이 들어가는 시각이 조금씩 다르다(아래 안내 참고).
    for i, w in enumerate(wells):
        p.pick_up_tip(tips.wells()[i + 2])
        remove_liquid(p, plate[w], ${v.dpbs + 100}, waste)
        p.drop_tip()
        p.pick_up_tip(dissoc_tip)
        add_liquid(p, dissoc, plate[w], ${v.dissoc})
        p.return_tip()
    for t in (dpbs_tip, dissoc_tip):
        p.pick_up_tip(t)
        p.drop_tip()
    protocol.pause("plate를 37°C 인큐베이터에 넣고 실험실 SOP 시간만큼 둔 뒤, 다시 같은 자리에 놓고 재개를 누르세요. 재개하면 먼저 모든 웰에 배지를 넣어 해리 시약을 묽힙니다. 해리 시약은 웰 순서대로 들어갔으므로, 워크벤치에 표시된 예상 노출 시간만큼 SOP 시간을 줄여 잡으세요.")
    # 3) 먼저 모든 웰에 배지를 넣어 해리 시약을 묽힌다. 웰마다 떼어 내고 수거하는 데 몇 분씩 걸리므로,
    #    배지를 수거할 때 넣으면 뒤쪽 웰은 해리 시약에 훨씬 오래 남는다.
    p.pick_up_tip()
    for w in wells:
        add_liquid(p, medium, plate[w], ${stop})
    p.drop_tip()
    # 4) 웰 하나씩 떼어 내고 수거
    for w in wells:
        p.pick_up_tip()
        p.mix(5, 800, plate[w].bottom(1.5), rate=0.5)       # 바닥을 훑어 떼어 내기 — 너무 세게 하지 않음
        left = ${stop + v.dissoc}
        while left > 0:
            vv = min(left, 950)
            p.aspirate(vv, plate[w].bottom(1.0))
            p.dispense(vv, collect.top(-20))
            left -= vv
        p.drop_tip()
    protocol.comment("수거 끝: 튜브를 원심분리·재부유 후 세포 수를 세고, 그 농도로 '계대 2부 파종' 프로토콜을 실행하세요.")
`);
  }

  // 3) 계대 2부: 파종 (세포 농도는 실행할 때 입력 — runtime parameter)
  function seed(robot, o) {
    const v = VOL[o.nextVessel], wells = WELLS[o.nextVessel].slice(0, o.nextCount), cellsPerWell = Math.round(o.density * AREA[o.nextVessel]);
    const title = `계대 2부 파종 — ${o.batch} ${o.nextVessel} ${wells.length}개`;
    return header(robot, title, `${o.title}. 웰당 ${cellsPerWell.toLocaleString("en-US")} cells (${o.density.toLocaleString("en-US")} cells/cm² × ${AREA[o.nextVessel]} cm²), 최종 ${v.medium} µL.`) + `
def add_parameters(parameters):
    parameters.add_float(variable_name="cell_conc", display_name="세포 농도 (×10⁶ cells/mL)", description="재부유한 세포 현탁액 농도(계수한 값)", default=1.0, minimum=0.05, maximum=20.0, unit="x10^6/mL")
` + helpers + setup(robot, `    plate = protocol.load_labware("${PLATES[o.nextVessel]}", "${ROBOT[robot].slots.newplate}", label="새 plate")
    tubes = protocol.load_labware("opentrons_10_tuberack_falcon_4x50ml_6x15ml_conical", "${ROBOT[robot].slots.tubes}", label="세포 현탁액 (A1: 15 mL)")
    cells = tubes["A1"]
    medium = reagents["A1"]   # ${o.method === "single" ? "실험실 프로토콜의 ROCK inhibitor를 넣은 배지" : "배지"}
    wells = ${JSON.stringify(wells)}
    conc = protocol.params.cell_conc * 1e6
    cell_ul = round(${cellsPerWell} / conc * 1000, 1)        # 웰당 현탁액 부피(µL)
    med_ul = ${v.medium} - cell_ul
    protocol.comment(f"웰당 세포 {${cellsPerWell}:,} 개 = 현탁액 {cell_ul} µL + 배지 {med_ul} µL")
    if cell_ul < 20:
        raise ValueError(f"현탁액 부피가 {cell_ul} µL로 너무 적어 부정확합니다. 현탁액을 희석해 농도를 낮추세요.")
    if med_ul < 0:
        raise ValueError(f"현탁액 부피({cell_ul} µL)가 최종 부피 ${v.medium} µL보다 큽니다. 더 진하게 재부유하세요.")
    p.pick_up_tip()
    for w in wells:
        add_liquid(p, medium, plate[w], med_ul)
    p.drop_tip()
    for w in wells:
        p.pick_up_tip()
        p.mix(5, 500, cells.bottom(5), rate=0.5)               # 웰마다 현탁액을 다시 섞어 고르게
        p.aspirate(cell_ul, cells.bottom(5))
        p.dispense(cell_ul, plate[w].bottom(3))
        p.drop_tip()
    protocol.comment("끝: plate를 앞뒤·좌우로 부드럽게 흔들어 고르게 한 뒤 인큐베이터로")
`);
  }

  // 준비물(덱 배치와 필요한 부피 — 여유 2 mL 포함)
  function prep(robot, kind, o) {
    const S = ROBOT[robot].slots, ml = (ul) => (ul / 1000 + 2).toFixed(1) + " mL", T = (n) => `${ROBOT[robot].tips} (필요 팁 약 ${n}개)`;
    if (kind === "feed") { const v = VOL[o.vessel], n = o.count; return [`${S.plate}: 배양 plate (${o.vessel} ${n}개 웰)`, `${S.reagents}: 12칸 저장조 — 데운 배지 ${ml(v.medium * n)}를 A1부터 칸당 최대 13 mL`, `${S.waste}: 폐액 저장조(195 mL)`, `${S.tips}: ${T(n + 1)}`]; }
    if (kind === "harvest") { const v = VOL[o.vessel], n = o.count; return [`${S.plate}: 계대할 plate (${o.vessel} ${n}개 웰)`, `${S.reagents}: 12칸 저장조 — A1 배지 ${ml(v.medium * n)}, A5 DPBS ${ml(v.dpbs * n)}, A7 해리 시약 ${ml(v.dissoc * n)}`, `${S.tubes}: 튜브 랙 — A3에 빈 50 mL 튜브 (수거 약 ${((v.medium + v.dissoc) * n / 1000).toFixed(1)} mL)`, `${S.waste}: 폐액 저장조(195 mL)`, `${S.tips}: ${T(2 * n + 3)}`, `주의: 한 채널로 웰을 차례로 처리하므로 해리 시약 노출이 인큐베이터 시간보다 길어집니다. 아래 예상 시간만큼 SOP의 인큐베이터 시간을 줄여 잡으세요.`]; }
    const v = VOL[o.nextVessel], n = o.nextCount;
    return [`${S.newplate}: 새 plate (${o.nextVessel} ${n}개 웰${o.method === "single" ? ", 코팅된 것" : ""})`, `${S.reagents}: 12칸 저장조 — A1 ${o.method === "single" ? "ROCK inhibitor 넣은 " : ""}배지 ${ml(v.medium * n)}`, `${S.tubes}: 튜브 랙 — A1 15 mL 튜브에 재부유한 세포 현탁액(실행할 때 농도 입력)`, `${S.waste}: 폐액 저장조`, `${S.tips}: ${T(n + 1)}`];
  }
  // 실행 전 예상: 위 프로토콜과 같은 순서의 동작을 시간 모델에 넣어 소요 시간, 웰이 비어 있는 시간, 해리 시약 노출을 어림한다.
  // 시간 모델(추정, 기기 실측 아님): 위치를 옮길 때마다 1.5초, 흡인·분주 = 부피 ÷ 유속 + 0.4초, 팁 집기 3.5초, 버리기 2.5초, 제자리에 두기 3초, blow out 0.5초.
  // 프로토콜 템플릿을 고치면 여기도 같이 고친다. tests/crosscheck.py 가 Opentrons 실행 기록과 맞는지 확인한다.
  function estimate(kind, o) {
    const ASP = 100, DISP = 150, CAP = 950;
    const vessel = kind === "seed" ? o.nextVessel : o.vessel, v = VOL[vessel], n = (kind === "seed" ? o.nextCount : o.count), wells = WELLS[vessel].slice(0, n);
    let t = 0, pos = null, tips = 0, paused = null;
    const vol = {}, dry0 = {}, dry = {}, dis = {}, neu = {};
    const go = (k) => { if (k !== pos) { t += 1.5; pos = k; } };
    const pick = (fresh = true) => { t += 3.5; if (fresh) tips++; }, drop = () => { t += 2.5; }, ret = () => { t += 3.0; };
    const asp = (k, x, f = ASP) => { go(k); t += x / f + 0.4; if (k in vol) { vol[k] = Math.max(0, vol[k] - x); if (vol[k] < 50 && !(k in dry0)) dry0[k] = t; } };
    const disp = (k, x, f = DISP, tag) => { go(k); t += x / f + 0.4; if (k in vol) { vol[k] += x; if (tag === "dissoc" && !(k in dis)) dis[k] = t; if (tag === "medium" && k in dis && !(k in neu)) neu[k] = t; if (k in dry0) { dry[k] = Math.max(dry[k] || 0, t - dry0[k]); delete dry0[k]; } } };
    const remove = (w, x) => { for (let left = x; left > 0; ) { const c = Math.min(left, CAP); asp(w, c); disp("waste", c); t += 0.5; left -= c; } };
    const add = (src, w, x, tag) => { for (let left = x; left > 0; ) { const c = Math.min(left, CAP); asp(src, c); disp(w, c, DISP, tag); left -= c; } };
    if (kind === "feed") {
      wells.forEach((w) => (vol[w] = v.medium));
      wells.forEach((w, i) => { pick(); remove(w, v.medium + 200); drop(); pick(i === 0); add("medium", w, v.medium); ret(); });
      pick(false); drop();
    } else if (kind === "harvest") {
      wells.forEach((w) => (vol[w] = v.medium));
      wells.forEach((w, i) => { pick(); remove(w, v.medium + 200); ret(); pick(i === 0); add("dpbs", w, v.dpbs); ret(); });
      wells.forEach((w, i) => { pick(false); remove(w, v.dpbs + 100); drop(); pick(i === 0); add("dissoc", w, v.dissoc, "dissoc"); ret(); });
      pick(false); drop(); pick(false); drop();
      paused = t;
      pick(); wells.forEach((w) => add("medium", w, v.medium, "medium")); drop();
      wells.forEach((w) => { pick(); for (let i = 0; i < 5; i++) { asp(w + "@mix", 800, 50); disp(w + "@mix", 800, 75); } for (let left = v.medium + v.dissoc; left > 0; ) { const c = Math.min(left, CAP); asp(w + "@collect", c); disp("tube", c); left -= c; } drop(); });
    } else {
      const cellUl = Math.round(o.density * AREA[vessel]) / 1e6 * 1000, medUl = v.medium - cellUl;
      pick(); wells.forEach((w) => add("medium", w, medUl)); drop();
      wells.forEach((w) => { pick(); for (let i = 0; i < 5; i++) { asp("cells", 500, 50); disp("cells", 500, 75); } asp("cells", cellUl); disp(w, cellUl); drop(); });
    }
    const d = Object.values(dry), ex = Object.keys(neu).map((k) => neu[k] - dis[k]);
    return { minutes: t / 60, tips, emptyMax: d.length ? Math.max(...d) : null, exposure: ex.length ? [Math.min(...ex), Math.max(...ex)] : null, beforePause: paused === null ? null : paused / 60 };
  }
  // 화면에 보여 줄 한 줄
  function estimateText(kind, o) {
    const e = estimate(kind, o), m = (s) => (s / 60).toFixed(1);
    const parts = [`예상 소요 약 ${Math.round(e.minutes)}분${e.beforePause !== null ? ` (일시정지 전 ${Math.round(e.beforePause)}분, 인큐베이터 시간 제외)` : ""}`];
    if (e.emptyMax !== null) parts.push(`웰이 비어 있는 시간 최대 약 ${Math.round(e.emptyMax)}초`);
    if (e.exposure) parts.push(`해리 시약 노출은 인큐베이터 시간에 더해 ${m(e.exposure[0]) === m(e.exposure[1]) ? `약 ${m(e.exposure[0])}분` : `웰마다 약 ${m(e.exposure[0])}~${m(e.exposure[1])}분`}`);
    return parts.join(" · ") + " — 추정값(기기 실측 아님)";
  }
  // 작업 지시 → 만들 수 있는 프로토콜 목록
  function forOrder(batch, order, robot) {
    const vessel = batch.vessel || "6-well", next = batch.nextVessel || vessel;
    const base = { batch: batch.name, title: order.title, vessel, count: Math.max(1, +batch.vesselCount || 1), nextVessel: next, nextCount: Math.max(1, +batch.nextCount || +batch.vesselCount || 1), method: batch.method };
    const out = [], miss = [];
    if (order.kind === "배지 교체") { if (supported(vessel)) out.push({ name: "배지 교체", py: feed(robot, base), prep: prep(robot, "feed", base), est: estimateText("feed", base) }); else miss.push(vessel); }
    if (order.kind === "계대") {
      const dens = order.density || +batch.seeded;
      if (supported(vessel)) out.push({ name: "계대 1부 수확", py: harvest(robot, base), prep: prep(robot, "harvest", base), est: estimateText("harvest", base) }); else miss.push(vessel);
      if (supported(next) && dens) { const o2 = Object.assign({}, base, { density: dens }); out.push({ name: "계대 2부 파종", py: seed(robot, o2), prep: prep(robot, "seed", o2), est: estimateText("seed", o2) }); } else if (!supported(next)) miss.push(next);
    }
    return { protocols: out, unsupported: [...new Set(miss)] };
  }
  root.WBRobot = { forOrder, feed, harvest, seed, estimate, estimateText, PLATES, VOL, ROBOTS: Object.keys(ROBOT), supported };
})(typeof window !== "undefined" ? window : globalThis);
