# ipsc-workbench — iPSC 배양·QC 워크벤치

iPSC 배치(lot) 하나를 **파종 → 배양 사진 판정 → 계대 판단 → 3배엽 qPCR 검증 → 배치 리포트**까지 한 기록으로 관리하는 웹 도구입니다. 지금까지 따로 만든 세 도구를 하나로 묶었습니다.

| 단계 | 판정 | 원래 도구 |
| --- | --- | --- |
| 4X 사진 | 콜로니 면적 비율(confluency), 계대 시점, 다음 파종 밀도 | [culture-assist](https://github.com/NATHANIELPARK/culture-assist) |
| 4X 사진 | 콜로니별 크기, 일차별 성장 기준선(D4 성장 지연, D5~ 최소 지름) | [colony-qc](https://github.com/NATHANIELPARK/colony-qc) |
| 10X 사진 | 부분별 세포 상태(good / bad / 과밀), 과밀→분화 진행 | culture-assist |
| qPCR | 데이터 품질 점검, ΔΔCt, 3배엽 분화 판정·오염 경보 | [qpcr-assist](https://github.com/NATHANIELPARK/qpcr-assist) |

웹: https://nathanielpark.github.io/ipsc-workbench/ · 첫 화면의 "예시 배치 보기"로 바로 확인할 수 있습니다. · [English overview](#english-overview)

![예시 배치의 요약 화면: 상태와 할 일, 배양 타임라인, 3배엽 판정](docs/screenshot.png)

## 줄어드는 시간

주간 보고 한 번을 기준으로 한 추정입니다.

| 작업 | 손으로 할 때 | 이 도구로 |
| --- | --- | --- |
| 4X 사진 30장: ImageJ 측정부터 보고서 정리까지 | 약 1시간 | 10~15분 |
| qPCR 1~2판: 엑셀 계산, 그래프, 보고자료 정리 | 40~60분 | 약 10분 |

- 한 사람이 주 1회 보고하면 한 달에 약 5~7시간이 줄어듭니다.
- 연구원 5명인 팀이면 한 달에 약 25~35시간입니다(단순 곱셈 추정치).
- 촬영, 장비 실행, 파일을 옮기는 시간은 그대로입니다.

## 쓰는 법

1. **새 배치**: 세포주, 계대 번호, 배양 방식(single cell / clump), 파종 밀도, 파종일을 넣습니다.
2. **사진**: 파일 이름의 일차(D7)와 배율(4x/10x)을 읽습니다. 같은 날 4X 2장 이상과 10X 사진을 넣으면 일차별로 쌓입니다.
3. **qPCR**: 장비 Results 내보내기 파일(`.xls`/`.xlsx`)이나 QuantStudio 3/5의 `.eds` 원본을 넣습니다. 배엽별로 나눠 잰 판은 시료 이름으로 합쳐 판정합니다.
4. **작업 지시**: 판정 결과에서 나온 제안을 확인하고 지시서로 확정합니다. 완료 처리하면 결정 기록에 남고, 지시서를 인쇄할 수 있습니다.
5. **결정 기록**: 계대·picking·보류·재검·폐기와 그 이유를 남깁니다.
6. **배치 리포트**: 지금 할 일, 보류 조건, 작업 지시, 근거, 타임라인, 3배엽 판정, 사진, qPCR 점검, 결정 기록을 한 파일(HTML)로 내려받습니다.

배치 상태는 자동으로 정해집니다: 배양 중 → 계대 시점 → 3배엽 확인 / 3배엽 재확인 필요 / 보류.

## 작업 지시와 보류 조건 (v0.2.0)

| 판정 | 제안되는 작업 지시 |
| --- | --- |
| 계대일 4X 면적 비율 | D7 계대: 다음 파종 밀도 × 다음 용기 면적 = 용기당 세포 수, 배지 부피, 다음 계대 예정일 |
| 계대일 전 | 다음 날 배지 교체(용기 수 × 부피), 계대 전날 촬영 안내 |
| 10X 과밀·분화 | 해당 부분 picking·조기 계대, 다음 일차 10X 재촬영 |
| 콜로니 크기 미달·성장 지연 | 다음 파종 조건 검토 |
| 3배엽 이상·경계 | 재검(오염·시료 뒤바뀜 확인, 재측정) 또는 ICC 확인 |

보류 조건은 판정에서 자동으로 열리고, 조건이 사라지면 자동으로 해제됩니다. 사람이 판단해 해제할 때는 이유를 적어야 하고, 그 이유가 결정 기록에 남습니다.

| 보류 조건 | 자동 해제 |
| --- | --- |
| 3배엽 판정에서 다른 배엽 마커 이상 | 같은 시료 재검 판에서 이상 경보가 없을 때 |
| qPCR 파일 오류(분석 전 내보내기) | 분석 후 다시 내보낸 파일로 바꿨을 때 |
| 장비 분석 기준 유전자 설정 오류, 기준 시료 반복 불안정 | (사람이 확인 후 이유를 적고 해제) |
| 10X 세포 상태 과밀·확인 필요 | 다음 일차 10X가 양호일 때 |
| 계대일 4X 사진 부족 | 같은 날 4X 2장 이상일 때 |

용기 면적(6-well 9.6 cm² 등)은 culture-assist와 같고, 배지 부피(6-well 2 mL 등)는 일반적인 값이라 실험실 SOP에 맞게 확인해야 합니다.

## 데이터는 어디에

- 사진과 qPCR 파일은 **브라우저 안에서만 처리**하고 어디에도 보내지 않습니다. 회사·연구소 자료도 밖으로 나가지 않습니다.
- 배치 기록(판정 결과와 작은 결과 그림)은 이 브라우저(localStorage)에 저장됩니다. "기록 내보내기"로 JSON 파일을 받아 다른 PC에서 "불러오기"할 수 있습니다.
- 모델 학습은 로컬 GPU에서 하고, 학습된 모델만 이 사이트에 올립니다(10X 세포 상태 모델: EfficientNet-B0 특징 + 로지스틱 회귀, 콜로니 검출: U-Net). 브라우저 결과와 학습 환경 결과의 차이는 확률 0.001 이하로 확인했습니다.

## 로봇 프로토콜 (v0.3.0)

확정된 작업 지시 중 **계대·배지 교체**는 분주 로봇 [Opentrons](https://opentrons.com/) OT-2 / Flex용 Python 프로토콜로 내려받을 수 있습니다. 6·12·24-well plate를 지원합니다(접시·플라스크는 아직 지원하지 않음).

| 지시 | 프로토콜 | 내용 |
| --- | --- | --- |
| 배지 교체 | `feed` | 웰 하나씩: 새 팁으로 헌 배지를 가장자리 바닥에서 천천히 제거 → 바로 새 배지를 벽을 타고 분주(v0.9.2부터) |
| 계대 | `passage1-harvest` | 웰 하나씩 배지 제거 후 바로 DPBS → 웰 하나씩 DPBS 제거 후 바로 해리 시약 → **일시정지(인큐베이터)** → 배지로 중화, 바닥을 훑어 떼어 50 mL 튜브로 수거 |
| 계대 | `passage2-seed` | **실행할 때 세포 농도를 입력**(Opentrons runtime parameter) → 웰당 세포 수 = 다음 파종 밀도 × 웰 면적으로 현탁액·배지 부피 계산 → 배지 분주 → 웰마다 현탁액을 다시 섞어 분주. 현탁액이 너무 적거나(20 µL 미만) 최종 부피를 넘으면 실행 전에 멈춤 |

- 세포 계수와 원심분리·재부유는 사람이 합니다(수확과 파종 사이).
- 프로토콜마다 덱 배치와 필요한 시약 부피(여유 2 mL 포함)를 화면에 함께 보여 줍니다.
- 흡인 속도는 100 µL/s로 기본보다 느리게, 흡인은 웰 가장자리 바닥 1 mm, 분주는 반대쪽 벽 6 mm 높이입니다. 부피(6-well 기준 배지 2 mL, DPBS·해리 시약 1 mL)는 일반값이라 실험실 SOP에 맞게 확인해야 합니다.
- 검증: 생성한 프로토콜을 Opentrons 공식 시뮬레이터로 돌려 오류 없이 끝나는 것을 확인했습니다. OT-2는 `opentrons` 8.8.2, Flex는 `opentrons` 10.1.0을 썼고, 6-well 6개 → 6-well 6개, 24-well 24개 → 12-well 12개, 배지 교체 조합을 시험했습니다.

```bash
pip install "opentrons<9"   # OT-2
opentrons_simulate 내려받은_프로토콜.py
```

무균 작업대 안에서 쓰는 것을 전제로 하고, 처음에는 물로 한 번 돌려 높이·속도를 확인하세요.

## 판정 규칙 요약

- 계대: 계대일(single cell D7, clump D5)의 4X 평균 면적 비율이 60~80%면 같은 밀도, 벗어나면 다음 파종 밀도 제안(한 번에 3배 이내). 미달이면 배양 일수를 늘리지 말고 밀도를 높이고 일수를 줄이도록 권합니다.
- 콜로니 크기: D3 이하 판정 보류 · D4 성장 기준선(ln 지름 = 4.238 + 0.294 × 일차, σ 0.246)보다 1σ 넘게 작으면 성장 지연 · D5 이후 최소 지름 clump 500 µm / single 300 µm. D6 이후는 콜로니가 붙어 참고용.
- 10X 세포 상태: D3 이하 판정 보류. 외곽 칸은 더 확실할 때만 표시. 조치 필요 부분이 10% 이하면 직접 확인 안내.
- qPCR·3배엽: [qpcr-assist의 규칙](https://github.com/NATHANIELPARK/qpcr-assist#판정-규칙) 그대로.

## 파일

| 파일 | 내용 |
| --- | --- |
| `docs/index.html`, `docs/wb.js` | 화면, 배치 기록, 리포트 |
| `docs/rules.js` | 배치 → 지금 상태·다음 할 일·작업 지시·보류 조건 규칙 |
| `docs/robot.js` | 작업 지시 → Opentrons 프로토콜 |
| `docs/worker.js`, `docs/measure.js`, `docs/cellstate.js` | 사진 판정 엔진(culture-assist), 콜로니별 크기 추가 |
| `docs/colony_unet.onnx`, `docs/cellstate_backbone.onnx`, `docs/cellstate_head.json` | 모델 |
| `docs/qpcr_engine.js`, `docs/qpcr_demo.js` | qPCR 엔진과 예시(qpcr-assist) |
| `docs/examples/` | 예시 4X 사진 |

## 다음 계획

- 피드백 수집: 판정이 틀린 사진을 사용자가 동의한 경우에만 보내 재학습에 씁니다.

## 한계

연구용 보조 도구입니다. 판정 규칙은 한 연구 현장의 기준을 옮긴 것이고, 사진 판정 모델은 한 실험실의 사진으로 학습했습니다. 출하·임상 판단에 쓰지 마세요.

Nathaniel Park (GitHub NATHANIELPARK) · jubranp@gmail.com · MIT License

## English overview

**ipsc-workbench** keeps one iPSC batch (lot) in a single record, from seeding to trilineage verification. It runs entirely in the browser: images and qPCR files are processed on your device and are not uploaded. The interface is in Korean for now.

Web: https://nathanielpark.github.io/ipsc-workbench/ — press the large green button on the first screen ("예시 배치 보기") to load an example batch.

| Input | What it reports |
| --- | --- |
| 4X phase-contrast images | Colony area ratio (confluency), colony diameter per colony, whether to passage, suggested next seeding density |
| 10X phase-contrast images | Cell state per region (good / bad / over-confluent) |
| qPCR result exports (QuantStudio, 7500/StepOne) | Data-quality checks (reference gene setting, replicate spread, NC), ΔΔCt fold change, trilineage verdict with cross-lineage alarms |

From these it proposes work orders (feed, passage, next seeding density), places a hold when the evidence is insufficient and records why a hold was released, and exports confirmed orders as Opentrons OT-2 / Flex protocols (checked in the official simulator; not yet run on a real robot). A batch report can be downloaded as one HTML file.

Validation and limits are documented in the source projects: [culture-assist](https://github.com/NATHANIELPARK/culture-assist) (area ratio: mean absolute difference from a researcher's visual estimate 2.7 percentage points on 20 blinded images, single rater), [colony-qc](https://github.com/NATHANIELPARK/colony-qc), and [qpcr-assist](https://github.com/NATHANIELPARK/qpcr-assist). Bright-field images are not supported. This is a research aid; the final judgment is the researcher's.

## 3배엽 판정의 근거, 논문 찾기, AI 해석 (v0.9.0)

요약 탭의 3배엽 판정 표에서 시료마다 "근거"를 펼치면 세 가지가 나옵니다.

- **근거 사전**: 적용한 규칙과 마커마다 참고 논문(PubMed에서 서지 확인). 배수 기준값은 문헌 값이 아니라 도구의 실무 기준이라고 적어 둡니다.
- **비슷한 조건의 논문 찾기**: 누를 때만 마커 이름과 배엽 이름을 PubMed로 보냅니다.
- **AI 해석 받기**: 누를 때만 배엽 이름, 판정, 마커 이름과 배수를 해석 서버로 보냅니다. 서버가 PubMed 초록을 찾아 Claude에게 주고 받은 글을 인용 논문과 함께 보여 줍니다. 하루 전체 10회까지 무료입니다.

사진, 파일, 배치·세포주·시료 이름은 어느 경우에도 보내지 않습니다. 서버 코드는 [qpcr-assist/worker](https://github.com/NATHANIELPARK/qpcr-assist/tree/main/worker)에 있습니다.

## 프로토콜 작업 순서 수정과 실행 전 예상 (v0.9.2~0.9.3, 2026-12-24)

[culture-automation](https://github.com/NATHANIELPARK/culture-automation)의 시뮬레이터로 이 도구가 만드는 프로토콜을 다시 돌려 보니, Opentrons 시뮬레이터를 오류 없이 통과하던 프로토콜에 문제가 둘 있었습니다.

1. **웰이 몇 분씩 비어 있었습니다.** 모든 웰의 헌 배지를 먼저 빼고 나서 새 배지를 넣는 순서였기 때문입니다. → 웰 하나씩 빼고 바로 넣도록 바꿨습니다.
2. **뒤쪽 웰이 해리 시약에 훨씬 오래 남았습니다.** 수거할 때 웰마다 배지를 넣었는데, 한 웰을 떼어 내고 수거하는 데 3분 넘게 걸립니다. → 인큐베이터에서 꺼내면 먼저 모든 웰에 배지를 넣어 묽힌 뒤, 웰 하나씩 떼어 내고 수거하도록 바꿨습니다.

Flex 기준, 전체 웰을 쓰는 경우:

| 프로토콜 | 항목 | v0.9.1 | v0.9.3 |
| --- | --- | --- | --- |
| 배지 교체 6-well | 웰이 비어 있는 시간 | 255~318초 | 31초 |
| 배지 교체 6-well | 걸리는 시간 | 10.3분 | 10.9분 |
| 배지 교체 24-well | 웰이 비어 있는 시간 | 307~545초 | 26초 |
| 수확 6-well | 웰이 비어 있는 시간(해리 시약 전) | 152~318초 | 31초 |
| 수확 6-well | 해리 시약 노출(인큐베이터 시간에 더해) | 2.5~22.1분 | 4.5~6.1분 |
| 수확 12-well | 〃 | 2.7~37.7분 | 5.1~7.8분 |
| 수확 24-well | 〃 | 3.4~66.9분 | 5.2~12.3분 |

- 시간은 기기에서 잰 값이 아니라 추정입니다(위치를 옮길 때 1.2초 + 거리 ÷ 350 mm/s, 부피 ÷ 유속 + 0.4초, 팁 집기 3.5초). 동작 순서·부피·유속은 Opentrons 시뮬레이터의 실행 기록에서 읽었습니다(`tests/replay.py`).
- 노출 시간은 여전히 0이 아닙니다. 한 채널로 웰을 차례로 처리하기 때문이고, 웰이 많을수록 깁니다. 그만큼 SOP의 인큐베이터 시간을 줄여 잡아야 합니다.
- 수확 전체는 6-well 한 장에 약 41분이 걸립니다(인큐베이터 시간 제외). 그동안 plate는 인큐베이터 밖에 있습니다.

**실행 전 예상 (v0.9.3)**: 프로토콜을 내려받는 자리에 예상 소요 시간, 웰이 비어 있는 시간, 해리 시약 노출 시간을 함께 보여 줍니다. 브라우저에서 같은 동작 순서를 시간 모델에 넣어 계산합니다. 이 값이 실제로 생성한 프로토콜의 실행 기록과 맞는지는 `tests/crosscheck.py`로 확인합니다(6·12·24-well, 1~24웰, 배지 교체·수확·파종 15개 조합에서 시간 6% 이내, 팁 수 일치).

**v0.9.2에 있던 오류 두 가지 (v0.9.3에서 수정)**
- 12-well과 24-well 수확에서 해리 시약 전용 팁 자리가 7번째 웰의 폐액 팁 자리와 겹쳤습니다. 폐액에 닿은 팁이 해리 시약 원액에 들어갈 수 있었습니다. Opentrons 시뮬레이터는 오류로 잡지 않았고, 팁 수를 맞춰 보는 교차 확인에서 드러났습니다. 6-well에는 영향이 없었습니다.
- v0.9.2 설명에 적었던 해리 시약 노출 시간(6웰 6~11분 등)은 떼어 내는 pipetting 시간을 빼고 잰 값이라 실제보다 짧았습니다. 위 표가 고친 값입니다.

검증: OT-2·Flex × 5가지 웰 구성 × 배지 교체·수확·파종 30개 프로토콜이 `opentrons` 8.8.2에서, Flex 15개가 `opentrons` 10.2.0에서 오류 없이 끝났습니다. `opentrons` 10은 OT-2 프로토콜을 돌리지 않습니다.
