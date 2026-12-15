# 技术架构

## 总览

```text
Word Isle
├── Android
│   ├── Capacitor WebView
│   ├── www/ 前端
│   ├── sql.js + IndexedDB
│   └── Go core WASM
└── Desktop
    ├── MyGo WebView
    ├── desktop/ 宿主
    ├── Go core 原生库
    └── 原生 SQLite
```

同一套纯 Go 决策核心负责：

- `SelectSession`
- `Answer`
- `Summary`
- `Version`

Android 通过 `core.wasm` 调用，桌面通过 MyGo bindings 直接调用。

## Android

### 前端

- 原生 HTML / CSS / JavaScript
- Material Design 3 tokens
- sql.js 1.17（WASM SQLite）
- IndexedDB 持久化整个数据库
- 词库：`www/assets/cet4.db`

### Core

- `www/core/core.wasm`
- `www/core/ciyu-core.js`
- 会话选择、答题调度、总结
- WASM 不可用时回退 JS

### 原生桥

`MainActivity.java` 提供：

- 系统栏深浅色
- 安全区 Insets
- IME Insets 高度
- 学习总结截图分享
- 原生 JSON 导出

### 网络

OpenAPI 请求通过 CapacitorHttp 原生通道发出，不经过 WebView `fetch`，因此不受 CORS 限制。Web 预览仍使用 fetch。

## Desktop

### 宿主

- MyGo
- `desktop/main.go`
- `desktop/frontend/`
- `core/`

### 服务

```text
CoreService
  SelectSession / Answer / Summary / Version

DesktopService
  Snapshot / SaveAnswer / Summary / WrongList
  LoadSession / SaveSession
  SetMastered / RemoveWrong / SetAnalysis
  SaveDatabase / LoadDatabase
  StorageInfo / CaptureStats / SaveText
```

### 存储

- 原生 SQLite：`ciyu.db`
- sql.js 与原生读写处于过渡期
- 关键路径已原生：答题、错词、总结、快照、session
- 文件保存在系统用户数据目录

## 搜搜

1. 输入框触发 `input`
2. 根据输入生成候选问题
3. 半屏候选面板
4. 选中问题后：
   - `db.searchWords()` 匹配词条
   - 把词性、音标、释义、完整释义注入消息
   - `llm.chat()` 调用 OpenAPI
   - 回复进入气泡对话
5. Android IME 高度由原生 Insets 提供，输入框和候选面板跟随键盘上移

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
android/    Android 原生工程
www/        WebView 前端与词库
desktop/    MyGo 桌面宿主
core/       Go 决策核心
docs/       文档
scripts/    构建、清洗、抽帧
data/       原始与清洗数据
database/   SQLite 副本
```

`android` 为默认分支；`desktop` 使用同一棵根目录树。
