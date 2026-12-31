<p align="center">
  <img src="../src-tauri/icons/icon.png" width="80" height="80" alt="GlossaQuant 앱 아이콘">
</p>

<h1 align="center">GlossaQuant</h1>

<p align="center"><strong>이동평균선 기간을 조금 늘렸다면 지난번 손실을 피할 수 있었을까요?</strong></p>

<p align="center">GlossaQuant에서 차트를 열고 <strong>Codex, Claude Code, Qoder, WorkBuddy</strong>에 궁금한 조건을 말해 보세요. 내 컴퓨터에서 백테스트를 돌리고, 눈에 띄는 거래가 있으면 그 자리에서 더 물어볼 수 있습니다.</p>

<p align="center">
  <a href="../README.md">English</a> · <a href="README.zh-CN.md">简体中文</a> · <a href="README.zh-TW.md">繁體中文</a> · <a href="README.ja.md">日本語</a> · <strong aria-current="page">한국어</strong>
</p>

## 명령 하나로 설치하기

아무 폴더에서나 터미널을 열고 운영체제에 맞는 명령 하나를 실행하세요. GitHub의 `main` 브랜치에서 소스를 받고 빌드 도구와 의존성을 준비한 다음 이 컴퓨터에서 컴파일하고 설치합니다. 설치가 끝나면 임시 소스 파일이 삭제됩니다. Git, Node.js, Rust를 미리 설치할 필요가 없습니다. 설치가 완료될 때까지 인터넷 연결을 유지하세요.

**macOS 13.5+ · Ubuntu 24.04 Desktop**

```sh
bash -o pipefail -c 'curl -q -fsSL --proto =https --proto-redir =https https://raw.githubusercontent.com/andyxsoft/GlossaQuant/main/scripts/install.sh | sh'
```

**Windows 11 x64 · PowerShell**

```powershell
& ([scriptblock]::Create((Invoke-WebRequest -UseBasicParsing -ErrorAction Stop 'https://raw.githubusercontent.com/andyxsoft/GlossaQuant/main/scripts/install.ps1').Content))
```

<details>
<summary>Ubuntu에 curl이 없는 경우 사용할 명령</summary>

```bash
bash -o pipefail -c '
  if ! command -v curl >/dev/null 2>&1; then
    apt=()
    if (( EUID != 0 )); then apt=(sudo); fi
    "${apt[@]}" apt-get update &&
      "${apt[@]}" apt-get install -y ca-certificates curl || exit 1
  fi
  curl -q -fsSL --proto =https --proto-redir =https https://raw.githubusercontent.com/andyxsoft/GlossaQuant/main/scripts/install.sh | sh
'
```

</details>

설치가 끝나면 터미널을 닫고 아래 아이콘을 여세요. 로컬 서비스가 시작되고 기본 브라우저에 차트가 표시됩니다.

| 운영체제 | 아이콘 위치 |
| --- | --- |
| macOS | Finder에서 **⇧⌘G**를 누르고 `~/Applications`를 입력한 뒤 **GlossaQuant Browser.app**을 두 번 클릭하세요. |
| Windows | 시작 메뉴 → **GlossaQuant** |
| Ubuntu | 앱 메뉴 → **GlossaQuant** |

차트 위의 **데모 전환**을 누르면 증권 계좌 없이 모의 시세를 볼 수 있습니다. 실제 시세를 보려면 **시세 데이터 소스**에서 제공업체를 선택하세요.

[설치 경로와 옵션](#브라우저에서-glossaquant-실행)

마지막 탭을 닫아도 60초 안에 다시 연결할 수 있습니다. 데스크톱 창이 닫혀 있고 감시 중인 알림도 없으면 남은 요청을 처리한 뒤 서비스가 종료됩니다. 일시 정지했거나 만료된 알림은 제외됩니다.

### AI 클라이언트 연결하기

**설정 → Agent 연결**에서 Codex, Claude Code 또는 Qoder를 선택하세요. 설치 명령을 실행한 뒤 출력된 `mcp add` 명령을 실행합니다. WorkBuddy는 [사용자 지정 MCP 커넥터](../docs/agent.md#workbuddy)를 추가하세요.

새 대화에서 “GlossaQuant에 연결됐어? 지금 어느 작업 공간을 쓰고 있어?”라고 물어보세요. 작업 공간이 여러 개라면 경로도 확인해 두세요.

### GlossaQuant 업데이트하기

“GlossaQuant 새 버전 있어?”라고 물어보세요. 설치하려면 “최신 버전으로 업데이트해 줘”라고 하면 됩니다. 터미널에서는 실행 파일에 `--check-update` 또는 `--upgrade`를 붙이세요. 업그레이드하기 전에 작업을 저장하고 창을 닫은 뒤 서비스가 종료될 때까지 기다려 주세요. [이전 버전에서 업데이트하는 방법(영어)](../docs/agent.md#upgrading-an-existing-installation)

[에이전트 연결하기](#에이전트-연결하기) · [스킬과 MCP](#스킬과-mcp-사용법) · [연구 프로젝트](../docs/projects.md) · [문서](../docs/README.md)

## 스킬과 MCP로 할 수 있는 일

먼저 차트를 보기 편하게 바꿔 보세요. 그다음 모의 시세로 백테스트를 돌리고 첫 거래에 대해 이어서 물어볼 수 있습니다.

### MACD만 크게 본 뒤 원래대로 돌아가기

모의 시세로 전환하세요. **설정 → Agent 연결**에서 현재 창 제어를 허용하고 설정을 닫은 뒤 차례로 요청하세요.

1. 이 차트에 볼린저 밴드를 추가하고 아래에는 MACD를 띄워 줘.
2. 막대가 잘 보이게 아래쪽만 좀 키워 줘.
3. 이제 원래 배치로 돌려 줘. 지표는 둘 다 그대로 두고.

![MCP로 볼린저 밴드와 MACD를 추가하고 MACD를 확대한 뒤 원래 배치로 복원](images/agent.ko.gif)

화면 배치를 되돌려도 두 지표는 그대로 남습니다. 차트가 두 개 열려 있다면 “왼쪽 차트만”이라고 덧붙이면 됩니다.

### 첫 거래에서 얼마를 벌었을까?

> 내장 모의 시세로 1시간 봉에서 시험해 줘. 5기간 EMA가 13기간 EMA를 위로 뚫으면 한 단위 사고, 다시 아래로 내려오면 팔아. 수수료와 슬리피지는 일단 빼고.

[이 예제](../skills/quant-workbench/references/mcp.md#无缓存试跑)는 1만 달러로 시작합니다. 1시간 봉 336개를 대상으로 거래 7건을 청산했습니다. 같은 대화에서 첫 거래를 짚어 보세요.

> 처음에 얼마에 사서 얼마에 팔았어? 수익이 어떻게 나온 건지도 보여 줘.

첫 매수가는 109.43달러, 매도가는 122.20달러입니다. 한 단위를 거래했고 수수료가 없으므로 차액인 **12.77달러**가 수익입니다. 보고서에서 해당 거래를 누르면 당시 차트를 볼 수 있습니다.

**개인정보** · MCP가 클라이언트에 반환하는 결과에는 로컬 경로, 전략 코드와 거래 기록이 포함될 수 있습니다. 실제 작업 공간을 연결하기 전에 클라이언트의 데이터 설정을 확인하세요. 계정 인증 정보나 인증 링크를 채팅에 붙여 넣지 마세요.

## 추가하기 전에 미리 보기

빠른 검색에 `BB`를 입력하세요. 미리보기 이미지를 눌러 볼린저 밴드, 밴드 폭, %B를 비교한 뒤 차트에 추가하세요. 프런트엔드만 실행해도 됩니다. **지표 91개 · 전략 27개** · [이미지 목록(중국어 간체)](../docs/indicators/README.zh-CN.md#图文速查表)

사이드바에서 유형, 목록, 용도를 선택한 뒤 이름이나 작성자로 검색하세요. `RSI divergence`, `community @everget`, `volume breakout strategy`를 입력해 보세요. [TradingView 지원 현황(중국어 간체)](../docs/indicators/tradingview-coverage.zh-CN.md)

![BB 검색 후 볼린저 밴드 설명을 읽고 차트에 추가](images/picker.ko.gif)

## 응용 예시 · 연준 발표와 전략 성과

> 미국 기준금리가 발표될 때마다 SPY가 크게 움직이는 것 같아. 그때만 새로 진입하지 않으면 슈퍼트렌드 전략의 성과가 나아질까?

먼저 SPY 일봉으로 금리 발표 전후와 평소의 주가 변동 폭을 비교합니다. 그다음 해당 기간에 신규 진입을 건너뛸 때와 평소처럼 진입할 때의 수수료 차감 후 수익을 비교합니다. 아래 예제에서는 매매 방향과 수수료율도 나눠서 살펴봤습니다.

| 에이전트가 로컬에서 실행하는 작업 | 워크벤치에서 확인할 수 있는 내용 |
| --- | --- |
| **데이터 확인**　SPY 일봉과 Pine 버전을 고정하고 성명 발표 시각을 거래일에 맞춥니다. | 시세 출처, 성명 원문 링크, 이벤트 기간 안팎의 날짜와 누락 구간. |
| **팩터 검증**　같은 요일의 다른 거래일과 비교하고 신호를 늦춘 경우도 검증합니다. | 수익률과 그 절댓값, 표본 수, 제외 사유. |
| **18가지 조건으로 백테스트**　방향 3개 × 진입 조건 3개(제한 없음, 기간 안, 기간 밖) × 수수료율 2개(0.1%, 0.2%). | 조합별 순수익률, 최대 낙폭, 거래 횟수와 체결 내역. 거래가 없는 조합도 남습니다. |

**처음으로 건너뛴 거래 확인하기**

> 수수료 0.1%에 숏으로만 진입한 결과를 봐 줘. 처음으로 건너뛴 거래에서 신호가 떴을 때 이미 발표가 났어? 저장된 결과로만 확인해 줘.

설치한 워크벤치에서 프로젝트 쓰기를 허용하고 미국 정규장 일봉을 누락 없이 준비하세요. 내장 FOMC 달력은 발표 시각을 기준으로 시뮬레이션합니다. 이 예제는 종가에 신호를 판단하고 다음 봉 시가에 모의 체결합니다. [전체 연구 절차 보기](../docs/projects.md) · [에이전트 연결하기](#에이전트-연결하기)

## 기능 비교

| 용도 | GlossaQuant | TradingView | Backtrader<br><sub>오픈 소스</sub> | Freqtrade<br><sub>오픈 소스</sub> |
| --- | --- | --- | --- | --- |
| **시세와 차트** | Longbridge 실시간 시세, Tencent/Yahoo 일봉, CSV<br>연동 차트와 최대 4개 창 | 시세, 관심 목록, 차트 레이아웃 | 데이터 피드와 Python 차트 | 암호화폐 캔들과 FreqUI |
| **지표와 스크립트** | 호환 Pine v5/v6<br>편집기, 예제, 공개 스크립트 가져오기, Pine 스크리너 | Pine 편집기와 커뮤니티 스크립트 | Python 지표와 전략 | 암호화폐용 Python 전략 |
| **백테스트와 조정** | 시세 고정, 전략 초안 비교, 매개변수·비용 실험 재개 | 전략 보고서, 요금제별 심층 백테스트 | 이벤트 기반 백테스트와 최적화 | 백테스트와 Hyperopt |
| **검증과 보관** | 자산 곡선, 낙폭, 모의 체결 내역<br>독립 검증과 오프라인 HTML | 전략 지표, 거래 내역, 내보내기 | 분석기와 맞춤 보고서 | 결과 저장과 체결 내역 내보내기 |
| **알림과 거래** | 가격·관심 목록·Pine 알림<br>봉 리플레이 모의 주문 | 알림, 모의 거래, 브로커 연동 | 브로커 어댑터 | 모의 실행과 실거래 봇 |
| **에이전트 및 API** | Codex, Claude Code, Qoder, WorkBuddy · 스킬 9개와 MCP 도구 96개로 팩터 검증, 일괄 백테스트, 체결 검토 | 공식 MCP(요금제별 한도) | Python API | REST API와 FreqUI |

<details>
<summary>비교에 사용한 공식 문서</summary>

- TradingView · [요금제와 기능](https://www.tradingview.com/pricing/) · [전략 보고서](https://www.tradingview.com/support/solutions/43000764138-tradingview-strategy-report-how-to-start/) · [보고서 내보내기](https://www.tradingview.com/support/solutions/43000613680-how-to-export-strategy-data/) · [브로커 연결](https://www.tradingview.com/support/solutions/43000784715-finding-your-perfect-broker-on-tradingview/) · [MCP](https://www.tradingview.com/mcp/docs/)
- [Backtrader](https://www.backtrader.com/docu/cerebro/) · [Live Trading](https://www.backtrader.com/docu/live/live/)
- [Freqtrade](https://www.freqtrade.io/en/stable/) · [Backtesting](https://www.freqtrade.io/en/stable/backtesting/)

</details>

**[설치 후 실행](#브라우저에서-glossaquant-실행)** · [소스에서 실행](#소스에서-프런트엔드-실행)

[내장 지표](#내장-지표) · [4개 화면](#4개-화면에서-시세-보기) · [시세 소스](#무료-시세-소스-선택하기) · [Pine 가져오기](#tradingview-pine-스크립트-가져오기) · [백테스트](#세-가지-엔진으로-백테스트-교차-검증하기) · [에이전트 연결](#에이전트-연결하기)

## 기능 데모

<table width="100%">
  <tr>
    <th width="50%">지표 추가</th>
    <th width="50%">전략 백테스트</th>
  </tr>
  <tr>
    <td><a href="images/indicator-workflow.gif"><img src="images/indicator-workflow.gif" alt="볼린저 밴드와 MACD를 추가하고 RSI 기간을 조정하는 화면" width="420"></a></td>
    <td><a href="images/strategy-backtest.gif"><img src="images/strategy-backtest.gif" alt="Supertrend의 자산 곡선, 낙폭과 모의 체결을 확인하는 화면" width="420"></a></td>
  </tr>
  <tr>
    <td valign="top">볼린저 밴드를 차트에 겹치고 별도 패널에 MACD를 표시합니다.</td>
    <td valign="top">모의 체결 내역에서 차트의 진입과 청산 위치로 이동합니다.</td>
  </tr>
</table>

두 데모 모두 내장 모의 시세를 사용합니다. 이미지를 열면 원본 크기로 볼 수 있습니다.

## 브라우저에서 GlossaQuant 실행

macOS에서 Apple 명령줄 도구를 설치하라는 메시지가 나오면 설치를 마친 뒤 같은 명령을 다시 실행하세요. Ubuntu에서 시스템 패키지를 설치할 때 `sudo` 암호를 요청할 수 있습니다. Windows에서 C++ 빌드 도구나 Windows SDK를 설치하려면 관리자 승인이 필요할 수 있습니다.

Windows와 Ubuntu에서는 독립 연구 엔진도 설치합니다. macOS 웹 버전은 작업 공간에 이미 설치된 엔진을 사용합니다.

<details>
<summary>macOS 선택 사항 · 네이티브 앱과 브라우저 바로 가기 함께 설치</summary>

**GlossaQuant.app**과 독립 연구 엔진을 설치하거나 기존 네이티브 앱을 업데이트하려면 아래 명령을 사용하세요. 두 아이콘은 기본적으로 같은 작업 공간을 엽니다.

```sh
bash -o pipefail -c 'curl -q -fsSL --proto =https --proto-redir =https https://raw.githubusercontent.com/andyxsoft/GlossaQuant/main/scripts/install.sh | sh -s -- --desktop'
```

</details>

> 이전 버전을 업데이트하려면 작업대를 닫고 원래 위치에 다시 설치하세요. macOS 네이티브 앱은 위의 선택 명령을, 웹 버전은 페이지 상단의 명령을 사용하세요. 설치 명령은 `main`의 최신 소스를 가져옵니다. 앱은 [정식 버전 태그](https://github.com/andyxsoft/GlossaQuant/tags)를 기준으로 업데이트를 알립니다.

### 기본 설치 경로

| 운영체제 | 새 설치 경로 | 실행 방법 |
| --- | --- | --- |
| macOS | `~/Library/Application Support/GlossaQuant/web/` | 실행 아이콘은 `~/Applications/GlossaQuant Browser.app`에 있습니다. |
| Ubuntu | `~/.local/opt/GlossaQuant/` | 응용 프로그램 메뉴에서 **GlossaQuant**를 엽니다. |
| Windows | `%LOCALAPPDATA%\GlossaQuant\` | 시작 메뉴에서 **GlossaQuant**를 엽니다. |

### 사용자 지정 설치 경로

<details>
<summary>사용자 지정 명령, 바로 가기, 소스에서 설치</summary>

`WORKBENCH_INSTALL_DIR`에 절대 경로를 설정한 뒤 위의 설치 명령을 실행합니다.

```sh
export WORKBENCH_INSTALL_DIR="$HOME/Tools/GlossaQuant"
```

```powershell
$env:WORKBENCH_INSTALL_DIR = 'D:\Apps\GlossaQuant'
```

작업 공간을 지정하려면 `WORKBENCH_DATA_DIR`을 설치 경로와 별개의 절대 경로로 설정하세요. 바로 가기에 작업 공간 경로가 저장됩니다. 다시 설치할 때도 같은 경로를 지정하세요.

실행 아이콘은 `~/Applications/GlossaQuant Browser.app`에 있습니다. Ubuntu의 기본 바로 가기는 `~/.local/share/applications/quant-workbench.desktop`이며, `XDG_DATA_HOME`을 설정하면 그 아래 `applications/` 디렉터리에 생성됩니다. Windows 시작 메뉴 바로 가기는 `%APPDATA%\Microsoft\Windows\Start Menu\Programs\GlossaQuant.lnk`에 있습니다.

소스와 Node.js 22.20 이상, npm이 있으면 저장소 루트에서 `npm run workbench:install`을 실행하세요. 환경만 확인하려면 `npm run workbench:install -- --check`를 사용하세요. npm이 없으면 아래 명령을 사용할 수 있습니다.

| 운영체제 | 명령 |
| --- | --- |
| macOS | `sh scripts/setup.sh --browser-only` |
| Ubuntu | `sh scripts/setup-linux.sh` |
| Windows | `powershell -NoProfile -ExecutionPolicy Bypass -File .\scripts\setup-windows.ps1` |

</details>

설치한 작업대에서 **데모 전환**을 누른 다음 **지표 및 전략 → 기본 전략**의 **EMA 교차 백테스트**를 추가합니다. **차트 전략**에서 **백테스트**를 실행합니다.

## 소스에서 프런트엔드 실행

독립 프런트엔드에서는 내장 데이터나 CSV로 차트와 Pine 백테스트를 사용할 수 있습니다. 실시간 시세, 저장된 연구 기록과 MCP는 위에서 설치한 브라우저 작업대에서 사용할 수 있습니다.

저장소를 복제한 뒤, 해당 디렉터리에서 Node.js 22.20 이상으로 아래 명령을 실행합니다.

```sh
npm ci --include=optional
npm run dev
```

1. 터미널에 표시된 로컬 주소를 엽니다.
2. **지표 및 전략 → 기본 전략**에서 **EMA 교차 백테스트**를 선택합니다.
3. **차트 전략**에서 전략 옆의 **백테스트**를 클릭해 자산 곡선, 낙폭과 모의 체결을 확인합니다.

`npm run build`로 프런트엔드 빌드를 생성할 수 있습니다.

## 내장 지표

**지표 및 전략 → 기본 지표**에서 다음 지표를 추가할 수 있습니다. 모든 화면은 같은 모의 시세를 사용합니다. [지표 및 예제 전략 안내서](../docs/indicators/README.ko.md)

| 지표 | 차트 화면 | 확인할 내용 |
| --- | --- | --- |
| EMA 교차 | <img src="indicator-images/ema-cross.ko.png" width="380" alt="캔들 차트의 단기 및 장기 EMA"> | 20기간 EMA와 50기간 EMA가 교차한 봉을 찾습니다. [계산과 신호](../docs/indicators/README.ko.md#ema-교차) |
| RSI | <img src="indicator-images/rsi.ko.png" width="380" alt="30과 70 기준선이 표시된 RSI 보조 패널"> | 최근 상승과 하락의 상대적인 강도를 0~100으로 표시합니다. [계산과 설정](../docs/indicators/README.ko.md#rsi) |
| MACD 히스토그램 | <img src="indicator-images/macd.ko.png" width="380" alt="MACD선, 시그널선 및 히스토그램"> | MACD선과 시그널선 사이의 차이를 막대로 표시합니다. [두 선과 히스토그램](../docs/indicators/README.ko.md#macd) |
| 볼린저 밴드 | <img src="indicator-images/bollinger-bands.ko.png" width="380" alt="캔들 주변에 음영으로 표시된 볼린저 밴드"> | 20기간 이동평균 주변의 변동 폭을 보여 줍니다. [밴드 계산](../docs/indicators/README.ko.md#볼린저-밴드) |
| Supertrend | <img src="indicator-images/supertrend.ko.png" width="380" alt="방향 전환 표시가 있는 빨간색과 녹색 Supertrend선"> | ATR 추적선과 방향 전환 시점을 표시합니다. [설정과 방향 전환](../docs/indicators/README.ko.md#supertrend) |

## 4개 화면에서 시세 보기

1. 설치한 브라우저 작업대를 엽니다. macOS에서는 **GlossaQuant Browser.app**을 실행합니다.
2. 도구 모음의 다중 화면 메뉴에서 화면 2, 3, 4를 새 탭으로 엽니다. 필요하면 탭을 다른 모니터로 옮길 수 있습니다.
3. 탭마다 종목, 주기, 지표, 레이아웃을 설정합니다. 같은 번호의 탭을 다시 열면 기존 설정이 복원됩니다. 실시간 시세는 해당 종목에 대한 권한이 있는 Longbridge 계정으로 연결합니다.

같은 브라우저에 홈페이지를 두 개 열면 두 탭 모두 시세를 받습니다. 각 탭은 관심 종목, 스크립트, 과거 시세, 저장된 연구 기록을 공유합니다. 종목, 주기, 거래 세션이 같은 구독은 로컬 서비스가 통합합니다.

## 무료 시세 소스 선택하기

과거 일봉을 보거나 간단한 백테스트를 해 보고 싶다면 Tencent나 Yahoo Finance를 이용해 보세요. 두 곳 모두 장이 마감된 날의 일봉을 제공합니다.

장중 시세를 보거나 매매 신호와 알림을 받으려면 Longbridge를 연결하세요. 미국, 홍콩, 중국 본토 A주 등의 과거 시세와 현재가를 제공합니다. 조건을 충족한 계정은 기본 시세를 무료로 이용할 수 있습니다. 조회 범위와 지연 시간은 시장과 계정 권한에 따라 다릅니다. [Longbridge 시세 범위](https://open.longbridge.com/docs#quote-coverage) · [시세 요금](https://open.longbridge.com/pricing)

| 작업대에서 지원하는 데이터 | Longbridge (권장) | Tencent Quotes | Yahoo Finance |
| --- | --- | --- | --- |
| 지원하는 주식 시장 | 미국, 홍콩, 상하이·선전 | 홍콩, 상하이·선전 | 미국, 홍콩, 상하이·선전 |
| 과거 일봉 | 지원 | 지원, 완료된 거래일 | 지원, 완료된 거래일 |
| 분봉과 여러 주기의 과거 데이터 | 지원 | 일봉만 지원 | 일봉만 지원 |
| 장중 시세 및 실시간 갱신 | 지원, 계정 권한에 따름 | 미지원 | 미지원 |
| 시세 구독 및 차트 실시간 갱신 | 지원, 계정 권한에 따름 | 미지원 | 미지원 |
| 장전·장후 시세 | 지원 대상 시장과 종목 | 미지원 | 미지원 |
| 가격·관심 종목·Pine 실시간 알림 | 지원 | 미지원 | 미지원 |
| 종목 정보, 뉴스, 기업 이벤트 | 지원 | 미지원 | 미지원 |
| 호가창과 개별 체결 내역 | 지원 | 미지원 | 미지원 |
| 거래 일정 및 거래소 상태 | 지원 | 미지원 | 미지원 |
| 종목 스크리너와 Pine 스크리너 | 지원 | 미지원 | 미지원 |
| 고정 샘플과 과거 데이터 백테스트 | 지원 | 지원 | 지원 |
| 가격 조정 기준 | 기본은 미조정, 일부 차트 주기는 수정주가 지원 | 미조정 | 주식 분할 조정 |
| 설정 조건 | 계좌 개설, OpenAPI 활성화 및 인증. 대상 계정에 무료 기본 시세 제공. | 가입 불필요 | 가입 불필요 |

### 가입 없이 과거 일봉 보기

설치한 작업대의 메인 차트 위에서 **시세 데이터 소스**를 열고 Tencent Quotes 또는 Yahoo Finance를 고른 뒤 `700.HK`나 `AAPL.US` 등 지원되는 종목 코드를 입력하세요. **백테스트 → 온라인 과거 시세**에서 소스와 날짜 범위를 선택할 수 있습니다. 보고서에 데이터 소스와 가격 조정 기준이 기록됩니다.

### Longbridge 시세 연결하기

1. Longbridge 앱에서 계좌를 개설합니다. [Longbridge 미국 계좌 개설 안내](https://longbridge.com/us/en/support/articles/17852034260879)
2. 계정의 OpenAPI 권한을 활성화합니다. [OpenAPI 설정](https://open.longbridge.com/docs)
3. 작업대의 **설정 → 데이터 소스 → 온라인 데이터 소스**에서 Longbridge 연결을 선택합니다. **Longbridge 계좌가 있습니다**를 선택하면 브라우저 인증을 계속할 수 있습니다. **Longbridge 계좌가 없습니다**를 선택하면 싱가포르 계좌 개설 혜택이 표시됩니다. [Longbridge 싱가포르 계좌 개설 혜택](https://sg.longbridge.com/VnDyu48KLm6qRJSS6j)

자격을 충족하는 계정에는 무료 기본 시세가 포함됩니다. 일부 고급 시세에는 별도 구독이 필요합니다. [Longbridge 시세 요금](https://open.longbridge.com/pricing)

![영어 Longbridge OpenAPI 설정 및 계좌 개설 안내](images/longbridge-setup.png)

### CSV와 모의 시세

내장 모의 시세로 차트를 열고 Pine 전략을 테스트할 수 있습니다. 자체 데이터를 쓰려면 **백테스트**에서 `time,open,high,low,close,volume` 열이 있는 CSV를 가져온 뒤 종목과 주기를 확인합니다. 결과를 비교할 때는 같은 데이터 스냅샷과 가격 조정 방식을 사용합니다.

## TradingView Pine 스크립트 가져오기

작업대를 설치하면 TradingView 게시물의 공개 Pine 소스를 읽어 로컬 스크립트 라이브러리에 저장할 수 있습니다.

1. TradingView에서 소스가 공개된 지표나 전략의 게시물 주소를 복사합니다.
2. 작업대의 **지표 및 전략 → TradingView 링크 추가**에서 주소를 붙여 넣고 가져오기를 확인합니다.
3. 가져온 지표를 차트에 표시하거나, 가져온 전략 옆의 **백테스트**를 클릭합니다.

![공개 게시물 URL이 입력된 영어 TradingView 스크립트 가져오기 창](images/tradingview-import.png)

[스크린샷의 공개 스크립트 사용해 보기](https://www.tradingview.com/script/rfqg1mLY/)

직접 작성한 코드도 사용할 수 있습니다. **Pine 편집기**에 전체 소스를 붙여 넣거나 로컬 `.pine` 파일을 여세요. 보호되거나 초대가 필요한 공개 게시물은 링크로 저장할 수 있습니다. 사용할 권한이 있는 소스를 확보하면 가져올 수 있습니다. 스크립트를 로컬에서 실행하려면 Pine 엔진과 호환되어야 합니다. [TradingView 게시 유형](https://www.tradingview.com/support/solutions/43000482573-what-are-the-different-types-of-published-scripts/)

## 차트와 연구 기록 다시 사용하기

- **자주 쓰는 차트와 스크립트를 보관하세요.** 관심 종목을 정리하고 차트를 연동하며, 봉을 하나씩 재생하고 지표와 전략을 즐겨찾기에 추가할 수 있습니다. [TradingView 요금제 비교](https://www.tradingview.com/pricing/) · [TradingView Lightweight Charts](https://github.com/tradingview/lightweight-charts)
- **보유한 데이터를 사용하세요.** CSV를 가져와 보유한 샘플을 백테스트하거나 내장 데모 시세로 새 스크립트를 시험할 수 있습니다.
- **같은 샘플로 변경 사항을 검증하세요.** 데이터를 고정하고 전략 변수나 거래 비용을 하나씩 변경한 뒤 기준 결과와 후보 결과를 비교합니다.

- **차트 연동.** 창 하나에 차트를 최대 4개 배치해 종목, 주기, 지표를 다르게 설정하고 십자선이나 시간 범위를 동기화할 수 있습니다.
- **봉 재생과 모의 주문.** 과거 봉을 하나씩 진행하며 초기 자금, 수수료와 수량을 설정합니다. 시장가 주문은 다음 봉의 시가에 모의 체결됩니다.
- **검색과 알림.** Longbridge 종목을 필터링하거나 관심 목록에서 Pine 지표 출력을 검색합니다. 로컬 서비스가 실행되는 동안 가격, 관심 목록 및 Pine 알림을 계속 감시합니다.

## 연구 프로젝트

프로젝트에 전략 버전, 종목, 당시 사용한 시세를 함께 저장할 수 있습니다. 새 대화에서도 “지난번 미국 금리 발표 때 살펴본 것”이라고 말하면 이어서 작업할 수 있습니다.

- 지난번에 끝난 테스트와 실패한 테스트를 알려 줘. 중간에 멈춘 것만 이어서 돌리고 원래 보고서는 남겨 둬.
- 최근 20일 등락률도 도움이 될까? 금리 발표를 살펴본 날짜와 맞춰서 비교해 줘. 마지막 1년은 규칙을 정한 뒤에 따로 테스트하자.
- 최대 낙폭이 줄어든 게 단지 거래가 줄어서일까? 확인된 내용과 아직 모르는 부분을 보고서와 함께 프로젝트에 적어 줘.
- 발표일을 피한 결과와 평소처럼 거래한 결과를 한눈에 비교할 수 있게 해 줘. 인터넷 없이도 열 수 있는 파일로 저장해 줘.

[프로젝트 시작 및 재개](../docs/projects.md)

## 세 가지 엔진으로 백테스트 교차 검증하기

| 엔진 | 용도 |
| --- | --- |
| **PineTS** | 현재 차트나 고정 샘플에서 호환되는 Pine 전략을 실행하고 자산 곡선, 낙폭, 모의 체결을 확인합니다. |
| **OpenPineScript** | 같은 Pine 소스, 고정 시세 데이터, 실제 입력값으로 지원되는 전략을 독립 검증합니다. 보고서에 검증 범위와 항목별 첫 차이가 표시됩니다. |
| **ML4T Backtest (Python)** | 같은 고정 샘플에서 내장 SMA 또는 EMA 교차 템플릿을 실행하고, 동등한 Pine 규칙의 결과와 비교합니다. |

전략 백테스트에서 현재 차트의 미리 보기나 저장한 결과를 봉 단위로 재생할 수 있습니다. 실행 후 자동 재생을 선택하면 계산이 끝나는 즉시 시작됩니다. 주가 캔들, 거래량, 매매 지점과 계좌 평가액이 함께 움직입니다. 전체 화면이나 캔들 전용 보기로 전환해도 재생 위치가 유지됩니다.

신호 규칙, 초기 자금, 주문 수량, 수수료, 체결 시점을 맞춘 뒤 모의 체결, 수수료, 자산 가치 등 엔진에 공통으로 제공되는 결과를 비교하세요.

주문이 체결되지 않은 이유나 종가 기준 낙폭이 봉 내부 낙폭보다 큰 이유는 [Pine 백테스트 검토 가이드](../docs/agent.md#pine-backtest-review)에서 확인할 수 있습니다.

![PineTS와 OpenPineScript의 SMA 전략 결과를 비교한 영어 독립 검증 보고서](images/independent-verification.png)

*영어 보고서에는 SMA 데모의 PineTS와 OpenPineScript 검증 결과가 표시됩니다. ML4T로 같은 샘플을 독립 실행한 최종 자산 가치도 일치했습니다.*

### 보고서 저장, 다시 열기, 비교

설치한 작업대에서 데이터 샘플을 고정하고 백테스트 결과를 저장합니다. **저장된 백테스트**에서 실행 ID로 결과를 다시 열거나 인터랙티브 HTML 보고서를 내보내 오프라인에서 볼 수 있습니다.

같은 샘플에서 기준 실행과 후보 실행을 비교해 자산 가치, 낙폭, 체결 횟수의 차이를 확인합니다.

**매개변수 및 비용 실험**에서 같은 데이터 스냅샷을 바탕으로 여러 입력값과 수수료를 비교할 수 있습니다. 진행 상황을 저장하고 나중에 이어서 실행할 수 있습니다. 보고서에는 준비 구간, 평가 구간, 전략 입력값과 비용이 기록됩니다.

<table width="100%">
  <tr>
    <th width="50%">오프라인 보고서</th>
    <th width="50%">두 실행 결과 비교</th>
  </tr>
  <tr>
    <td><a href="images/backtest-report.png"><img src="images/backtest-report.png" alt="성과 지표, 가격 차트, 자산 가치 곡선이 있는 오프라인 백테스트 보고서" width="420"></a></td>
    <td><a href="images/run-comparison.png"><img src="images/run-comparison.png" alt="동일한 시세 샘플에서 두 전략의 자산 가치 곡선을 비교한 보고서" width="420"></a></td>
  </tr>
</table>

## 에이전트 연결하기

Skills는 연구 절차를 안내합니다. 에이전트는 로컬 MCP로 작성한 Pine 스크립트를 저장하고 데이터를 고정하며, 전략을 백테스트하고 결과를 읽을 수 있습니다. 작업대 창을 닫아도 연구 명령을 실행할 수 있습니다.

| 클라이언트 | 연결 방법 |
| --- | --- |
| [Codex](https://developers.openai.com/codex/mcp/) | **설정 → Agent 연결**에서 **Codex**를 선택하고 설치한 후 출력된 `codex mcp add` 명령을 실행합니다. |
| [Claude Code](https://code.claude.com/docs/en/mcp) | **Claude Code**를 선택하고 설치한 후 출력된 `claude mcp add` 명령을 실행합니다. |
| [Qoder](https://docs.qoder.com/cli/mcp-servers) | **Qoder**를 선택하고 설치한 후 출력된 `qoder mcp add` 명령을 실행합니다. IDE에서는 STDIO로 등록할 수도 있습니다. |
| [WorkBuddy](https://www.workbuddy.cn/docs/workbuddy/From-Beginner-to-Expert-Guide/Function-Description/Connector) | **커넥터 → 사용자 지정 커넥터 → MCP 추가**에서 [설정 예시](../docs/agent.md#workbuddy)에 따라 `quant_workbench`를 등록합니다. |
| DeepSeek Harness | 프로젝트의 `skills/`를 사용하고 Harness의 MCP 클라이언트에 작업대의 로컬 STDIO 명령을 설정합니다. [MCP 설정](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/mcp/mcp-client/README.md) · [Skills 설정](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/skill/skill-filesystem/README.md) |

수동 연결 시 **설치된 작업대 실행 파일**을 명령으로, `--research-mcp`를 첫 인수로 지정합니다. 별도 작업 공간을 사용하려면 `--data-dir`와 작업 공간의 절대 경로를 추가합니다. 에이전트의 차트 제어 권한은 현재 작업대 화면에서 켤 수 있습니다. 모델 사용료는 에이전트 제공업체의 요금 정책을 따릅니다.

**새 대화에서 읽기 전용으로 먼저 확인하세요**

> 전에 금리 발표를 살펴본 프로젝트가 남아 있어? 데이터가 언제까지 있는지만 알려 줘. 새로 받거나 백테스트를 다시 돌리지는 마.

앞에서 쓴 이동평균선의 기간을 바꿔 보세요.

> EMA 기간을 5와 13에서 8과 21로 바꾸면 최대 낙폭이 줄어들까? 같은 데이터로 비교하고 결과는 둘 다 남겨 줘.

### 스킬과 MCP 사용법

“오른쪽 차트를 주봉으로 바꿔 줘”라고 하면 종목은 그대로 두고 봉 간격만 바꿉니다. 직전에 다른 백테스트도 살펴봤다면 어느 쪽을 말하는지 먼저 확인할 수 있습니다.

| 이렇게 물어보세요 | 관련 스킬 | 확인할 내용 |
| --- | --- | --- |
| 오른쪽만 SPY 일봉으로 바꿔 줘. | [작업대](../skills/quant-workbench/SKILL.md) | 오른쪽 종목과 봉 간격, 차트 간 연동 설정. |
| 내 관심 종목 중 오늘 3% 이상 떨어진 건 뭐야? | [작업대](../skills/quant-workbench/SKILL.md) | 해당 종목과 하락률, 시세를 가져온 시간. |
| 지난번에 어디까지 했지? | [프로젝트](../skills/quant-project/SKILL.md)<br>[데이터 확인](../skills/quant-data/SKILL.md) | 마지막으로 마친 작업과 빠진 데이터. |
| 기존 설정은 남겨 두고 단기선을 5에서 8로 바꿔 줘. | [Pine 작성](../skills/pine-script-authoring/SKILL.md)<br>[백테스트](../skills/quant-backtest-run/SKILL.md) | 같은 기간에 두 설정으로 거래한 내역과 최대 낙폭. |
| 발표일에 더 자주 떨어지는 거야, 아니면 변동 폭만 큰 거야? | [팩터 연구](../skills/quant-factor-research/SKILL.md) | 주가가 움직인 방향과 크기를 따로 집계한 결과. |
| 어제 돌린 거 끝났어? 남은 게 있으면 이어서 해 줘. | [작업 계획](../skills/quant-research-planning/SKILL.md) | 완료한 건수와 남은 작업. |
| 두 전략이 처음으로 다르게 거래한 지점을 찾아 프로젝트에 적어 줘. | [검증](../skills/quant-backtest-audit/SKILL.md)<br>[연구 보고서](../skills/quant-research-report/SKILL.md) | 각각의 체결 내역과 차이를 정리한 메모. |

프로젝트 만들기, 프로젝트에 쓰기, 현재 창 제어는 각각 따로 허용합니다. 창을 닫아도 이전 보고서를 볼 수 있습니다. 일괄 테스트가 중단되면 멈춘 지점부터 이어서 실행할 수 있습니다. 모든 거래는 모의 거래입니다.

<details>
<summary>작동 방식이 궁금하다면</summary>

스킬은 어떤 차트나 보고서를 가리키는지, 작업 후에 무엇을 확인할지 판단하는 데 쓰입니다. MCP는 AI와 내 컴퓨터의 GlossaQuant를 연결합니다.

[스킬 9개와 MCP 도구 96개](../skills/quant-workbench/references/mcp.md)

</details>

## 로컬 작업대 구조

브라우저는 컴퓨터에서 실행 중인 로컬 서비스에 연결됩니다. 서비스가 시세, 알림과 작업 공간을 관리하므로 브라우저를 닫은 상태에서도 MCP로 저장된 연구 기록을 사용할 수 있습니다.

```mermaid
flowchart TB
    Browser["브라우저 작업대"] <-->|HTTP| Service["로컬 서비스"]
    Desktop["macOS 데스크톱 창"] <-->|IPC| Service
    Providers["시세 제공처"] --> Service
    Service <--> Storage[("SQLite 및 저장된 보고서")]
    Service <--> Research["연구 엔진"]
    Agent["로컬 MCP와 에이전트"] <-->|STDIO| Research
    Research <--> Storage
```

## 문서

- [문서 목록](../docs/README.md)
- [내장 지표와 예제 전략](../docs/indicators/README.ko.md)
- [Longbridge 연결(중국어)](../.agents/skills/longbridge-workbench-setup/SKILL.md)
- [MCP 도구 참조(중국어)](../skills/quant-workbench/references/mcp.md)
- [아키텍처와 연구 흐름(영문)](../docs/architecture.md)
- [버전 기록(중국어)](../CHANGELOG.md)

포함된 커뮤니티 Pine 스크립트의 작성자, 출처, 라이선스는 각 소스 파일에서 확인할 수 있습니다. [GPL-3.0 전문](../public/licenses/GPL-3.0.txt)
