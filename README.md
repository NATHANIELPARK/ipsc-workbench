# ipsc-workbench — iPSC 배양·QC 워크벤치

iPSC 배치(lot) 하나를 **파종 → 배양 사진 판정 → 계대 판단 → 3배엽 qPCR 검증 → 배치 리포트**까지 한 기록으로 관리하는 웹 도구입니다. 지금까지 따로 만든 세 도구를 하나로 묶었습니다.

| 단계 | 판정 | 원래 도구 |
| --- | --- | --- |
| 4X 사진 | 콜로니 면적 비율(confluency), 계대 시점, 다음 파종 밀도 | [culture-assist](https://github.com/NATHANIELPARK/culture-assist) |
| 4X 사진 | 콜로니별 크기, 일차별 성장 기준선(D4 성장 지연, D5~ 최소 지름) | [colony-qc](https://github.com/NATHANIELPARK/colony-qc) |
| 10X 사진 | 부분별 세포 상태(good / bad / 과밀), 과밀→분화 진행 | culture-assist |
| qPCR | 데이터 품질 점검, ΔΔCt, 3배엽 분화 판정·오염 경보 | [qpcr-assist](https://github.com/NATHANIELPARK/qpcr-assist) |

웹: https://nathanielpark.github.io/ipsc-workbench/ · "예시 배치 만들기"로 바로 확인할 수 있습니다.

## 쓰는 법

1. **새 배치**: 세포주, 계대 번호, 배양 방식(single cell / clump), 파종 밀도, 파종일을 넣습니다.
2. **사진**: 파일 이름의 일차(D7)와 배율(4x/10x)을 읽습니다. 같은 날 4X 2장 이상과 10X 사진을 넣으면 일차별로 쌓입니다.
3. **qPCR**: 장비 Results 내보내기 파일을 넣습니다. 배엽별로 나눠 잰 판은 시료 이름으로 합쳐 판정합니다.
4. **결정 기록**: 계대·picking·보류·재검·폐기와 그 이유를 남깁니다.
5. **배치 리포트**: 지금 할 일, 근거, 타임라인, 3배엽 판정, 사진, qPCR 점검, 결정 기록을 한 파일(HTML)로 내려받습니다.

배치 상태는 자동으로 정해집니다: 배양 중 → 계대 시점 → 3배엽 확인 / 3배엽 재확인 필요.

## 데이터는 어디에

- 사진과 qPCR 파일은 **브라우저 안에서만 처리**하고 어디에도 보내지 않습니다. 회사·연구소 자료도 밖으로 나가지 않습니다.
- 배치 기록(판정 결과와 작은 결과 그림)은 이 브라우저(localStorage)에 저장됩니다. "기록 내보내기"로 JSON 파일을 받아 다른 PC에서 "불러오기"할 수 있습니다.
- 모델 학습은 로컬 GPU에서 하고, 학습된 모델만 이 사이트에 올립니다(10X 세포 상태 모델: EfficientNet-B0 특징 + 로지스틱 회귀, 콜로니 검출: U-Net). 브라우저 결과와 학습 환경 결과의 차이는 확률 0.001 이하로 확인했습니다.

## 판정 규칙 요약

- 계대: 계대일(single cell D7, clump D5)의 4X 평균 면적 비율이 60~80%면 같은 밀도, 벗어나면 다음 파종 밀도 제안(한 번에 3배 이내). 미달이면 배양 일수를 늘리지 말고 밀도를 높이고 일수를 줄이도록 권합니다.
- 콜로니 크기: D3 이하 판정 보류 · D4 성장 기준선(ln 지름 = 4.238 + 0.294 × 일차, σ 0.246)보다 1σ 넘게 작으면 성장 지연 · D5 이후 최소 지름 clump 500 µm / single 300 µm. D6 이후는 콜로니가 붙어 참고용.
- 10X 세포 상태: D3 이하 판정 보류. 외곽 칸은 더 확실할 때만 표시. 조치 필요 부분이 10% 이하면 직접 확인 안내.
- qPCR·3배엽: [qpcr-assist의 규칙](https://github.com/NATHANIELPARK/qpcr-assist#판정-규칙) 그대로.

## 파일

| 파일 | 내용 |
| --- | --- |
| `docs/index.html`, `docs/wb.js` | 화면, 배치 기록, 리포트 |
| `docs/rules.js` | 배치 → 지금 상태·다음 할 일 규칙 |
| `docs/worker.js`, `docs/measure.js`, `docs/cellstate.js` | 사진 판정 엔진(culture-assist), 콜로니별 크기 추가 |
| `docs/colony_unet.onnx`, `docs/cellstate_backbone.onnx`, `docs/cellstate_head.json` | 모델 |
| `docs/qpcr_engine.js`, `docs/qpcr_demo.js` | qPCR 엔진과 예시(qpcr-assist) |
| `docs/examples/` | 예시 4X 사진 |

## 다음 계획

- 작업 지시와 보류 조건: 판정 결과로 "내일 계대", "재검 전까지 보류" 같은 지시서를 만듭니다.
- 로봇 프로토콜 생성: 판정 결과를 분주 로봇(Opentrons) 프로토콜로 바꾸고 시뮬레이터로 확인합니다.
- 피드백 수집: 판정이 틀린 사진을 사용자가 동의한 경우에만 보내 재학습에 씁니다.

## 한계

연구용 보조 도구입니다. 판정 규칙은 한 연구 현장의 기준을 옮긴 것이고, 사진 판정 모델은 한 실험실의 사진으로 학습했습니다. 출하·임상 판단에 쓰지 마세요.

Nathaniel Park (GitHub NATHANIELPARK) · jubranp@gmail.com · MIT License
