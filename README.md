# 词屿 · Word Isle

离线 CET-4 单词记忆 App。

同一套词库与学习逻辑，提供 Android 与桌面两端。内置 **6,180** 个 CET-4 词条，可在无网络环境下使用。

## 功能概览

### 单词学习

- 6,180 个 CET-4 词条，每轮 10 / 20 / 30 词可选
- 每轮交替进行英译中、中译英两种题型
- 学习流程：认识 / 不认识 → 4 选 1 → 答案反馈 → 下一词
- 答错或选择“不认识”后自动加入错词本
- 答案反馈中标出正确项与误选项，并在每个选项内展示原词与中文翻译
- 提供构词解析、词根、同根词、例句与记忆提示
- 支持自动发音、触感反馈和答题动效

### 记忆与复习

- 新词与复习词按比例进入每轮学习
- 正确作答后按 1 / 2 / 4 / 7 / 14 天间隔复习
- 已掌握词到期后按比例抽样复习
- 错词进入短时冷却与强化流程
- 学习进度、当前轮次、错词记录在重启后保留

### 错词本

- 按待复习、已掌握、累计错误查看
- 支持搜索与分页加载
- 支持按词性、错误次数组合筛选
- 展示完整词典信息与上一次误选
- 支持 AI 构词解析、重新生成、标记掌握、移出

### 搜搜

- 底栏独立入口，提供连续对话界面
- 输入单词或中文释义时显示候选问题
- 候选类型包括语义、语法、搭配、组合句子、词根词缀、易混词
- 每类问题使用固定的小节结构，回答版面可预期：

  | 类型 | 固定小节 |
  | --- | --- |
  | 语义 | 结论 → 义项 → CET-4 考点 → 易错点 |
  | 语法 | 结论 → 语法属性 → 常见句型 → 易错点 |
  | 搭配 | 结论 → 动宾搭配 → 介词搭配 → 固定短语 → 易错点 |
  | 组合句子 | 结论 → 例句 1 → 例句 2 → 例句 3 → 易错点 |
  | 词根词缀 | 结论 → 构词拆解 → 同根词 → 记忆方法 → 易错点 |
  | 易混词 | 结论 → 对比表格 → 选择建议 → 易错点 |

- 回复按 Markdown 渲染（标题、列表、表格、行内代码）；链接只保留文字，不可跳转
- 提问时自动补充词库中的词性、音标、释义与完整释义
- 支持通过 OpenAPI 生成回复；未命中词库的提问走通用回答模板
- 可在设置页按类别改写模板正文，并预览最终系统提示词
- 键盘弹出时，输入框与候选面板保持在键盘上方

### 学习总结

- 展示本轮完成数、答对数、错词数与正确率
- 展示近 7 天学习情况与连续天数
- 支持一键截图分享

### 界面与设置

- Material Design 3 视觉
- 浅色、深色、跟随系统
- Android Edge-to-edge 与安全区适配
- OpenAPI 配置、连接测试
- 提示词模板按类别编辑、预览与恢复默认
- 学习数据导出、导入、重置、清空错词

## 界面

| 搜搜对话 | 候选问题 |
| --- | --- |
| ![搜搜对话](docs/screenshots/feature-search.png) | ![候选问题](docs/screenshots/feature-search-suggestions.png) |

| 易混词对比表格 | 模板编辑与预览 |
| --- | --- |
| ![易混词对比表格](docs/screenshots/feature-search-table.png) | ![模板编辑](docs/screenshots/feature-template-editor.png) |

| 答题反馈与选项释义 |
| --- |
| ![答题反馈](docs/screenshots/feature-answer-options.png) |

## 平台

- Android：可安装的移动端
- 桌面：独立桌面窗口

分支：`main` 为默认分支（稳定主干），`dev` 为集成分支；改动先通过 PR 合入 `dev`，再按发布需要由 `dev` 合并到 `main`。原 `desktop` 分支已归档为标签 `archive/desktop`。

## 文档

- [技术架构](docs/ARCHITECTURE.md)
- [构建说明](docs/BUILD.md)
- [词库与数据](docs/DATA.md)
- [清洗规则](docs/cleaning/REWRITE_PROMPT.md)
- [数据审计](docs/cleaning/AUDIT.md)

## 数据来源

词库来自 [LinXueyuanStdio/DictionaryData](https://github.com/LinXueyuanStdio/DictionaryData)，遵循 Apache-2.0。  
6,180 条释义已逐条审阅并清洗为纯中文。

## License

- 词库数据：Apache License 2.0
- 字体：Noto Sans Mono，SIL Open Font License
- 应用代码：Apache License 2.0（见 [LICENSE](LICENSE)）
