# 分批 LLM 重写流水线设计（PIPELINE）

> **前提声明（必须明说）**：本仓库**没有**执行全量语义重写。
> 已完成的是：审计（确定性脚本）、政策、48 条人工校准样例、分批/校验/落库工具链。
> 真正的 6,180 条（或约 2,360 条候选）语义重写，必须由**外部 LLM API**（或一个规模很大的 agent 工作流）逐批生成，再由人抽样验收。任何“已全量清洗”的说法都是假的。

---

## 1. 总体流程

```
audit-meanings.mjs          audit-pos.mjs
        │                        │
        └──────┬─────────────────┘
               ▼
      make-batches.mjs  ──►  batches/llm_rewrite-xxxxxxxx.jsonl  (20 条/批)
               │
               ▼  （外部 LLM / API，逐批调用）
        raw-results/*.json  ──►  validate-rewrites.mjs  ──►  approved.json
               │                     │  (schema + 政策硬约束)
               │                     └──►  rejected.json → 重试或转人工
               ▼
        human QA（5% 抽样 + 全部低置信）
               │
               ▼
      apply-rewrites.mjs --out /tmp/cet4.staging.db   （永不原地写）
               │
               ▼
        diff 复核 → 备份 → 替换 www/assets/cet4.db → 重建 APK
```

## 2. 批次设计

| 项 | 取值 | 理由 |
| --- | --- | --- |
| batch size | **20 条** | 输入约 1.5–2.5k token，输出约 0.8–1.2k token；20 条时模型仍能逐条保持注意力，40 条起开始出现“抄原义” |
| 排序 | `score` 降序，再按 `rank` | 先修用户最常看到的词 |
| 分批边界 | 不混 `auto_fix` 与 `llm_rewrite` | 两类提示词与验收标准不同 |
| 批次 id | `sha1(kind|first_id|count)[:10]` | 同样输入必然同样 id，可断点续跑 |
| 并发 | 4–6 路 | 避免限流；每批独立，失败只重跑该批 |
| 重试 | 最多 2 次；第 2 次把校验错误回灌给模型 | 90% 的失败是格式/标点，回灌即可修复 |

本库实测：`llm_rewrite` 275 行 → 14 批；`auto_fix` 116 行 → 6 批（`docs/cleaning/batches/`）。
若把抽样外推的 ~2,360 条全部重写 → 约 **118 批**。

## 3. 输出 JSON Schema（严格）

模型必须返回**单个 JSON 对象**，`results` 数组长度 == 输入条数，`id` 一一对应：

```json
{
  "type": "object",
  "required": ["results"],
  "additionalProperties": false,
  "properties": {
    "results": {
      "type": "array",
      "minItems": 1,
      "maxItems": 20,
      "items": {
        "type": "object",
        "required": ["id", "meaning", "confidence", "reason", "decision"],
        "additionalProperties": false,
        "properties": {
          "id":         { "type": "string", "pattern": "^[0-9a-f]{24}$" },
          "meaning":    { "type": "string", "minLength": 1, "maxLength": 24 },
          "translation":{ "type": "string", "maxLength": 60 },
          "decision":   { "type": "string", "enum": ["keep", "rewrite", "delete_entry"] },
          "confidence": { "type": "number", "minimum": 0, "maximum": 1 },
          "reason":     { "type": "string", "minLength": 8, "maxLength": 120 },
          "flags_addressed": {
            "type": "array",
            "items": { "type": "string", "enum": [
              "trunc_paren","grammar_note","qualifier_paren","ellipsis_placeholder",
              "definitional_calque","rare_gloss","core_sense_missing","typo",
              "taboo","jargon","pos_shape","dup_sense","thin_gloss"
            ]}
          },
          "pos": { "type": "string", "enum": [
            "noun","verb","adjective","adverb","preposition","pronoun","conjunction",
            "numeral","article","interjection","auxiliary","abbreviation","phrase"
          ] }
        }
      }
    }
  }
}
```

要点：

- `decision="keep"` 时 `meaning` 必须等于输入 `meaning`（防止模型“顺手改好词”）
- `delete_entry` 只允许用于整条无价值词条（本项目目前 0 例，保留能力而已）
- `pos` 只在确需改词性时出现；与 `meaning` 同批提交
- 不允许返回 Markdown、解释性前言、`\u` 转义以外的装饰

## 4. Prompt（可直接使用）

```text
你是资深英汉学习词典编辑，为「大学英语四级」背单词 App 改写词条释义。

【任务】对每条输入输出 1–3 个现代常用中文义项。
【必须】
1. 只输出 JSON，结构 {"results":[{"id","meaning","decision","confidence","reason","flags_addressed"}]}
2. 义项按常用度排序，第一个必须是四六级语境里最常用的义
3. meaning 总长 ≤24 字，单个义项 ≤16 字，义项间用全角「；」
4. 只用纯中文 + 全角标点；不出现英文字母、`,` `.` `/` `(` `)` `...`
5. 不新增原义之外的意思；不确定就 decision="keep" 并给低 confidence
6. 删除废弃义、行业义、俚语义、星座/神话附属义、百科解释
7. 不写语法注记：不要「(使)」「(常用复数)」「(尤指…)」
8. 定义式直译改成人话：「被拒之人」→「废品」，「明智的行为」→「智慧」
9. 词条首字母大写时，注意同形词（August≠august，May≠may）
10. 禁忌旧称要加语用提示：「黑人（过时且含冒犯意味，不宜使用）」

【参考样例】
输入：{"word":"staff","meaning":"棒；杖；杆"}
输出：{"id":"…","meaning":"全体员工；职员","decision":"rewrite","confidence":0.95,
        "reason":"原释为棍棒本义，四级核心义是全体职员","flags_addressed":["core_sense_missing"]}
输入：{"word":"enormous","meaning":"巨大的；庞大的；极恶的"}
输出：{"id":"…","meaning":"巨大的；庞大的","decision":"rewrite","confidence":0.96,
        "reason":"「极恶的」为废弃义","flags_addressed":["rare_gloss"]}
输入：{"word":"committee","meaning":"委员会"}
输出：{"id":"…","meaning":"委员会","decision":"keep","confidence":0.95,
        "reason":"已是现代常用义","flags_addressed":[]}

【输入】
{{batch_jsonl}}
```

补充建议：

- `temperature=0.2`，关闭采样多样性；同一批两次调用结果应高度一致
- 若 Provider 支持 JSON mode / structured outputs，直接挂 §3 的 schema
- 系统提示里**不要**放“尽量多给义项”，会诱发臆造

## 5. 校验（三道闸）

**闸 1 — 结构校验**（`validate-rewrites.mjs`，逐条）
`id` 存在且唯一 → `before` 与库内现值一致（漂移守卫）→ 纯中文、无半角标点、无 `...` → 1–3 义项、长度、去重、首尾无分隔符 → `confidence∈[0,1]` → `reason≥8` 字 → `pos` 在枚举内。

**闸 2 — 语义一致性校验**（脚本可做一半）

| 检查 | 实现 |
| --- | --- |
| `keep` 但文本被改 | 字符串比对，直接拒 |
| 新义项与 `translation` 完全无交集（疑似臆造） | 字符 2-gram 重叠 <0.2 时标 `suspicious_invention` |
| 释义与 `pos` 冲突 | 复用 `audit-meanings.mjs` 的 `pos_shape_*` 规则 |
| 单字/上位词释义 | 复用 `thin_gloss` 规则 |
| 全库重复释义激增（干扰项撞车） | 每批合并后统计 `meaning` 重复率，>1.5% 报警 |

**闸 3 — 人工抽检**（见 §6）

## 6. QA 抽样

| 层 | 比例 | 目的 |
| --- | --- | --- |
| `confidence < 0.75` | 100% | 低置信全检 |
| `decision=keep` 但原条目被规则标了 `high` 级缺陷 | 100% | 抓“模型偷懒不改” |
| 其余 | 5% 随机（按批分层） | 估计批错误率 |
| 高风险类（taboo / proper / 词性变更） | 100% | 出错代价最高 |

验收线：单批抽样错误率 ≤2% 通过；2–5% 整批回炉重跑（把错误样例加进 prompt 的 few-shot）；>5% 停线查 prompt。

记录：每条抽检结果写回 `review.jsonl`，形成可复用的“人工裁定集”，后续批次做 5-shot。

## 7. 置信度与理由

- `confidence` 是**模型自评**，不是概率；只用于排序与抽样分层，不用于自动放行
- 分档：≥0.9 高（直接进抽样池）；0.75–0.9 中（进 20% 抽检）；<0.75 低（全检）
- `reason` 必须点明**改了什么、为什么**（“删除废弃义极恶的”），禁止“优化表达”这类空话
- 人工复核后回填 `human_verdict: accept|edit|reject`，这是后续微调/评估的唯一金标

## 8. Provenance（可追溯）

每个批次目录留四件套：

```
batches/llm_rewrite-<id>.jsonl      输入（含 id/word/pos/meaning/flags）
raw/llm_rewrite-<id>.json           模型原始响应（含 model、temperature、timestamp、prompt_hash）
approved/llm_rewrite-<id>.json      闸 1/2 通过后的规范化结果
review/llm_rewrite-<id>.jsonl       人工裁定
```

`apply-rewrites.mjs` 落库时写 `<out>.provenance.json`：源库路径、policy 版本、每条 `before/after/posBefore/posAfter/category/confidence`、skipped 原因。
模型侧同时记录 `model`、`prompt_hash`、`batch_sha1`，保证“这行字是谁在哪次调用里改的”可查。

## 9. 版本与回滚

- **DB 版本**：`meta.schema_version` 不动；清洗批次号写 `meta` 之外——用文件名与 provenance 记录，避免污染 App 读的表
- **产物版本**：`cet4.db` → `cet4.db.bak.<policy>.<batchSetHash>`；每次替换前 `cp` 备份，保留最近 3 份
- **回滚三条路**
  1. 单批：删掉该批 `approved/*.json` 重跑 `apply-rewrites.mjs`（从原始 DB 重建）
  2. 全量：`cp cet4.db.bak.* www/assets/cet4.db`
  3. 代码：`git revert`（脚本与文档都在版本控制内）
- **diff 复核**：`apply-rewrites.mjs` 的 provenance 里已有 before/after，配合 `sort | diff` 即可生成人可读的变更清单；替换生产库前必须看一眼 diff 的行数是否等于批准条数

## 10. 执行顺序（最安全的落地路径）

| 阶段 | 内容 | 条数 | 风险 | 前置 |
| --- | --- | --- | --- | --- |
| 0 | 冻结基线：记录 DB sha256、备份 | — | 无 | — |
| 1 | `auto_fix`（截断/错字/去重/括号说明） | 116 | 极低，逐条 diff | 0 |
| 2 | 词性补全（25 条 `other` 先行，再 76 条变更） | 101 | 低，但影响干扰项池 | 1 |
| 3 | `style_normalize`（括号限定语） | 329 | 低，不改义 | 2 |
| 4 | LLM 重写第一批：rank 1–1500 的高分条目 | ~120 | 中，用户最常看到 | 3 |
| 5 | LLM 重写第二批：`llm_rewrite` 余量 | ~155 | 中 | 4 |
| 6 | LLM 重写第三批：抽样外推的其余候选 | ~1,900 | 中，量大 | 5 |
| 7 | 全库终检：审计脚本 + 5% 抽样 + 重复释义率 | 6,180 | — | 6 |

每阶段结束都跑一次 `audit-meanings.mjs`，对比 `byFlag` 计数应单调下降；任何一类反弹即回滚该阶段。

## 11. 为什么不能“一次跑完”

- 6,180 条 × 逐条判断 ≈ 118 批 × (输入 2k + 输出 1k token) ≈ **35 万 token 量级**，且需要稳定 JSON 输出——只有带 schema 约束的 API 或长上下文 agent 能稳。
- 规则引擎已经证明只能覆盖 12.8%（794 条）；剩下的靠正则必然误伤。
- 因此本项目交付的是**可执行的重写机器**，不是重写结果。谁要跑，只需要一个 API key 和 §4 的 prompt。