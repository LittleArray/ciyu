# 技术架构

## 总览

```text
Word Isle
├── frontend/                   # 唯一 Vue 3 + TypeScript + Pinia + Vite 前端源码
├── core/                       # 唯一 Go 决策核心
├── Android
│   ├── Capacitor WebView
│   ├── www/ 前端构建产物（npm run build:android）
│   ├── sql.js + IndexedDB
│   └── Go core WASM
└── Desktop
    ├── MyGo WebView
    ├── desktop/ 宿主（desktop/frontend/ 由 npm run build:desktop 生成）
    ├── Go core 原生库
    └── 原生 SQLite
```

同一套纯 Go 决策核心负责：

- `SelectSession` —— 本轮取哪些词、按什么顺序
- `Answer` —— 单题作答后的复习间隔、错词状态
- `Summary` —— 累计统计、连续天数、近 7 天，以及**本轮作答统计与正确率**
- `Diagnose` —— 学习诊断分层
- `Version`

Android 通过 `core.wasm` 调用，桌面通过 MyGo bindings 直接调用。

**职责边界：前端不推导统计量。** 凡是「答对几题、准确率多少、这一轮算不算做完」
这类判断，都由 core 在 `Summary()` 里算出并随结果返回：

```json
{
  "round": {
    "total": 20, "answered": 20, "correct": 6, "wrong": 14,
    "accuracy": 30, "complete": true, "answering": false
  }
}
```

前端只做两件事：把会话计数原样传进请求，把返回的 `round` 渲染出来。
`complete` 决定是否进入小结页，`answering` 决定首页进度卡片是否收起。

**前端没有 JS 兜底。** 选词（`selectSession`）、判题调度（`answer`）、汇总
（`summary`）在 WASM 不可用时一律抛出错误，页面显示失败原因与「重试」，
不再用一套写在 JS 里的近似算法顶上去——两套实现必然漂移，只会让数字对不上
更难排查。

## Android

### 前端

- Vue 3 (`<script setup>`) + TypeScript + Pinia + Vue Router（Hash 模式）+ Vite
- 单一前端源码位于 `frontend/`，通过平台适配层（`frontend/src/platform/host.ts` 与 `frontend/src/services/index.ts`）统一收口 Android / Desktop / Web 差异
- Material Design 3 tokens（`frontend/src/styles/tokens.css`）
- sql.js 1.17（WASM SQLite）
- IndexedDB 持久化整个数据库
- 词库：`www/assets/cet4.db`

### Core

- `www/core/core.wasm` —— **构建产物，不入库**，源码在 `core/`，用 `npm run build:core` 生成
- `frontend/src/services/legacy/ciyu-core.js` —— WASM 加载器（Desktop 端改走 MyGo `CoreService`，不加载 `core.wasm`）
- 会话选择、答题调度、总结、诊断
- 改完 `core/` 必须重新跑 `scripts/build-wasm.sh`，否则前端跑的还是旧逻辑
- 无 JS 兜底：WASM 不可用时直接报错，不静默降级

### 原生桥

`MainActivity.java` 提供：

- 系统栏深浅色
- 安全区 Insets
- IME Insets 高度
- 学习总结截图分享
- 原生 JSON 导出

### 网络与云同步

- OpenAPI 与 WebDAV 请求在 Android 走 `CapacitorHttp` 原生通道、在桌面端走 Go `DesktopService.HttpPost` / `HttpRequest` 原生通道，均不受 WebView CORS 限制；Web 预览退回 `fetch`。
- 标准 WebDAV 同步实现在 `frontend/src/services/webdav.ts`：采用版本化无损双向合并（`syncMeta.rev`、`sessionUpdatedAt`、90 天 `deletedWrong` 删除墓碑与 `If-Match` / `412` 乐观锁自动重试），并支持启动/防抖/切前台静默自动同步；本机 `apiKey` 与 WebDAV 凭据绝不上传。

## Desktop

### 宿主

- MyGo
- `desktop/main.go`
- `desktop/frontend/` —— 由 `npm run build:desktop` 生成的构建产物（不入库，且不拷贝 `core.wasm`）
- `core/`

### 服务

```text
CoreService
  SelectSession / Answer / Summary / Diagnose / Version

DesktopService
  Snapshot / SaveAnswer / Summary / WrongList
  LoadSession / SaveSession
  SetMastered / RemoveWrong / SetAnalysis
  SaveDatabase / LoadDatabase
  StorageInfo / CaptureStats / SaveText
  HttpPost / HttpRequest
```

### 存储

- 原生 SQLite：`ciyu.db`
- sql.js 与原生读写处于过渡期
- 关键路径已原生：答题、错词、总结、快照、session
- 文件保存在系统用户数据目录

## 搜搜

1. 输入框触发 `input`
2. 根据输入生成候选问题（语义 / 语法 / 搭配 / 组合句子 / 词根词缀 / 易混词）
3. 半屏候选面板
4. 选中问题后：
   - `db.searchWords()` 匹配词条
   - 新对话首条消息发送前调用 Go core `diagnosis` 并用 `summarizeForModel()` 生成紧凑诊断背景注入 `system` 上下文（不进入用户气泡）
   - `prompts.requestFor(query, kind, { words })` 组装请求：系统提示词（输出规范 + 本次模板 + 事实边界）、历史多轮对话（纯净文本）、用户指令与【词库信息】
   - `llm.chat()` 调用 OpenAPI（按配置附带 `reasoning_effort`）
   - 回复按 Markdown 渲染后进入气泡，并自动持久化至历史对话列表
5. 键盘弹出时 IME 高度由原生 Insets 提供，输入框和候选面板跟随键盘上移

### 提示词模板

`frontend/src/services/legacy/prompts.js`（由 `frontend/src/services/index.ts` 统一导出）负责搜索页的全部请求拼装：

| 接口 | 用途 |
| --- | --- |
| `requestFor(query, kind, opts)` | 六类候选问题入口 |
| `requestForFreeform(text, opts)` | 自由输入；命中词库按语义模板，否则走通用模板 |
| `definitionFor(id)` / `bodyFor(id)` | 取当前生效的模板定义与正文 |
| `setOverrides(map)` / `getOverrides()` | 设置页写入/读取用户覆盖 |
| `previewSystemPrompt(id)` | 预览最终系统提示词 |

返回的 request 结构为 `{ kind, label, messages, query, word, userText, contract }`，`messages` 可直接交给 `llm.chat()`。

三点约束：

- **结构固定**：每类模板有固定的小节顺序，输出增加或删减小节即视为不合规；`OUTPUT_CONTRACT` 与 `GROUNDING` 全局共用，不随类别变化。
- **覆盖范围**：用户可改写的是「本次模板」正文（`body`），输出规范与事实边界不可覆盖，避免结构失控。
- **气泡与请求分离**：`userText` 是气泡显示的文本，模板正文只进入请求，不作为历史消息回灌，避免上一轮的模板指令污染下一轮。

Markdown 渲染器在 `frontend/src/utils/markdown.ts` 内实现，无第三方依赖。所有文本先经 `esc()`，只输出白名单标签；链接不解析、不产生 `<a>`。

## 错词选项

答题锁定后在每个 option 内部渲染：

```html
<span class="option-copy">
  <b class="option-source">word</b>
  <span class="option-meaning">中文翻译</span>
</span>
```

正确项和误选项保留状态色，不再额外渲染“全部选项释义”区块。

## 仓库布局

```text
frontend/   唯一 Vue 3 + Vite 前端源码（双端共享）
android/    Android 原生工程
www/        Android WebView 构建产物与离线词库
desktop/    MyGo 桌面宿主（desktop/frontend/ 为构建产物，不入库）
core/       Go 决策核心
docs/       文档
scripts/    构建、清洗、抽帧
data/       原始与清洗数据
database/   SQLite 副本
```

`main` 为默认分支（稳定主干），`dev` 为集成分支；原 `desktop` 分支已归档为 `archive/desktop` 标签。
