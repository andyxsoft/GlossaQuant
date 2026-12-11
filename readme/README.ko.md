<p align="center">
  <img src="../src-tauri/icons/icon.png" width="80" height="80" alt="GlossaQuant 앱 아이콘">
</p>

<h1 align="center">GlossaQuant</h1>

<p align="center"><strong>TradingView Pine Script 전략을 검증하는 무료 로컬 백테스트 작업대</strong></p>

<p align="center">
  <a href="../README.md">English</a> · <a href="README.zh-CN.md">简体中文</a> · <a href="README.zh-TW.md">繁體中文</a> · <a href="README.ja.md">日本語</a> · <strong aria-current="page">한국어</strong>
</p>

## 기능 비교

| 용도 | GlossaQuant | TradingView | Backtrader<br><sub>오픈 소스</sub> | Freqtrade<br><sub>오픈 소스</sub> |
| --- | --- | --- | --- | --- |
| **시세와 차트** | Longbridge 실시간 시세, Tencent/Yahoo 일봉, CSV<br>연동 차트와 최대 4개 창 | 시세, 관심 목록, 차트 레이아웃 | 데이터 피드와 Python 차트 | 암호화폐 캔들과 FreqUI |
| **지표와 스크립트** | 호환 Pine v5/v6<br>편집기, 예제, 공개 스크립트 가져오기, Pine 스크리너 | Pine 편집기와 커뮤니티 스크립트 | Python 지표와 전략 | 암호화폐용 Python 전략 |
| **백테스트와 조정** | 시세 고정, 전략 초안 비교, 매개변수·비용 실험 재개 | 전략 보고서, 요금제별 심층 백테스트 | 이벤트 기반 백테스트와 최적화 | 백테스트와 Hyperopt |
| **검증과 보관** | 자산 곡선, 낙폭, 모의 체결 내역<br>독립 검증과 오프라인 HTML | 전략 지표, 거래 내역, 내보내기 | 분석기와 맞춤 보고서 | 결과 저장과 체결 내역 내보내기 |
| **알림과 거래** | 가격·관심 목록·Pine 알림<br>봉 리플레이 모의 주문 | 알림, 모의 거래, 브로커 연동 | 브로커 어댑터 | 모의 실행과 실거래 봇 |
| **에이전트 및 API** | 로컬 MCP로 저장 시세, 전략 초안, 백테스트, 보고서 사용 | 공식 MCP(요금제별 한도) | Python API | REST API와 FreqUI |

<details>
<summary>비교에 사용한 공식 문서</summary>

- TradingView · [요금제와 기능](https://www.tradingview.com/pricing/) · [전략 보고서](https://www.tradingview.com/support/solutions/43000764138-tradingview-strategy-report-how-to-start/) · [보고서 내보내기](https://www.tradingview.com/support/solutions/43000613680-how-to-export-strategy-data/) · [브로커 연결](https://www.tradingview.com/support/solutions/43000784715-finding-your-perfect-broker-on-tradingview/) · [MCP](https://www.tradingview.com/mcp/docs/)
- [Backtrader](https://www.backtrader.com/docu/cerebro/) · [Live Trading](https://www.backtrader.com/docu/live/live/)
- [Freqtrade](https://www.freqtrade.io/en/stable/) · [Backtesting](https://www.freqtrade.io/en/stable/backtesting/)

</details>

**[설치 후 실행](#브라우저에서-glossaquant-실행)** · [소스에서 실행](#소스에서-프런트엔드-실행) · [에이전트 연결](#skills-및-mcp) · [문서 보기](#문서)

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

GlossaQuant는 로컬 서비스를 실행하고 기본 브라우저에서 전체 작업대를 엽니다. 설치 프로그램은 소스를 내려받고, 부족한 빌드 도구와 프로젝트 의존성, 연구 엔진을 설치한 뒤 바로가기를 만듭니다.

인터넷 연결이 필요합니다. macOS에서 Apple 명령줄 도구 설치를 요청할 수 있습니다. Windows에서 C++ 빌드 도구나 Windows SDK를 설치하려면 관리자 승인이 필요할 수 있습니다.

**macOS 13.5+**

```sh
bash -o pipefail -c 'curl -q -fsSL --proto =https --proto-redir =https https://raw.githubusercontent.com/andyxsoft/tradingview-free-backtester/main/scripts/install.sh | sh'
```

**Ubuntu 24.04 Desktop**

```bash
bash -o pipefail -c '
  if ! command -v curl >/dev/null 2>&1; then
    apt=()
    if (( EUID != 0 )); then apt=(sudo); fi
    "${apt[@]}" apt-get update &&
      "${apt[@]}" apt-get install -y ca-certificates curl || exit 1
  fi
  curl -q -fsSL --proto =https --proto-redir =https https://raw.githubusercontent.com/andyxsoft/tradingview-free-backtester/main/scripts/install.sh | sh
'
```

**Windows 11 x64(PowerShell)**

```powershell
& ([scriptblock]::Create((Invoke-WebRequest -UseBasicParsing -ErrorAction Stop 'https://raw.githubusercontent.com/andyxsoft/tradingview-free-backtester/main/scripts/install.ps1').Content))
```

### 기본 설치 경로

| 운영체제 | 새 설치 경로 | 실행 방법 |
| --- | --- | --- |
| macOS | `~/Applications/` | Finder에서 **GlossaQuant Browser.app**을 엽니다. **GlossaQuant.app**은 같은 작업대를 데스크톱 창에서 엽니다. |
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

macOS는 `~/Applications`에 두 앱의 링크를 만듭니다. Ubuntu의 기본 바로 가기는 `~/.local/share/applications/quant-workbench.desktop`이며, `XDG_DATA_HOME`을 설정하면 그 아래 `applications/` 디렉터리에 생성됩니다. Windows 시작 메뉴 바로 가기는 `%APPDATA%\Microsoft\Windows\Start Menu\Programs\GlossaQuant.lnk`에 있습니다.

소스가 있다면 저장소 루트에서 운영체제에 맞는 명령으로 설치할 수 있습니다.

| 운영체제 | 명령 |
| --- | --- |
| macOS | `sh scripts/setup.sh` |
| Ubuntu | `sh scripts/setup-linux.sh` |
| Windows | `powershell -NoProfile -ExecutionPolicy Bypass -File .\scripts\setup-windows.ps1` |

</details>

## 소스에서 프런트엔드 실행

독립 프런트엔드에서는 내장 데이터나 CSV로 차트와 Pine 백테스트를 사용할 수 있습니다. 실시간 시세, 저장된 연구 기록과 MCP는 위에서 설치한 브라우저 작업대에서 사용할 수 있습니다.

저장소를 복제한 뒤, 해당 디렉터리에서 Node.js 22.20 이상으로 아래 명령을 실행합니다.

```sh
npm ci --include=optional
npm run dev
```

1. 터미널에 표시된 로컬 주소를 엽니다.
2. **지표 및 전략 → 전략 예제**에서 **EMA 교차 백테스트**를 선택합니다.
3. **차트 전략**에서 전략 옆의 **백테스트**를 클릭해 자산 곡선, 낙폭과 모의 체결을 확인합니다.

`npm run build`로 프런트엔드 빌드를 생성할 수 있습니다.

## Skills 및 MCP

**설정 → 에이전트 연결**에서 Codex 또는 Qoder 설치 명령을 복사합니다. 네 가지 Skill을 설치하고 `quant_workbench`의 STDIO 등록 명령을 표시합니다.

로컬 MCP로 시세를 고정하고 백테스트를 실행하고 보고서를 읽을 수 있습니다. 현재 차트를 조작하려면 작업대에서 에이전트 제어를 활성화합니다.

- [작업대 연결](../skills/quant-workbench/SKILL.md) · [Pine 스크립트 작성 및 검토](../skills/pine-script-authoring/SKILL.md) · [백테스트 실행](../skills/quant-backtest-run/SKILL.md) · [백테스트 검증](../skills/quant-backtest-audit/SKILL.md)

설치된 프로그램은 `--agent-setup codex` 또는 `--agent-setup qoder`도 지원합니다. MCP 실행 옵션은 `--research-mcp`이며 별도 작업 공간을 쓸 경우 등록 명령에 `--data-dir`을 유지합니다.

## 문서

- [문서 목록](../docs/README.md)
- [내장 지표와 예제 전략](../docs/indicators/README.ko.md)
- [Longbridge 연결(중국어)](../.agents/skills/longbridge-workbench-setup/SKILL.md)
- [MCP 도구 참조(중국어)](../skills/quant-workbench/references/mcp.md)
- [아키텍처와 연구 흐름(영문)](../docs/architecture.md)
- [버전 기록(중국어)](../CHANGELOG.md)

포함된 커뮤니티 Pine 스크립트의 작성자, 출처, 라이선스는 각 소스 파일에서 확인할 수 있습니다. [GPL-3.0 전문](../public/licenses/GPL-3.0.txt)
