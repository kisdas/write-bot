# 本地写作服务（automation）

工作台 HTML 的后端桥梁，负责两件事：

1. **生成**：选题、正文、插图提示词（优先 DSH 本地生成，失败回退规则模板）；
2. **落盘**：把成稿按稿件编号写进 `01_选题库`～`06_发布归档`，并做机器合规检查。

## 启动

先进入「写作机器人」目录，再启动服务：

```bash
cd 写作机器人
node automation/server.js
```

启动后终端显示（当前 `config.js` 默认走 DSH）：

```
写作服务已启动：http://localhost:8787
生成模式：DSH 本地生成（配置见 automation/config.js）
工作区：/…/写作机器人
```

然后双击打开根目录的 `写作机器人工作台.html` 即可。页面顶部会显示服务连接状态；**服务未启动时，生成按钮自动降级用内置模板，但「保存到工作区」不可用**（落盘必须有服务）。

## 接口

| 方法 | 路径 | 入参 | 返回 |
| --- | --- | --- | --- |
| GET | `/api/health` | — | `{ok, mode, dsh, llm, workspace}` |
| POST | `/api/topics` | `{account?, count?}` | `{topics:[…], engine:'dsh'\|'rule'}` |
| POST | `/api/body` | `{topic, platform}` | `{title, body, engine}` |
| POST | `/api/image-prompt` | `{topic, slot, index}` | `{prompt, slot, palette, engine}` |
| POST | `/api/check` | `{title, body, platform, account}` | `{ok, errors[], warnings[], summary}` |
| POST | `/api/save` | 稿件对象 + `force?` | `{ok, id, files[], compliance}` |
| POST | `/api/publish` | 稿件对象 + `review[]` | 同上，额外写 `06_发布归档/` |

### 两个闸门

- **合规闸门**：`/api/save`、`/api/publish` 遇到 `error` 级问题返回 `422`，不写文件；传 `force: true` 可强制写入（并在审稿记录里留下问题清单）。
- **审稿闸门**：`/api/publish` 要求 `review` 非空且每一项 `pass === true`，否则返回 `422`。页面上按钮置灰只是提示，这里才是真拦截。

### 来源校验

POST 请求必须带 `Content-Type: application/json`，且 `Origin` 只允许 `null`（`file://` 页面）、`localhost` / `127.0.0.1`，否则返回 `403`。用来挡住随手打开的其他网页调用本地服务、消耗你的账号额度。

## 落盘规则

稿件编号：`YYYYMMDD-账号-关键词`，例如 `20261128-奶爸实说-口水疹护理`。同一编号贯穿五个文件：

| 阶段 | 路径 |
| --- | --- |
| 选题卡 | `01_选题库/已立项/{编号}.md` |
| 成稿 | `03_文稿/{平台}/{编号}.md` |
| 插图需求 | `04_插图素材/待生成/{编号}.md` |
| 审稿记录 | `05_审稿记录/{编号}.md` |
| 发布归档 | `06_发布归档/已发布/{编号}.md` |

发布时还会往 `06_发布归档/发布记录.csv` 追加一行台账（同一编号不重复追加）。

## 文件

- `config.js`：端口、跨域、**大模型接入配置预留位**、DSH 路由补丁。
- `generators.js`：选题池、三平台正文模板、插图提示词规则；返回值带 `engine` 标明是否降级。
- `compliance.js`：合规与成稿质量规则（绝对化用语、越界诊断/用药、AI 感、数据无来源、缺就医提示）。
- `store.js`：稿件编号生成与六个目录的读写。
- `server.js`：零依赖 Node http 服务，路由、JSON 解析、来源校验。
- `dsh-route.yml`：给 headless profile 打开账号凭证并指定 `deepseek-flash` 的路由补丁。

## 同步历史数据

```bash
node automation/import-history.js          # 写入
node automation/import-history.js --dry    # 只打印计划
```

从默认工作区（`~/Documents/deepseek-harness/default-workspace`）读取：

- `wechat-archive/naiba-shishuo-stats/`：后台近 30 天导出 → `02_数据调研/后台数据/奶爸实说-近30天导出/`
- `wx-format/posts/`：8 篇成稿 → `03_文稿/公众号/`，封面 → `04_插图素材/已生成/`
- 发稿记录解析后 → `06_发布归档/已发布/` + `发布记录.csv`

可重复执行：同一编号覆盖，台账按编号去重。`06_发布归档/历史同步说明.md` 记录本次同步范围和对应关系。

## 同步微信后台数据

```bash
node automation/wechat-sync.js status   # 看登录态（0 已登录 / 2 未登录）
node automation/wechat-sync.js login --qr   # 生成二维码，微信扫一次
node automation/wechat-sync.js sync     # 后台导出 → 解析 → 重建看板
```

- 登录态保存在独立 Chrome 配置目录 `.wechat-profile/`，不保存账号密码。
- `login --qr` 会把二维码截到 `.wechat-profile/qr.png`；有界面模式 `login --show` 只在用户自己的终端里可用（Agent 沙箱弹不出窗口）。
- `sync` 默认无界面；失败时可 `sync --show` 手动点导出。
- 导出文件要求是后台的 `.xls`（xlrd 不支持 `.xlsx`）；解压、解析、看板重建都在同一条命令里完成。

## 生成数据看板

```bash
node automation/build-dashboard.js
```

读 `02_数据调研/后台数据/奶爸实说-近30天导出/*.csv`，生成 `07_数据看板/数据分析.html`（单文件）和 `数据快照.json`。页面结构在 `07_数据看板/模板.html`，脚本只负责注入数据。

说「打开数据分析」时，工作区技能 `data-analysis` 会自动执行上面两条命令并打开页面。

## 接入真实大模型（拿到 key 后）

1. 打开 `config.js`，把 `llm.enabled` 改为 `true`，填 `apiBase / apiKey / model`。
2. 在 `generators.js` 的对应生成函数里，把规则模板结果替换为 `await callLLM(messages)` 的返回。
3. 重启服务即可，前端页面不用改。

## 当前边界

- 插图只产出提示词，未接真实生图模型；出图后按 `{编号}-{序号}.png` 放进 `04_插图素材/已生成/`。
- 「发布」是**本地归档**，会写文件、记台账，但不推送公众号 / 小红书；发布链接和阅读数据需要手动回填。
- DSH 调用失败会静默回退规则模板，页面会提示「规则模板降级」，但不会中断流程。
