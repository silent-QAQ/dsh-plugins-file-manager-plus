# dsh-file-manager-plus

一个 DSH（DeepSeek Harness）插件：**文件管理能力增强**。

它**不新增任何页面**，而是把能力直接挂到你正在用的那棵文件树（`dsh-better-sidebar` 的「文件」页）的**右键菜单**里：剪切、复制、粘贴、原地压缩与解压（zip / 7z / rar / tar / tar.gz / gz）、打开并查询/修改 SQLite 数据库、编辑 `.sql` 等文本文件。重命名、删除、新建这些原版已有的条目不动。

## 能力

| 需求 | 实现 |
| --- | --- |
| 移动 / 剪切 / 复制 / 粘贴 | 工具栏剪切、复制、粘贴；剪贴板按会话页面独立，粘贴默认拒绝覆盖同名条目（`exists`） |
| 左键框选 | 在空白处按下左键拖出选框，跨过的行全部选中；Ctrl/Cmd 追加，Shift 连选，Ctrl/Cmd 单击切换 |
| 解压 | `zip`、`7z`、`rar`、`tar`、`tar.gz`/`tgz`、单文件 `gz`；成员名先校验再落盘 |
| 压缩（只压缩不下载） | `zip`、`7z`、`tar`、`tar.gz` 直接写进工作区，全程不经过浏览器 |
| 打开并修改 sqlite / sql | 双击数据库文件进入表浏览器 + SQL 执行面板（默认只读，勾选后才允许写入）；双击 `.sql` 等文本文件进入编辑器并保存 |

同时提供：新建文件夹、重命名、删除（不可撤销，需确认）、刷新、逐级展开、大小显示。

## 安装

```bash
# 在 DSH 中把本目录当作 bundle 安装
dsh plugin --profile web add /root/mcm/file-manager-plus
```

或通过宿主提供的插件管理接口 `plugin_manager` 的 `install_bundle`，`target` 传本目录的绝对路径。安装后 `pair` 会在 profile 的 Cordis 树里追加一行 Host 插件（见 `cordis.patch.yml`），浏览器侧由 `package.json` 的 `dsh.client` 声明。

左键按住拖动即可**框选**：从行的任意位置按下、拖过一个矩形，框内的行就被选中（Ctrl/Cmd/Shift 按住则追加）。松手前有实时高亮；按下不移动仍是普通单击，双击、展开、右键都不受影响。**只在「文件」栏生效**——判定的锚点是文件树自己的行容器（`*_explorerBody`），所以在对话、任务管理、MC 控制台、编辑器里怎么拖都不会起框。框选出来的选区与文件树自己的多选是同一份状态，所以批量删除、批量压缩、右键菜单里的剪切/复制都按整个选区生效。

打开方式：右侧栏「文件」页里**右键任意一行**，菜单下半部分就是本插件的条目（`剪切`、`复制`、`粘贴到此处`、`压缩为压缩包…`、`解压到此处`、`打开数据库`、`编辑这个文件`）。只有适用当前行的条目会出现：`.zip/.7z/.rar/.tar*` 才显示解压，`.db/.sqlite/.sqlite3` 才显示打开数据库，文本类扩展名才显示编辑。

## 结构

```
file-manager-plus/
├─ index.js            Host 半边：Cordis 插件 + POST /file-manager-plus/api/<method>
├─ client.js           浏览器半边：window.__ModuleLoader__ 模块，注册标签类型与页面
├─ core/
│  ├─ paths.js         路径围栏（工作区根目录约束、压缩包成员名校验）
│  ├─ listing.js       单层目录列举
│  ├─ ops.js           新建 / 重命名 / 复制 / 移动 / 删除
│  ├─ archive.js       压缩、列举、解压（按扩展名 + 魔数判定格式）
│  ├─ sevenzip.js      7z / rar 支持（内置 7-Zip WASM）
│  └─ db.js            SQLite 浏览与执行、文本读写
├─ tests/              node --test 套件
├─ locale/             插件市场显示用的中英文文案
├─ docs/               DETAIL.md / DETAIL.zh.md（详情页）
└─ cordis.patch.yml    bundle 安装时插入的 Host 插件行
```

## 安全模型

- **工作区围栏**：所有路径先按**存活会话**的 `cwd` 解析（没有全局兜底，未知 `sessionId` 直接 `no-session`），词法上越出根目录的一律拒绝（`outside-root`），工作区根自己不能被删除或改名（`root-immutable`）。
- **压缩包成员**：绝对路径、盘符、`..` 段、NUL 字节直接拒绝（`bad-archive-entry`），并且在写任何字节之前完整校验一遍。
- **覆盖**：默认不覆盖；只有显式 `overwrite` 才会替换。
- **配额**：单目录条目数、压缩包条目数、压缩包字节数、展开后总字节数、递归深度、SQL 结果行数都有上限，可在插件行 `config` 中调整。
- **数据库写入**：默认只读打开；写入需要前端显式勾选，并受 `allowDatabaseWrites` 开关约束。
- **HTTP 入口**：`webServer` 路由本身没有服务端统一鉴权，因此每个请求先过 `ctx.connection.requestRejection(request)`——与 DSH 自带 `/api`、`/sidebar` 路由相同的浏览器信任校验——不通过直接 403；随后只接受 `POST` + `application/json`，并要求 `Origin` 与 `Host` 一致。
- **会话绑定**：请求必须指向一个**存活**的 Session，其 `cwd` 就是唯一根目录；没有全局兜底目录，未知 `sessionId` 一律 `no-session`，因此 id 本身决定能碰到哪个目录。

## 已知限制

- 词法围栏只保证路径文本不越界；工作区内的符号链接由操作系统解析，与宿主上其它程序一致。
- `.tar.bz2` / `.tar.xz` 暂不支持（两者都需要额外解压器）；`.7z` 写入固定为 `7z` 格式。
- zip 与 7z 的解压/压缩会把压缩包读进内存，因此受 `maxArchiveBytes` 上限约束（默认 512 MiB）。
- SQLite 依赖 Node 内置的 `node:sqlite`（需要 Node ≥ 22.5；DSH 要求 Node ≥ 24，满足）。缺少该模块时端点返回 `sqlite-unavailable`。
- 界面文案走插件自带的 `client.js` 词典（跟随 `navigator.language` 中/英切换），不使用 DSH 客户端的 locale 服务。

## 开发

```bash
cd /root/mcm/file-manager-plus
npm install            # 安装 fflate / tar-stream / 7z-wasm，以及测试用的 react、react-dom、jsdom
npm test               # node --test tests/
```

测试覆盖：路径围栏、压缩包成员校验、目录列举与排序、增删改移动复制、zip / tar.gz / 7z 往返、恶意 zip 拒绝、SQLite 读取与写入开关，以及端点层的成功/拒绝路径和浏览器半边的注册、点选、框选与压缩对话框。
