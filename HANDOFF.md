# HANDOFF.md

最后更新：2026-08-18 19:10 CST
当前分支：main（本文件所在提交是本轮检查点；提交前基线 `c44a0b4`）
当前任务：大纲 reveal 与 Frontmatter Rich/Source 边界候选已收口并提交，等待用户生成 Windows release `.exe` 终验。

## 当前在做什么

- 用户明确纠正：`docs/images/v1.mp4` 和 `v2.mp4` 中只有连续单击大纲，没有滚轮或触摸板输入；2026-08-11 的 wheel 泄漏归因不能解释该视频。
- `v2.mp4` 中同一目标每次都立即跳转，但先后落在目标之前的不同标题，重复点击后逐步接近并最终准确。heading identity、当前 CodeMirror 文档解析和 selection 正常；分结构测量已证明误差来自目标 viewport 尚未渲染时的 Rich height map，而且标题/引用/代码的误差方向并不相同。
- 第二轮 `EditorView.scrollHandler`、固定两阶段 `requestMeasure` 和连续帧追逐候选均保持撤回。最终候选以 `scrollend`/正文 ResizeObserver 的真实反馈驱动下一次检查；只有目标未真实可见时才用 `lineBlockAt()` 写 `view.scrollDOM`，可见后只读监听回跳。最多 16 次有效校正，用户输入、失焦、窗口缩放、新 reveal、文档变化和编辑器销毁都会取消旧闭环。
- Windows Edge 151 已复现并验证最终候选：从 `vibe` 冷跳末尾 `sipeed_wiki`，首击在 800ms 内收敛，持续 8 秒稳定；中部 `多路并行查 Bug` 首击稳定。该证据更接近 WebView2，但不等于 Windows release Tauri 壳终验。
- Frontmatter 根因已定位：Rich 属性条显示时，`frontmatterActive` 又会因新文件初始 selection 位于 `0` 而展开原始 YAML，形成两种表达同时显示。
- Frontmatter 候选保持不变：Rich 把完整 Frontmatter 作为原子隐藏范围；打开文件或进入 Rich 时，若 selection 完全位于 YAML 内则移到正文起点。Source 保留原始 YAML且不显示属性条；tags/aliases/status 仍写回同一 Markdown buffer。
- 工作区当前约 39 项 dirty WIP，包含此前未提交的数据安全/外部文件冲突和 Skill 迁移；本轮源码只改 `MarkdownTextBufferEditor.tsx`，禁止批量暂存、覆盖或回滚。
- 本轮长期经验已追加到 `PROJECT_MEMORY.md`，大纲事件反馈闭环已沉淀到 `serein-editor-regression-control` 的独立 reference 和 eval；该 Skill 是基于真实用户反馈的可用草案，未做新旧版量化 benchmark。

## 已经试过的方案和结果（含失败的）

- 首次把 `v1.mp4` 归为点击后的持续漂移，320 章节压力样本在 Linux Chromium 连续 8 秒稳定，已撤回“跳转后延迟漂移”的解释。`v2.mp4` 后确认真实现象是每次点击立即落错、重复点击逐步收敛，两者不是同一时间模型。
- 第二次把视频归为大纲 wheel 泄漏；用户明确说明没有任何滚轮/触摸板输入，该归因已被事实推翻。现有 wheel containment 可保留为独立保护，但不是本次点击修复。
- 只把 `focus()` 移到 `scrollIntoView` 前的候选已由用户 Windows release 实测失败，已删除，没有继续堆 focus/延时补丁。
- 一次性 `requestMeasure + lineBlockAt()` 直接写 `view.scrollDOM.scrollTop` 的候选由用户 Windows release 实测“明显改善但偶发仍错”；`v2.mp4` 证明它只让高度图逐次收敛，没有根治首击定位。第二轮方案更差后，当前已恢复到这一版作为较好基线。
- “selection 与正式 scroll target 同 transaction，再由范围受限 `EditorView.scrollHandler` 写 `.cm-scroller`”的第二轮候选效果更差，已撤回。错误在于把 scroll handler 当成 viewport 完全稳定后的回调；它实际位于 CodeMirror 内部测量/滚动循环中，读取的 DOM 坐标仍带离屏虚拟高度估算，返回 `true` 还会跳过默认滚动处理。
- 分结构反证使用完全虚构文档：普通短段落/列表首击稳定；密集标题首击额外偏约 `+16px`，独立引用约 `+40px`，代码块约 `-51px`，第二次点击收敛。全文初始/最终高度也同时存在正向和反向误差，排除了“只补标题固定高度”的方案。
- 固定两阶段候选虽在普通段落、H1–H6、列表、引用、代码块五组 Chromium 样本中到达当时基线，仍被后续 Windows 用户反馈“还有偏差”推翻，不能再称为完成。
- 初版 DOM 校正只在首次取得 `coordsAtPos()` 后修正一次；干净密集标题样本中首击 `scrollTop=8197`、第二击 `8208`，证明它仍在高度图更新前过早停止。当前改为连续两个独立测量周期稳定；干净端口复测首击、第 2/3 击均为 `8208`。
- 上述连续像素校正候选被最新 Windows 结果推翻：第一次 `lineBlockAt()` 已正确 reveal，但后续最多六轮仍重复写 `.cm-scroller.scrollTop`；`coordsAtPos()` 即使目标尚无真实 DOM 也可能给出估算坐标，旧实现误把非空坐标当作真实渲染，并与 CodeMirror scroll-anchor 校正竞争，形成“先正确后跳走”。当前修正先检查 `visibleRanges` 和真实滚动视口；目标可见后不再写滚动。
- 一度连续多轮浏览器结果完全不变，后用 HTTP 直接检查发现旧 Vite 仍提供 `MaxMeasurements = 3`；相关结果属于 stale HMR 测试夹具假反馈。最终验证由同一临时进程启动干净 Vite 和 Chromium 后重跑。
- 本轮又遇到同类 stale HMR：源码已变更但 5198 仍提供旧 measurement 循环；停止并干净重启 Vite、用 HTTP 核对在线模块后，Windows Edge 才反映新逻辑。以后改 reveal 后必须先核对在线源码。
- Windows Edge 测试脚本曾每轮创建新 target 但未可靠关闭，累计打开约 20 个页面，用户已手动关闭。后续改为无界面 Edge、记录精确 PID 并整体终止；本轮 Edge PID、Vite session 和 9338/5198 端口均已确认释放。复用 profile 会恢复标签页，后续必须使用一次性 profile。
- 2026-07-13 旧方案直接写外层 `.editor-surface.scrollTop`，已被 2026-08-07 单一 CodeMirror scroll owner 架构取代，禁止恢复。
- Frontmatter 的 selection-active 展开逻辑从 text-buffer 架构早期就存在；属性条加入后没有把“Rich 与 Source 独占显示”写成门禁，属于旧能力迁移缺口和直接 UI 覆盖不足，不是第二个编辑器实例。

## 下一步计划（3-5条actionable)

1. 用户在 Windows PowerShell 重新生成 release，按纯单击路径复测 `sipeed_wiki`、相邻末尾标题和中部标题；不要混入滚轮/触摸板输入。
2. 同一安装包打开带 `tags/aliases/status` 的文件：Rich 只见属性条，Source 只见完整 YAML，来回切换不丢状态。
3. 若 Windows 首击仍错，记录首击实际可见标题、目标标题、系统显示缩放和窗口宽度；不要先继续扩大估高公式或恢复 `scrollHandler`。
4. 用户确认后再把产品日志状态改为 Windows 已验证；外部文件冲突/working-copy 数据安全 WIP 另开闭环。

## 关键文件路径（相对路径，一行一个）

apps/serein-desktop/src/components/MarkdownTextBufferEditor.tsx
docs/images/v1.mp4
docs/images/v2.mp4
docs/PRODUCT_ITERATION_LOG.md
docs/runbooks/KNOWN_FAILURES.md
docs/runbooks/PROJECT_MEMORY.md
.agents/skills/serein-editor-regression-control/SKILL.md
.agents/skills/serein-editor-regression-control/references/recurrence-control.md
.agents/skills/serein-editor-regression-control/references/outline-reveal-convergence.md
.agents/skills/serein-text-buffer-stability/SKILL.md
HANDOFF.md

## 当前验证状态

- preflight：已运行；项目根目录正确，确认 39 项 dirty WIP。
- 第二轮 `scrollHandler` 候选：Windows 用户实测效果更差，已撤回。
- 最终事件驱动候选：Windows Edge 151 + 用户样本中，末尾 `sipeed_wiki` 首击在 800ms 内收敛并稳定 8 秒；中部标题首击稳定。selection 全程正确。
- `git diff --check` 通过。最终 `npm run typecheck` 被本地 `node_modules` 缺少 `@codemirror/view` 阻断；没有自动重装依赖。更早候选的 typecheck 通过不能替代最终候选。
- `npm run test` 12/12 和 `npm run build`（4280 modules）是更早候选的结果；按用户偏好，本轮未重跑慢速完整测试和生产构建。
- Frontmatter 直接 UI 自动化：未运行；按用户要求由 Windows release 实测。
- Windows Tauri release `.exe` / WebView2 连续点击和 Frontmatter 显示：仍待用户终验，不能称为已发布完成。
- 测试资源：Windows Edge 调试进程、Vite 服务和 9338/5198 端口均已释放，没有保留测试页面或后台服务。
- 本文件所在本地 commit 是本轮检查点；未 tag、未 push，GitHub 不会显示本轮变更。

## 还没搞清楚的问题

- Windows release WebView2 是否与 Windows Edge 151 的事件顺序完全一致，仍需最新安装包实测；当前结果是高相关证据，不是最终用户验收。
- Frontmatter 原子隐藏后，用户实际 Rich/Source 来回切换、属性条编辑和空正文文件体验仍待 Windows 验证。
- Linux Chromium 可证明同构逻辑，但不能解释 WebView2 的最终调度差异，也不能代替用户结果。
- 当前约 39 项 dirty WIP 中，外部文件冲突、working-copy、Skill 迁移和文档变更各自完成度不同，提交前必须逐项审查。
