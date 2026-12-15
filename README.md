# 词屿 · CET-4 单词记忆 App

## 仓库结构

```text
android/      Android 原生工程
www/          WebView 前端与词库
desktop/      MyGo 桌面宿主
core/         纯 Go 决策核心
scripts/      构建与清洗脚本
data/         清洗数据
docs/         文档
```

分支：`android` 为默认/HEAD；`desktop` 为桌面分支，目录结构与 `android` 分支一致。


词屿：离线 CET-4 单词学习 App：**Capacitor + SQLite/sql.js + Material Design 3**，内置 **6,180** 个去重词条，包含音标、词性、释义、构词/词根/例句 AI 解析、错词本、OpenAPI 设置与页面微动效。

> 交付 APK：`dist/cet4-vocab-debug.apk`（7.7MB，debug 签名，可直接安装）
> SHA-256：`0462e12190f22e0acbea73fb21f0db1228d623128dad86f0cd5b94d0aa527ed2`
> 包名：`com.cet4.vocab` · minSdk 23 · targetSdk 35 · version 1.0
> Release 签名包：`dist/cet4-vocab-release.apk`（5.5MB，正式 keystore）
> Release SHA-256：`ae1b7a76b574e1630141786519e316205c4a92489501fbc477f11fe0b1dc0b97`

## 预览

| 英 → 中（Edge-to-edge） | 中 → 英 | 选错后：误选词义 + 解析入口 |
| --- | --- | --- |
| ![英到中](docs/screenshots/apk-word-edge.png) | ![中到英](docs/screenshots/apk-word-reverse.png) | ![误选词义](docs/screenshots/apk-wrong-pick.png) |

| 错词页（AI 解析） | 错词高级筛选 | Edge-to-edge 设置 |
| --- | --- | --- |
| ![错词页](docs/screenshots/apk-wrong.png) | ![高级筛选](docs/screenshots/apk-wrong-filters.png) | ![Edge 设置](docs/screenshots/apk-settings-edge.png) |

| 学习总结（不可滚动） | 一键截图分享 |
| --- | --- |
| ![学习总结](docs/screenshots/apk-stats.png) | ![分享截图](docs/screenshots/apk-stats-share.png) |

| 深色错词页 | 桌面图标 | APK 实机录屏抽帧 |
| --- | --- | --- |
| ![深色错词页](docs/screenshots/apk-wrong-dark.png) | ![图标](docs/screenshots/apk-home.png) | ![实机抽帧](docs/screenshots/apk-contact.png) |

答对瞬间的 6fps 抽帧：`docs/screenshots/apk-correct-frames.png`
完整演示录屏：`docs/anim/apk-demo.mp4`

Web 端分镜：`docs/anim/options-sheet.png`（四选一入场）、`correct-sheet.png`（答对彩带）、`wrong-sheet.png`（答错抖动）、`expand-sheet.png`（错词展开）、`tab-sheet.png`（页面切换）。

安装说明：`dist/INSTALL.md`

## 功能

### 单词页
- 6,180 词条随机/分频排序的 20 词一轮（每轮 10/20/30 可调）
- **每轮交替两种题型**：
  - **英 → 中**（第 1/3/5… 个）：显示单词 + 美/英音标，4 个中文释义选 1
  - **中 → 英**（第 2/4/6… 个）：只显示中文释义，4 个英文单词选 1，答后揭示单词 + 音标
- “认识/不认识”或“知道/不知道” → 4 选 1 → 答错自动进错词本 → 展示答案
- 答错后显示“你选错的词 + 它的中文意思”，并提供**构词解析卡片入口**（直达错词页对应词条）
- 答对彩带、答错抖动、进度环、卡片入场、错词提示
- 答完一轮展示本轮报告，可再来一轮
- **记忆曲线调度**：新词 60% / 复习 40%；正确间隔 1/2/4/7/14 天；已掌握词到期后约 10% 抽样出现
- **错词强化**：答错后 10 分钟冷却；错词不受每日 2 次限制，当天连续答对 2 次才停止；普通新词/复习仍严格 2 次/日
- 点击顶栏“连续天数”打开不可滚动的学习总结卡（已学/掌握/待复习/正确率/近 7 天/结论），可一键截图分享
- Session 选择与答题调度已接入 Go WASM core（`core.wasm`），SQLite 只存结果；异常时自动回退 JS
- 刷新/杀进程后，进度与轮次从 SQLite 恢复

### 错词页
- 待复习 / 已掌握 / 累计错误统计
- 搜索、加载更多
- **高级筛选**：按名词/动词/形容词/副词/其他 + 错误次数 1 次/2–3 次/4 次+ 组合过滤
- 完整词典信息 + 上次误选（反向题下会记录选错的英文单词）
- **AI 解析**：构词法、词根溯源、同根词、2 条带翻译例句、记忆提示
- AI 解析按词缓存；可重新生成、标记掌握、移出
- 未配置 OpenAPI 时展示词典信息，并引导去设置

### 设置页
- OpenAPI：Base URL、API Key、模型、温度、JSON 模式、可编辑提示词
- 测试连接 / 保存配置
- 每轮词数（10/20/30）、自动发音、触感反馈
- 浅色 / 深色 / 跟随系统（Android 状态栏同步）
- **Edge-to-edge**：透明状态栏/导航栏，原生 Insets 注入安全区，小白条沉浸且不遮挡底部导航
- 导出 JSON 到 `Download/CET4/`、导入 JSON、重置进度、清空错词

## 词库清洗
- 6,180 条逐条审阅，只重写“过时/生僻/应试腔/核心义缺失/翻译腔”的条目，现代常用义优先保留
- 不使用外部 LLM；由单个 worker 顺序逐批判断、逐条重写，结果写 staging 后统一校验
- 完成 309 批 / 6,180 条：4,732 条重写、1,448 条保留、170 处词性修正、0 条校验错误；已合并进内置词库
- 重写提示词与硬性规则：[docs/cleaning/REWRITE_PROMPT.md](docs/cleaning/REWRITE_PROMPT.md)
- 审计/政策/分批流水线：[AUDIT.md](docs/cleaning/AUDIT.md) · [POLICY.md](docs/cleaning/POLICY.md) · [PIPELINE.md](docs/cleaning/PIPELINE.md)
- 词性全量审计与 76 处修正：[pos-review.md](docs/cleaning/pos-review.md)

## 数据

来源：[LinXueyuanStdio/DictionaryData](https://github.com/LinXueyuanStdio/DictionaryData)（Apache-2.0，副本见 `data/LICENSE`）。

- 以 `大学英语四级词汇` 为父词书，合并 22 本子词书
- 合并去重后 8,818 个词条，其中 6,190 条有中文翻译
- 按规范化单词去重后 **6,180 个唯一词条**（6,190 条中 10 条重复）
- 译文 CSV 未覆盖短语，因此最终 6,180 条均为单词；数据库 **1.53MB**
- 字段：单词、美/英音标、词性、简明释义、完整释义、词频、难度、认识率、收录词书数、排序
- 排序参考《四级词汇分频精讲速记》的 `bv_order`，同分频内按词频
- 内置 24 条人工整理的示例解析（`data/seed-analyses.json`），用于无 API 时演示
- 所有释义/完整释义已清洗为纯中文：**0 条含拉丁字母、0 条占位**；选项只使用纯中文释义
- 全量 **6,180 条词性已补全**，0 条 `other`/空值；词性审计与 76 处修正见 `docs/cleaning/pos-review.md`
- 旧安装的 IndexedDB 词库在启动时也会过一遍前端清洗，升级后题目不会出现中英混排

SQLite 表：`words` / `progress` / `wrong_words` / `analyses` / `settings` / `daily_log` / `meta`。

## 技术架构

```
Capacitor 7.6.11 (WebView)
└── www/ 原生 HTML/CSS/JS + sql.js 1.17 (WASM)
    ├── assets/cet4.db       只读词库（1.71MB）
    ├── IndexedDB            持久化整个 SQLite 数据库（含学习状态）
    ├── OpenAPI client       兼容 Chat Completions
    └── MainActivity.java    状态栏深浅色、原生 JSON 导出桥
```

- 英文单词、音标、英文例句与英文标签统一使用内置 **Noto Sans Mono**，不依赖系统默认字体
- 不使用 Flutter / React Native 运行时，APK 小（7.7MB），复用系统 WebView
- 无原生 SQLite 插件；用 sql.js 读取真正的 SQLite 文件，`db.export()` 后写入 IndexedDB
- 所有写操作立即触发持久化；`pagehide` / 切后台也会 flush
- 导出文件自动脱敏 API Key
- 状态栏通过 `AndroidTheme` JavaScript bridge 同步深浅色
- 关闭 Android 15 edge-to-edge 强制，避免底部手势条遮挡导航

### 文件结构

```
cet4-apk/
├── www/                     # WebView 应用
│   ├── index.html
│   ├── css/                 # MD3 tokens + app styles
│   ├── js/                  # db.js / llm.js / app.js
│   ├── vendor/              # sql-wasm.js / .wasm
│   ├── fonts/               # Noto Sans Mono（英文/音标等宽）
│   └── assets/cet4.db
├── scripts/
│   ├── build-db.mjs         # Node 24 node:sqlite 建库
│   ├── serve.mjs            # Node 静态服务器
│   ├── mock-api.mjs         # 本地 OpenAPI mock
│   └── frames.mjs           # Playwright 抽帧拼图
├── android/                 # Capacitor Android 工程
├── data/                    # 原始 CSV/ZIP + seed analyses
├── database/cet4.db         # 数据库副本
├── dist/cet4-vocab-debug.apk
├── docs/                    # 截图、动画抽帧、录屏、数据 LICENSE
└── README.md
```

## 构建

环境：Node 24+、JDK 21、Android SDK 35、Gradle 8.11.1（或 wrapper）、`unzip`。

```bash
cd cet4-apk
npm install

# 1) 从原始数据重建 SQLite（Node 内置 node:sqlite）
npm run build:db

# 2) 同步 Web 资源并构建 debug APK
npx cap sync android
cd android
./gradlew assembleDebug
# 产物：android/app/build/outputs/apk/debug/app-debug.apk
```

本机由于 Gradle wrapper 下载超时，使用了本地 Gradle 8.11.1 构建；`gradle-wrapper.properties` 已把 networkTimeout 调到 60s。
构建设置了本地代理 `127.0.0.1:7890`（`android/gradle.properties`），在其他网络环境可删除/修改。

### Web 预览 / 动画抽帧

```bash
npm run serve           # http://127.0.0.1:8090
npx playwright install chromium
node scripts/frames.mjs
# 输出 docs/frames/*-sheet.png（四选一、答对彩带、答错抖动、错词展开、页面切换）
```

APK 内录屏抽帧命令（示例）：

```bash
adb shell screenrecord --size 720x1280 --bit-rate 4M --time-limit 30 /sdcard/demo.mp4
adb pull /sdcard/demo.mp4
ffmpeg -i demo.mp4 -vf "fps=1,scale=220:-1" frames/apk-%02d.png
montage -label '%f' -tile 5x -geometry 220x392+5+5 frames/apk-*.png apk-contact.png
```

## OpenAPI 约定

请求：`POST {Base URL}/chat/completions`，Bearer API Key，兼容 OpenAI。

期望 `choices[0].message.content` 为 JSON：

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
- 若服务不支持 `response_format=json_object`，关闭设置里的 JSON 模式

### CORS 与网络
- APK 内所有 AI 请求通过 **CapacitorHttp 原生通道**（`Capacitor.nativePromise('CapacitorHttp','request')`）发出，不经过 WebView `fetch`，**不受 CORS 限制**
- 设置页的 AI 状态会显示“原生 HTTP”
- Web 预览仍使用 `fetch`，受浏览器 CORS 限制；需要使用允许跨域的网关或自建代理
- 模拟器访问电脑用 `10.0.2.2`；真机用电脑局域网 IP，并确保防火墙放行
- 已实测：同一个**不带 CORS 头**的接口，WebView `fetch` 失败，APK 原生请求返回 200
- 不可达/超时会显示具体的“原生请求失败”信息，不再笼统提示 CORS
- 本地调试使用 `scripts/mock-api.mjs` + `http://10.0.2.2:8098/v1`；Android 端已允许 cleartext，线上建议 HTTPS

## 已知边界

- 交付的是 **debug 签名 APK**（可直接安装）；正式发布可自行配置 release keystore
- 数据源的短语没有中文翻译，因此词库是 6,180 个单词；如需短语需另补翻译
- 只有 24 条内置示例解析；其余构词/词根/例句按需调用 OpenAPI，不预生成
- 导出文件不包含 API Key；导入会保留当前设备上的 API Key
- 调试期允许 HTTP cleartext；上线建议改为 HTTPS 并移除 cleartext 配置
- Web 预览没有原生通道，第三方接口无 CORS 头时仍会失败；APK 不受此限制
- 动画在 `prefers-reduced-motion` 下会自动降级

## License / Attribution

- 词库数据：DictionaryData，Apache License 2.0，见 `data/LICENSE` 与 `docs/LICENSE-DictionaryData`
- 字体：Noto Sans Mono（SIL Open Font License）
- 应用代码：用于本项目的演示交付