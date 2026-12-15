# 学习诊断

诊断把「学习记录」变成「下一步该做什么」，并对调度做相应调整。核心原则：

- **数字由代码算，模型只做语义判断**。报告里出现的每个统计量都必须能由导出文件重算出来。
- **规则可回溯**。任何结论都能指向一条具体规则与阈值。
- **AI 不参与打分与排序**。分层、优先级、配额全部是确定性算法。

## 0. 实现位置

| 层 | 位置 | 职责 |
| --- | --- | --- |
| 算法 | `core/diagnose.go` | 分层、评分、配额、混淆候选，全部是纯函数 |
| 单测 | `core/diagnose_test.go` | 逐条钉住本文阈值，含性能护栏 |
| 入口 | `core/wasm/main.go` | 注册 `diagnose` 方法 |
| 调用 | `www/js/diagnosis.js` | 只做字段映射与调用，不含算法 |
| 页面 | `www/js/app.js` `renderDiagnosis()` | 排版与解释 |

**为什么算法在 Go 里**：同一套规则如果 JS 与 Go 各写一份，Android 与桌面端迟早给出不同
诊断。JS 侧只保留调用层，改名或改字段不会影响规则本身。

## 1. 目标与边界

**做**：

- 判断哪些词是「假掌握」「反复错」「单次脆记」「逾期待救」。
- 从历史误选中提取「把 A 认成了 B」的混淆关系。
- 给出每日新词 / 复习配额与优先复习清单。
- 用自然语言说明「为什么是这些词」，供人阅读。

**不做**：

- 不预测考试分数，不给出「效率提升 X%」这类无依据数字。
- 不让模型计算或陈述任何统计数值。
- 不改动用户的历史作答记录；诊断只读取，调度才写入。

## 2. 数据来源与派生指标

来源：`progress`、`wrong`、`daily`、`analyses` 与词库。

单词语义字段从 `progress.word_id` 反查词库补齐（`word` / `phonetic` / `pos_label` / `meaning` / `rank`）。

每个词计算：

| 指标 | 公式 | 说明 |
| --- | --- | --- |
| `seen` | `progress.seen_count` | 作答次数 |
| `wrong` | `progress.wrong_count` | 错误次数 |
| `acc` | `correct_count / max(1, seen)` | 正确率 |
| `streak` | `progress.correct_streak` | 连续答对 |
| `interval` | `progress.interval_days` | 当前间隔（天） |
| `overdue` | `max(0, now - due_at) / DAY` | 逾期天数 |
| `overdueRatio` | `overdue / max(1, interval)` | 逾期相对自身间隔 |
| `lastWrong` | `last_result === 'wrong'` | 最近一次是否答错 |
| `rankNorm` | `1 - (rank - minRank) / max(1, maxRank - minRank)` | 词频归一化，越高频越接近 1 |

`overdueRatio` 用相对值而非绝对值：间隔 1 天却逾期 3 天的词，比间隔 14 天逾期 3 天的词更紧急。

## 3. 分层算法

五层互斥，按 A → B → C → D → E 顺序判定，命中即停。

| 层 | 名称 | 判定 | 含义 |
| --- | --- | --- | --- |
| **A** | 假掌握 | `mastered && wrong >= 3` | 系统认为已掌握，实际反复错 |
| **B** | 反复错 | `wrong >= 2`，或 `wrong == 1 && seen >= 3` | 稳定的错误 |
| **C** | 单次脆记 | `seen == 1 && correct == 1` | 只答对一次，未经检验 |
| **D** | 逾期待救 | `!mastered && overdueRatio > 2` | 遗忘风险最高 |
| **E** | 已稳固 | `interval >= 7 && acc >= 0.8 && wrong == 0` | 不必再投入 |

其余词归为 **F**（普通）。分层只决定「优先级基线」与「报告措辞」，不直接决定调度。

阈值取值理由：

- `wrong >= 3` 才叫假掌握：错 1–2 次可能是一次失手，3 次以上是稳定模式。
- `overdueRatio > 2`：逾期超过自身间隔两倍，说明已错过至少一个完整复习窗口。

## 4. 优先级评分

```
score = 3.0 × min(wrong, 6)
      + 1.5 × min(overdueRatio, 3)
      + 2.0 × (lastWrong ? 1 : 0)
      + 1.0 × rankNorm
      + layerBonus
      − (layer === 'E' ? 4.0 : 0)

layerBonus: A=+3.0  B=+2.0  C=+0.5  D=+1.0  F=0  E=0
```

权重依据：

| 权重 | 值 | 理由 |
| --- | --- | --- |
| 错误次数 | 3.0，封顶 6 | 最强信号，但封顶避免一次极端错误压过一切 |
| 逾期比 | 1.5，封顶 3 | 影响衰减，但不应压过「反复错」 |
| 最近答错 | 2.0 | 刚错的词短期遗忘最快 |
| 词频 | 1.0 | CET-4 高频词收益更高 |
| 已稳固惩罚 | −4.0 | 保证 E 层不会挤进优先清单 |

权重集中定义在 `www/js/diagnosis.js` 的 `WEIGHTS`，调整时只需改这一处。

## 5. 混淆对提取

历史误选 `wrong.selected` 记录的是「当时选错的那个释义」，是判断「把 A 认成 B」的直接证据。

流程：

1. **本地候选筛选**（无模型）：把 `selected` 与词库全部释义做字符级相似度匹配，取 top 3 候选。相似度用二元组 Jaccard，阈值 0.12。
2. **无候选 → 判为「未掌握」**：如「星期二」在 CET-4 词库中找不到对应词，说明当时是随机点选，不计入混淆。
3. **有候选 → 由模型归因**：在已筛出的 3 个候选里选 1 个，并归类为 `形态近似` / `语义近似` / `词根混淆` / `搭配冲突`。

模型只在这份短名单里选，且必须输出 `{ word, misreadAs, relation }`。无法判断时输出 `relation: "不确定"`，不猜测。

## 6. 调度算法

> **当前状态**：S1–S5 全部生效。S1–S3 在 `core/scheduler.go` 的 `Answer`；
> S4–S5 由 `core/diagnose.go` 的 `planFor` 产出配额，经 `SelectRequest.ReviewQuota / NewQuota`
> 传给 `Select` 约束每轮取词。



### 6.1 现状问题

| 问题 | 表现 | 数据佐证 |
| --- | --- | --- |
| 首次答对即进 1 天档 | 大量词在次日集中到期 | 2,112 词中 1,559 词 `seen=1, interval=1` |
| `mastered` 只看 `stage` | 反复错的词被判为已掌握 | 34 个词 `mastered=1 且 wrong>=3` |
| 复习配额固定 40% | 积压时仍按固定比例 | 1,840 词已逾期 |

### 6.2 改动

| 编号 | 状态 | 改动 | 规则 |
| --- | --- | --- | --- |
| **S1** | 已实现 | 首次答对不直接进 1 天档 | 作答前 `seen == 0` 时 `due_at = now + 12h`（`FirstCorrectDelay`），通过后第二次答对才进常规档位 |
| **S2** | 已实现 | 间隔按词难度自适应 | `interval = round(Intervals[stage-1] × ease)`，`ease = clamp(0.6, 1.5, 0.5 + acc)`；`acc` 取**作答前**的历史正确率，`seen < 3` 时不采信、保持 1.0 |
| **S3** | 已实现 | 假掌握不生成 | `wrong_count >= 3` 的词须作答前已连对 3 次（即总共连对 4 次）才置为已掌握 |
| **S4** | 已实现 | 复习配额动态 | `reviewQuota = clamp(goal×0.4, ceil(dueCount×0.1), goal×0.7)`；每轮取词前由 `planQuotas()` 现算并传给 `Select` |
| **S5** | 已实现 | 新词配额随积压下降 | `dueCount > 200` 时新词配额减半；配额未传时 `Select` 回退旧的 40% 比例 |

实现位置：`core/scheduler.go` 的 `scaledInterval()`（S2）、`deservesMastery()`（S3）、
`Answer()` 内的首次分支（S1）。三者都有对应单测：`TestFirstCorrectSchedule`、
`TestEaseSlowsDownWeakWords`、`TestMasteryGuardForMissedWords`、`TestMasteryForCleanWords`。

### 6.3 配额如何影响取词

`Select` 的配额语义：

1. `ReviewQuota` / `NewQuota` 未传（都为 0）→ 沿用旧的 40% 固定比例，老调用方行为不变。
2. 传入时按 `goal` 夹取；两段之和不足一轮时，**余量给复习**，积压时优先消化旧词。
3. 复习池或新词池不够时，把剩余额度让给另一段，保证本轮仍凑满 `goal`。
4. 返回的 `Session.reviewQuota / newQuota` 是**实际分配**，不是请求值。

前端链路：`db.buildSession()` → `planQuotas()` 调 `diagnosis.run()` 取 `plan.dailyReview / plan.dailyNew`
→ 作为 `reviewQuota / newQuota` 传给 `selectSession`。诊断失败时自动回退，不影响取词。

用真实数据（1,842 词到期、积压状态）实测：诊断建议 14 复习 / 3 新词，
实际取出 17 复习 + 3 新词（新词池有限，余量回到复习）。

### 6.4 数据迁移

S1、S2 改变已有词的间隔，因此 `dataVersion` 从 5 升到 6：

1. 应用启动时若发现 `data_version < 6`，调用 `rescheduleForRulesV6()` 重算一次。
2. 重算只改 `stage` / `interval_days` / `due_at` / `mastered`，
   `seen_count`、`correct_count`、`wrong_count` 等历史计数保持不变。
3. 已撤销的「假掌握」会重新回到复习队列；反之，连对 4 次以上的词保持已掌握。
4. 迁移是幂等的：完成后写入 `data_version = 6`，再次启动不会重复执行。

用真实导出数据（2,112 条进度）实测迁移结果：

| 指标 | 迁移前 | 迁移后 |
| --- | --- | --- |
| 间隔取值种类 | 1 / 2 / 4 / 7 / 14 | 1 / 2 / 4 / 5 / 7 / 11 / 12 / 13 / 14 / 15 / 16 / 18 |
| 已掌握 | 264 | 230（撤销 34 个假掌握） |

## 7. 报告生成

输入给模型的是**已算好的结构化摘要**，不是原始记录：

```
{
  counts: { total, learned, A, B, C, D, E, F, dueNow, overdue },
  priority: [ { word, pos, meaning, layer, score, wrong, overdueRatio } × 10 ],
  confusions: [ { word, misreadAs, selectedText } × N ],
  plan: { dailyNew, dailyReview, focusKinds }
}
```

模型只负责写 `summary`（一段）与每个优先词的 `reason`（一句）。

禁止事项（写进系统提示词）：

- 不得出现任何未在输入中给出的数字。
- 不得预测考试分数或记忆效率。
- 不得写鼓励、口号式语句。
- 结论必须与输入数据一致；数据不足时明确说明。

## 8. 可验证性

1. **规则有单测**：`cd core && go test ./...` 覆盖五层阈值的边界值、权重覆盖、
   混淆候选筛选与配额计算。改阈值必须同步改测试，否则 `go test` 会失败。
2. **性能有护栏**：`TestDiagnosePerformanceGuard` 用全量规模（2112 进度 / 553 错词 /
   6180 词条）跑一次诊断，超过 1.5 秒即判定退化。历史上这里出现过 357ms，原因是
   bigram 集合用 map 导致 70% 时间花在哈希上，现改为排序切片双指针，约 40ms。
3. **数字可复算**：诊断页展示的每一项都来自 `DiagnoseReport`，同一份导出数据
   在任何一端重算结果一致（Android 走 wasm，与 Go 单测结果逐字段相同）。
4. **模型不参与计算**：模型输入只有 `summarizeForModel()` 产出的结构化摘要，
   它无法改变任何统计量。

## 9. 已知局限

- 只有 8 天有效数据时，任何「学习习惯」层面的结论都不可靠；报告只做词汇层面判断。
- 误选信号可能包含随机点选；第 5 节的本地筛选只能过滤明显无关项。
- `ease` 依赖的 `acc` 在 `seen` 很小时方差大；`seen < 3` 时 `ease` 固定为 1.0。
- 诊断不改变用户已作答的事实，反馈滞后于本次作答。
- 混淆候选用二元组 Jaccard 做本地筛选，对中文释义效果良好，但对
  拼音/英文混排的误选文本召回偏低。
- 报告尚未接入模型生成自然语言段落；当前页面只展示结构化结果。
  接入时模型只能引用 `summarizeForModel()` 给出的事实。
