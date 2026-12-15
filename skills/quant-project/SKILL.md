---
name: quant-project
description: 在 GlossaQuant 找回研究项目与固定版本，或按要求整理项目。适用于「昨天研究到哪了」「打开那份议息研究」「把这份结果留进去」。
metadata:
  version: "2026.12.15.2"
---

# 项目选择和固定证据

先从主题、标的和最近一次成功操作定位项目。有两个候选时说出日期或标的让用户区分。「接着看」先报进度与未完成项，明确要求后才续跑或写入。

先用 quant_workbench 的 `get_workbench_capabilities` 核对 workspace_directory、项目工具和权限。用户说“这个项目”时，有窗口许可才读 `get_project_context`。窗口关闭、编辑中、历史版本或同时命中多项时，用 `list_research_projects` 筛选并确认范围。不要默认最近一个。只读解释不需要写入许可。

`get_project_overview` 查项目问题、成员、资产、最新任务和结论。需要明细时用 `get_research_project` 指定 revision、section 并翻页。用户要求在界面展示时从 `get_workbench_views` 取得 page_id 和 view_revision，在 `open_project.target` 传 page_id、expected_view_revision。切换失败保留用户编辑。

创建与项目写入由工作台分别授权。新项目用 `create_research_project`，因子定义及适用标的用 `revise_research_project`。用 `link_project_evidence` 将 draft 的 id 和 revision、snapshot 的 id 固定到清单，区分 baseline、candidate、control。已有运行只加引用。移出清单保留历史。

每次写带 project_id、expected_revision、唯一 request_id。断线重放相同参数，后续动作换请求号。版本冲突先重读，禁止覆盖别人的修订。因子交给 quant-factor-research，跨脚本批量运行交给 quant-research-planning。
