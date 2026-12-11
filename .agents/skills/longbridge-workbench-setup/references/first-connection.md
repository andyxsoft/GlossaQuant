# 长桥首次连接与常见问题

## 获取 App

已有 `GlossaQuant.app` 就直接启动。只有源码时，在 macOS 安装 Apple 命令行工具、Rust 和 Node.js 22.20 或以上版本，在项目根目录运行：

```bash
npm ci
npm run desktop:build
```

默认构建产物为 `src-tauri/target/release/bundle/macos/GlossaQuant.app`。若设置了自定义 Cargo 目标目录，以构建输出为准。长桥行情和本机缓存通过 macOS App 使用，浏览器演示用于图表和脚本体验。

## 注册 OAuth 客户端

尚未开户时，可在 **设置 → 数据接入 → 在线数据接入 → 长桥使用说明** 查看官方开户入口。 [长桥美国站](https://longbridge.com/us/) · [美国站开户说明](https://longbridge.com/us/en/support/articles/17852034260879)

开立长桥证券账户后，登录长桥开发者中心完成开发者认证并开通 OpenAPI。开通后可先用基础美股行情和 `AAPL.US` 验收，再按需确认其他市场的行情权限。已有可用的 OpenAPI OAuth Client ID 时直接使用。 [长桥开发者中心](https://open.longbridge.com/dashboard) · [平台开通说明](https://open.longbridge.com/zh-CN/docs) · [行情权限](https://open.longbridge.com/zh-CN/docs/quote/overview)

从首次连接提示或 **设置 → 数据接入 → 在线数据接入** 点 **连接长桥**。App 优先复用本机已有授权。如需新授权，App 调用长桥官方注册接口，保存本机客户端信息，再通过系统浏览器打开长桥授权页。要指定已有 Client ID，可在同一设置页选 **使用已有 Client ID**，填写后点 **开始授权**。在长桥官方页面登录并确认授权。行情接入只需基础授权，账户读取和交易权限可留空。 [长桥 OAuth 说明](https://open.longbridge.com/zh-CN/docs/getting-started#认证方式)

## 排查授权与行情

| 情况 | 可以检查什么 |
| --- | --- |
| App 提示未授权或浏览器授权超时 | 从 **设置 → 数据接入 → 在线数据接入** 重新连接，检查浏览器是否允许打开长桥及返回本机 `localhost:60355`。已注册但待授权的客户端会在重试时继续使用。 |
| 其他长桥工具已登录，工作台仍提示授权 | 用本 App 单独完成一次授权。工作台通过现行 SDK 使用 `~/.longbridge/openapi/tokens` 缓存，并沿用可用的旧版 `~/.longport/openapi/tokens` 缓存。 |
| 能看历史，订阅失败或无实时推送 | 检查开发者中心的 OpenAPI 行情权限、标的市场和交易时段。长桥券商客户端的行情权限与 OpenAPI 权限独立。港股基础 BMP 行情支持延迟报价，实时推送取决于 OpenAPI 行情权限。 [长桥行情权限](https://open.longbridge.com/zh-CN/docs/quote/overview) |
| 已有缓存，提示网络异常 | 工作台默认使用全球域名。中国内地用户可在 **设置 → 数据接入 → 在线数据接入 → 长桥 API 域名** 切换到中国内地域名，重启工作台后生效。两条线路可以共用已有 SDK 授权。 [长桥接入点](https://open.longbridge.com/zh-CN/docs/getting-started#api-host) |
| 已有传统 API Key 配置 | 此版本 SDK 支持从 App 进程环境读取 `LONGPORT_APP_KEY`、`LONGPORT_APP_SECRET`、`LONGPORT_ACCESS_TOKEN`，并优先使用完整的传统凭据。Finder 启动的 App 通常不会继承当前终端的环境。首次配置优先走 App 的 OAuth 流程。 |

本机诊断脚本只检查配置变量、工作台配置文件、SDK 缓存条目和行情库文件是否存在。 `false` 表示未找到，`null` 表示无法判断。App 的行情库位于 `~/Library/Application Support/local.trading.workbench/market.sqlite3`。
