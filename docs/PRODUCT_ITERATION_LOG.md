# Serein 产品迭代日志

本文件记录用户可感知的产品行为变化，用于回答：改了什么、为什么改、怎样实现、如何验证，以及某个问题是否曾经修过又发生回归。

它不替代其他记录：

- Git commit：代码级变更和精确 diff。
- `CHANGELOG` / `docs/release/`：版本对外发布内容。
- `HANDOFF.md`：当前 session 的临时交接状态。
- `docs/runbooks/KNOWN_FAILURES.md`：禁止恢复的失败方案。
- `docs/runbooks/PROJECT_MEMORY.md`：跨任务的工程经验和项目记忆。

维护规则：

- 按日期倒序记录；同一天多项变化使用清晰标题区分。
- 用户可感知的功能、交互、视觉、稳定性、配置、错误处理和发布流程变化，完成验证后必须记录。
- 未完成、未提交或未经过真实平台验证的内容必须明确标注，不能写成已发布。
- 问题再次出现时，必须关联旧条目，说明是旧根因复发、保护条件被删除，还是出现了新的相邻根因。
- 只记录产品行为和关键实现边界，不复制大段代码、原始日志、密钥或隐私数据。

---

## 2026-08-18｜大纲点击定位与 Frontmatter Rich/Source 边界收敛

- 状态：失败的 `EditorView.scrollHandler`、固定两阶段测量和连续帧追逐候选均保持撤回；现改为由真实 viewport/内容尺寸反馈驱动校正。Windows Edge 151 已用用户样本验证末尾标题首击收敛并持续 8 秒稳定，Windows release WebView2 仍待用户终验；本文件所在本地提交为检查点，未发布、未 push。
- 目标：连续单击大纲时每次都跳到目标标题；含 YAML Frontmatter 的文件在 Rich/实时预览中只显示属性条，在 Source/源码中只显示原始 YAML，不再同时显示两种表达。
- 用户事实修正：用户明确确认 `v1.mp4` 中只有连续大纲点击，没有滚轮或触摸板输入。2026-08-11 的“滚轮泄漏解释视频”归因不成立；大纲 wheel containment 只能作为独立输入边界保护，不能证明点击跳转已修复。
- `v2.mp4` 反馈：上一轮一次性 `requestMeasure + lineBlockAt()` 比原行为明显改善，但同一大纲项仍会依次立即落到目标之前的不同标题，重复点击后逐步接近并最终准确；问题不是跳转慢，也不是点击丢失。
- 后续 Windows 反馈：固定“两阶段 `requestMeasure`”仍有偏差。源码行号、heading identity 和 selection 继续准确；失败点是第二阶段仍可能处在 WebView2 尚未完成 Rich viewport/height map 更新的测量周期，而且 `lineBlockAt()` 对齐的是抽象文档高度，不是用户看到的标题文字坐标。
- 最新 Windows 反馈：连续测量候选会先瞬间到达正确标题，随后立刻跳到其他位置。第一次 `lineBlockAt()` 已经完成有效 reveal；错误来自后续最多六轮测量仍反复写同一 `.cm-scroller.scrollTop`。`coordsAtPos()` 在目标尚无对应 DOM 时也可能返回估算坐标，旧条件把“有坐标”误当成“真实渲染”，并与 CodeMirror 自身的 scroll-anchor 校正竞争。
- 大纲误差：heading identity、当前 CodeMirror 文档解析和 selection 命令正常；一次性绝对 `scrollTop` 使用尚未进入真实目标 viewport 的离屏高度估算。完全虚构的分结构样本证明误差方向不统一：普通短段落/列表首击稳定，密集标题首击额外偏约 `+16px`，独立引用约 `+40px`，代码块约 `-51px`，第二次点击才全部回到同一稳定基线；完整测量前后总高度分别出现标题 `12,588→18,044px`、引用 `14,878→21,339px`、代码 `20,625→11,598px`。因此不能用一套标题像素或单向补偿解释所有文件。
- 失败候选与撤回原因：曾尝试把 selection 与 `EditorView.scrollIntoView(...)` 放入同一个 transaction，再用只匹配 `y: start / yMargin: 56` 的 `EditorView.scrollHandler` 写 `view.scrollDOM`。用户实测效果更差。源码复核确认 handler 运行在 CodeMirror 自身测量/滚动收敛循环内部，并不是“目标 viewport 已完全稳定后的回调”；`coordsAtPos()` 此时仍包含离屏虚拟高度估算，而返回 `true` 又会跳过 CodeMirror 默认滚动处理，因此该方向已完整撤回。
- 当前控制动作：selection 后仍只写唯一滚动 owner `view.scrollDOM`。初次以及 `.cm-scroller` 的 `scrollend`、正文实际尺寸变化反馈到达时，以 `visibleRanges + coordsAtPos()` 判断标题文字是否真的处于 DOM 视口；只有不可见时才用 `lineBlockAt()` 推进。目标一旦可见就不再写滚动，但监听短期保留，以便真实高度变化造成回跳时继续校正。校正最多 16 次；用户滚轮/触摸、正文点击或键盘、失焦、窗口缩放、新 reveal、文档变化和编辑器销毁都会取消旧闭环。旧 WebView2 不支持 `scrollend` 时才退回 `scroll` 反馈。没有毫秒延时、直接 `requestAnimationFrame`、`scrollHandler`、模式切换、正文 wheel 补偿、固定结构像素、外层滚动或第二滚动容器；`revealSourceRange` 仍保持一次测量。
- Frontmatter 根因：单编辑器同时显示 Rich 属性条，并在 selection 位于 Frontmatter 时把原始 YAML 从隐藏态切回可见；新文件初始 selection 通常为 `0`，因此打开文件即出现“属性条 + YAML”。该行为从 text-buffer 架构早期就存在，属于旧 Rich 能力迁移时未锁定独占显示边界和缺少直接回归覆盖，不是第二个编辑器实例。
- Frontmatter 控制动作：Rich 始终把完整 Frontmatter 源码作为一个原子隐藏范围；进入 Rich 或打开文件时，若 selection 完全位于 YAML 内则移到正文起点。属性条仍编辑同一份 Markdown YAML；Source 不显示属性条并保留完整原始 YAML。设置关闭属性条时，Rich 仍不泄露 YAML 源码。
- 保护边界：未改 YAML parser、保存格式、Vault 标签索引、`status: active/inactive`、属性条 tags/aliases/status 写回、链接、代码块、表格、图片、撤回和文件 IO。
- 验证：在 Windows Edge 151、1376×874、干净 Vite 和同一用户样本中，从中部 `vibe` 冷跳到末尾 `sipeed_wiki`，selection 始终正确，首击在 800ms 内完成真实高度收敛，之后 8 秒目标持续可见且没有回跳；中部 `多路并行查 Bug` 首击稳定。真实样本至少消耗 13 次有效反馈校正，因此有限上限设为 16，而不是继续猜固定延时。`git diff --check` 通过；最终 `npm run typecheck` 被本地 `node_modules` 缺少 `@codemirror/view` 阻断，未重装依赖，未跑完整 `npm test` 或生产 build。Windows Edge 是比 Linux Chromium 更接近 WebView2 的同引擎证据，仍不替代用户 release 终验。期间确认 stale HMR 会继续提供旧模块，测试脚本还曾未关闭 CDP target；本轮所有 Edge/Vite 进程和端口已释放，后续浏览器测试必须使用一次性 profile 并按精确进程清理。
- 关键文件：
  - `apps/serein-desktop/src/components/MarkdownTextBufferEditor.tsx`

## 2026-08-11｜大纲滚轮不再带动正文

- 状态：已实现；Linux Chromium 自动化通过；Windows WebView2 待验证；未提交。
- 目标：鼠标位于左侧大纲时，滚轮或触控板只能滚动大纲；大纲到达边界后不得继续带动正文。
- 用户现象：鼠标停在大纲“规则”附近时，正文持续反向经过 `AGENTS → Serein → vibe → PT160 → NanoUPS`，看起来像大纲定位后不断弹走。
- 误差定位：大规模点击压力样本在 8 秒内保持稳定，未支持“标题身份错误”或“Rich Edit 高度持续重测”假设；视频中的连续匀速移动更符合大纲滚动链泄漏到仍持有焦点的正文。
- 实现方式：
  - 大纲面板在自身可以滚动时保留原生滚动。
  - 到达顶部或底部时阻止纵向滚动继续传播。
  - 左侧滚动容器增加 `overscroll-behavior-y: contain`，约束 WebView2 原生滚动链。
  - 不修改 `.cm-scroller` 的正文滚动所有权，不增加正文补滚或重复 `requestAnimationFrame`。
- 验证：
  - 大纲中段滚动：大纲位置发生变化，正文位移为 `0`。
  - 大纲到底后继续滚动：正文位移仍为 `0`。
  - `npm run typecheck`、`npm run test`（12/12）、`npm run build`、`git diff --check` 均通过。
- 回归关系：与 [2026-08-07｜长文档高速反向滚动短暂空白 / 滚动所有权分裂](runbooks/KNOWN_FAILURES.md#2026-08-07长文档高速反向滚动短暂空白--滚动所有权分裂) 属于相邻滚动边界问题，但不是恢复了双滚动 owner；此前回归覆盖了正文和大纲点击，没有覆盖“焦点仍在正文时，从大纲边界继续滚轮”。
- 关键文件：
  - `apps/serein-desktop/src/features/vault-sidebar/VaultSidebar.tsx`
  - `apps/serein-desktop/src/styles.css`

## 2026-08-10｜Rich Edit 长文和表格能够稳定滚动到底

- 状态：已合入 `c44a0b4`；Linux Chromium 自动化通过；Windows WebView2 实体滚轮待验证。
- 目标：长文档以及创建表格后的 Rich Edit 可以一次抵达真实底部，不再到底后回弹。
- 用户现象：向下滚动时看似已经到底，随后滚动位置又被向上推回；表格是常见触发场景。
- 根因：CodeMirror 对视口外自动换行长段落的高度估算偏低。新段落进入视口后，`scrollHeight` 持续增长，原来的“底部”被向后推。
- 实现方式：使用 CodeMirror `WidgetType.estimatedHeight`，按实际内容宽度、行高和字体测量为离屏长段落提供估算；进入视口后仍由 CodeMirror 实测接管。
- 验证：中文、英文、Rich 表格、窄视口和 Plain Edit 的初始/最终高度误差收敛到约 `3–5px`；输入、撤销、selection 和 viewport 路径正常。
- 回归保护：正文仍只由 `.cm-scroller` / `view.scrollDOM` 持有滚动，不允许用 wheel 拦截、程序补滚、全量渲染或私有 CodeMirror API 掩盖高度误差。
- 关键文件：
  - `apps/serein-desktop/src/components/MarkdownTextBufferEditor.tsx`
  - `HANDOFF.md`

## 2026-08-07｜正文统一为单一 CodeMirror 滚动所有权

- 状态：已合入 `c44a0b4`。
- 目标：长文高速反向滚动、大跨度大纲跳转和 Undo/Redo 不再出现空白、跳变或两套视口互相修正。
- 根因：外层 `.editor-surface` 和 CodeMirror `.cm-scroller` 曾经分裂滚动职责，虚拟视口与真实滚动位置不一致。
- 实现方式：`.editor-surface` 只负责裁剪；`.cm-scroller` / `view.scrollDOM` 成为唯一正文滚动 owner；大纲使用当前 heading identity 和原生 `EditorView.scrollIntoView(...)`。
- 验证边界：连续大跨度反向滚动必须始终存在可视行，并断言外层 `scrollTop === 0`、CodeMirror `scrollTop` 随视口变化。
- 详细失败路径：`docs/runbooks/KNOWN_FAILURES.md` 中“2026-08-07｜长文档高速反向滚动短暂空白 / 滚动所有权分裂”。

## 2026-07-13｜大纲 selection 与真实滚动容器对齐

- 状态：历史方案；2026-08-07 的单一 CodeMirror 滚动协议已取代当时的实现方式。
- 目标：连续点击不同大纲标题时，selection 与 viewport 必须到达同一目标。
- 用户现象：selection 已变化，但正文短暂跳动后仍停在旧标题；Windows WebView2 比 Chromium 更容易出现。
- 当时根因：CodeMirror 自身不持有真实滚动条，却调用 `EditorView.scrollIntoView` 跨层推动外部滚动容器。
- 当时实现：通过 `lineBlockAt()` / `documentTop` 测量后写外层 `.editor-surface.scrollTop`，连续命令只保留最后一次测量。
- 后续修正：2026-08-07 将滚动 owner 收回 CodeMirror；本条只用于解释历史，不得恢复旧的外层滚动方案。
- 详细失败路径：`docs/runbooks/KNOWN_FAILURES.md` 中“2026-07-13｜大纲 selection 与真实滚动容器分裂”。
