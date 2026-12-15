# 词屿 · Word Isle

离线 CET-4 单词记忆 App。

一套词库、一套学习逻辑，两个宿主：Android 和桌面。  
内置 **6,180** 个 CET-4 词条，不联网也能背单词。

## 亮点

### 不是只看词表，而是真的在考你

- 每个词先问“认识吗”，再进入 4 选 1
- 整轮交替 **英 → 中**、**中 → 英**，避免只记形状不记意思
- 答错立刻告诉你错在哪：
  - 正确项、误选项保留标记
  - 每个选项内部直接展示 **原词 + 中文翻译**
  - 不用再跳到一个单独的释义框

### 错词会被追着复习

- 答错或点“不认识”自动进入错词本
- 错词 10 分钟冷却
- 不受普通词每天 2 次限制
- 当天连续答对 2 次才结束强化
- 普通词按 1 / 2 / 4 / 7 / 14 天记忆曲线出现
- 已掌握词到期后才低频抽查

### AI 不是装饰，是解析和陪练

- 错词页可生成构词法、词根、同根词、例句和记忆提示
- 解析按词缓存，可重新生成
- 底栏「搜搜」支持围绕单词连续提问：
  - 语义
  - 语法
  - 搭配
  - 组合句子
  - 词根词缀
  - 易混词
- 提问时自动把词库里的词性、音标、释义带进对话

### 细节不是“能用就行”

- Material Design 3 视觉
- 手机 Edge-to-edge，透明状态栏和导航栏
- 键盘弹出时输入框和候选窗跟随原生 IME 高度
- 英文单词、音标、例句使用 Noto Sans Mono
- 答对彩带、答错抖动、进度环、卡片入场
- 学习总结一键截图分享
- 深色 / 浅色 / 跟随系统

## 两个宿主

| 平台 | 形态 |
| --- | --- |
| Android | Capacitor + WebView，可直接安装 |
| Desktop | MyGo 桌面窗口，原生 Go core |

两端共用同一套词库与学习逻辑，但各自保留平台宿主能力。

## 仓库

```text
android/    Android 原生工程
www/        WebView 前端与词库
desktop/    MyGo 桌面宿主
core/       Go 决策核心
docs/       文档
```

分支：

- `android`：默认分支
- `desktop`：桌面分支，与 Android 使用同一套根目录

## 文档

- [技术架构](docs/ARCHITECTURE.md)
- [构建说明](docs/BUILD.md)
- [词库与清洗](docs/DATA.md)
- [清洗规则](docs/cleaning/REWRITE_PROMPT.md)
- [数据审计](docs/cleaning/AUDIT.md)

## 数据来源

词库来自 [LinXueyuanStdio/DictionaryData](https://github.com/LinXueyuanStdio/DictionaryData)，遵循 Apache-2.0。  
6,180 条释义逐条审阅并清洗为纯中文。

## License

- 词库数据：Apache License 2.0
- 字体：Noto Sans Mono，SIL Open Font License
- 应用代码：本仓库
