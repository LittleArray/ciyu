# 词屿 · Word Isle

离线 CET-4 单词记忆 App。

一套词库与学习逻辑，两个宿主：

- **Android**：Capacitor + WebView + SQLite/sql.js + Material Design 3
- **Desktop**：MyGo + 原生 Go core + 原生 SQLite

内置 **6,180** 个去重 CET-4 词条，包含音标、词性、简明释义、完整释义、构词解析、错词本、记忆曲线和 OpenAPI 学习助手。

## 仓库结构

```text
/
├── android/      Android 原生工程
├── www/          WebView 前端、词库与前端资源
├── desktop/      MyGo 桌面宿主
├── core/         纯 Go 决策核心
├── scripts/      建库、清洗、构建脚本
├── data/         清洗数据与原始 CSV
├── database/     SQLite 数据库副本
├── docs/         数据审计、清洗流程与截图
├── assets/
├── shared/
└── README.md
```

分支：

- `android`：默认分支，Android 宿主
- `desktop`：桌面宿主；与 `android` 使用同一套根目录结构

两个分支共用同一棵树，平台差异由各自目录和提交隔离。

## 功能

### 单词

- 6,180 词条，按分频/随机生成一轮 20 词（可调 10 / 20 / 30）
- 每轮交替两种题型：
  - 英 → 中：显示单词与音标，4 个中文释义选 1
  - 中 → 英：显示中文释义，4 个英文单词选 1
- 认识 / 不认识 → 4 选 1 → 答错自动进入错词本 → 展示答案
- 答错或选择“不知道”后：
  - 正确项和误选项保留颜色标记
  - 每个选项内部直接展示 **原词 + 中文翻译**，不再另开释义框
  - 展示“你选错的是”和构词解析入口
- 记忆曲线：
  - 新词 60% / 复习 40%
  - 正确间隔 1 / 2 / 4 / 7 / 14 天
  - 已掌握词到期后约 10% 抽样复习
  - 错词 10 分钟冷却，不受每日 2 次限制，当天连续答对 2 次后停止强化
- 答对彩带、答错抖动、进度环、卡片入场
- 一轮结束展示学习总结，可再来一轮
- 顶栏连续天数打开学习总结卡，支持截图分享
- 进度、轮次、错词在重启后恢复

### 错词

- 待复习 / 已掌握 / 累计错误统计
- 搜索、加载更多
- 高级筛选：词性（名词/动词/形容词/副词/其他）+ 错误次数
- 完整词典信息、上次误选
- OpenAPI 构词法、词根、同根词、例句、记忆提示
- 解析按词缓存，可重新生成、标记掌握、移出
- 未配置 OpenAPI 时展示词典信息并引导去设置

### 搜搜

底栏新增 `搜搜` 页面：

- 上方气泡对话，下方输入框
- 输入时弹出半屏候选问题：
  - 语义
  - 语法
  - 搭配
  - 组合句子
  - 词根词缀
  - 易混词
- 选中问题后，从词库匹配词条，把词性、音标、释义、完整释义追加到对话
- 通过 OpenAPI 生成回复，支持连续对话
- 键盘弹出时使用 Android 原生 IME Insets 高度，输入框和候选窗浮在键盘上方
- 未配置 OpenAPI 时提示去设置页

### 设置

- OpenAPI：Base URL、API Key、模型、温度、JSON 模式、提示词
- 测试连接 / 保存配置
- 每轮词数、自动发音、触感反馈
- 浅色 / 深色 / 跟随系统
- Edge-to-edge：透明系统栏、原生安全区、小白条沉浸
- 导出/导入 JSON、重置进度、清空错词
- 导出文件不包含 API Key

## 技术结构

### Android

```text
Capacitor 7
└── www/
    ├── sql.js 1.17 + SQLite
    ├── Go core WASM（Session / Answer / Summary）
    ├── OpenAPI client（CapacitorHttp 原生通道）
    └── MainActivity.java
        ├── 系统栏深浅色
        ├── 安全区 / IME Insets
        └── 学习总结截图分享
```

- 英文单词、音标、英文例句统一使用内置 Noto Sans Mono
- 词库与学习状态都在本地
- 所有写操作触发 SQLite 持久化；切后台和离开页面时 flush
- AI 请求走 CapacitorHttp，不经过 WebView fetch，不受 CORS 限制

### Desktop

```text
MyGo WebView
├── CoreService        Go core：SelectSession / Answer / Summary / Version
└── DesktopService     SQLite / 截图 / 导出 / session
```

- sql.js 与原生 SQLite 双写过渡
- 原生读写：Summary、WrongList、Snapshot、SaveAnswer、Session、错词操作
- 学习数据文件和 SQLite 文件保存在系统用户数据目录
- 桌面分支暂不跟随 Android 继续适配

## 构建

### Android

环境：Node 24+、JDK 21、Android SDK 35、Gradle 8.11.1。

```bash
npm install
npm run build:db          # 可选：从原始数据重建词库
npx cap sync android
cd android
./gradlew assembleDebug
```

产物在 `android/app/build/outputs/apk/debug/`。

需要代理时在 Gradle 参数中自行配置，不写入仓库。

### Desktop

环境：Go 1.27+、MyGo 0.11+。

```bash
cd desktop
go build ./...
mygo build
```

### Web 预览

```bash
npm run serve
# http://127.0.0.1:8090
```

## 数据

来源：[LinXueyuanStdio/DictionaryData](https://github.com/LinXueyuanStdio/DictionaryData)（Apache-2.0，见 `data/LICENSE`）。

- 以 `大学英语四级词汇` 为父词书，合并 22 本子词书
- 合并去重后 6,180 个唯一词条
- 字段：单词、美/英音标、词性、简明释义、完整释义、词频、难度、认识率、收录词书数、排序
- 所有释义已清洗为纯中文，词性全量补全
- 6,180 条逐条审阅：4,732 条重写、1,448 条保留、170 处词性修正

清洗规则与流程见：

- `docs/cleaning/REWRITE_PROMPT.md`
- `docs/cleaning/AUDIT.md`
- `docs/cleaning/POLICY.md`
- `docs/cleaning/PIPELINE.md`

SQLite 表：

```text
words / progress / wrong_words / analyses / settings / daily_log / meta
```

## OpenAPI

请求：

```http
POST {Base URL}/chat/completions
Authorization: Bearer <API Key>
```

兼容 OpenAI Chat Completions。构词解析要求返回 JSON：

```json
{
  "word": "research",
  "phonetic": "/rɪˈsɜːtʃ/",
  "meaning": "研究；调查",
  "morphology": {
    "parts": [{ "text": "re-", "type": "prefix", "meaning": "再次" }],
    "summary": "re + search → 反复寻找 → 研究"
  },
  "root": {
    "root": "search",
    "origin": "古法语 cerchier",
    "meaning": "寻找",
    "related": [{ "word": "search", "meaning": "搜索" }]
  },
  "examples": [{ "en": "She researches language learning.", "zh": "她研究语言学习。" }],
  "memoryTip": "反复寻找，就是研究。"
}
```

- 提示词占位符：`{word}` `{phonetic}` `{pos}` `{meaning}`
- 服务不支持 `response_format=json_object` 时，关闭设置里的 JSON 模式
- Android 使用原生 HTTP；Web 预览使用 fetch，受浏览器 CORS 限制

## 安全

- 仓库不包含 API Key、keystore、签名密码或构建产物
- `keystore.properties`、`*.jks`、`dist/`、`node_modules/`、构建目录已忽略
- 导出备份自动脱敏 API Key
- 日志不打印密钥

## License

- 词库数据：DictionaryData，Apache License 2.0
- 字体：Noto Sans Mono，SIL Open Font License
- 应用代码：本仓库
