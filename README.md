# Cloudflare-WorkerBrowser

一个跑在 **Cloudflare Workers** 上的“浏览器代理”：把你的 Worker 域名当作浏览入口，在浏览器里通过 Worker 打开任意网站——包括登录、发言、看图片/视频这类完整交互，而不是只能看个静态快照。

> 单文件部署：把 [`worker.js`](worker.js) 全选复制进 Cloudflare Workers 编辑器 → 部署即可。无需构建、无需依赖、无需 Wrangler。

---

## 目录

- [它解决了什么](#它解决了什么)
- [快速开始（3 分钟）](#快速开始3-分钟)
  - [第 1 步：复制代码并部署](#第-1-步复制代码并部署)
  - [第 2 步：开启 Access 鉴权（强烈推荐）](#第-2-步开启-access-鉴权强烈推荐)
  - [第 3 步：设置自定义域名（推荐）](#第-3-步设置自定义域名推荐)
  - [第 4 步：开始使用](#第-4-步开始使用)
- [用法](#用法)
- [已实现的功能特性](#已实现的功能特性)
- [配置项 `PROXY_REWRITE`](#配置项-proxy_rewrite)
- [工作原理](#工作原理)
- [诊断排错](#诊断排错)
- [部署细节（DEPLOY）](docs/DEPLOY.md)
- [已知限制](#已知限制)
- [FAQ](#faq)
- [安全与免责声明](#安全与免责声明)

---

## 它解决了什么

普通反代（nginx/Caddy 之类的 `proxy_pass`）只把 HTML 转发回来，页面里的资源往往是绝对地址：

```html
<link rel="stylesheet" href="https://abs.twimg.com/responsive-web/client-web/main.xxx.css">
<img src="https://pbs.twimg.com/media/abc.jpg">
```

浏览器拿到后仍然**直连原站域名**去下载 CSS、字体、图片；在国内，这些 CDN 域名多半是打不通的，结果就是：页面出来了，但样式全丢、字体变成系统字体、图片全挂。

本项目在传输层之外加了一层**内容改写**：

1. HTML 里的所有外链资源改写成 `https://你的worker域名/https://原始域名/路径`；
2. `text/css` 响应体里的 `@import`、`@font-face` 的 `url()`、背景图也改写（字体能不能加载，关键在这一步）；
3. 浏览器端注入脚本，动态插入的资源（fetch / XHR / `setAttribute` / `img.src=` / 前端路由）也一并改写。

这样从 HTML → CSS → 字体/图片 → 接口请求，链路上的每一跳都经过同一个 Worker。

---

## 快速开始（3 分钟）

### 第 1 步：复制代码并部署

1. 打开 [Cloudflare 控制台](https://dash.cloudflare.com/) → **Workers 和 Pages** → **创建** → **Worker**。
2. 给 Worker 起个名字（例如 `proxy`），进入代码编辑器。
3. 把 [`worker.js`](worker.js) 的**全部内容**复制进去，覆盖编辑器里的默认代码。
4. 点击右上角 **部署 / Deploy**。
5. 部署完成后会得到一个地址，形如 `https://proxy.<你的账号>.workers.dev`。

> 不用改任何配置就能跑，默认值就是“全量资源改写 + 支持登录”。

### 第 2 步：开启 Access 鉴权（强烈推荐）

没开鉴权的公共 Worker 会被搜索引擎、爬虫以及各种扫描器当成免费代理来用——**流量、CPU 时间都算你的**，容易被 Cloudflare 判定为滥用。开启 Access 之后，只有你自己能访问：

1. 进入该 Worker → 顶部 **设置 → 域和路由** 里确认已开启 `workers.dev`；
2. 进入 **Access**（或 **安全 → Access 应用**）→ **管理访问**；
3. 新建应用，类型选 **Self-hosted**，域名填你的 Worker 域名（`proxy.<你的账号>.workers.dev` 或自定义域名）；
4. 策略（Policy）设成 **允许 → Cloudflare 账户成员**（或指定邮箱）；
5. 在 **Worker** 的 **设置 → 域和路由 → Worker 策略** 里，把 **Worker Access** 设为 **所有流量**。

配置完成后的界面应该长这样（这是需要你手动开启的，不开会怎样见上一段）：

![开启 Access 鉴权后的 Worker 策略页面](docs/access-control.png)

开启以后：

- 打开 Worker 地址会先弹出 Cloudflare Access 登录页，登录通过后才进入代理；
- **命令行、curl、别人转发出去的链接全部失效**，只有你自己的账号能访问；
- `/__diag` 诊断接口也同样被保护。

> 想让自己的手机/多台设备都免登录也能用：把策略换成 **允许 → IP 范围**（填你的公网出口 IP）；需要脚本调用时用 **Service Token**。

### 第 3 步：设置自定义域名（推荐）

1. 在该 Worker → **设置 → 域和路由 → 添加 → 自定义域**；
2. 填入你自己的域名（如 `proxy.example.xyz`，需托管在 Cloudflare）；
3. 绑好后**一定要在 Access 应用里把新域名也加进去**（第 2 步的域名要覆盖自定义域），否则就会出现“域名换了但谁的请求都能进”。

> `workers.dev` 域名在国内经常被干扰，自定义域名 + Access 的组合稳定得多。

### 第 4 步：开始使用

浏览器访问：

```
https://proxy.example.xyz/https://x.com
```

看到 X 首页后点“登录”正常输入账号密码即可。

---

## 用法

### 入口写法

| 写法 | 说明 |
| --- | --- |
| `https://<worker>/https://x.com` | 标准写法：直接跟上完整目标地址 |
| `https://<worker>/https%3A%2F%2Fx.com` | 编码写法，等价 |
| `https://<worker>/x.com` | 省略协议的简写 |
| `https://<worker>/` | 首页：输入框 + 历史记录，也可以直接在这里输入目标地址 |

### 裸路径模式（默认开启）

从浏览器地址栏进来时，Worker 会把**顶层页面导航** 302 到目标站的**原始路径**，并把目标站点记在 Cookie `__px_t` 里：

```
输入:   https://proxy.example.xyz/https://x.com/i/jf/onboarding/web?mode=login
跳转后: https://proxy.example.xyz/i/jf/onboarding/web?mode=login
```

这样做是因为很多站点（典型是 X）的页面是**前端路由渲染**的：JS 会拿 `location.pathname` 去匹配路由表。如果地址栏一直是 `/https://x.com/i/jf/onboarding/web`，前端路由匹配不上，就会出现“白屏 / 弹不出登录框 / 一直停在落地页”。

裸路径模式下：

- 地址栏和真实站点一致，前端路由、`history.pushState` 都能正常工作；
- 同源资源的请求路径也保持原样（`/i/api/...`、`/xxxx.js`）；
- 跨域资源（`abs.twimg.com`、`pbs.twimg.com` 等）继续用 `/https://原域名/路径` 的前缀形式；
- 想只保留前缀模式：把 `BARE_PATH_MODE` 改成 `false`。

### 登录

登录需要三件事同时成立，本项目默认都已配好：

1. **请求头透传**：X 的接口靠 `Authorization`、`x-csrf-token`、`x-client-transaction-id`、`x-twitter-active-user` 这些自定义头鉴权，重建请求头会把这些丢掉直接 403；
2. **Cookie 透传**：浏览器登录拿到的 `auth_token` / `ct0` 必须原样送出去，不能被随机 Cookie 覆盖；
3. **Set-Cookie 规整**：原站 `Set-Cookie` 带 `Domain=.x.com`，浏览器在跨域场景会拒收；Worker 一律删掉 `Domain`、缺 `Path=/` 时补齐，其余属性（`HttpOnly` / `Secure` / `SameSite` / `Max-Age`）原样保留。

结果：登录状态会存在 **你的 Worker 域名**下面。换个 Worker 域名（或换自定义域名）相当于换了一台新设备，需要重新登录。

---

## 已实现的功能特性

### 全站资源改写

- [x] **HTML 属性全量改写**：`src` `href` `poster` `action` `formaction` `data` `cite` `background` `srcset` `imagesrcset` `xlink:href` 以及 `data-src` / `data-original` / `data-lazy-src` 等懒加载属性
- [x] **`srcset` 响应式图片**（`a.jpg 1x, b.jpg 2x`）逐条改写，`data:` 内联图自动跳过
- [x] **`<style>` 与 `style=""` 内的 `url()`** 改写
- [x] **`<base href>` 感知**：相对地址按页面真实基准解析，不会算错
- [x] **`text/css` 响应体改写**：`@import`、`@font-face src: url()`、`background: url()` 全覆盖（**字体能显示的关键**）
- [x] **相对跳转 `Location` 修正**：上游返回 `/login` 这种相对地址不再触发异常，按目标站基准解析后再包一层
- [x] **协议相对地址**（`//abs.twimg.com/x`）自动补全
- [x] **注释 / 内联脚本 / textarea 内容保持原样**，不会把示例代码改坏
- [x] **`integrity` 处理**：只对内容被改写过的样式表去掉 SRI，脚本/图片的完整性校验不受影响

### 浏览器端兜底改写

注入脚本在页面最早期接管，覆盖服务端改写够不着的场景：

- [x] `Element.prototype.setAttribute`（React/Vue 与一切 setAttribute 调用）
- [x] `img.src` / `script.src` / `link.href` / `iframe.src` / `source.src` / `media.src` / `a.href` / `form.action` 属性赋值
- [x] `XMLHttpRequest.prototype.open`
- [x] `window.fetch`（字符串、`URL`、`Request` 三种入参）
- [x] `history.pushState` / `replaceState`：地址栏保持目标站路径，刷新不会掉回主页
- [x] `MutationObserver` 监听动态插入的节点，补改 `src` / `href` / `poster` / `srcset`
- [x] 点击与表单提交兜底
- [x] `location.assign` / `location.replace` / `window.open` 导航兜底改写
- [x] 阻止 `dns-prefetch` / `preconnect` 泄露真实域名

### 登录与请求完整性

- [x] **原始请求头透传**：`Authorization`、`x-csrf-token`、`x-client-transaction-id` 等原样转发，`Referer` / `Origin` 从 Worker 地址还原成目标站地址
- [x] **真实 Cookie 透传**
- [x] **Set-Cookie 规整**：去 `Domain`、补 `Path`、多条 `Set-Cookie` 逐条回写（兼容 `getSetCookie()` / `getAll()`）
- [x] **小体积请求体缓冲**（≤4MB）：保证 `Content-Length` 与实体严格一致，登录 POST 更稳
- [x] **大体积上传流式转发**：超过 4MB 继续流式，交给运行时计算长度
- [x] **预检请求本地应答**：`OPTIONS` 直接 204，不打到目标站
- [x] **Cookie 命名空间**：`direct`（默认，站点 JS 可读 `ct0`，X 登录必须）与 `namespaced`（多站点隔离）两种模式

### 响应处理

- [x] 正文改写后自动剔除 `Content-Length` / `Content-Encoding` / `ETag` / `Content-MD5`，避免解析失败
- [x] 删除上游 `CSP`（不改的话改写后的资源会被原站白名单拦掉），改用 `upgrade-insecure-requests`
- [x] **CORS 兜底**：补齐 `Access-Control-Allow-Origin` 等头，字体、模块脚本能跨源读取
- [x] **静态资源沿用上游缓存头**（HTML/JSON 仍 `no-store`），刷新不用反复拉几 MB 的 JS/CSS
- [x] `Referrer-Policy: same-origin`，保证发往 CDN 的 `Referer` 是真实页面地址（防盗链站点才肯给图）
- [x] `COOP: same-origin-allow-popups`，不挡 OAuth 弹窗

### 路由与诊断

- [x] 三种入口写法 + 裸路径模式 + Referer 兜底（SPA 的相对请求会挂回正确站点）
- [x] **跳转自愈**：站点用根相对地址跳转（YouTube 搜索 `/results?search_query=…`、登录回跳等）时，Worker 用 `__px_t` Cookie 记住目标站点，自动 302 回规范地址，不再掉回代理首页
- [x] **诊断接口** `/__diag?url=...`：直接返回上游状态码、关键响应头、正文开头，白屏时第一手排查工具

### 反指纹与反检测（继承自上游项目）

- [x] 时区、语言、`navigator` 属性与目标站点 TLD 联动
- [x] Canvas / Audio 指纹扰动
- [x] 禁用 WebRTC 与 DNS 预解析，降低 DNS/IP 泄露
- [x] 自动化检测特征清理（`navigator.webdriver`、`$cdc_*` 等）

---

## 配置项 `PROXY_REWRITE`

全部集中在 `worker.js` 顶部，改完重新部署即可：

| 配置 | 默认 | 说明 |
| --- | --- | --- |
| `ENABLED` | `true` | 总开关。`false` 退回“只改写同源地址”的旧行为 |
| `REWRITE_ANCHORS` | `true` | 是否连 `<a href>` / 表单 `action` 一起改写。`false` 时只改写静态资源，跨站链接按原样 |
| `REWRITE_CSS` | `true` | 是否改写 `text/css` 响应体（字体、背景图依赖它） |
| `REWRITE_INLINE_STYLE` | `true` | 是否改写 `<style>` 与 `style=""` 中的 `url()` |
| `WATCH_DOM` | `true` | 是否监听 DOM 变化补改动态资源 |
| `ASSET_CACHE` | `true` | 静态资源沿用上游缓存头 |
| `STRIP_UPSTREAM_CSP` | `true` | 删除上游 CSP |
| `PATCH_CORS` | `true` | 补齐 CORS 响应头 |
| `FORWARD_COOKIES` | `true` | 透传真实 Cookie（**登录必须开**） |
| `FORWARD_CLIENT_HEADERS` | `true` | 透传浏览器原始请求头（**登录必须开**）。关闭后回到“伪造浏览器指纹”的隐身模式 |
| `COOKIE_NAMESPACE` | `'direct'` | `'direct'` 不改 Cookie 名（站点 JS 可读，登录必须）；`'namespaced'` 加站点前缀（多站点隔离，但站点 JS 读不到自己的 Cookie） |
| `BYPASS_HOSTS` | `challenges.cloudflare.com` 等 | 这些主机保持直连、不改写（Cloudflare 人机验证页面需要） |
| `BARE_PATH_MODE` | `true` | 顶层导航 302 到目标站原始路径，前端路由站点（如 X 登录页）靠它才能正常渲染 |
| `BARE_PATH_COOKIE` | `'__px_t'` | 裸路径模式记录目标站点的 Cookie 名 |

> 注意：`FORWARD_CLIENT_HEADERS: true` 与“伪装成随机浏览器指纹”是互斥的——登录优先，默认选择了透传。

---

## 工作原理

```
浏览器 ──1──> Worker ──2──> 目标站 (x.com / abs.twimg.com / pbs.twimg.com …)
   ^               │
   └────3──────────┘   HTML/CSS 里的地址全部被改写成 Worker 地址
```

1. 浏览器请求 `https://<worker>/i/jf/onboarding/web`，Worker 从 Cookie / Referer 还原出目标站点 `x.com`；
2. Worker 带上浏览器的 Cookie 与自定义头（`Authorization`、`x-csrf-token`…）向上游发请求；
3. 上游返回 HTML/CSS 后，Worker 改写所有资源地址并注入兜底脚本再返回；
   上游的 `Set-Cookie` 去掉 `Domain` 后回写给浏览器。

请求流转的三个关键点：

- **同源 = 目标站**：所有 `x.com` 的地址都表现为 Worker 域名下的路径，`document.cookie`、`localStorage`、`fetch` 都是同源，登录态不会因为跨域丢失；
- **跨域 CDN = 前缀**：`abs.twimg.com` 这类第三方域名用 `/https://abs.twimg.com/...` 的形式过 Worker；
- **前端路由 = 裸路径**：地址栏始终是目标站的真实路径，不破坏任何基于 `location` 的判断。

---

## 诊断排错

### 页面白屏 / 登录框不出来

先看地址栏：

| 现象 | 原因 | 处理 |
| --- | --- | --- |
| 地址栏是 `/https://x.com/i/jf/...` 这种带前缀的长地址 | 裸路径模式没生效（被浏览器缓存了 302，或 `BARE_PATH_MODE` 被关了） | 强刷（Ctrl+F5）或清一下 Worker 域名的 Cookie 后重新进；确认 `BARE_PATH_MODE: true` |
| 地址栏正常但页面空白 | 目标站对 Cloudflare IP 有反爬/风控，返回了拦截页 | 用下面的诊断接口看上游到底返回了什么 |
| 提示需要登录 Access | 第 2 步的 Access 应用没覆盖当前域名 | 把当前域名加进 Access 应用 |

### 用诊断接口看上游真实响应

```
https://<worker>/__diag?url=https%3A%2F%2Fx.com%2Fi%2Fjf%2Fonboarding%2Fweb%3Fmode%3Dlogin
```

返回示例：

```json
{
  "target": "https://x.com/i/jf/onboarding/web?mode=login",
  "status": 200,
  "contentType": "text/html; charset=utf-8",
  "location": null,
  "setCookieCount": 3,
  "bodyLength": 183452,
  "ms": 412,
  "bodyHead": "<!DOCTYPE html>..."
}
```

- `status` 是 403/503 → 目标站风控挡了 Cloudflare IP（换节点/换域名，与代码无关）；
- `location` 有值 → 上游在跳转，看看跳去了哪里；
- `bodyLength` 很小且 `bodyHead` 是拦截页 → 同上。

### 样式/字体加载不出来

打开开发者工具 → Network：

- 请求地址是 `https://<worker>/https://abs.twimg.com/...` 却返回 404 → 该主机命中了 `BYPASS_HOSTS` 或在该模式下被当作主机名解析，检查配置；
- 请求地址直接是 `https://abs.twimg.com/...` → 说明没走改写，`ENABLED` / `REWRITE_CSS` 被关掉了，或者页面是 `noscript` / 特殊协议加载的。

### 登录后刷新就掉登录

- 浏览器禁用了第三方 Cookie / 或用了无痕窗口切换过域名；
- 换了 Worker 域名（登录态绑在域名上）；
- 确认 `FORWARD_COOKIES: true`、`COOKIE_NAMESPACE: 'direct'`。

---

## 已知限制

- **免费版 CPU 时间只有 10ms**：改写大的 HTML（例如 X 首页）可能触发 `1102` 错误，要求更高 CPU 时用 Workers 付费版（30s）；
- **所有资源都经过同一个域名**：相当于告诉目标站“请求来自 Cloudflare IP”，个别站点会返回 403 / 人机验证。遇到时把主机加进 `BYPASS_HOSTS`；
- **裸路径模式下**，不以扩展名结尾、看起来像主机名的同源路径（如 `/x.css`）会被当主机名处理，属可接受边界；
- **Cookie 默认不分站点命名空间**：同一个 Worker 上开多个站点时 Cookie 会共用（`namespaced` 模式可隔离，但会破坏站点 JS 读 Cookie）；
- **WebSocket** 不支持；`Service Worker` 注册会失败，不影响页面主体；
- 部分站点强制校验 `Origin`/`Referer` 或使用私有加密协议，无法保证 100% 兼容。

---

## FAQ

**Q：为什么一定要开 Access？**
A：不开的公共 Worker 会被爬虫和扫描器当成免费代理，流量和 CPU 全算你的，容易触发滥用限制。开了之后只有你自己的账号能访问，`curl` 和分享出去的链接都会失效。

**Q：能代理哪些网站？**
A：任何 HTTPS 网站都可以尝试。X 这类重度前端应用（X、Reddit、Mastodon 等）兼容性最好，因为本项目专门处理了前端路由、动态加载和登录鉴权。

**Q：会不会泄露我的账号密码？**
A：账号密码只在浏览器与目标站之间传输（经过你的 Worker 中转），Worker 不落盘、不记录。但请注意：**代码是你自己部署的，Cloudflare 这一侧的日志/可观测数据仍由你的账户可见**，建议打开 Access 后个人使用。

**Q：能不能绕过 Cloudflare 的地域限制？**
A：Worker 在 Cloudflare 边缘节点执行，出口 IP 是 Cloudflare 的，Geo 是节点所在地。部分地区站点会查看 `CF-IPCountry`，所以不能保证“伪装成某个国家”。

**Q：想改配置但不想重新粘代码？**
A：用 `wrangler` 部署会更舒服：仓库根目录的 `worker.js` 就是入口文件，改完 `wrangler deploy` 即可；也可以继续用控制台编辑器，不冲突。

---

## 安全与免责声明

- 本项目仅供**个人学习与合法访问公开网络资源**使用；请遵守你所在地的法律法规以及目标网站的服务条款；
- 请务必按第 2 步开启 Access 或 IP 白名单，**不要部署成公开可访问的开放代理**；
- 作者不对因使用本工具产生的任何后果负责；
- 代码中的反指纹相关逻辑继承自上游开源项目，仅用于提高兼容性，不用于规避任何服务方的合规风控。

---

## 致谢

- [Cloudflare-Express-Proxy](https://github.com/Coolapk-Code9527/Cloudflare-Express-Proxy)：本项目的代码来源，包含主界面、指纹伪装与界面化入口
- [Cloudflare Workers](https://workers.cloudflare.com/)：运行平台
