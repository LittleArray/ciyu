# 构建说明

## 环境

- Node.js 24+
- npm
- JDK 21
- Android SDK 35
- Gradle 8.11.1
- Go 1.27+（Go core 与桌面端）
- MyGo 0.11+（桌面端）

## Go core（WASM）

`core/` 是独立的 Go module，Android 与 Web 端通过 `www/core/core.wasm` 调用：

| 路径 | 作用 |
| --- | --- |
| `core/*.go` | 决策核心：`Select` / `Answer` / `Summarize` / `Diagnose` |
| `core/wasm/main.go` | WASM 入口，暴露 `CiyuCore.invoke(method, payload)` |
| `scripts/build-wasm.mjs` | 跨平台构建脚本（Windows / macOS / Linux），输出 `www/core/core.wasm` 与 `www/core/wasm_exec.js` |

**`core.wasm` 与 `wasm_exec.js` 是构建产物，不入库。** 克隆仓库后必须先构建，
否则 Android / Web 端启动即报「core 未加载」。

```bash
npm run build:core     # 跨平台执行 node scripts/build-wasm.mjs
```

脚本会从 `go env GOROOT` 复制 `wasm_exec.js`，因此二者始终同版本。若 `go` 不在 PATH，可通过 `GO_BIN` 环境变量指定 Go 可执行文件路径。

构建前端时，Vite 会自动从 `package.json` 的 `version`（可用 `CIYU_VERSION` 覆盖）、当前 Git 短哈希与构建时间注入版本号到「关于词屿」页面。

打包与预览都会先重建 core，无需手动记得这一步：

| 命令 | 行为 |
| --- | --- |
| `npm run dev` | 启动 Vite 本地开发服务器（带热更新，自动映射 `www/` 静态资产） |
| `npm run typecheck` | 运行 `vue-tsc` 类型检查 |
| `npm run build:core` | 只重建 `core.wasm` + `wasm_exec.js` |
| `npm run build:android` | 构建 Vue 前端到 `www/`（供 Android / Web 使用） |
| `npm run build:desktop` | 构建 Vue 前端到 `desktop/frontend/`（不拷贝 `core.wasm`） |
| `npm run sync` | 重建 core → 构建 Android 前端 → `cap sync android` |
| `npm run apk` | `sync` → `gradlew assembleDebug` |
| `npm run serve` | 预览已构建的 `www/` 静态产物（不重建） |

单测：

```bash
cd core && go test ./...
```

**修改 `core/*.go` 后必须重新构建**，否则跑的还是旧的 `core.wasm`。
`wasm_exec.js` 与 `core.wasm` 必须成对更新，版本不匹配会导致运行时加载失败。

## Android

```bash
npm install
npm run build:core
npm run build:db
npm run build:android
npx cap sync android
cd android
./gradlew assembleDebug
```

如果使用本地 Gradle：

```bash
cd android
gradle assembleDebug
```

产物：

```text
android/app/build/outputs/apk/debug/app-debug.apk
```

### 可选：Web 预览

```bash
npm run serve
```

默认地址：

```text
http://127.0.0.1:8090
```

## Desktop

### 1. 安装 MyGo CLI

如果本机还没有 `mygo` 命令，先安装与 `desktop/go.mod` 同版本的 CLI（需确保 `go env GOBIN` 在 `PATH` 中）：

```bash
go install github.com/egoist/mygo/cmd/mygo@v0.11.1
```

若不想全局安装，下方 `mygo build` 也可替换为 `go run github.com/egoist/mygo/cmd/mygo@v0.11.1 build`。

### 2. 构建桌面应用

前端产物由统一源码 `frontend/` 构建至 `desktop/frontend/`（不入库）：

```bash
npm install
npm run build:desktop
cd desktop
go build ./...
mygo build
```

产物输出在 `desktop/build/`；桌面数据库位于系统用户数据目录下的 `ciyu.db`。

## 数据重建

```bash
npm run build:db
```

脚本使用 Node 内置 `node:sqlite` 与 `node:zlib`（无需外部 `unzip` 命令，全平台通用），输入数据在 `data/`，输出到 `www/assets/cet4.db` 与 `database/cet4.db`。

## 检查

```bash
npm run typecheck
npm run build:android
npm run build:desktop
(cd core && go test ./...)
(cd desktop && go vet ./...)
```

## 代理

如网络需要代理，在本地 Gradle / Go 环境中自行配置。仓库不保存代理地址、账号或密钥。
