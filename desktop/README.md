# 词屿 · MyGo desktop host

This is the first desktop shell. It uses the same web frontend as the Android
build (embedded in `frontend/`) and exposes the same pure `ciyu/core` through
MyGo bindings.

## Build

```bash
export PATH=${HOME}/opt/go/bin:$PATH
${HOME}/opt/mygo build
```

Output on Linux: `build/linux-amd64/ciyu`, `.deb`, `.rpm`, and a `.tar.gz`.
The executable starts the WebView and the frontend. The page detects
`window.mygo` and calls `CoreService.SelectSession`, `Answer`, and `Summary`
directly. The desktop build no longer bundles core.wasm; Android keeps it. `DesktopService.CaptureStats`
saves the summary card as PNG, and `DesktopService.SaveText` provides the
JSON export dialog for moving data between Android and desktop.
`DesktopService.LoadDatabase` / `SaveDatabase` persist the sql.js SQLite file
at `~/.config/词屿/ciyu.db` on Linux, instead of relying only on IndexedDB.
`DesktopService.StorageInfo` opens that file with MyGo native SQLite
(`plugins/sqlite`); it reports SQLite 3.53.4 and the table counts.
`DesktopService.SaveAnswer` writes each answer transactionally to the same
native SQLite file; Summary and WrongList already read it natively.

The `replace ciyu => ..` in go.mod is local to this checkout. For release,
publish `ciyu/core` as a module (or make `ciyu` a single module) and remove
the replace.
