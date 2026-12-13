# docs/cleaning — 释义与词性清洗工作台

面向 `www/assets/cet4.db`（6,180 条）的审计、政策、样例与流水线工具。**不修改生产库、不改 `build-db.mjs`。**

## 状态一览

| 产出 | 文件 | 状态 |
| --- | --- | --- |
| 释义审计（确定性规则） | `audit-report.json` / `audit-summary.md` | ✅ 已跑 |
| 审计分析报告 | `AUDIT.md` | ✅ |
| 清洗政策 v1.0 | `POLICY.md` | ✅ |
| 重写流水线设计 | `PIPELINE.md` | ✅ 设计，未执行全量 |
| 人工校准样例（48 条，全部通过校验） | `sample-rewrites.json` / `sample-rewrites.md` | ✅ |
| 抽样框（240 条，可复标） | `sample-frame.json` | ✅ |
| 词性审计（6,180 条全部定类，0 条 `other`） | `pos-audit.json` / `pos-review.md` | ✅ |
| LLM 批次文件 | `batches/` | ✅ 已切分（待外部 API） |

## 命令

```bash
cd /home/littlearray/prj/cet4-apk

# 释义审计（只读，可重复执行）
node scripts/cleaning/audit-meanings.mjs
node scripts/cleaning/audit-meanings.mjs --print 30 --only rare_gloss

# 词性审计（只读）
node scripts/cleaning/audit-pos.mjs

# 校验样例（schema + 政策硬约束；失败退出码 1）
node scripts/cleaning/validate-rewrites.mjs

# 切批（20 条/批，幂等）
node scripts/cleaning/make-batches.mjs --kind llm_rewrite --size 20
node scripts/cleaning/make-batches.mjs --kind auto_fix --size 20

# 落库到临时副本（永不原地写；写 provenance）
node scripts/cleaning/apply-rewrites.mjs \
  --in docs/cleaning/sample-rewrites.json --out /tmp/cet4.staging.db --dry-run
```

## 关键数字

- 命中确定性缺陷：**794 / 6,180（12.8%）**
- 人工抽样判定的语义问题：**37.9%（91/240）**，外推 **约 2,360 条（1,960–2,730）**
- 词性：**0 条空值、0 条 `other`**，76 条与现值不同、全部进复核清单

## 不做的事

- 不写 `www/assets/cet4.db`、不动 `android/`、不改 `scripts/build-db.mjs`
- 不臆造词义；样例中每条 `after` 都能在主流学习词典找到对应义项
- 不声称已完成全量语义重写