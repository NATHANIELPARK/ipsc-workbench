// rules.js — 배치 하나의 기록으로 "지금 상태"와 "다음 할 일"을 정하는 규칙 (브라우저와 node 공용)
// 출처: culture-assist(계대 시점·파종 밀도, advisor.py), colony-qc(콜로니 크기·성장 기준선), 10X 세포 상태, qpcr-assist(3배엽 판정)
(function (root) {
  "use strict";
  const CFG = { target_low: 0.60, target_high: 0.80, cycle_single: 7, cycle_clump: 5, min_images: 2, spread_warn: 0.20,
    step_min: 0.5, step_max: 3.0, density_min: 1.0e4, density_max: 4.0e4, plan_target: 0.75 };
  // colony-qc 성장 기준선: ln(지름 µm) = a + b·일차 (good 콜로니 27개, 1×10⁴ cells/cm²)
  const GROWTH = { a: 4.2378751348795864, b: 0.29410387826161893, s: 0.24566699314860158 };
  const MIN_D = { clump: 500, single: 300 }, FRAG_UM = 80;
  const LIN_KO = { ectoderm: "외배엽", mesoderm: "중배엽", endoderm: "내배엽" };
  const fmt = (x) => Math.round(x).toLocaleString("en-US");
  const pct = (x) => Math.round(x * 100) + "%";
  const mean = (a) => a.reduce((s, x) => s + x, 0) / a.length;
  const median = (a) => { const b = [...a].sort((x, y) => x - y), n = b.length; return n ? (n % 2 ? b[(n - 1) / 2] : (b[n / 2 - 1] + b[n / 2]) / 2) : NaN; };

  // 면적 비율 → 다음 파종 밀도 (culture-assist와 같은 식: C = 1 − exp(−N·k), 일차 고정)
  function densityFor(m, seeded, target) { const k = -Math.log(1 - Math.min(Math.max(m, 0.005), 0.97)) / seeded; return -Math.log(1 - target) / k; }

  // 계대 판단 (advisor.py 이식). confs: 같은 날 4X 면적 비율들
  function passage(confs, seeded, method, day, c = CFG) {
    const cyc = c["cycle_" + method], out = { n: confs.length, notes: [], action: null, level: "info" };
    if (confs.length < c.min_images) { out.action = "판단 보류"; out.notes.push(`같은 날 4X 사진이 ${confs.length}장입니다. ${c.min_images}장 이상 넣으세요.`); if (!confs.length) return out; }
    const m = mean(confs), sp = confs.length > 1 ? Math.max(...confs) - Math.min(...confs) : null;
    let se = null; if (confs.length > 1) se = Math.sqrt(confs.reduce((a, b) => a + (b - m) ** 2, 0) / (confs.length - 1)) / Math.sqrt(confs.length);
    Object.assign(out, { mean: m, spread: sp });
    if (sp !== null && sp > c.spread_warn) out.notes.push(`사진 간 차이가 ${Math.round(sp * 100)}%p로 큽니다. 같은 plate의 다른 위치를 더 찍어 주세요.`);
    if (day !== null && day < cyc) {
      out.action = out.action || `배지 교체 — 계대일(D${cyc})까지 ${cyc - day}일`;
      if (m >= c.target_high) { out.action = "조기 계대 검토"; out.level = "warn"; out.notes.push(`D${day}인데 면적 비율이 ${pct(m)}로 이미 높습니다. 과밀 전에 계대하거나 다음에는 파종 밀도를 낮추세요.`); }
      return out;
    }
    const lo = c.target_low, hi = c.target_high;
    out.status = lo <= m && m <= hi ? "ok" : m < lo ? "low" : "high";
    out.action = out.action || "계대";
    out.level = out.status === "ok" ? "ok" : "warn";
    if (!seeded) { out.notes.push("파종 밀도를 넣으면 다음 파종 밀도를 제안합니다."); return out; }
    const mid = densityFor(m, seeded, Math.min(Math.max(c.plan_target, lo), hi));
    const f = mid / seeded, capped = Math.min(Math.max(f, c.step_min), c.step_max);
    out.next = seeded * capped;
    if (out.status === "ok") { out.notes.push("허용 범위 안입니다. 같은 밀도로 다시 심으세요."); out.next = seeded; }
    else {
      out.notes.push(`면적 비율 ${pct(m)} — 허용 범위(${pct(lo)}~${pct(hi)}) ${out.status === "low" ? "미달" : "초과"}. 모델 계산 ${fmt(mid)} cells/cm² (현재의 ${f.toFixed(1)}배).`);
      if (capped !== f) out.notes.push(`한 번에 ${c.step_max}배 넘게 바꾸지 않도록 ${fmt(seeded * capped)} cells/cm²로 제한했습니다.`);
      if (out.status === "low") out.notes.push("배양을 하루 더 늘리기보다 다음에는 파종 밀도를 높이고 배양 일수를 줄이는 쪽을 권합니다.");
    }
    if (!(c.density_min <= out.next && out.next <= c.density_max)) out.notes.push(`제안 밀도 ${fmt(out.next)}는 일반 범위(${fmt(c.density_min)}–${fmt(c.density_max)} cells/cm²) 밖입니다. 계대 주기도 함께 검토하세요.`);
    return out;
  }

  // 콜로니 크기 (colony-qc 규칙). cols: [{d_um, border}] 4X 사진들의 콜로니
  function colonySize(cols, day, method) {
    const out = { notes: [], level: "info" };
    if (day === null || day === undefined) { out.notes.push("배양 일수를 알 수 없어 콜로니 크기를 판정하지 않았습니다."); return out; }
    if (day <= 3) { out.verdict = "판정 보류"; out.notes.push("D3 이하(ROCK inhibitor 72시간 이내)는 콜로니 크기로 판정하지 않습니다."); return out; }
    const use = cols.filter((c) => !c.border && c.d_um >= FRAG_UM), ds = use.map((c) => c.d_um);
    out.n = ds.length; out.frag = cols.filter((c) => c.d_um < FRAG_UM).length;
    if (!ds.length) { out.verdict = "콜로니 없음"; out.level = "warn"; return out; }
    out.median = median(ds);
    const exp = Math.exp(GROWTH.a + GROWTH.b * day), lowLim = Math.exp(GROWTH.a + GROWTH.b * day - GROWTH.s);
    out.expected = exp;
    if (day >= 6) out.notes.push("D6 이후에는 콜로니가 서로 붙어 하나로 잡히기 쉬워 콜로니별 크기는 참고만 하세요(면적 비율로 판단).");
    if (day === 4) {
      const slow = ds.filter((d) => d < lowLim).length;
      out.verdict = out.median < lowLim ? "성장 지연" : "정상"; out.level = out.median < lowLim ? "warn" : "ok";
      out.notes.push(`D4 기대 지름 ${fmt(exp)} µm(−1σ ${fmt(lowLim)} µm) · 중앙값 ${fmt(out.median)} µm · 기준 미달 ${slow}/${ds.length}개`);
      return out;
    }
    const lim = MIN_D[method] || MIN_D.clump, small = ds.filter((d) => d < lim).length;
    out.verdict = small / ds.length > 0.5 ? "크기 미달" : "정상"; out.level = out.verdict === "정상" ? "ok" : "warn";
    out.notes.push(`D${day} 최소 지름 ${lim} µm(${method === "single" ? "single cell" : "clump"} 기준) · 중앙값 ${fmt(out.median)} µm · 미달 ${small}/${ds.length}개 · 성장 기준선 기대 ${fmt(exp)} µm`);
    return out;
  }

  // 10X 세포 상태 요약 (culture-assist 규칙)
  function cellState(images, day) {
    const out = { notes: [], level: "info", counts: { good: 0, bad: 0, over: 0, trans: 0, n: 0 } };
    if (!images.length) return null;
    if (day !== null && day !== undefined && day <= 3) { out.verdict = "판정 보류"; out.notes.push("D3 이하 10X 사진은 판정하지 않습니다 (ROCK inhibitor 72시간 이내)."); return out; }
    const c = out.counts;
    images.forEach((im) => { const r = im.regions || {}; ["good", "bad", "over", "trans", "n"].forEach((k) => (c[k] += r[k] || 0)); });
    const act = c.bad + c.over;
    if (!c.n) { out.verdict = "콜로니 없음"; return out; }
    if (!act) { out.verdict = "양호"; out.level = "ok"; return out; }
    if (act <= Math.max(1, Math.round(c.n * 0.1))) { out.verdict = "대체로 양호"; out.level = "ok"; out.notes.push(`조치 필요로 보이는 부분 ${act}곳(전체 ${c.n}곳 중) — 해당 칸을 직접 확인하세요.`); return out; }
    out.level = "warn";
    if (c.trans) out.notes.push(`과밀에서 분화로 넘어가는 중으로 보이는 부분 ${c.trans}곳 — 즉시 계대·picking을 권합니다.`);
    if (c.over) out.notes.push(`과밀로 보이는 부분 ${c.over}곳 — 계대가 필요합니다.`);
    if (c.bad) out.notes.push(`세포 상태 확인이 필요한 부분 ${c.bad}곳 — interaction 미흡이나 분화가 의심됩니다. 분화한 콜로니는 picking으로 제거하세요.`);
    out.verdict = c.over + c.trans >= c.bad ? "과밀" : "상태 확인 필요";
    return out;
  }

  // 배치 전체 → 날짜별 요약 + 지금 할 일
  function summarize(batch) {
    const days = [...new Set(batch.images.map((i) => i.day).filter((d) => d !== null && d !== undefined))].sort((a, b) => a - b);
    const timeline = days.map((d) => {
      const lo = batch.images.filter((i) => i.day === d && i.mag === 4 && Number.isFinite(i.conf)), hi = batch.images.filter((i) => i.day === d && i.mag === 10);
      return { day: d, n4: lo.length, n10: hi.length, conf: lo.length ? mean(lo.map((i) => i.conf)) : null,
        passage: lo.length ? passage(lo.map((i) => i.conf), batch.seeded, batch.method, d) : null,
        size: lo.length ? colonySize(lo.flatMap((i) => i.colonies || []), d, batch.method) : null,
        state: hi.length ? cellState(hi, d) : null };
    });
    const last = timeline[timeline.length - 1] || null, todo = [];
    if (!batch.images.length) todo.push({ level: "info", text: "배양 사진(4X 2장 이상, 가능하면 같은 날 10X)을 넣으세요." });
    if (last) {
      if (last.passage) todo.push({ level: last.passage.level, text: `D${last.day}: ${last.passage.action}` + (last.passage.next && last.passage.action === "계대" ? ` · 다음 파종 ${fmt(last.passage.next)} cells/cm²` : "") });
      if (last.size && last.size.level === "warn") todo.push({ level: "warn", text: `D${last.day} 콜로니 크기: ${last.size.verdict}` });
      if (last.state && last.state.level === "warn") todo.push({ level: "warn", text: `D${last.day} 세포 상태: ${last.state.verdict}` });
      if (last.day >= 7) todo.push({ level: "info", text: "D7 이후에는 세포 수 급증으로 노폐물이 쌓이고 pH가 낮아집니다. 배지 색을 확인하세요." });
    }
    const q = batch.qpcr || [];
    const lineage = q.flatMap((x) => x.lineage || []);
    if (q.some((x) => (x.counts || {}).error)) todo.push({ level: "bad", text: "qPCR 파일에 오류가 있습니다 (분석 전 내보내기 등) — 해당 파일을 확인하세요." });
    if (q.some((x) => (x.counts || {}).warn)) todo.push({ level: "warn", text: `qPCR 품질 경고 ${q.reduce((s, x) => s + ((x.counts || {}).warn || 0), 0)}건 — qPCR 탭에서 기준 유전자 설정, 반복 차이, NC를 확인하세요.` });
    lineage.forEach((j) => {
      if (j.alarms && j.alarms.some((a) => a.level === "bad")) todo.push({ level: "bad", text: `${j.sample}(${LIN_KO[j.lineage] || j.lineage}) 시료에서 다른 배엽의 마커가 함께 올랐습니다 — 오염·시료 뒤바뀜을 확인하고 다시 재세요.` });
      else if (j.verdict === "border" || j.verdict === "fail") todo.push({ level: "warn", text: `${j.sample}: ${j.verdict === "border" ? "분화 경계 — ICC 등 추가 확인" : "분화 확인 안 됨"}` });
    });
    let status = "배양 중";
    if (lineage.length) status = lineage.every((j) => j.verdict === "pass") && !lineage.some((j) => j.alarms.some((a) => a.level === "bad")) ? "3배엽 확인" : "3배엽 재확인 필요";
    else if (last && last.passage && last.passage.action === "계대") status = "계대 시점";
    return { timeline, todo, status, last };
  }

  // ---------------- 작업 지시와 보류 조건 (통합 2단계) ----------------
  // 용기별 면적(cm², culture-assist와 같음)과 배지 부피(mL, 일반적인 값 — 실험실 SOP에 맞게 확인)
  const VESSELS = { "6-well": [9.6, 2], "12-well": [3.8, 1], "24-well": [1.9, 0.5], "60 mm": [21.0, 4], "100 mm": [56.7, 10], "T25": [25.0, 5], "T75": [75.0, 15] };
  const addDays = (iso, d) => { if (!iso) return null; const t = new Date(iso + "T00:00:00Z"); t.setUTCDate(t.getUTCDate() + d); return t.toISOString().slice(0, 10); };   // 날짜만 다룸(UTC 고정: 시간대 때문에 하루 밀리지 않게)
  const SUP = "⁰¹²³⁴⁵⁶⁷⁸⁹", fmtCells = (x) => { if (!(x >= 1e4)) return fmt(x); const k = Math.floor(Math.log10(x)); return (x / 10 ** k).toFixed(2) + "×10" + String(k).split("").map((c) => SUP[+c]).join(""); };
  // 배치 기록 → 제안 작업(아직 지시서가 아님)과 보류 조건. key가 같으면 같은 항목으로 본다.
  function plan(batch, s) {
    s = s || summarize(batch);
    const sug = [], holds = [], cyc = CFG["cycle_" + batch.method] || 7, last = s.last;
    const [area, vol] = VESSELS[batch.vessel] || VESSELS["6-well"], nv = Math.max(1, +batch.vesselCount || 1);
    // 1) 계대 또는 배지 교체
    if (last && last.passage) {
      const p = last.passage, d = last.day;
      if (p.action === "계대" || p.action === "조기 계대 검토") {
        const dens = p.next || +batch.seeded || null, nextV = batch.nextVessel || batch.vessel, [a2, v2] = VESSELS[nextV] || [area, vol], n2 = Math.max(1, +batch.nextCount || nv);
        sug.push({ key: `passage-D${d}`, kind: "계대", density: dens, due: addDays(batch.seedDate, d), title: `D${d} 계대` + (p.action === "조기 계대 검토" ? " (조기)" : ""),
          details: [
            dens ? `파종 밀도 ${fmt(dens)} cells/cm² — ${nextV} ${n2}개, 용기당 ${fmtCells(dens * a2)} cells (합계 ${fmtCells(dens * a2 * n2)})` : "파종 밀도를 배치 정보에 넣으면 세포 수를 계산합니다.",
            `배지 ${v2} mL/용기 (${batch.method === "single" ? "single cell 계대 — 실험실 프로토콜의 ROCK inhibitor 포함 배지" : "clump 계대"})`,
            "계대 전 4X 사진으로 면적 비율, 10X 사진으로 분화·과밀 부분 확인 후 필요하면 picking",
            `다음 계대 예정 D${cyc} (${addDays(addDays(batch.seedDate, d), cyc) || "새 파종일 기준"})`,
            ...p.notes.filter((n) => /제한|범위 밖|늘리기보다/.test(n)) ] });
      } else if (/배지 교체/.test(p.action)) {
        sug.push({ key: `feed-D${d + 1}`, kind: "배지 교체", due: addDays(batch.seedDate, d + 1), title: `D${d + 1} 배지 교체`,
          details: [`${batch.vessel} ${nv}개 × ${vol} mL`, `계대 예정 D${cyc} (${addDays(batch.seedDate, cyc) || "-"}) — 그 전날 4X 사진 2장 이상 촬영`, ...(d + 1 <= 3 ? ["D3 이하: ROCK inhibitor 72시간 기간 — 실험실 프로토콜대로"] : [])] });
      }
      if (p.n < CFG.min_images) holds.push({ key: `photos-D${d}`, level: "warn", reason: `D${d} 4X 사진이 ${p.n}장뿐이라 계대 판단 보류`, release: `같은 날 4X 사진을 ${CFG.min_images}장 이상 넣으면 자동 해제` });
    }
    // 2) 세포 상태: 과밀·분화 → picking·조기 계대
    if (last && last.state && last.state.level === "warn") {
      const c = last.state.counts;
      sug.push({ key: `pick-D${last.day}`, kind: "picking", due: addDays(batch.seedDate, last.day), title: `D${last.day} ${c.over + c.trans >= c.bad ? "과밀 — 계대·picking" : "분화 의심 부분 picking"}`,
        details: [`10X 판정: good ${c.good} · bad ${c.bad} · 과밀 ${c.over}${c.trans ? ` · 과밀→분화 ${c.trans}` : ""}곳`, "결과 그림의 빨강·보라 칸 위치를 현미경으로 확인 후 제거", "다음 일차에 10X 다시 촬영해 확인"] });
      holds.push({ key: `state-D${last.day}`, level: "warn", reason: `D${last.day} 10X 세포 상태 "${last.state.verdict}"`, release: "다음 일차 10X 사진에서 '양호' 또는 '대체로 양호'면 자동 해제" });
    }
    // 3) 콜로니 크기: 성장 지연·크기 미달 → 다음 배치 조건 검토
    if (last && last.size && last.size.level === "warn") sug.push({ key: `size-D${last.day}`, kind: "조건 검토", due: null, title: `콜로니 ${last.size.verdict} — 다음 파종 조건 검토`,
      details: [...last.size.notes, "하루 더 키우기보다 파종 밀도를 높이고 배양 일수를 줄이는 쪽을 먼저 검토"] });
    // 4) qPCR
    (batch.qpcr || []).forEach((q) => {
      if ((q.counts || {}).error) holds.push({ key: `qerr-${q.file}`, level: "bad", reason: `qPCR 파일 오류: ${q.file}`, release: "장비에서 분석(Analyze) 후 다시 내보낸 파일을 넣고 이 파일을 빼면 자동 해제" });
      (q.flags || []).forEach((f) => {
        if (/기준 유전자가 .*설정돼/.test(f.text)) holds.push({ key: `qref-${q.file}`, level: "warn", reason: `${q.file}: 장비 분석 설정 오류(기준 유전자)`, release: "GAPDH 기준으로 다시 계산한 값을 확인했다면 이유를 적고 해제" });
      });
      const cal = (q.flags || []).filter((f) => /기준 시료의 .*불안정/.test(f.text)).map((f) => (f.text.split(" — ")[0].split(" · ")[1] || "").trim()).filter(Boolean);
      if (cal.length) holds.push({ key: `qcal-${q.file}`, level: "warn", reason: `${q.file}: 기준 시료(iPSC)의 반복이 불안정한 유전자 ${cal.length}개 — ${cal.join(", ")}`, release: "해당 유전자 재측정(기준 시료 포함), 또는 이유를 적고 해제" });
    });
    const lin = (batch.qpcr || []).flatMap((q) => q.lineage || []);
    lin.forEach((j) => {
      const bad = j.alarms.filter((a) => a.level === "bad");
      if (bad.length) {
        holds.push({ key: `lin-${j.sample}`, level: "bad", reason: `${j.sample}(${LIN_KO[j.lineage] || j.lineage}) 시료: 다른 배엽의 마커가 높음 (${bad.map((a) => a.text.split(" — ")[0]).join(", ")})`, release: "같은 시료 재검 qPCR에서 이상 경보가 없으면 자동 해제" });
        sug.push({ key: `retest-${j.sample}`, kind: "재검", due: null, title: `${j.sample} 3배엽 재검`, details: ["오염·시료 뒤바뀜 확인: 시료 라벨, RNA 추출·cDNA 순서, primer plate 배치", "같은 시료 cDNA로 해당 배엽·이상 마커 재측정(NC 포함)", "재검 판을 qPCR 탭에 넣으면 보류 조건을 다시 판정"] });
      } else if (j.verdict === "border") sug.push({ key: `icc-${j.sample}`, kind: "재검", due: null, title: `${j.sample} 분화 경계 — ICC 확인`, details: [`해당 배엽 마커: ${j.markers.map(([t, f]) => `${t} ×${f.toFixed(1)}`).join(", ")}`, "ICC로 단백질 수준 확인"] });
    });
    return { suggestions: sug, holds };
  }
  // 저장된 보류(사람이 해제한 기록 포함)와 지금 조건을 맞춘다: 조건이 사라지면 자동 해제, 새 조건이면 열기
  function syncHolds(batch, live, dry) {
    if (dry) return live;                                   // 사진을 넣는 도중에는 저장하지 않음(중간 상태로 열고 닫히지 않게)
    const now = new Date().toISOString(), H = batch.holds = batch.holds || [], liveKeys = new Set(live.map((h) => h.key));
    live.forEach((h) => { const o = H.find((x) => x.key === h.key && !x.released); if (!o && !H.some((x) => x.key === h.key && x.released && x.manual)) H.push(Object.assign({ opened: now }, h)); else if (o) Object.assign(o, h); });
    H.forEach((x) => { if (!x.released && !liveKeys.has(x.key)) { x.released = now; x.releasedReason = "조건 해소(자동)"; } });
    return H.filter((x) => !x.released);
  }

  root.WBRules = { CFG, GROWTH, VESSELS, passage, colonySize, cellState, summarize, plan, syncHolds, densityFor, fmt, pct, addDays };
})(typeof window !== "undefined" ? window : globalThis);
