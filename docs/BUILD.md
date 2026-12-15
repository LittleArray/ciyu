# 构建说明

## 环境

- Node.js 24+
- npm
- JDK 21
- Android SDK 35
- Gradle 8.11.1
- Go 1.27+（桌面端）
- MyGo 0.11+（桌面端）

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
