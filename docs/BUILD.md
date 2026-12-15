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
| `core/*.go` | 决策核心：`Select` / `Answer` / `Summarize` |
| `core/wasm/main.go` | WASM 入口，暴露 `CiyuCore.invoke(method, payload)` |
| `scripts/build-wasm.sh` | 构建脚本，输出 `www/core/core.wasm` 与 `www/core/wasm_exec.js` |

**`core.wasm` 与 `wasm_exec.js` 是构建产物，不入库。** 克隆仓库后必须先构建，
否则 `www/core/` 下只有 `ciyu-core.js`，应用启动即报「core 未加载」。

```bash
npm run build:core     # 等价于 ./scripts/build-wasm.sh
```

脚本会从 `go env GOROOT` 复制 `wasm_exec.js`，因此二者始终同版本。若 `go` 不在 PATH：

```bash
GO_BIN=/path/to/go/bin/go ./scripts/build-wasm.sh
```

打包与预览都会先重建 core，无需手动记得这一步：

| 命令 | 行为 |
| --- | --- |
| `npm run build:core` | 只重建 `core.wasm` + `wasm_exec.js` |
| `npm run sync` | 重建 core，再 `cap sync android` |
| `npm run apk` | 重建 core → `cap sync` → `gradlew assembleDebug` |
| `npm run serve` | 本地预览（不重建，用现有产物） |

单测：

```bash
cd core && go test ./...
```

**修改 `core/*.go` 后必须重新构建**，否则跑的还是旧的 `core.wasm`。
`wasm_exec.js` 与 `core.wasm` 必须成对更新，版本不匹配会导致运行时加载失败。

## Android

```bash
npm install
npm run build:db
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

```bash
cd desktop
go build ./...
mygo build
```

桌面数据库位于系统用户数据目录下的 `ciyu.db`。

## 数据重建

```bash
npm run build:db
```

脚本使用 Node 内置 `node:sqlite`，输入数据在 `data/`，输出到 `www/assets/cet4.db` 与 `database/cet4.db`。

## 检查

```bash
node --check www/js/app.js
node --check www/js/db.js
node --check www/js/llm.js
node --check desktop/frontend/js/app.js
node --check desktop/frontend/js/db.js
(cd core && go build ./...)
```

## 代理

如网络需要代理，在本地 Gradle / Go 环境中自行配置。仓库不保存代理地址、账号或密钥。
