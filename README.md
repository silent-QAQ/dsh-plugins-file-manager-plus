# dsh-file-manager-plus

一个 DSH（DeepSeek Harness）插件：**文件管理能力增强**。

它**不新增任何页面**，而是把能力直接挂到你正在用的那棵文件树（`dsh-better-sidebar` 的「文件」页）的**右键菜单**里：剪切、复制、粘贴（可跨项目）、原地压缩与解压（zip / 7z / rar / tar / tar.gz / gz）、**可视化管理 SQLite 数据库**、编辑 `.sql` 等文本文件。重命名、删除、新建这些原版已有的条目不动。

仓库：<https://github.com/silent-QAQ/dsh-plugins-file-manager-plus>

## 能力

| 需求 | 实现 |
| --- | --- |
| 移动 / 剪切 / 复制 / 粘贴 | 右键菜单 `剪切` / `复制` / `粘贴到此处`；作用于整个选区；剪贴板**跨项目**有效（来源会话由 Host 复核）；默认不覆盖同名条目（`exists`） |
| 左键框选 | 在文件栏里按住左键拖出选框，跨过的行全部选中；Ctrl/Cmd 追加，Ctrl/Cmd 单击切换；**只在「文件」栏生效** |
| 解压 | `zip`、`7z`、`rar`、`tar`、`tar.gz`/`tgz`、单文件 `gz`；成员名先校验再落盘 |
| 压缩（只压缩不下载） | `zip`、`7z`、`tar`、`tar.gz` 直接写进工作区，全程不经过浏览器 |
| 可视化数据库管理 | 右键 `.db` / `.sqlite` / `.sqlite3` → 表格网格（排序、分页、行级增删改）、结构页签、建表 / 改名 / 删表；SQL 收在「高级：SQL」 |
| 编辑 sql / 文本 | 右键 `.sql`、`.md`、`.json` 等 → 编辑器浮层，保存写回工作区 |

## 怎么用

右侧栏「文件」页里**右键任意一行**，菜单下半部分就是本插件的条目：

```
剪切
复制
粘贴到此处
压缩为压缩包…        （目录、或多个文件）
解压到此处           （.zip/.7z/.rar/.tar*/.gz）
打开数据库           （.db/.sqlite/.sqlite3）
编辑这个文件         （文本类扩展名）
```

只有适用当前行的条目会出现。

### 框选

从文件栏的行上按下左键、拖动，松手即选中框内的行；拖动过程中有实时高亮。按下不移动仍是普通单击，双击、展开、右键都不受影响。

判定的锚点是文件树自己的行容器（`*_explorerBody`），所以**在对话、任务管理、MC 控制台、编辑器里怎么拖都不会起框**。框选出来的选区就是文件树自己的多选状态（插件通过派发 Ctrl+click 复用它的 `handleActivate`），因此批量删除、批量压缩、右键菜单里的剪切/复制都按整个选区生效。

### 数据库

右键数据库文件 →「打开数据库」，是一个真正的表格管理器，不需要写 SQL：

- **数据**页签：整页表格，点列头排序（▲▼），`50/100/200 行/页` 分页，`NULL` 灰显，BLOB 显示字节数；
- **行操作**：`＋ 新增行`、每行 `编辑` / `删除`；编辑表单按表的真实 schema 生成（列名 · 类型 · PK · NOT NULL），空值用 NULL 勾选框；
- **结构**页签：列名 / 类型 / PK / NOT NULL / 默认值一览；
- **表操作**：`＋ 新建表`（逐列填名字、类型、PK、非空）、`重命名`、`删除表`（二次确认）；
- **高级：SQL**：默认折叠，给表格表达不了的事（多表 join、批量 `UPDATE … WHERE`）用。

行身份优先 `rowid`，没有 `rowid` 的表退回主键；两者都没有的表明确拒绝（`no-key`），不会悄悄改错行。视图只读。

## 安装

```bash
git clone https://github.com/silent-QAQ/dsh-plugins-file-manager-plus
cd dsh-plugins-file-manager-plus
npm install                                   # 运行时依赖：fflate / tar-stream / 7z-wasm

# 把当前目录当作 bundle 装进你的 profile（把 web 换成你的 profile 名）
dsh plugin --profile web add "$PWD"
```

或用宿主提供的 `plugin_manager` 工具：`install_bundle`，`target` 传本目录的绝对路径。

安装后 `dsh plugin … add` 会在 profile 的 Cordis 树里追加一行 Host 插件（见 `cordis.patch.yml`），浏览器侧由 `package.json` 的 `dsh.client` 声明，**刷新页面**生效。

开发时可改用链接安装，改完源码只需禁用/启用一次插件（或重启 DSH）即可：

```bash
npm --prefix ~/.dsh/profiles/web install link:"$PWD"   # 或直接编辑 profile 的 package.json
```

## 结构

```
file-manager-plus/
├─ index.js            Host 半边：Cordis 插件 + POST /api/file-manager-plus/<method> 路由族
├─ client.js           浏览器半边：__ModuleLoader__ 模块，向 better-sidebar 注册右键动作 + 框选层 + 浮层
├─ core/
│  ├─ paths.js         路径围栏（工作区根目录约束、压缩包成员名校验）
│  ├─ listing.js       单层目录列举
│  ├─ ops.js           新建 / 重命名 / 复制 / 移动 / 删除（复制与移动支持跨工作区来源）
│  ├─ archive.js       压缩、列举、解压（按扩展名 + 魔数判定格式）
│  ├─ sevenzip.js      7z / rar 支持（内置 7-Zip WASM）
│  └─ db.js            SQLite 表格分页/排序、行级增删改、建表改名删表、SQL、文本读写
├─ tests/              node --test 套件（核心 / 已认证路由 / 浏览器半边）
├─ locale/             插件市场显示用的中英文文案
├─ docs/               DETAIL.md / DETAIL.zh.md（详情页）
└─ cordis.patch.yml    bundle 安装时插入的 Host 插件行
```

## 安全模型

- **工作区围栏**：所有路径先按**存活会话**的 `cwd` 解析（没有全局兜底，未知 `sessionId` 直接 `no-session`），词法上越出根目录的一律拒绝（`outside-root`），工作区根自己不能被删除或改名（`root-immutable`）。
- **跨项目粘贴不放宽围栏**：来源根目录由 Host 按 `sourceSessionId` 向会话服务**重新查一次**得到，浏览器只能报会话 id，报不出路径。
- **压缩包成员**：绝对路径、盘符、`..` 段、NUL 字节直接拒绝（`bad-archive-entry`），并且在写任何字节之前完整校验一遍。
- **覆盖**：默认不覆盖；只有显式 `overwrite` 才会替换。
- **配额**：单目录条目数、压缩包条目数、压缩包字节数、展开后总字节数、递归深度、SQL 结果行数都有上限，可在插件行 `config` 中调整。
- **数据库写入**：默认只读打开；写入受 `allowDatabaseWrites` 开关约束。DDL 一律走标识符转义，列类型走白名单，默认值只接受字面量（`'x'`、`42`、`NULL`、`CURRENT_TIMESTAMP`），表达式拼不进 SQL。
- **HTTP 入口**：走 `ctx.connection.fetch.register`——与 DSH 自带 `/api`、`/sidebar` 路由**同一条鉴权缝隙**，连接层在 `fetch` 之前先跑浏览器信任准入（无 cookie / 无效 cookie 直接 401）。另外只接受 `POST` + `application/json`。

## 已知限制

- 词法围栏只保证路径文本不越界；工作区内的符号链接由操作系统解析，与宿主上其它程序一致。
- `.tar.bz2` / `.tar.xz` 暂不支持（两者都需要额外解压器）；`.7z` 写入固定为 `7z` 格式。
- zip 与 7z 的解压/压缩会把压缩包读进内存，因此受 `maxArchiveBytes` 上限约束（默认 512 MiB）。
- 框选与右键菜单依赖 `dsh-better-sidebar` 的 DOM 约定（`*_explorerRow` / `*_explorerBody` 类名与 `data-dsh-selected` 属性），该插件大改版可能需要跟着调整。
- SQLite 依赖 Node 内置的 `node:sqlite`（需要 Node ≥ 22.5；DSH 要求 Node ≥ 24，满足）。缺少该模块时端点返回 `sqlite-unavailable`。
- 界面文案走插件自带的 `client.js` 词典（跟随 `navigator.language` 中/英切换），不使用 DSH 客户端的 locale 服务。

## 开发

```bash
npm install            # 运行时依赖 + 测试依赖
npm test               # node --test tests/  —— 26 个用例
```

测试覆盖：路径围栏、压缩包成员校验、目录列举与排序、增删改移动复制、zip / tar.gz / 7z 往返、恶意 zip 拒绝、SQLite 分页排序与行级增删改、建表改名删表、写入开关，以及端点层每条路由的鉴权/成功/拒绝路径和浏览器半边的注册、点选、框选（含「文件栏之外不起框」的反例）、跨项目粘贴与数据库行编辑。
