# 部署细节（Deployment）

本文是 [README](../README.md) 的补充，按步骤把最容易出错的细节写清楚。全程 **不需要 Wrangler**，只要浏览器 + Cloudflare 账号。

---

## 0. 前置条件

| 项 | 要求 |
| --- | --- |
| Cloudflare 账号 | 免费账号即可（免费版 CPU 时间 10ms，见 [已知限制](../README.md#已知限制)） |
| 目标网站 | 能通过 HTTPS 访问，且不在 `BYPASS_HOSTS` 里 |
| 浏览器 | 已开启 Cookie、关闭“阻止第三方 Cookie” |

---

## 1. 创建并部署 Worker

1. Cloudflare 控制台 → 左侧 **Workers 和 Pages** → **创建**。
2. 选择 **Worker**（不是 Pages），起名，例如 `proxy`。名字会成为 `proxy.<子域>.workers.dev` 的一部分。
3. 进入代码编辑器，**全选**默认代码后用 [`worker.js`](../worker.js) 全文覆盖。
4. 右上角 **部署**。等待出现“已部署”提示。
5. 复制生成的地址；此时先别急着用，先做第 2 步。

> 部署按钮一次只保存“当前版本”。以后改了 `PROXY_REWRITE` 里的配置，**必须再点一次部署**才会生效。

---

## 2. 开启 Access 鉴权（防滥用，务必做）

目的：让这个 Worker **只有你能访问**。否则它就是一个公开的免费代理，流量、CPU 全部计入你的账号配额，还可能被 Cloudflare 判定为滥用。

### 2.1 确认 workers.dev 已开启

Worker → **设置 → 域和路由**，`workers.dev` 这一行应为“已启用”。

### 2.2 新建 Access 应用

1. Cloudflare 控制台 → **Access → 应用程序**（新版叫 **Zero Trust → Access → Applications**）→ **添加应用程序**。
2. 类型选 **Self-hosted**（自托管）。
3. **应用程序域名**填你的 Worker 域名：
   ```
   proxy.<你的子域>.workers.dev
   ```
4. 会话时长推荐 **24 小时**，其余默认。
5. **添加策略**：
   - 名称：`Only me`
   - 动作：**允许**
   - 条件：**Cloudflare 账户成员**（或 **Emails** → 填你自己的邮箱）
6. 保存。

> 也可以把“允许”条件换成 **IP 范围**，这样多台设备免登录；或者再建一个 **Service Token** 策略给脚本用。

### 2.3 把 Worker 的访问策略设为“所有流量”

Worker → **设置 → 域和路由 → Worker 策略 → Worker Access**，选择：

```
所有流量（All traffic）
```

生效后打开 Worker 地址会先弹出 Cloudflare Access 登录页；登录通过后才进入代理。

### 2.4 校验是否真的生效

用一个**没有登录 Access** 的环境验证（手机流量 / 另一台电脑 / 终端）：

```bash
curl -I https://proxy.<你的子域>.workers.dev/https://x.com
# 期望：HTTP/2 302，Location 指向 https://<你的团队>.cloudflareaccess.com/...
```

如果直接返回 200 → **鉴权没生效**，检查 2.2 的域名与 2.3 的策略是否都配好了。

配置完成后的界面示意（就是你截图里的那个页面）：

![Worker 策略：Worker Access = 所有流量](../docs/access-control.png)

---

## 3. 自定义域名（强烈推荐）

`*.workers.dev` 在国内经常被干扰，自定义域名更稳。

1. 域名需已托管在你的 Cloudflare 账户（NS 指向 Cloudflare）。
2. Worker → **设置 → 域和路由 → 添加 → 自定义域**。
3. 填入 `proxy.example.xyz`，保存，等待证书签发（通常 1 分钟内）。
4. **回到 Access → 应用程序**，把这个新域名**也加进同一个应用**（或新建应用）。
   ⚠️ 只加 `workers.dev`、不加自定义域名 = 新域名**没有鉴权**，可以直接被任何人使用。
5. 测试：`curl -I https://proxy.example.xyz/https://x.com` 应返回 Access 的 302。

> 建议：自定义域名生效后，在 Workers 设置里**关闭 workers.dev 路由**，只保留自定义域名，减少暴露面。

---

## 4. 使用与自测

```
https://proxy.example.xyz/https://x.com
```

打开后应该看到：

1. 浏览器地址栏秒变 `https://proxy.example.xyz/`（裸路径模式的 302，见 README「裸路径模式」）；
2. X 首页正常渲染，字体是 Chirp（说明 `text/css` 改写与字体代理都正常）；
3. 点击“登录”，登录弹窗正常出现（说明前端路由与请求头透传都正常）；
4. 登录后刷新，仍是登录态（说明 Cookie 规整正常）。

### 逐项排查

| 检查项 | 命令 | 期望 |
| --- | --- | --- |
| Access 是否生效 | `curl -I https://<域名>/https://x.com` | 302 → `cloudflareaccess.com` |
| 上游是否可达 | `https://<域名>/__diag?url=https%3A%2F%2Fx.com%2F` | `status: 200`，`bodyLength` 较大 |
| 样式是否改写 | 浏览器 DevTools → Network 过滤 `css` | URL 形如 `https://<域名>/https://abs.twimg.com/...` |
| 字体是否代理 | Network 过滤 `woff2` | 同上，且状态 200、`Content-Type: font/woff2` |
| 登录接口是否透传 | Network 过滤 `task.json` | 请求头里有 `authorization`、`x-csrf-token` |

---

## 5. 配置调整速查

改 `worker.js` 顶部的 `PROXY_REWRITE` → 重新部署。

| 想做什么 | 改哪一项 |
| --- | --- |
| 关闭全量改写（退回同源改写） | `ENABLED: false` |
| 只改写静态资源，链接保持原样 | `REWRITE_ANCHORS: false` |
| 关掉裸路径模式（只用 `/https://...` 前缀） | `BARE_PATH_MODE: false` |
| 某站点被 Cloudflare 挑战页拦住 | 把该主机加进 `BYPASS_HOSTS` |
| 一台 Worker 上同时开多个站点、Cookie 要隔离 | `COOKIE_NAMESPACE: 'namespaced'`（注意会让 X 登录失效） |
| 想要隐身指纹而非登录 | `FORWARD_CLIENT_HEADERS: false` + `FORWARD_COOKIES: false` |

---

## 6. 用 Wrangler 部署（可选）

```bash
npm i -g wrangler
wrangler login
# 仓库根目录直接部署单个文件
wrangler deploy worker.js --name proxy --compatibility-date 2026-11-01
```

> 也可以新建 `wrangler.toml` 固定配置，这里不强制要求；控制台部署与 Wrangler 部署可以混用，但**以最后部署的那份为准**。

---

## 7. 成本与配额

| 项目 | 免费版 | 付费版 |
| --- | --- | --- |
| 每日请求数 | 10 万 | 按套餐 |
| CPU 时间 | **10ms / 请求** | 30s / 请求 |
| 单次响应大小 | 无硬限制，但受内存约束 | 同 |

> 大 HTML 改写（例如 X 首页）在免费版可能触发 `1102 Worker exceeded CPU time limit`。如果频繁出现，升级 Workers 付费版或减少 `WATCH_DOM` 之外的额外处理。

---

## 8. 安全清单

- [x] Access 应用已覆盖**所有**对外域名（`workers.dev` + 自定义域名）
- [x] Worker 策略 = 所有流量
- [x] 未把 Worker 地址公开发布（Access 已登录后链接也无法被他人直接使用）
- [x] 关闭 `workers.dev` 路由（仅用自定义域名时）
- [x] 定期在 **Workers → 指标** 查看请求量，异常增长说明可能被滥用
