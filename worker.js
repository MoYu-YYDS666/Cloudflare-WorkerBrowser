
/**
 * Cloudflare-Express-Proxy · 全量资源改写版（v2）
 * ---------------------------------------------------------------
 * 相对上游 v1 的改动：
 *   1. 页面里所有外链资源（CSS / 字体 / 图片 / 脚本 / 媒体）一律改写为
 *        https://<worker>/https://原始域名/路径
 *   2. 新增 text/css 响应体改写：@import、@font-face 的 url()、背景图全部指向代理
 *      —— 这是 x.com 的 Chirp 字体、abs.twimg.com 样式能加载的关键
 *   3. 改写 <style>/style="" 内的 url()、srcset/poster/模块预加载等属性
 *   4. 注入脚本增加 fetch/XHR/setAttribute/属性赋值/DOM 监听 五层兜底改写
 *   5. 修复：相对 Location 跳转抛异常、正文改写后 Content-Length/Encoding 失配、
 *            上游 CSP 拦掉改写后的资源、字体跨源缺少 CORS 头
 *   6. 支持登录：透传浏览器原始请求头（Authorization / x-csrf-token /
 *      x-client-transaction-id 等）+ 真实 Cookie，并把上游 Set-Cookie 去掉 Domain
 *      后回写给浏览器；小体积请求体先缓冲，保证 POST 的 Content-Length 与实体一致
 * ---------------------------------------------------------------
 * 配置区：PROXY_REWRITE（开关、直连白名单、缓存、CORS、CSP、Cookie/请求头透传）
 */

'use strict';

// ===================== 配置区 Config Section =====================
/**
 * 全局配置对象，支持多环境分离（DEV_CONFIG/PROD_CONFIG），实际加载用CONFIG。
 */
const DEV_CONFIG = {
  // 请求相关
  REQUEST: {
    REDIRECT_MODE: 'manual',
    FETCH_OPTIONS: {
      cacheEverything: false,
      minify: false,
      mirage: false,
      polish: 'off',
      scrapeShield: false,
      apps: false
    }
  },
  // 响应头
  SECURITY_HEADERS: {
    'Content-Security-Policy': "upgrade-insecure-requests",
    'Cache-Control': 'private, no-store, max-age=0',
    'Pragma': 'no-cache',
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'same-origin',
    'Permissions-Policy': 'interest-cohort=()',
    'X-Frame-Options': 'SAMEORIGIN',
    'Cross-Origin-Opener-Policy': 'same-origin-allow-popups',
    'Cross-Origin-Resource-Policy': 'same-origin'
  },
  // 服务器标识
  SERVER_SIGNATURES: [
    'nginx/1.25.3', 
    'Apache/2.4.58 (Unix)', 
    'Microsoft-IIS/10.0', 
    'LiteSpeed', 
    'cloudflare'
  ],
  // 时区映射
  TIMEZONE_MAP: {
    'cn': 'Asia/Shanghai',
    'hk': 'Asia/Hong_Kong',
    'tw': 'Asia/Taipei',
    'jp': 'Asia/Tokyo',
    'kr': 'Asia/Seoul',
    'sg': 'Asia/Singapore',
    'in': 'Asia/Kolkata',
    'de': 'Europe/Berlin',
    'fr': 'Europe/Paris',
    'uk': 'Europe/London',
    'ru': 'Europe/Moscow',
    'br': 'America/Sao_Paulo',
    'us': 'America/New_York',
    'ca': 'America/Toronto',
    'au': 'Australia/Sydney'
  },
  // 时区偏移（分钟）
  TIMEZONE_OFFSETS: {
    'America/New_York': 300,
    'America/Los_Angeles': 480,
    'Europe/London': 0,
    'Europe/Berlin': -60,
    'Europe/Paris': -60,
    'Europe/Moscow': -180,
    'Asia/Shanghai': -480,
    'Asia/Tokyo': -540,
    'Asia/Seoul': -540,
    'Asia/Kolkata': -330,
    'Asia/Hong_Kong': -480,
    'Asia/Singapore': -480,
    'Asia/Taipei': -480,
    'Australia/Sydney': -600,
    'America/Sao_Paulo': 180
  },
  REGION_LOCALE: {
    'Asia/Shanghai': 'zh-CN', 'Asia/Hong_Kong': 'zh-HK', 'Asia/Taipei': 'zh-TW',
    'Asia/Tokyo': 'ja-JP', 'Asia/Seoul': 'ko-KR', 'Europe/Berlin': 'de-DE',
    'Europe/Paris': 'fr-FR', 'Europe/Moscow': 'ru-RU', 'Europe/London': 'en-GB',
    'America/New_York': 'en-US', 'America/Los_Angeles': 'en-US',
    'Asia/Kolkata': 'en-IN', 'Asia/Singapore': 'en-SG',
    'Australia/Sydney': 'en-AU', 'America/Sao_Paulo': 'pt-BR'
  },
  // 区域ID到IP段映射
  TLD_TO_REGION_ID_MAP: {
    'cn': 'cn',
    'hk': 'hk',
    'tw': 'tw',
    'jp': 'jp',
    'kr': 'kr',
    'sg': 'sg',
    'in': 'in',
    'de': 'de',
    'fr': 'fr',
    'uk': 'uk',
    'ru': 'ru',
    'br': 'br',
    'us': 'us',
    'ca': 'ca',
    'au': 'au'
  },
  // 区域数据
  REGIONAL_DATA: {
    'cn': { timezone: 'Asia/Shanghai', ipRanges: ['1.0.1.', '58.14.0.', '114.114.114.'] },
    'hk': { timezone: 'Asia/Hong_Kong', ipRanges: ['1.0.1.', '58.14.0.', '114.114.114.'] },
    'tw': { timezone: 'Asia/Taipei', ipRanges: ['1.0.1.', '58.14.0.', '114.114.114.'] },
    'jp': { timezone: 'Asia/Tokyo', ipRanges: ['210.196.3.', '210.196.11.', '203.112.2.'] },
    'kr': { timezone: 'Asia/Seoul', ipRanges: ['168.126.63.', '210.220.163.', '164.124.101.'] },
    'sg': { timezone: 'Asia/Singapore', ipRanges: ['202.136.162.', '203.116.1.', '165.21.83.'] },
    'in': { timezone: 'Asia/Kolkata', ipRanges: ['210.212.200.', '203.94.243.', '202.138.120.'] },
    'de': { timezone: 'Europe/Berlin', ipRanges: ['194.25.0.', '85.214.20.', '213.73.91.'] },
    'fr': { timezone: 'Europe/Paris', ipRanges: ['212.27.48.', '194.117.200.', '212.95.31.'] },
    'uk': { timezone: 'Europe/London', ipRanges: ['212.58.244.', '193.62.157.', '195.66.240.'] },
    'ru': { timezone: 'Europe/Moscow', ipRanges: ['77.88.8.', '213.180.193.', '95.108.198.'] },
    'br': { timezone: 'America/Sao_Paulo', ipRanges: ['200.160.0.', '200.176.3.', '200.192.112.'] },
    'us': { timezone: 'America/New_York', ipRanges: ['8.8.8.', '208.67.222.', '205.171.2.'] },
    'ca': { timezone: 'America/Toronto', ipRanges: ['205.192.160.', '205.192.161.', '205.192.162.'] },
    'au': { timezone: 'Australia/Sydney', ipRanges: ['61.8.0.', '61.9.133.', '202.148.202.'] }
  },
  // 默认区域ID
  DEFAULT_REGION_ID: 'us'
};

const PROD_CONFIG = {
  // ...如有生产环境特殊配置可在此定义...
};

// 实际加载环境配置（可根据环境变量切换）
const CONFIG = DEV_CONFIG;

// ===================== 资源改写配置 Resource Rewriting Config =====================
/**
 * 全站资源改写（v2）：
 * 页面里引用的**所有**外链资源（CSS、字体、图片、脚本、媒体…）都会被改写成
 *   https://<worker域名>/https://原始域名/路径
 * 由 Worker 统一转发。这样 x.com 页面里 abs.twimg.com / pbs.twimg.com / video.twimg.com
 * 上的字体、样式、图片也会走代理，而不是让浏览器直连被墙的 CDN。
 */
const PROXY_REWRITE = {
  // 总开关：false 时退回旧行为（只改写与页面同源的地址）
  ENABLED: true,
  // 是否连 <a href> 与表单 action 一起改写（跨站链接会变成在代理里打开）
  REWRITE_ANCHORS: true,
  // 是否改写 text/css 响应体中的 @import 与 url()（字体、背景图必须靠它）
  REWRITE_CSS: true,
  // 是否改写 <style> 与 style="" 里的 url()
  REWRITE_INLINE_STYLE: true,
  // 是否监听 DOM 变化，补改运行时动态插入的资源地址
  WATCH_DOM: true,
  // 静态资源沿用上游缓存头（HTML/JSON 仍为 no-store），避免每次刷新都重新拉几 MB 的 JS/CSS
  ASSET_CACHE: true,
  // 删除上游 CSP，否则浏览器会按原站白名单把改写后的资源地址拦掉
  STRIP_UPSTREAM_CSP: true,
  // 补齐 CORS 响应头（字体、模块脚本需要）
  PATCH_CORS: true,
  // 是否透传浏览器真实 Cookie，并去掉 Set-Cookie 的 Domain（登录必须开）
  FORWARD_COOKIES: true,
  // 是否透传浏览器原始请求头。X 登录/发言依赖 Authorization、x-csrf-token、
  // x-client-transaction-id 等自定义头，重建请求头会把这些头丢掉导致 403，所以登录必须开
  FORWARD_CLIENT_HEADERS: true,
  // 裸路径模式：把顶层页面导航 302 到目标站的原始路径（/i/jf/onboarding/web 这种），
  // 目标站点记在 __px_t 这个 Cookie 里。X 的登录弹窗是前端路由渲染的，必须让
  // location.pathname 与真实站点一致，否则只会渲染出空白/落地页。
  BARE_PATH_MODE: true,
  BARE_PATH_COOKIE: '__px_t',
  // Cookie 命名空间：'direct' 保持原始 Cookie 名（X 前端 JS 要读 ct0/auth_token，登录必须用 direct）；
  // 'namespaced' 会给每个站点的 Cookie 加前缀，可以同时代理多个站点而不串味，但站点 JS 读不到自己的 Cookie
  COOKIE_NAMESPACE: 'direct',
  // 以下主机保持直连、不改写（Cloudflare 挑战页之类的特殊页面）
  BYPASS_HOSTS: [
    'challenges.cloudflare.com',
    'challenge-platform.cloudflare.com'
  ]
};

/**
 * Cookie缓存，按域名存储会话Cookie，仅在worker生命周期内有效。
 */
const COOKIE_CACHE = {};

const DEFAULT_REGION_ID = 'us';

// ===================== 工具函数区 Utils Section =====================
/**
 * 解析Set-Cookie头为对象 {key, value}，异常安全。
 * @param {string} setCookieStr
 * @return {{key: string, value: string}|null}
 */
function parseSetCookie(setCookieStr) {
  if (typeof setCookieStr !== 'string') return null;
  try {
    const parts = setCookieStr.split(';');
    const [key, ...valArr] = parts[0].split('=');
    if (!key) return null;
    return { key: key.trim(), value: valArr.join('=').trim() };
  } catch (e) {
    return null;
  }
}

/**
 * 合并新旧Cookie对象，支持删除，类型健壮。
 * @param {Object} oldCookies
 * @param {Array<string>} setCookieArr
 * @return {Object}
 */
function mergeCookies(oldCookies, setCookieArr) {
  const cookies = (typeof oldCookies === 'object' && oldCookies !== null) ? { ...oldCookies } : {};
  if (!Array.isArray(setCookieArr)) return cookies;
  for (const setCookieStr of setCookieArr) {
    const parsed = parseSetCookie(setCookieStr);
    if (!parsed) continue;
    const { key, value } = parsed;
    if (value === '' || /max-age=0|expires=Thu, 01 Jan 1970/i.test(setCookieStr)) {
      delete cookies[key];
    } else {
      cookies[key] = value;
    }
  }
  return cookies;
}

/**
 * 将Cookie对象转为字符串，类型健壮。
 * @param {Object} cookiesObj
 * @return {string}
 */
function cookiesToString(cookiesObj) {
  if (typeof cookiesObj !== 'object' || cookiesObj === null) return '';
  return Object.entries(cookiesObj).map(([k, v]) => `${k}=${v}`).join('; ');
}

/**
 * 转义正则表达式中的特殊字符
 * @param {string} string
 * @return {string}
 */
function escapeRegExp(string) {
  return typeof string === 'string' ? string.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') : '';
}

/**
 * 根据主机名推断时区
 * @param {URL} targetUrl
 * @return {string}
 */
function inferTimezone(targetUrl) {
  const host = targetUrl.hostname;
  const hostMap = {
    'google': 'us',
    'baidu': 'cn',
    'yandex': 'ru'
  };
  
  // 检查主机名是否匹配已知域名
  for (const [pattern, region] of Object.entries(hostMap)) {
    if (host.includes(pattern)) return CONFIG.TIMEZONE_MAP[region];
  }
  
  // 检查亚马逊地区
  const amazonMatch = host.match(/amazon\.(com|co\.uk|co\.jp|de|fr)/);
  if (amazonMatch) {
    const regionMap = {
      'com': 'us',
      'co.uk': 'uk',
      'co.jp': 'jp',
      'de': 'de',
      'fr': 'fr'
    };
    const domain = amazonMatch[1];
    return CONFIG.TIMEZONE_MAP[regionMap[domain]] || 'America/New_York';
  }
  
  return 'America/New_York'; // 默认美国东部时间
}

// ===================== 核心逻辑区 Core Logic Section =====================
/**
 * Worker主入口，监听fetch事件。
 * Main entry, listen to fetch event.
 */
addEventListener('fetch', event => {
  event.respondWith(handleRequest(event));
});

/**
 * 请求处理主函数
 * Main request handler
 * @param {FetchEvent} event
 * @return {Promise<Response>}
 */
async function handleRequest(event) {
  try {
    const request = event.request;
    const url = new URL(request.url);
    const path = url.pathname;

    // 快速路径处理
    if (path === '/favicon.ico') return new Response(null, {status: 204});

    // 诊断接口：/__diag?url=https://x.com/... 直接返回上游状态码/响应头/正文开头
    if (path === '/__diag') return await handleDiagnostics(request, url);

    const targetCookie = readTargetCookie(request);

    // 首页 UI：裸路径模式下如果已经记住了目标站点，"/" 交给目标站点处理
    const showUiAtRoot = path === '/' && !(PROXY_REWRITE.BARE_PATH_MODE && targetCookie);
    if (path === '/set' || showUiAtRoot) {
      return new Response(generateMainUI(), {
        headers: {'Content-Type': 'text/html;charset=utf-8', 'Cache-Control': 'no-store'}
      });
    }

    // 解析目标URL（支持 /https://host/path、/https%3A%2F%2Fhost%2Fpath、/host/path、裸路径）
    const resolved = resolveTarget(request, url);
    if (!resolved) {
      return new Response(generateMainUI(), {
        headers: {'Content-Type': 'text/html;charset=utf-8'}
      });
    }
    const parsedTargetUrl = resolved.url;
    const host = parsedTargetUrl.hostname;

    // 跳转自愈：站点用相对地址（/results?q=…）跳转时地址栏会丢掉目标站点，
    // 这里统一 302 回规范地址（裸路径模式 → 目标原始路径；前缀模式 → /https://目标/路径）
    if (!resolved.prefixed && isDocumentNavigation(request)) {
      // 裸路径模式下沿用裸路径（前缀地址本来就会被 302 到裸路径，避免多跳）；
      // 关掉裸路径模式时统一回到 /https://目标/路径 的前缀形式
      const useBare = PROXY_REWRITE.BARE_PATH_MODE;
      const canonical = useBare
        ? (parsedTargetUrl.pathname || '/') + parsedTargetUrl.search
        : buildProxyUrl(parsedTargetUrl.toString(), url);
      if (canonical !== url.pathname + url.search) {
        return new Response(null, {
          status: 302,
          headers: {
            'Location': canonical,
            'Set-Cookie': targetCookieHeader(parsedTargetUrl.origin),
            'Cache-Control': 'no-store'
          }
        });
      }
    }

    // 裸路径模式：顶层页面导航 302 到目标站的真实路径，
    // 这样前端路由站点（X 的 /i/jf/onboarding/web 登录弹窗）才能按 location.pathname 正确匹配
    if (PROXY_REWRITE.BARE_PATH_MODE && resolved.prefixed && isDocumentNavigation(request)) {
      const barePath = (parsedTargetUrl.pathname || '/') + parsedTargetUrl.search;
      return new Response(null, {
        status: 302,
        headers: {
          'Location': barePath,
          'Set-Cookie': targetCookieHeader(parsedTargetUrl.origin),
          'Cache-Control': 'no-store'
        }
      });
    }

    // 预检请求本地应答，不转发给目标站
    if (request.method === 'OPTIONS' && request.headers.get('Access-Control-Request-Method')) {
      return new Response(null, {status: 204, headers: corsPreflightHeaders(request)});
    }

    // 请求体：小体积先缓冲成 ArrayBuffer（保证 Content-Length 与实体一致，登录 POST 更稳），
    // 大文件（例如上传视频分片）继续用流式转发并去掉 Content-Length 交给运行时处理
    const method = request.method;
    let requestBody = null;
    let streamedBody = false;
    if (method !== 'GET' && method !== 'HEAD') {
      const declaredLength = Number(request.headers.get('content-length') || 0);
      if (declaredLength > 0 && declaredLength <= 4 * 1024 * 1024) {
        requestBody = await request.arrayBuffer();
      } else {
        requestBody = request.body;
        streamedBody = true;
      }
    }

    // 准备请求配置并发送请求
    const upstreamHeaders = processHeaders(request, parsedTargetUrl);
    if (streamedBody) upstreamHeaders.delete('Content-Length');

    const response = await fetch(parsedTargetUrl.toString(), {
      method,
      headers: upstreamHeaders,
      body: requestBody,
      redirect: CONFIG.REQUEST.REDIRECT_MODE,
      cf: CONFIG.REQUEST.FETCH_OPTIONS
    });

    const responseHeaders = new Headers(response.headers);
    const contentType = (responseHeaders.get('Content-Type') || '').toLowerCase();
    const bareMode = PROXY_REWRITE.BARE_PATH_MODE && !resolved.prefixed;
    let responseBody = response.body;
    let bodyRewritten = false;

    // 处理响应
    if ([301, 302, 303, 307, 308].includes(response.status)) {
      const location = responseHeaders.get('Location');
      if (location) {
        try {
          // 相对跳转（例如 "/login"）必须以目标站为基准解析，否则 new URL() 会抛异常
          const next = new URL(location, parsedTargetUrl);
          responseHeaders.set('Location', routeUrl(next, parsedTargetUrl, url, bareMode));
        } catch (e) {}
      }
    } else if (response.status !== 204 && response.status !== 304 && response.status !== 206 && request.method !== 'HEAD') {
      if (isHtmlContentType(contentType)) {
        responseBody = await enhanceHtmlContent(response, url, parsedTargetUrl, request, bareMode);
        bodyRewritten = true;
      } else if (PROXY_REWRITE.REWRITE_CSS && isCssContentType(contentType)) {
        const css = await response.text();
        responseBody = rewriteCssText(css, response.url || parsedTargetUrl.toString(), {
          myOrigin: url.origin,
          pageOrigin: parsedTargetUrl.origin,
          allowCrossOrigin: PROXY_REWRITE.ENABLED,
          bareMode
        });
        bodyRewritten = true;
      }
    }

    // 正文被改写后，长度/编码/校验头全部失效，必须清掉，否则浏览器会解析失败
    if (bodyRewritten) {
      responseHeaders.delete('Content-Length');
      responseHeaders.delete('Content-Encoding');
      responseHeaders.delete('ETag');
      responseHeaders.delete('Content-MD5');
    }

    // 删除上游 CSP，否则改写后的资源地址会被原站白名单拦掉，注入脚本也会被拦
    if (PROXY_REWRITE.STRIP_UPSTREAM_CSP) {
      responseHeaders.delete('Content-Security-Policy');
      responseHeaders.delete('Content-Security-Policy-Report-Only');
      responseHeaders.delete('X-Content-Security-Policy');
      responseHeaders.delete('X-WebKit-CSP');
    }

    // 记住目标站点：站点后续用相对地址跳转时（搜索、登录回跳等）才能还原
    if (isHtmlContentType(contentType)) {
      responseHeaders.append('Set-Cookie', targetCookieHeader(parsedTargetUrl.origin));
    }

    // 添加安全头
    applySafeHeaders(responseHeaders);

    // 静态资源沿用上游缓存策略
    if (PROXY_REWRITE.ASSET_CACHE && response.status === 200 &&
        !isHtmlContentType(contentType) && !isJsonContentType(contentType)) {
      const upstreamCache = response.headers.get('Cache-Control');
      responseHeaders.set('Cache-Control', upstreamCache || 'public, max-age=3600');
      const etag = response.headers.get('ETag');
      if (etag) responseHeaders.set('ETag', etag);
      const lastModified = response.headers.get('Last-Modified');
      if (lastModified) responseHeaders.set('Last-Modified', lastModified);
    }

    // CORS 兜底
    if (PROXY_REWRITE.PATCH_CORS) patchCorsHeaders(responseHeaders, request, url);

    // 处理 Set-Cookie：去掉 Domain（否则浏览器跨域写入会被拒），Path 缺失时补 /
    const setCookieHeaders = collectSetCookies(response);
    if (setCookieHeaders.length > 0) {
      const normalizedCookies = setCookieHeaders.map(cookie => normalizeSetCookie(cookie, host));
      responseHeaders.delete('Set-Cookie');
      normalizedCookies.forEach(cookie => responseHeaders.append('Set-Cookie', cookie));

      if (!PROXY_REWRITE.FORWARD_COOKIES) {
        if (!COOKIE_CACHE[host]) COOKIE_CACHE[host] = { cookies: {}, raw: '' };
        COOKIE_CACHE[host].cookies = mergeCookies(COOKIE_CACHE[host].cookies, normalizedCookies);
        COOKIE_CACHE[host].raw = cookiesToString(COOKIE_CACHE[host].cookies);
      }
    }

    return new Response(responseBody, {
      status: response.status,
      statusText: response.statusText,
      headers: responseHeaders
    });
  } catch (error) {
    return new Response(
      JSON.stringify({s: 1, t: Date.now()}),
      {status: 503, headers: {'Content-Type': 'application/json'}}
    );
  }
}

/**
 * 把目标站绝对地址按当前模式映射成浏览器可用的地址：
 *  - 裸路径模式：同源 → 目标路径本身（/i/api/xxx）
 *  - 前缀模式：同源 → /https://x.com/i/api/xxx
 * @param {URL} target 目标站绝对地址
 * @param {URL} pageTarget 当前页面对应的目标站地址
 * @param {URL} requestUrl 浏览器请求地址
 * @param {boolean} bareMode
 * @return {string}
 */
function routeUrl(target, pageTarget, requestUrl, bareMode) {
  if (target.origin === pageTarget.origin) {
    return bareMode
      ? (target.pathname || '/') + target.search + target.hash
      : buildProxyUrl(target.toString(), requestUrl);
  }
  return buildProxyUrl(target.toString(), requestUrl);
}

/**
 * 是否是“顶层页面导航”（只有这种请求才需要 302 到裸路径）
 * @param {Request} request
 * @return {boolean}
 */
function isDocumentNavigation(request) {
  if (request.method !== 'GET') return false;
  const dest = request.headers.get('Sec-Fetch-Dest');
  if (dest) return dest === 'document';
  const accept = (request.headers.get('Accept') || '').toLowerCase();
  return accept.includes('text/html');
}

/**

 * 生成“记住目标站点”的 Set-Cookie
 * @param {string} origin
 * @return {string}
 */
function targetCookieHeader(origin) {
  return `${PROXY_REWRITE.BARE_PATH_COOKIE}=${encodeURIComponent(origin)}; Path=/; Max-Age=31536000; SameSite=Lax; Secure`;
}

/**
 * 读取裸路径模式下记录目标站点的 Cookie
 * @param {Request} request
 * @return {URL|null}
 */
function readTargetCookie(request) {
  const name = PROXY_REWRITE.BARE_PATH_COOKIE;
  if (!name) return null;
  const raw = request.headers.get('cookie');
  if (!raw) return null;
  for (const part of raw.split(';')) {
    const pair = part.trim();
    if (!pair.startsWith(name + '=')) continue;
    try {
      return new URL(decodeURIComponent(pair.slice(name.length + 1)));
    } catch (e) {
      return null;
    }
  }
  return null;
}

/**
 * 从请求路径解析真实目标URL。
 * 兼容：/https://x.com/a、/https%3A%2F%2Fx.com%2Fa、/x.com/a，以及裸路径（靠 Cookie / Referer）
 * @param {Request} request
 * @param {URL} url
 * @return {{url: URL, prefixed: boolean}|null}
 */
function resolveTarget(request, url) {
  const raw = url.pathname.slice(1);

  if (raw) {
    let decoded = raw;
    try {
      decoded = decodeURIComponent(raw);
    } catch (e) {
      decoded = raw;
    }

    const candidates = [];
    if (/^https?:\/\//i.test(decoded)) candidates.push(decoded + url.search);
    if (/^https?:\/\//i.test(raw)) candidates.push(raw + url.search);
    candidates.push(`${url.protocol}//${decoded}${url.search}`);

    for (const candidate of candidates) {
      try {
        const parsed = new URL(candidate);
        if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') continue;
        if (parsed.hostname.includes('.') || parsed.hostname === 'localhost') {
          return { url: parsed, prefixed: true };
        }
      } catch (e) {}
    }
  }

  // 兜底一：Referer 里记录的站点（前缀模式）
  const referer = request.headers.get('Referer');
  const refererTarget = referer ? targetUrlFromProxyUrl(referer, url) : null;
  if (refererTarget) {
    try {
      return { url: new URL(url.pathname + url.search, refererTarget.origin + '/'), prefixed: false };
    } catch (e) {}
  }

  // 兜底二：Cookie 里记录的站点（裸路径模式）
  const cookieTarget = readTargetCookie(request);
  if (cookieTarget) {
    try {
      return { url: new URL(url.pathname + url.search, cookieTarget.origin + '/'), prefixed: false };
    } catch (e) {}
  }

  return null;
}

/**
 * 从代理地址还原目标URL：https://worker/https://x.com/a -> https://x.com/a
 * @param {string} value
 * @param {URL} requestUrl
 * @return {URL|null}
 */
function targetUrlFromProxyUrl(value, requestUrl) {
  if (typeof value !== 'string') return null;
  const prefix = requestUrl.origin + '/';
  if (!value.startsWith(prefix)) return null;
  try {
    return new URL(value.slice(prefix.length));
  } catch (e) {
    return null;
  }
}

/**
 * 把绝对地址包装成代理地址：https://x.com/a -> https://worker/https://x.com/a
 * @param {string} absoluteUrl
 * @param {URL} requestUrl
 * @return {string}
 */
function buildProxyUrl(absoluteUrl, requestUrl) {
  const prefix = requestUrl.origin + '/';
  if (typeof absoluteUrl !== 'string' || absoluteUrl.startsWith(prefix)) return absoluteUrl;
  return prefix + absoluteUrl;
}

/**
 * 把发往上游的头还原成目标站形式：https://worker/https://x.com/a -> https://x.com/a
 * @param {string} value
 * @param {string} requestUrl
 * @return {string}
 */
function toUpstreamUrl(value, requestUrl) {
  if (typeof value !== 'string') return value;
  try {
    const prefix = new URL(requestUrl).origin + '/';
    if (value.startsWith(prefix)) return value.slice(prefix.length);
  } catch (e) {}
  return value;
}

function isHtmlContentType(contentType) {
  return contentType.includes('text/html') || contentType.includes('application/xhtml+xml');
}

function isCssContentType(contentType) {
  return contentType.includes('text/css');
}

function isJsonContentType(contentType) {
  return contentType.includes('json');
}

/**
 * 诊断接口：返回上游状态码、响应头、正文开头，方便排查“页面白屏/登录不显示”。
 * @param {Request} request
 * @param {URL} url
 * @return {Promise<Response>}
 */
async function handleDiagnostics(request, url) {
  const targetParam = url.searchParams.get('url');
  if (!targetParam) {
    return new Response(JSON.stringify({error: 'missing ?url='}, null, 2), {
      status: 400, headers: {'Content-Type': 'application/json;charset=utf-8', 'Cache-Control': 'no-store'}
    });
  }
  let target;
  try {
    target = new URL(targetParam);
  } catch (e) {
    return new Response(JSON.stringify({error: 'bad url'}, null, 2), {
      status: 400, headers: {'Content-Type': 'application/json;charset=utf-8', 'Cache-Control': 'no-store'}
    });
  }

  const started = Date.now();
  try {
    const upstream = await fetch(target.toString(), {
      method: 'GET',
      headers: {
        'User-Agent': request.headers.get('User-Agent') || 'Mozilla/5.0',
        'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
        'Accept-Language': request.headers.get('Accept-Language') || 'en-US,en;q=0.9'
      },
      redirect: 'manual'
    });
    const text = await upstream.text();
    const report = {
      target: target.toString(),
      status: upstream.status,
      contentType: upstream.headers.get('Content-Type'),
      location: upstream.headers.get('Location'),
      setCookieCount: collectSetCookies(upstream).length,
      bodyLength: text.length,
      ms: Date.now() - started,
      bodyHead: text.slice(0, 2000)
    };
    return new Response(JSON.stringify(report, null, 2), {
      status: 200, headers: {'Content-Type': 'application/json;charset=utf-8', 'Cache-Control': 'no-store'}
    });
  } catch (error) {
    return new Response(JSON.stringify({target: target.toString(), error: String(error), ms: Date.now() - started}, null, 2), {
      status: 502, headers: {'Content-Type': 'application/json;charset=utf-8', 'Cache-Control': 'no-store'}
    });
  }
}

/**
 * 预检响应头
 * @param {Request} request
 * @return {Headers}
 */
function corsPreflightHeaders(request) {
  return new Headers({
    'Access-Control-Allow-Origin': request.headers.get('Origin') || '*',
    'Access-Control-Allow-Methods': 'GET, HEAD, POST, PUT, PATCH, DELETE, OPTIONS',
    'Access-Control-Allow-Headers': request.headers.get('Access-Control-Request-Headers') || '*',
    'Access-Control-Max-Age': '86400',
    'Vary': 'Origin'
  });
}

/**
 * 补齐 CORS 响应头，字体/模块脚本才能被读取
 * @param {Headers} headers
 * @param {Request} request
 * @param {URL} url
 */
function patchCorsHeaders(headers, request, url) {
  const requestOrigin = request.headers.get('Origin');
  if (!headers.has('Access-Control-Allow-Origin')) {
    const allowCredentials = (headers.get('Access-Control-Allow-Credentials') || '').toLowerCase() === 'true';
    headers.set('Access-Control-Allow-Origin', allowCredentials && requestOrigin ? requestOrigin : '*');
    const vary = headers.get('Vary');
    if (!vary) headers.set('Vary', 'Origin');
    else if (!vary.toLowerCase().includes('origin')) headers.set('Vary', `${vary}, Origin`);
  }
  if (!headers.has('Access-Control-Allow-Methods')) {
    headers.set('Access-Control-Allow-Methods', 'GET, HEAD, POST, PUT, PATCH, DELETE, OPTIONS');
  }
  if (!headers.has('Access-Control-Allow-Headers')) {
    headers.set('Access-Control-Allow-Headers', request.headers.get('Access-Control-Request-Headers') || '*');
  }
}

/**
 * 读取上游全部 Set-Cookie（兼容 getSetCookie / getAll / 单值三种运行时）
 * @param {Response} response
 * @return {string[]}
 */
function collectSetCookies(response) {
  const headers = response.headers;
  try {
    if (typeof headers.getSetCookie === 'function') {
      const list = headers.getSetCookie();
      if (Array.isArray(list) && list.length) return list;
    }
  } catch (e) {}
  try {
    if (typeof headers.getAll === 'function') {
      const list = headers.getAll('Set-Cookie');
      if (list && list.length) return list;
    }
  } catch (e) {}
  const single = headers.get('Set-Cookie');
  return single ? [single] : [];
}

/**
 * 规整 Set-Cookie：去 Domain、补 Path、可选加站点前缀。
 * 不改名（direct 模式）是为了让页面 JS 还能正常读 ct0 / guest_id。
 * @param {string} raw
 * @param {string} host
 * @return {string}
 */
function normalizeSetCookie(raw, host) {
  const parts = String(raw).split(';');
  const head = (parts.shift() || '').trim();
  if (!head) return '';
  const eq = head.indexOf('=');
  let name = eq === -1 ? head : head.slice(0, eq);
  const value = eq === -1 ? '' : head.slice(eq + 1);
  if (PROXY_REWRITE.COOKIE_NAMESPACE === 'namespaced') name = cookiePrefix(host) + name;

  const attrs = parts
    .map(part => part.trim())
    .filter(Boolean)
    .filter(part => !/^domain\s*=/i.test(part))
    .filter(part => !/^partitioned$/i.test(part));

  if (!attrs.some(part => /^path\s*=/i.test(part))) attrs.push('Path=/');
  return name + '=' + value + (attrs.length ? '; ' + attrs.join('; ') : '');
}

/**
 * Cookie 前缀（仅 namespaced 模式使用）
 * @param {string} host
 * @return {string}
 */
function cookiePrefix(host) {
  return 'px_' + String(host).replace(/[^a-zA-Z0-9]/g, '-') + '__';
}

/**
 * 组装发往上游的 Cookie 头
 * @param {Request} request
 * @param {URL} targetUrl
 * @return {string}
 */
function buildUpstreamCookie(request, targetUrl) {
  const raw = request.headers.get('cookie');
  if (!raw) return '';
  if (PROXY_REWRITE.COOKIE_NAMESPACE !== 'namespaced') return raw;

  const prefix = cookiePrefix(targetUrl.hostname);
  return raw
    .split(';')
    .map(part => part.trim())
    .filter(Boolean)
    .filter(pair => pair.startsWith(prefix))
    .map(pair => {
      const eq = pair.indexOf('=');
      return eq === -1 ? pair.slice(prefix.length) : pair.slice(prefix.length, eq) + pair.slice(eq);
    })
    .join('; ');
}

/**
 * 把浏览器请求头里的代理地址还原成目标站地址（Referer / Origin）
 * @param {string} value
 * @param {string} requestUrl
 * @param {URL} targetUrl
 * @return {string}
 */
function mapRequestHeaderUrl(value, requestUrl, targetUrl) {
  if (typeof value !== 'string' || !value) return value;
  let proxyOrigin;
  try {
    proxyOrigin = new URL(requestUrl).origin;
  } catch (e) {
    return value;
  }
  if (value === proxyOrigin || value === proxyOrigin + '/') return targetUrl.origin;
  const prefix = proxyOrigin + '/';
  if (!value.startsWith(prefix)) return value;
  const rest = value.slice(prefix.length);
  if (/^https?:\/\//i.test(rest)) return rest;
  try {
    return new URL(rest, targetUrl.origin + '/').toString();
  } catch (e) {
    return value;
  }
}

/**
 * 透传模式：几乎原样转发浏览器请求头，只去掉会破坏代理的头。
 * 这是 X 登录能成功的前提（Authorization / x-csrf-token / x-client-transaction-id …）。
 * @param {Request} request
 * @param {URL} targetUrl
 * @return {Headers}
 */
function buildForwardHeaders(request, targetUrl) {
  const headers = new Headers();
  const drop = new Set([
    'host', 'cookie', 'connection', 'keep-alive', 'proxy-connection',
    'proxy-authorization', 'te', 'trailer', 'transfer-encoding', 'upgrade',
    'accept-encoding', 'cf-connecting-ip', 'cf-ipcountry', 'cf-ray',
    'cf-visitor', 'cf-worker', 'x-real-ip', 'cdn-loop', 'via'
  ]);

  for (const [key, value] of request.headers) {
    const lower = key.toLowerCase();
    if (drop.has(lower)) continue;
    if (lower.startsWith('cf-') || lower.startsWith('x-forwarded-')) continue;
    headers.set(key, value);
  }

  headers.set('Accept-Encoding', 'gzip, deflate, br');

  const referer = request.headers.get('referer');
  if (referer) headers.set('Referer', mapRequestHeaderUrl(referer, request.url, targetUrl));

  const origin = request.headers.get('origin');
  if (origin) headers.set('Origin', mapRequestHeaderUrl(origin, request.url, targetUrl));

  const cookie = buildUpstreamCookie(request, targetUrl);
  if (cookie) headers.set('Cookie', cookie);

  return headers;
}

/**
 * 处理请求头，生成指纹、IP、Cookie等。
 * Process request headers, generate fingerprint, IP, Cookie, etc.
 * @param {Request} request
 * @param {URL} targetUrl
 * @return {Headers}
 */
function processHeaders(request, targetUrl) {
  // 透传模式：登录 X 必须保留 Authorization / x-csrf-token / x-client-transaction-id 等头
  if (PROXY_REWRITE.FORWARD_CLIENT_HEADERS) return buildForwardHeaders(request, targetUrl);

  const headers = new Headers();
  const dntValue = Math.random() > 0.7 ? '1' : null;
  const targetTld = targetUrl.hostname.split('.').pop().toLowerCase();
  const timezone = CONFIG.TIMEZONE_MAP[targetTld] || 'America/New_York';
  
  // 针对DNS泄漏保护增强 - 添加X-Forwarded-For与地区匹配的IP
  const regionToIpRange = {
    'cn': ['1.0.1.', '58.14.0.', '114.114.114.'],
    'us': ['8.8.8.', '208.67.222.', '205.171.2.'],
    'uk': ['212.58.244.', '193.62.157.', '195.66.240.'],
    'ru': ['77.88.8.', '213.180.193.', '95.108.198.'],
    'jp': ['210.196.3.', '210.196.11.', '203.112.2.'],
    'kr': ['168.126.63.', '210.220.163.', '164.124.101.'],
    'de': ['194.25.0.', '85.214.20.', '213.73.91.'],
    'fr': ['212.27.48.', '194.117.200.', '212.95.31.'],
    'au': ['61.8.0.', '61.9.133.', '202.148.202.'],
    'sg': ['202.136.162.', '203.116.1.', '165.21.83.'],
    'in': ['210.212.200.', '203.94.243.', '202.138.120.'],
    'br': ['200.160.0.', '200.176.3.', '200.192.112.']
  };
  
  // 根据时区推断区域
  const regionCode = Object.entries(CONFIG.TIMEZONE_MAP).find(([code, tz]) => tz === timezone)?.[0] || 'us';
  
  // 生成与区域匹配的随机IP
  if (regionToIpRange[regionCode]) {
    const ipRanges = regionToIpRange[regionCode];
    const randomRange = ipRanges[Math.floor(Math.random() * ipRanges.length)];
    const randomIp = `${randomRange}${Math.floor(Math.random() * 254) + 1}`;
    
    // 仅内部使用，实际请求会被过滤掉
    headers.set('_cf_proxy_dns_region', regionCode);
    headers.set('_cf_ipcountry', regionCode.toUpperCase());
    headers.set('_cf_proxy_original_ip', randomIp);
  }

  // 浏览器指纹库 - 使用更紧凑的结构
  const browserProfiles = [
    {
      name: 'chrome',
      headers: {
        'User-Agent': `Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${Math.floor(Math.random()*5)+130}.0.0.0 Safari/537.36`,
        'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,image/apng,*/*;q=0.8,application/signed-exchange;v=b3;q=0.7',
        'Sec-Ch-Ua': `"Not A(Brand";v="${Math.floor(Math.random()*10)+8}", "Google Chrome";v="${Math.floor(Math.random()*5)+130}", "Chromium";v="${Math.floor(Math.random()*5)+130}"`,
        'Sec-Ch-Ua-Mobile': '?0',
        'Sec-Ch-Ua-Platform': `"${Math.random()>0.3?'Windows':'macOS'}"`,
      }
    },
    {
      name: 'safari',
      headers: {
        'User-Agent': `Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_${Math.floor(Math.random()*3)+7}) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.${Math.floor(Math.random()*4)} Safari/605.1.15`,
        'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
      }
    },
    {
      name: 'firefox',
      headers: {
        'User-Agent': `Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:${Math.floor(Math.random()*5)+130}.0) Gecko/20100101 Firefox/${Math.floor(Math.random()*5)+130}.0`,
        'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,*/*;q=0.8',
        'Accept-Encoding': 'gzip, deflate, br',
      }
    }
  ];
  
  // 选择浏览器配置文件并应用
  const profile = browserProfiles[Math.floor(Math.random() * browserProfiles.length)];
  
  // 设置基本头
  Object.entries(profile.headers).forEach(([k, v]) => headers.set(k, v));
  
  // 通用头和安全头
  // Accept-Language严格与时区/IP联动，不再随机附加其它语言
  const mainLang = CONFIG.REGION_LOCALE[timezone] || 'en-US';
  headers.set('Accept-Language', `${mainLang},en;q=0.9`);
  headers.set('DNT', dntValue);
  headers.set('Sec-Fetch-Dest', 'document');
  headers.set('Sec-Fetch-Mode', 'navigate');
  headers.set('Sec-Fetch-Site', 'none');
  headers.set('Sec-Fetch-User', '?1');
  headers.set('Accept-Encoding', 'gzip, deflate, br');
  headers.set('Connection', 'keep-alive');
  headers.set('Upgrade-Insecure-Requests', '1');
  headers.set('Pragma', 'no-cache');
  headers.set('Cache-Control', 'no-cache');
  
  // DNS预取控制
  if (Math.random() > 0.5) headers.set('X-DNS-Prefetch-Control', 'off');
  
  // Cookie 策略：默认注入随机化指纹 Cookie；开启 FORWARD_COOKIES 后改为透传真实 Cookie
  if (PROXY_REWRITE.FORWARD_COOKIES) {
    const rawCookie = request.headers.get('cookie');
    if (rawCookie) headers.set('Cookie', rawCookie);
  } else {
    generateCookies(headers, targetUrl, targetTld);
  }
  
  // 保留原始请求中的必要头
  const originalHeaders = request.headers;
  const preserveHeaders = ['content-type', 'content-length', 'content-disposition'];
  
  preserveHeaders.forEach(h => {
    if (originalHeaders.has(h)) headers.set(h.charAt(0).toUpperCase() + h.slice(1), originalHeaders.get(h));
  });
  // 透传资源请求的关键头：区间请求、缓存校验、Sec-Fetch、Referer、Origin
  ['range', 'if-range', 'if-modified-since', 'if-none-match', 'accept',
   'sec-fetch-dest', 'sec-fetch-mode', 'sec-fetch-site'].forEach(h => {
    if (originalHeaders.has(h)) headers.set(h, originalHeaders.get(h));
  });
  const refererHeader = originalHeaders.get('referer');
  if (refererHeader) headers.set('Referer', toUpstreamUrl(refererHeader, request.url));
  const originHeader = originalHeaders.get('origin');
  if (originHeader) headers.set('Origin', toUpstreamUrl(originHeader, request.url));
  
  // 过滤敏感头
  filterSensitiveHeaders(headers);
  
  return headers;
}

/**
 * 生成随机化Cookie，支持缓存。
 * Generate randomized cookies, support cache.
 * @param {Headers} headers
 * @param {URL} targetUrl
 * @param {string} targetTld
 */
function generateCookies(headers, targetUrl, targetTld) {
  const host = targetUrl.hostname;
  // 优先使用缓存
  if (COOKIE_CACHE[host] && COOKIE_CACHE[host].raw) {
    headers.set('Cookie', COOKIE_CACHE[host].raw);
    return;
  }
  const rand = (min, max) => Math.floor(Math.random() * (max - min + 1)) + min;
  const randStr = (len, chars) => [...Array(len)].map(() => chars[rand(0, chars.length - 1)]).join('');
  const timestamp = Math.floor(Date.now()/1000);
  // 基础通用Cookie
  const cookies = [
    `_ga=GA1.2.${rand(100000000, 999999999)}.${timestamp - rand(0, 86400 * 30)}`,
    `_gid=GA1.2.${rand(100000000, 999999999)}.${timestamp}`
  ];
  // 特定网站Cookie
  if (host.includes('google')) {
    cookies.push(`NID=${randStr(30, '0123456789')}`);
  } else if (host.includes('facebook')) {
    cookies.push(`datr=${randStr(24, '0123456789abcdef')}`);
  } else if (host.includes('amazon')) {
    cookies.push(`session-id=${randStr(20, '0123456789')}`);
  } else if (host.includes('youtube') || host.includes('gmail')) {
    cookies.push(`CONSENT=YES+${randStr(10, '0123456789')}`);
  }
  // 地区和安全相关Cookie
  const locale = CONFIG.TIMEZONE_MAP[targetTld]?.split('/')[1].toLowerCase() || 'us';
  cookies.push(`cf_locale=${locale}`);
  // Cloudflare安全相关Cookie (防止DNS泄露)
  if (Math.random() > 0.3) {
    cookies.push(`cf_clearance=${randStr(43, '0123456789abcdef')}`);
  }
  const cookieStr = cookies.join('; ');
  headers.set('Cookie', cookieStr);
  // 写入缓存
  COOKIE_CACHE[host] = { cookies: {}, raw: '' };
  for (const c of cookies) {
    const [k, ...v] = c.split('=');
    COOKIE_CACHE[host].cookies[k] = v.join('=');
  }
  COOKIE_CACHE[host].raw = cookieStr;
}

/**
 * 过滤敏感请求头
 * Filter sensitive request headers
 * @param {Headers} headers
 */
function filterSensitiveHeaders(headers) {
  ['cf-', 'x-forwarded-', 'cdn-loop', 'x-real-ip', 'via'].forEach(pattern => {
    [...headers.keys()]
      .filter(key => key.toLowerCase().includes(pattern))
      .forEach(key => headers.delete(key));
  });
}

/**
 * 应用安全响应头
 * Apply security response headers
 * @param {Headers} headers
 */
function applySafeHeaders(headers) {
  // 移除敏感头
  ['cf-', 'cdn-loop', 'x-proxy', 'via', 'x-forwarded', 'forwarded', 'powered-by', 'server']
    .forEach(pattern => {
      [...headers.keys()]
        .filter(key => key.toLowerCase().includes(pattern))
        .forEach(key => headers.delete(key));
    });
  
  // 添加安全头和随机服务器标识
  Object.entries(CONFIG.SECURITY_HEADERS).forEach(([k, v]) => headers.set(k, v));
  headers.set('Server', CONFIG.SERVER_SIGNATURES[Math.floor(Math.random() * CONFIG.SERVER_SIGNATURES.length)]);
}

/**
 * 增强HTML内容：把页面里引用的所有资源地址改写为代理地址，并注入保护脚本。
 * Enhance HTML content, rewrite every resource URL to the proxy form and inject the guard script.
 * @param {Response} response
 * @param {URL} originalUrl
 * @param {URL} targetUrl
 * @param {Request} rawRequest
 * @return {Promise<string>}
 */
async function enhanceHtmlContent(response, originalUrl, targetUrl, rawRequest, bareMode) {
  const html = await response.text();
  const myOrigin = originalUrl.origin;
  const myHost = originalUrl.host;
  const siteTld = targetUrl.hostname.split('.').pop().toLowerCase();
  const timezone = CONFIG.REGIONAL_DATA[siteTld]?.timezone || inferTimezone(targetUrl);
  const dntValue = response.headers?.get('dnt');

  const ctx = {
    myOrigin,
    pageOrigin: targetUrl.origin,
    allowCrossOrigin: PROXY_REWRITE.ENABLED,
    bareMode: Boolean(bareMode),
    baseHref: resolvePageBase(html, targetUrl)
  };

  let processedHtml = rewriteHtmlText(html, ctx);

  const injectScript = generateInjectedScript({
    myOrigin,
    origin: targetUrl.origin,
    myHost,
    targetHostname: targetUrl.hostname,
    dntValue,
    timezone,
    bareMode: Boolean(bareMode),
    originalRequestMethod: rawRequest.method
  });

  if (/<\/body>/i.test(processedHtml)) {
    processedHtml = processedHtml.replace(/<\/body>/i, () => injectScript + '</body>');
  } else if (/<\/html>/i.test(processedHtml)) {
    processedHtml = processedHtml.replace(/<\/html>/i, () => injectScript + '</html>');
  } else {
    processedHtml += injectScript;
  }
  return processedHtml;
}

/**
 * 计算页面真实的基准地址（考虑 <base href>）
 * @param {string} html
 * @param {URL} targetUrl
 * @return {string}
 */
function resolvePageBase(html, targetUrl) {
  const match = /<base\b[^>]*\bhref\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+))/i.exec(html);
  const raw = match ? (match[1] ?? match[2] ?? match[3]) : null;
  if (!raw) return targetUrl.href;
  try {
    return new URL(raw, targetUrl.href).href;
  } catch (e) {
    return targetUrl.href;
  }
}

// 需要改写的属性名
const HTML_URL_ATTRS = new Set([
  'href', 'src', 'poster', 'action', 'formaction', 'data', 'cite', 'background',
  'longdesc', 'manifest', 'ping', 'xlink:href', 'data-src', 'data-href',
  'data-original', 'data-lazy-src', 'data-url', 'data-image', 'data-poster',
  'data-thumb', 'data-background', 'data-video', 'data-file'
]);
// srcset 系列
const HTML_SRCSET_ATTRS = new Set(['srcset', 'imagesrcset', 'data-srcset']);
// 不处理的协议
const NON_HTTP_SCHEME_RE = /^(?:data|blob|javascript|mailto|tel|about|chrome-extension|moz-extension|file|ftp|ws|wss|magnet|bitcoin):/i;

/**
 * 判断主机是否在直连白名单内
 * @param {string} hostname
 * @return {boolean}
 */
function isBypassHost(hostname) {
  const hosts = (PROXY_REWRITE && PROXY_REWRITE.BYPASS_HOSTS) || [];
  return hosts.some(h => hostname === h || hostname.endsWith('.' + h));
}

/**
 * 把单个 URL 改写成代理地址。
 * @param {string} value 原始属性值
 * @param {string} baseHref 用于解析相对地址的基准
 * @param {{myOrigin: string, pageOrigin?: string, allowCrossOrigin: boolean}} ctx
 * @return {string}
 */
function rewriteUrlValue(value, baseHref, ctx) {
  if (typeof value !== 'string') return value;
  const raw = value.trim();
  if (!raw) return value;
  if (raw.charAt(0) === '#' || NON_HTTP_SCHEME_RE.test(raw)) return value;

  let absolute;
  try {
    absolute = new URL(raw, baseHref);
  } catch (e) {
    return value;
  }
  if (absolute.protocol !== 'http:' && absolute.protocol !== 'https:') return value;
  if (absolute.origin === ctx.myOrigin) return value;          // 已经是代理地址
  if (ctx.bareMode && ctx.pageOrigin && absolute.origin === ctx.pageOrigin) {
    // 裸路径模式：同源地址直接写成目标路径，浏览器地址栏才会和真实站点一致（前端路由才能匹配）
    return (absolute.pathname || '/') + absolute.search + absolute.hash;
  }
  if (!ctx.allowCrossOrigin) {
    // 关闭跨站改写时：只放行与页面同源的地址（CSS 响应体没有 pageOrigin，则整体不改写）
    if (!ctx.pageOrigin || absolute.origin !== ctx.pageOrigin) return value;
  }
  if (isBypassHost(absolute.hostname)) return value;

  return ctx.myOrigin + '/' + absolute.href;
}

/**
 * 改写 srcset（"a.png 1x, b.png 2x"）
 * @param {string} value
 * @param {string} baseHref
 * @param {Object} ctx
 * @return {string}
 */
function rewriteSrcset(value, baseHref, ctx) {
  if (typeof value !== 'string' || !value) return value;
  // data: URI 自身带逗号，拆分会破坏内容，直接原样保留
  if (/data:/i.test(value)) return value;
  return value
    .split(',')
    .map(part => {
      const piece = part.trim();
      if (!piece) return part;
      const match = /^(\S+)([\s\S]*)$/.exec(piece);
      if (!match) return part;
      return rewriteUrlValue(match[1], baseHref, ctx) + match[2];
    })
    .join(', ');
}

/**
 * 改写 CSS 文本：@import 与 url()。
 * 相对地址以该 CSS 文件自身的 URL 为基准解析，所以字体、背景图都能指回代理。
 * @param {string} css
 * @param {string} baseHref
 * @param {Object} ctx
 * @return {string}
 */
function rewriteCssText(css, baseHref, ctx) {
  if (typeof css !== 'string' || !css) return css;

  // @import "xxx.css";  /  @import 'xxx.css';
  let out = css.replace(/(@import\s+)(["'])([^"']+)\2/gi, (match, lead, quote, target) => {
    return lead + quote + rewriteUrlValue(target, baseHref, ctx) + quote;
  });

  // url(...) —— @font-face 的字体、背景图、遮罩图都在这里
  out = out.replace(/url\(\s*(?:"([^"]*)"|'([^']*)'|([^)\s]*))\s*\)/gi, (match, dq, sq, bare) => {
    const target = dq !== undefined ? dq : (sq !== undefined ? sq : bare);
    if (target === undefined) return match;
    const next = rewriteUrlValue(target, baseHref, ctx);
    return next === target ? match : 'url("' + next + '")';
  });

  return out;
}

/**
 * 改写单个标签内的属性
 * @param {string} tagText 形如 <img src="..." >
 * @param {Object} ctx
 * @return {string}
 */
function rewriteTagAttributes(tagText, ctx) {
  const isMetaRefresh = /http-equiv\s*=\s*["']?refresh/i.test(tagText);
  // 只有样式表内容会被改写，SRI 校验才会失配；脚本/图片原样转发，保留 integrity
  const isStylesheetTag = /rel\s*=\s*["']?[^"'>]*stylesheet/i.test(tagText) ||
    /as\s*=\s*["']?style/i.test(tagText) ||
    /href\s*=\s*["'][^"']*\.css(?:[?#"']|$)/i.test(tagText);

  // <a> / <form> 的跨站地址是否改写，由 REWRITE_ANCHORS 控制
  const tagNameMatch = /^<\s*([a-zA-Z][\w-]*)/.exec(tagText);
  const tagName = (tagNameMatch ? tagNameMatch[1] : '').toLowerCase();
  const isNavigationTag = tagName === 'a' || tagName === 'area' || tagName === 'form';
  const urlCtx = (isNavigationTag && !PROXY_REWRITE.REWRITE_ANCHORS && ctx.pageOrigin)
    ? { myOrigin: ctx.myOrigin, pageOrigin: ctx.pageOrigin, allowCrossOrigin: false }
    : ctx;

  return tagText.replace(
    /([a-zA-Z_:][-\w:.]*)(\s*=\s*)("([^"]*)"|'([^']*)'|([^\s"'=<>`]+))/g,
    (match, name, eq, quoted, dq, sq, bare) => {
      const lower = name.toLowerCase();
      const raw = dq !== undefined ? dq : (sq !== undefined ? sq : bare);
      let next = raw;

      if (HTML_SRCSET_ATTRS.has(lower)) {
        next = rewriteSrcset(raw, ctx.baseHref, ctx);
      } else if (lower === 'style' && PROXY_REWRITE.REWRITE_INLINE_STYLE) {
        next = rewriteCssText(raw, ctx.baseHref, ctx);
      } else if (HTML_URL_ATTRS.has(lower)) {
        next = rewriteUrlValue(raw, ctx.baseHref, urlCtx);
      } else if (lower === 'content' && isMetaRefresh) {
        next = raw.replace(/(\burl\s*=\s*)(["']?)([^"';]+)\2/i, (m, lead, quote, target) => {
          return lead + quote + rewriteUrlValue(target, ctx.baseHref, ctx) + quote;
        });
      } else if (lower === 'integrity') {
        // 内容被改写过的样式表不能再校验 SRI
        if (isStylesheetTag) return '';
      }

      if (next === raw) return match;
      return name + eq + '"' + String(next).replace(/"/g, '&quot;') + '"';
    }
  );
}

/**
 * 扫描一段 HTML 文本，逐个标签改写属性
 * @param {string} text
 * @param {Object} ctx
 * @return {string}
 */
function rewriteTagsInText(text, ctx) {
  let out = '';
  let i = 0;
  const len = text.length;

  while (i < len) {
    const lt = text.indexOf('<', i);
    if (lt < 0) {
      out += text.slice(i);
      break;
    }
    out += text.slice(i, lt);

    // 找到标签结束的 '>'（跳过引号内的内容）
    let j = lt + 1;
    let quote = null;
    while (j < len) {
      const ch = text.charAt(j);
      if (quote) {
        if (ch === quote) quote = null;
      } else if (ch === '"' || ch === "'") {
        quote = ch;
      } else if (ch === '>') {
        break;
      }
      j++;
    }
    if (j >= len) {
      out += text.slice(lt);
      break;
    }

    out += rewriteTagAttributes(text.slice(lt, j + 1), ctx);
    i = j + 1;
  }

  return out;
}

/**
 * 改写整页 HTML：注释、script、style、textarea 内部保持原样，标签属性与 CSS 全部改写。
 * @param {string} html
 * @param {Object} ctx
 * @return {string}
 */
function rewriteHtmlText(html, ctx) {
  if (typeof html !== 'string' || !html) return html;

  const stash = [];
  const push = value => {
    stash.push(value);
    return '\u0001' + (stash.length - 1) + '\u0001';
  };

  let text = html;

  // 1) 注释原样保留，避免把注释里的示例代码改坏
  text = text.replace(/<!--[\s\S]*?-->/g, m => push(m));

  // 2) 内联脚本内部不动，只改 <script src="..."> 这个开标签
  text = text.replace(/(<script\b[^>]*>)([\s\S]*?)(<\/script\s*>)/gi, (m, open, inner, close) =>
    push(rewriteTagAttributes(open, ctx) + inner + close)
  );

  // 3) <style> 内的 CSS 一起改写（字体 @font-face 常在这里）
  text = text.replace(/(<style\b[^>]*>)([\s\S]*?)(<\/style\s*>)/gi, (m, open, inner, close) => {
    const css = PROXY_REWRITE.REWRITE_INLINE_STYLE ? rewriteCssText(inner, ctx.baseHref, ctx) : inner;
    return push(rewriteTagAttributes(open, ctx) + css + close);
  });

  // 4) textarea 原样
  text = text.replace(/(<textarea\b[^>]*>)([\s\S]*?)(<\/textarea\s*>)/gi, (m, open, inner, close) =>
    push(rewriteTagAttributes(open, ctx) + inner + close)
  );

  // 5) 其余标签逐个改写
  text = rewriteTagsInText(text, ctx);

  // 6) 还原占位
  text = text.replace(/\u0001(\d+)\u0001/g, (m, index) => stash[Number(index)]);
  return text;
}

/**
 * 生成注入的保护脚本
 * Generate injected protection script
 * @param {Object} options
 * @return {string}
 */
function generateInjectedScript(options) {
  const { myOrigin, origin, myHost, targetHostname, dntValue, timezone, bareMode, originalRequestMethod } = options;
  
  // 获取地区信息用于DNS防泄漏
  const regionCode = Object.entries(CONFIG.TIMEZONE_MAP).find(([code, tz]) => tz === timezone)?.[0] || 'us';
  
  // 生成与时区/IP一致的主语言
  const mainLang = CONFIG.REGION_LOCALE[timezone] || 'en-US';
  
  return `<script>(()=>{
    // 保存原始方法
    const _ = {
      go: window.history.go,
      ps: window.history.pushState,
      rs: window.history.replaceState,
      xo: XMLHttpRequest.prototype.open,
      f: window.fetch,
      ws: WebSocket,
      el: EventSource,
      gc: HTMLCanvasElement.prototype.getContext,
      td: HTMLCanvasElement.prototype.toDataURL,
      gd: CanvasRenderingContext2D.prototype.getImageData,
      bi: navigator.buildID,
      dE: document.evaluate,
      dQ: document.querySelector,
      dQA: document.querySelectorAll,
      dNL: document.getElementsByName,
      dTL: document.getElementsByTagName
    };

    try {
      // 随机函数
      const nm = () => Math.random();
      const timeZone = "${timezone}";
      
      // 高级DNS泄漏保护
      const regionIPs = {
        'cn': ['1.0.1.', '58.14.0.', '114.114.114.'],
        'us': ['8.8.8.', '208.67.222.', '205.171.2.'],
        'uk': ['212.58.244.', '193.62.157.', '195.66.240.'],
        'ru': ['77.88.8.', '213.180.193.', '95.108.198.'],
        'jp': ['210.196.3.', '210.196.11.', '203.112.2.'],
        'kr': ['168.126.63.', '210.220.163.', '164.124.101.'],
        'de': ['194.25.0.', '85.214.20.', '213.73.91.'],
        'fr': ['212.27.48.', '194.117.200.', '212.95.31.'],
        'au': ['61.8.0.', '61.9.133.', '202.148.202.'],
        'sg': ['202.136.162.', '203.116.1.', '165.21.83.'],
        'in': ['210.212.200.', '203.94.243.', '202.138.120.'],
        'br': ['200.160.0.', '200.176.3.', '200.192.112.']
      };
      
      const getRegionalIP = (region) => {
        const ranges = regionIPs[region] || regionIPs['us'];
        const range = ranges[Math.floor(nm() * ranges.length)];
        return range + Math.floor(nm() * 254 + 1);
      };
      
      const regionalIP = getRegionalIP("${regionCode}");
      
      // 时区修复
      (function(){
        // Intl.DateTimeFormat修改
        const OrigIntlDateTimeFormat = Intl.DateTimeFormat;
        Intl.DateTimeFormat = function(locales, options) {
          if(options) options.timeZone = timeZone;
          else options = {timeZone};
          return new OrigIntlDateTimeFormat(locales, options);
        };
        
        // Date.prototype.getTimezoneOffset修改
        const tzOffsets = ${JSON.stringify(CONFIG.TIMEZONE_OFFSETS)};
        const tzOffset = tzOffsets[timeZone] || 0;
        Date.prototype.getTimezoneOffset = function() { return tzOffset; };
        
        // navigator.language修改
        const tzToLocale = ${JSON.stringify(CONFIG.REGION_LOCALE)};
        const locale = tzToLocale[timeZone] || 'en-US';
        Object.defineProperty(navigator, 'language', { get: () => locale });
        
        // Date对象重写
        const OrigDate = window.Date;
        const tzOffsetMs = tzOffset * 60 * 1000;
        
        function CustomDate(...args) {
          return args.length === 0 
            ? new OrigDate() 
            : args.length === 1 
              ? new OrigDate(args[0]) 
              : new OrigDate(...args);
        }
        
        // 复制静态方法
        CustomDate.now = () => OrigDate.now();
        CustomDate.parse = dateString => OrigDate.parse(dateString);
        CustomDate.UTC = (...args) => OrigDate.UTC(...args);
        
        // 修复原型链
        CustomDate.prototype = OrigDate.prototype;
        CustomDate.prototype.constructor = CustomDate;
        
        // 修复toString方法
        Date.prototype.toString = function() {
          const tzName = timeZone.split('/').pop().replace('_', ' ');
          try {
            return new Intl.DateTimeFormat('en-US', {
              weekday: 'short', month: 'short', day: '2-digit', year: 'numeric',
              hour: '2-digit', minute: '2-digit', second: '2-digit',
              timeZone, hour12: true
            }).format(this) + ' GMT' + (tzOffset <= 0 ? '+' : '-') + 
            String(Math.abs(tzOffset/60)).padStart(2, '0') + '00 (' + tzName + ')';
          } catch(e) {
            return this.toISOString();
          }
        };
        
        // 修复时间相关方法
        const timeGetters = {
          'getHours': function() { return new OrigDate(this.valueOf() - tzOffsetMs).getUTCHours(); },
          'getMinutes': function() { return new OrigDate(this.valueOf()).getUTCMinutes(); },
          'getSeconds': function() { return new OrigDate(this.valueOf()).getUTCSeconds(); },
          'getTime': function() { return this.valueOf(); }
        };
        
        Object.entries(timeGetters).forEach(([method, func]) => {
          const orig = Date.prototype[method];
          Date.prototype[method] = func;
        });
        
        window.Date = CustomDate;
      })();
      
      // 修改navigator属性
      const navProto = Object.getPrototypeOf(navigator);
      const navOverrides = {
        webdriver: {get:()=>false},
        languages: {get:()=>["${mainLang}", 'en']},
        plugins: {get:()=>{
          const p = [
            {description:"Portable Document Format",filename:"internal-pdf-viewer",name:"Chrome PDF Plugin",MimeTypes:[{description:"Portable Document Format",suffixes:"pdf",type:"application/pdf"}]},
            {description:"",filename:"mhjfbmdgcfjbbpaeojofohoefgiehjai",name:"Chrome PDF Viewer",MimeTypes:[{description:"",suffixes:"",type:"application/pdf"}]},
            {description:"",filename:"internal-nacl-plugin",name:"Native Client",MimeTypes:[{description:"Native Client Executable",suffixes:"",type:"application/x-nacl"},{description:"Portable Native Client Executable",suffixes:"",type:"application/x-pnacl"}]}
          ];
          p.__proto__ = navigator.plugins.__proto__;
          p.item = i => p[i];
          p.namedItem = n => p.find(p=>p.name===n);
          return p;
        }},
        hardwareConcurrency: {get:()=>[4,6,8,12,16][Math.floor(nm()*5)]},
        deviceMemory: {get:()=>[4,8,16,32][Math.floor(nm()*4)]},
        userAgent: {get:()=>navigator.userAgent},
        doNotTrack: {get:()=>${dntValue === '1' ? '"1"' : 'null'}},
        maxTouchPoints: {get:()=>Math.floor(nm()*5)},
        connection: {get:()=>({
          effectiveType: ['4g','3g'][Math.floor(nm()*2)],
          rtt: Math.floor(nm()*100+50),
          downlink: Math.floor(nm()*10+5),
          saveData: false
        })},
        language: {get:()=>"${mainLang}"}
      };
      
      // DoNotTrack处理
      window.DNT = ${dntValue === '1'};
      Object.defineProperty(navigator, 'doNotTrack', {get:()=>${dntValue === '1' ? '"1"' : 'null'}, configurable:false});
      Object.defineProperty(navigator, 'msDoNotTrack', {get:()=>${dntValue === '1' ? '"1"' : 'null'}, configurable:false});
      Object.defineProperty(navigator, 'language', {get:()=>"${mainLang}", configurable:false});
      // 应用navigator修改
      for(const [k,v] of Object.entries(navOverrides)) {
        try { Object.defineProperty(navProto, k, v); } catch(e) {}
      }
      
      // 增强DNS泄漏防护 - 拦截所有DNS相关WebRTC函数
      try {
        // 完全禁用WebRTC
        try {
          window.RTCPeerConnection = function() { 
            throw new Error('WebRTC is not supported'); 
          };
          window.RTCIceGatherer = function() { 
            throw new Error('WebRTC is not supported');
          };
          window.RTCIceTransport = function() {
            throw new Error('WebRTC is not supported');
          };
          window.RTCDtlsTransport = function() {
            throw new Error('WebRTC is not supported');
          };
          window.RTCSctpTransport = function() {
            throw new Error('WebRTC is not supported');
          };
        } catch(e) {}
        
        // 备用方案：如果完全禁用不起作用，使用欺骗方法
        if(typeof RTCPeerConnection !== 'undefined') {
          const realRTC = window.RTCPeerConnection;
          window.RTCPeerConnection = function() {
            if(arguments[0] && typeof arguments[0] === 'object') {
              const conf = arguments[0];
              
              // 彻底移除所有STUN/TURN服务器
              if(conf.iceServers) {
                // 设置只与区域IP匹配的假STUN服务器
                conf.iceServers = [{
                  urls: \`stun:\${regionalIP}:19302\`,
                  username: "",
                  credential: ""
                }];
              }
              arguments[0] = conf;
            }
            
            const pc = new realRTC(...arguments);
            
            // 拦截候选项生成，替换为地区匹配的IP
            const origSetLocalDescription = pc.setLocalDescription;
            pc.setLocalDescription = function(desc) {
              try {
                const originalSdp = desc.sdp;
                if(originalSdp) {
                  // 替换SDP中的IP地址，使其与区域IP匹配
                  const modifiedSdp = originalSdp.replace(
                    /a=candidate:.*? [0-9]+ [^ ]+ [^ ]+ ([0-9]+\.[0-9]+\.[0-9]+\.[0-9]+) .*/g,
                    function(match, ip) {
                      if(ip.startsWith('192.168.') || ip.startsWith('10.') || ip.startsWith('172.')) {
                        return match; // 保留内网IP
                      }
                      return match.replace(ip, regionalIP);
                    }
                  );
                  desc.sdp = modifiedSdp;
                }
              } catch(e) {}
              return origSetLocalDescription.apply(this, arguments);
            };
            
            // 拦截候选项收集
            if(Object.getOwnPropertyDescriptor(pc, 'onicecandidate')) {
              Object.defineProperty(pc, 'onicecandidate', {
                get: function() { return this._onicecandidate; },
                set: function(cb) {
                  this._onicecandidate = function(e) {
                    if(e && e.candidate) {
                      if(!e.candidate.candidate) {
                        return cb.call(this, e);
                      }
                      
                      // 修改候选项中的IP地址
                      const originalCand = e.candidate.candidate;
                      if(typeof originalCand === 'string') {
                        try {
                          const ipMatch = originalCand.match(/([0-9]{1,3}\\.[0-9]{1,3}\\.[0-9]{1,3}\\.[0-9]{1,3})/);
                          if(ipMatch && ipMatch[1]) {
                            const ip = ipMatch[1];
                            if(!ip.startsWith('192.168.') && !ip.startsWith('10.') && !ip.startsWith('172.')) {
                              const newCand = originalCand.replace(ip, regionalIP);
                              Object.defineProperty(e.candidate, 'candidate', {
                                get: function() { return newCand; }
                              });
                            }
                          }
                        } catch(e) {}
                      }
                    }
                    return cb.call(this, e);
                  };
                }
              });
            }
            
            // 阻止createOffer收集候选项
            const origCreateOffer = pc.createOffer;
            pc.createOffer = function(successCallback, failureCallback, options) {
              const opts = options || {};
              opts.offerToReceiveAudio = opts.offerToReceiveVideo = false;
              return arguments.length >= 3
                ? origCreateOffer.call(this, successCallback, failureCallback, opts)
                : origCreateOffer.call(this, opts).then(successCallback, failureCallback);
            };
            
            return pc;
          };
        }
        
        // 网络API信息伪装
        if(navigator.connection) {
          Object.defineProperty(navigator, 'connection', {
            get: function() {
              return {
                effectiveType: ['4g','3g'][Math.floor(Math.random()*2)],
                downlink: 5 + Math.random() * 10,
                rtt: 50 + Math.random() * 50,
                saveData: false,
                type: 'wifi',
                addEventListener: function() {},
                removeEventListener: function() {},
                dispatchEvent: function() { return true; }
              };
            }
          });
        }
        
        // 监视和修改WebSocket连接，防止DNS泄漏
        const origWebSocket = window.WebSocket;
        window.WebSocket = function(url, protocols) {
          try {
            const parsedUrl = new URL(url);
            // 只代理对目标主机的WebSocket连接
            if(parsedUrl.hostname === '${targetHostname}') {
              url = url.replace(parsedUrl.hostname, '${myHost}');
            }
          } catch(e) {}
          return new origWebSocket(url, protocols);
        };
        window.WebSocket.prototype = origWebSocket.prototype;
        
        // 阻止DNS预解析
        new MutationObserver(mutations => {
          mutations.forEach(mutation => {
            if(mutation.type === 'childList') {
              // 处理dns-prefetch和preconnect链接
              document.querySelectorAll('link[rel="dns-prefetch"], link[rel="preconnect"], link[rel="preload"]').forEach(link => {
                const href = link.getAttribute('href');
                if(href && !href.includes('${myHost}')) {
                  // 完全禁止预解析外部地址
                  link.setAttribute('rel', 'nofollow');
                  link.setAttribute('href', '${myOrigin}');
                }
              });
              
              // 处理meta dns-prefetch-control标签
              document.querySelectorAll('meta[http-equiv="x-dns-prefetch-control"]').forEach(meta => {
                meta.setAttribute('content', 'off');
              });
            }
          });
        }).observe(document, {childList: true, subtree: true});
        
        // 全局添加DNS-Prefetch-Control头
        try {
          const metaTag = document.createElement('meta');
          metaTag.setAttribute('http-equiv', 'x-dns-prefetch-control');
          metaTag.setAttribute('content', 'off');
          document.head.appendChild(metaTag);
        } catch(e) {}
        
      } catch(e) {}
      
      // 函数toString方法修改
      const nativeToString = Function.prototype.toString;
      Function.prototype.toString = function() {
        if(this === Function.prototype.toString) return nativeToString.call(nativeToString);
        let fn = this.toString();
        if(fn.startsWith('function get ')) fn = fn.replace('function get ', 'function ');
        return fn.replace(/\\[native code\\]/g, '{ [native code] }');
      };
      
      // 屏蔽自动化检测
      Object.defineProperty(window, 'chrome', {
        value: {
          app: {isInstalled: false},
          runtime: {
            PlatformOs: {MAC: "mac", WIN: "win", ANDROID: "android", CROS: "cros", LINUX: "linux", OPENBSD: "openbsd"},
            PlatformArch: {ARM: "arm", ARM64: "arm64", X86_32: "x86-32", X86_64: "x86-64", MIPS: "mips", MIPS64: "mips64"},
            PlatformNaclArch: {ARM: "arm", X86_32: "x86-32", X86_64: "x86-64", MIPS: "mips", MIPS64: "mips64"},
            RequestUpdateCheckStatus: {THROTTLED: "throttled", NO_UPDATE: "no_update", UPDATE_AVAILABLE: "update_available"},
            OnInstalledReason: {INSTALL: "install", UPDATE: "update", CHROME_UPDATE: "chrome_update", SHARED_MODULE_UPDATE: "shared_module_update"},
            OnRestartRequiredReason: {APP_UPDATE: "app_update", OS_UPDATE: "os_update", PERIODIC: "periodic"}
          },
          loadTimes: () => {},
          csi: () => {}
        },
        configurable: false,
        writable: false
      });
      
      // 屏蔽Selenium检测
      ['$cdc_asdjflasutopfhvcZLmcfl_', '$chrome_asyncScriptInfo', '__webdriver_evaluate', 
       '__selenium_evaluate', '__webdriver_script_function', '__webdriver_script_func', 
       '__webdriver_script_fn', '__fxdriver_evaluate', '__driver_unwrapped', 
       '__webdriver_unwrapped', '__driver_evaluate', '__selenium_unwrapped', 
       '__fxdriver_unwrapped'].forEach(key => { delete window[key]; });
      
      // 重写hasFocus
      Document.prototype.hasFocus = () => Math.random() > 0.1;
      
      // Canvas指纹防护
      HTMLCanvasElement.prototype.getContext=function(...a){const ctx=_.gc.apply(this,a);if(ctx&&a[0]==='2d'){ctx._s=Math.floor(Math.random()*9999)+1;ctx.getImageData=function(...a){const d=_.gd.apply(ctx,a);if(d&&d.data&&d.data.length>10){const s=ctx._s||Math.floor(Math.random()*9999)+1;for(let i=0;i<d.data.length;i+=Math.floor(Math.random()*53)+17){d.data[i]=(d.data[i]^(s+(i%255)))&0xFF}}return d}}return ctx};
      HTMLCanvasElement.prototype.toDataURL=function(...a){if(this.width>2&&this.height>2&&(!this.dataset||!this.dataset.noblur)){const ctx=this.getContext('2d');if(ctx){const o=ctx.globalCompositeOperation,f=ctx.fillStyle;ctx.filter='blur('+(Math.floor(Math.random()*3)+1)+'px)';ctx.globalCompositeOperation='overlay';ctx.fillStyle='rgba(0,0,0,0.0'+(Math.floor(Math.random()*9)+1)+"')";ctx.fillRect(0,0,this.width,this.height);ctx.filter='none';ctx.globalCompositeOperation=o;ctx.fillStyle=f}}return _.td.apply(this,a)};
      
      // ================= 全量URL改写：所有外链请求都走代理 =================
      const MY_ORIGIN = '${myOrigin}';
      const SITE_ORIGIN = '${origin}';
      const PROXY_PREFIX = MY_ORIGIN + '/';
      const BARE_MODE = ${bareMode ? 'true' : 'false'};
      const BYPASS_HOSTS = ${JSON.stringify(PROXY_REWRITE.BYPASS_HOSTS || [])};
      const REWRITE_ANCHORS = ${PROXY_REWRITE.REWRITE_ANCHORS ? 'true' : 'false'};
      const URL_ATTRS = new Set(['href','src','poster','action','formaction','data','cite','background','xlink:href','data-src','data-href','data-original','data-lazy-src','data-url','data-image','data-poster','data-thumb','data-background']);
      const SRCSET_ATTRS = new Set(['srcset','imagesrcset','data-srcset']);
      const NON_HTTP = /^(?:data|blob|javascript|mailto|tel|about|chrome-extension|moz-extension|file|ftp|ws|wss|magnet|bitcoin):/i;

      // 页面真实的基准地址：把代理前缀去掉得到目标站地址，相对地址才会算对
      const targetBase = () => {
        try {
          const base = document.baseURI || location.href;
          return base.startsWith(PROXY_PREFIX) ? base.slice(PROXY_PREFIX.length) : base;
        } catch (e) {
          return SITE_ORIGIN + '/';
        }
      };
      const isBypassed = host => BYPASS_HOSTS.some(h => host === h || host.endsWith('.' + h));

      // 核心：任何 http(s) 地址 -> https://<worker>/<原始地址>
      const px = value => {
        if (typeof value !== 'string') return value;
        const raw = value.trim();
        if (!raw || raw.charAt(0) === '#' || NON_HTTP.test(raw)) return value;
        if (raw.startsWith(PROXY_PREFIX)) return value;
        let u;
        try { u = new URL(raw, targetBase()); } catch (e) { return value; }
        if (u.protocol !== 'http:' && u.protocol !== 'https:') return value;
        if (u.origin === MY_ORIGIN) return value;
        if (BARE_MODE && u.origin === SITE_ORIGIN) return (u.pathname || '/') + u.search + u.hash;
        if (isBypassed(u.hostname)) return value;
        return PROXY_PREFIX + u.href;
      };
      const pxSrcset = value => {
        if (typeof value !== 'string' || !value) return value;
        return value.split(',').map(part => {
          const piece = part.trim();
          if (!piece) return part;
          const m = /^(\\S+)([\\s\\S]*)$/.exec(piece);
          return m ? px(m[1]) + m[2] : part;
        }).join(', ');
      };
      const pxCss = value => {
        if (typeof value !== 'string' || !value) return value;
        return value.replace(/url\\(\\s*(?:"([^"]*)"|'([^']*)'|([^)\\s]*))\\s*\\)/gi, (m, dq, sq, bare) => {
          const target = dq !== undefined ? dq : (sq !== undefined ? sq : bare);
          if (target === undefined) return m;
          const next = px(target);
          return next === target ? m : 'url("' + next + '")';
        });
      };

      // 1) 属性写入：React/Vue 以及一切 setAttribute 调用都会经过这里
      const origSetAttribute = Element.prototype.setAttribute;
      Element.prototype.setAttribute = function(name, value) {
        try {
          const key = String(name).toLowerCase();
          if (typeof value === 'string') {
            if (SRCSET_ATTRS.has(key)) value = pxSrcset(value);
            else if (key === 'style') value = pxCss(value);
            else if (URL_ATTRS.has(key)) value = px(value);
            else if (key === 'rel' && (value === 'dns-prefetch' || value === 'preconnect')) value = 'nofollow';
          }
        } catch (e) {}
        return origSetAttribute.call(this, name, value);
      };

      // 2) 直接赋值：el.src = '...' / el.href = '...'
      const patchProp = (proto, prop) => {
        if (!proto) return;
        try {
          const desc = Object.getOwnPropertyDescriptor(proto, prop);
          if (!desc || !desc.set) return;
          Object.defineProperty(proto, prop, {
            configurable: true,
            enumerable: desc.enumerable,
            get: desc.get,
            set(value) {
              try { value = px(value); } catch (e) {}
              return desc.set.call(this, value);
            }
          });
        } catch (e) {}
      };
      if (typeof HTMLImageElement !== 'undefined') patchProp(HTMLImageElement.prototype, 'src');
      if (typeof HTMLScriptElement !== 'undefined') patchProp(HTMLScriptElement.prototype, 'src');
      if (typeof HTMLLinkElement !== 'undefined') patchProp(HTMLLinkElement.prototype, 'href');
      if (typeof HTMLIFrameElement !== 'undefined') patchProp(HTMLIFrameElement.prototype, 'src');
      if (typeof HTMLSourceElement !== 'undefined') patchProp(HTMLSourceElement.prototype, 'src');
      if (typeof HTMLMediaElement !== 'undefined') patchProp(HTMLMediaElement.prototype, 'src');
      if (typeof HTMLAnchorElement !== 'undefined') patchProp(HTMLAnchorElement.prototype, 'href');
      if (typeof HTMLFormElement !== 'undefined') patchProp(HTMLFormElement.prototype, 'action');

      // 3) XMLHttpRequest
      XMLHttpRequest.prototype.open = function(method, u, ...rest) {
        try { u = px(u); } catch (e) {}
        return _.xo.call(this, method, u, ...rest);
      };

      // 4) fetch（字符串 / URL / Request 都处理）
      const origFetch = window.fetch;
      window.fetch = function(resource, init) {
        try {
          if (typeof resource === 'string') resource = px(resource);
          else if (typeof URL !== 'undefined' && resource instanceof URL) resource = px(resource.href);
          else if (resource && typeof resource === 'object' && typeof resource.url === 'string') {
            const next = px(resource.url);
            if (next !== resource.url) resource = new Request(next, resource);
          }
        } catch (e) {}
        return origFetch.call(this, resource, init);
      };

      // 5) history.pushState / replaceState 保持代理前缀，刷新后不会掉回主页
      const stateUrl = url => {
        if (typeof url !== 'string' || !url) return url;
        if (url.startsWith(PROXY_PREFIX)) return url;
        try {
          // 裸路径模式按“当前已经是目标路径”解析，前缀模式按剥掉前缀的地址解析
          const base = BARE_MODE ? (SITE_ORIGIN + location.pathname + location.search) : targetBase();
          let abs = new URL(url, base);
          if (abs.origin === MY_ORIGIN) abs = new URL(abs.pathname + abs.search + abs.hash, SITE_ORIGIN);
          if (abs.origin !== SITE_ORIGIN) return px(abs.href);
          return BARE_MODE ? (abs.pathname + abs.search + abs.hash) : (PROXY_PREFIX + abs.href);
        } catch (e) { return url; }
      };
      const origPushState = history.pushState;
      const origReplaceState = history.replaceState;
      history.pushState = function(state, title, url) {
        return origPushState.call(this, state, title, arguments.length > 2 ? stateUrl(url) : url);
      };
      history.replaceState = function(state, title, url) {
        return origReplaceState.call(this, state, title, arguments.length > 2 ? stateUrl(url) : url);
      };

      // 6) 点击与提交兜底（漏网链接补一次）
      document.addEventListener('click', e => {
        const a = e.target && e.target.closest ? e.target.closest('a') : null;
        if (!a) return;
        const h = a.getAttribute('href');
        if (!h) return;
        if (!REWRITE_ANCHORS && /^https?:\\/\\//i.test(h) && !h.startsWith(PROXY_PREFIX)) return;
        const next = px(h);
        if (next !== h) a.setAttribute('href', next);
      }, true);

      document.addEventListener('submit', e => {
        const f = e.target;
        if (!f || !f.getAttribute) return;
        const action = f.getAttribute('action');
        if (!action) return;
        const next = px(action);
        if (next !== action) f.setAttribute('action', next);
      }, true);

      // 7) 导航兜底：location.assign / replace / window.open 也改写
      try {
        const origAssign = Location.prototype.assign;
        const origReplace = Location.prototype.replace;
        Location.prototype.assign = function(url) { return origAssign.call(this, px(url)); };
        Location.prototype.replace = function(url) { return origReplace.call(this, px(url)); };
      } catch (e) {}
      try {
        const origOpen = window.open;
        window.open = function(url, ...rest) {
          try { url = px(url); } catch (e) {}
          return origOpen.call(this, url, ...rest);
        };
      } catch (e) {}

      // 8) 运行时动态插入的节点补改一次
      if (${PROXY_REWRITE.WATCH_DOM ? 'true' : 'false'}) {
        const FIX_TAGS = { img: 1, script: 1, link: 1, iframe: 1, source: 1, video: 1, audio: 1, embed: 1, object: 1 };
        const fixNode = node => {
          if (!node || node.nodeType !== 1) return;
          try {
            if (FIX_TAGS[String(node.tagName).toLowerCase()]) {
              ['src', 'href', 'poster'].forEach(attr => {
                if (node.hasAttribute(attr)) {
                  const cur = node.getAttribute(attr);
                  const next = px(cur);
                  if (next !== cur) node.setAttribute(attr, next);
                }
              });
              if (node.hasAttribute('srcset')) {
                const cur = node.getAttribute('srcset');
                const next = pxSrcset(cur);
                if (next !== cur) node.setAttribute('srcset', next);
              }
            }
          } catch (e) {}
        };
        new MutationObserver(mutations => {
          for (const mutation of mutations) {
            if (mutation.type !== 'childList') continue;
            for (const node of mutation.addedNodes) fixNode(node);
          }
        }).observe(document.documentElement, { childList: true, subtree: true });
      }
      
      // 音频指纹保护
      if(typeof AudioContext !== 'undefined' || typeof webkitAudioContext !== 'undefined') {
        const AC = window.AudioContext || window.webkitAudioContext;
        const ogCreateOsc = AC.prototype.createOscillator;
        AC.prototype.createOscillator = function() {
          const oscillator = ogCreateOsc.apply(this, arguments);
          const ogFreq = oscillator.frequency.value;
          Object.defineProperty(oscillator, 'frequency', {
            get: () => ({value: ogFreq * (0.99 + Math.random() * 0.02)})
          });
          return oscillator;
        };
      }
      
      // 模拟网络连接地区匹配的特性
      if(Math.random() > 0.3) {
        try {
          // 注入伪装的DNS解析结果
          const dnsResolutionCache = {};
          const regionHosts = {
            'cn': ['baidu.com', 'qq.com', 'weibo.com'],
            'us': ['google.com', 'facebook.com', 'amazon.com'],
            'uk': ['bbc.co.uk', 'gov.uk', 'co.uk'],
            'jp': ['yahoo.co.jp', 'rakuten.co.jp', 'co.jp'],
            'kr': ['naver.com', 'daum.net', 'co.kr'],
            'ru': ['yandex.ru', 'mail.ru', 'vk.com'],
            'de': ['t-online.de', 'gmx.de', 'web.de'],
            'fr': ['orange.fr', 'free.fr', 'leboncoin.fr']
          };
          
          // 模拟区域性的DNS解析结果
          const region = "${regionCode}";
          const hosts = regionHosts[region] || regionHosts['us'];
          
          hosts.forEach(host => {
            dnsResolutionCache[host] = getRegionalIP("${regionCode}");
          });
          
          // 劫持网络信息API，使其显示与区域匹配的网络状态
          if('connection' in navigator) {
            Object.defineProperty(navigator, 'connection', {
              get: function() {
                return {
                  effectiveType: '4g',
                  rtt: region === 'cn' || region === 'ru' ? 150 : 50,
                  downlink: region === 'cn' || region === 'ru' ? 5 : 15,
                  saveData: false
                };
              }
            });
          }
        } catch(e) {}
      }
      
      // 鼠标行为模拟
      if(Math.random() > 0.5) {
        const randInt = (min, max) => Math.floor(Math.random() * (max - min + 1)) + min;
        const triggerMouse = () => {
          try {
            document.dispatchEvent(new MouseEvent('mousemove', {
              bubbles: true,
              cancelable: true,
              view: window,
              clientX: randInt(1, window.innerWidth - 1),
              clientY: randInt(1, window.innerHeight - 1)
            }));
          } catch(e) {}
          setTimeout(triggerMouse, randInt(5000, 15000));
        };
        setTimeout(triggerMouse, randInt(3000, 8000));
      }
      
    } catch(e) {}
  })();</script>`;
}

// ===================== UI区 UI Section =====================
/**
 * 生成主界面HTML，模板与JS逻辑分离。
 * @return {string}
 */
function generateMainUI() {
  const htmlTemplate = getMainUITemplate();
  // ...如需动态插入内容可在此处理...
  return htmlTemplate;
}

/**
 * 主界面HTML模板，便于维护和扩展。
 * @return {string}
 */
function getMainUITemplate() {
  return `<!DOCTYPE html><html lang="zh-CN"><head><meta charset="UTF-8"><title>云速通道</title><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="theme-color" content="#3b82f6"><meta name="robots" content="noindex,nofollow"><meta name="referrer" content="no-referrer"><link rel="icon" href="data:image/svg+xml,<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24'><path fill='%233b82f6' d='M19.35 10.04C18.67 6.59 15.64 4 12 4 9.11 4 6.6 5.64 5.35 8.04 2.34 8.36 0 10.91 0 14c0 3.31 2.69 6 6 6h13c2.76 0 5-2.24 5-5 0-2.64-2.05-4.78-4.65-4.96z'/></svg>"><style>*{margin:0;padding:0;box-sizing:border-box;-webkit-tap-highlight-color:transparent}:root{--p:#3b82f6;--p-dark:#2563eb;--p-light:#60a5fa;--p-xlight:rgba(59,130,246,0.08);--g:#f8fafc;--c:#fff;--t:#1e293b;--t-light:#475569;--t-xlight:#94a3b8;--b:#e5e7eb;--b-light:#f1f5f9;--error:#ef4444;--shadow:0 4px 15px -3px rgba(0,0,0,0.05),0 4px 6px -4px rgba(0,0,0,0.05);--transition:all 0.2s cubic-bezier(0.4, 0, 0.2, 1)}body{font:16px/1.6 system-ui,-apple-system,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;background:var(--g);color:var(--t);min-height:100vh;display:grid;place-items:center;padding:1rem}.container{width:100%;max-width:500px}.card{background:var(--c);border-radius:12px;box-shadow:var(--shadow);overflow:hidden;transition:var(--transition);margin-bottom:1.5rem;border:1px solid var(--b-light)}.card:hover{transform:translateY(-2px);box-shadow:0 10px 25px -5px rgba(0,0,0,0.07),0 8px 10px -6px rgba(0,0,0,0.03)}.header{padding:1.75rem 1.25rem 1.5rem;display:flex;flex-direction:column;align-items:center;text-align:center;gap:14px}.logo{width:48px;height:48px;fill:var(--p);filter:drop-shadow(0 1px 3px rgba(59,130,246,0.2))}.title{font-size:1.75rem;font-weight:700;letter-spacing:-.01em;background:linear-gradient(90deg,var(--p) 0%,var(--p-dark) 100%);-webkit-background-clip:text;-webkit-text-fill-color:transparent;background-clip:text;text-fill-color:transparent}.sub-title{font-size:.9rem;color:var(--t-xlight);margin-top:-8px}.main-form{padding:0 1.25rem 1.5rem}.tip{padding:10px 14px;margin-bottom:1.5rem;background:var(--p-xlight);border-left:3px solid var(--p);border-radius:6px;font-size:.85rem;color:var(--p-dark);line-height:1.5}.form-group{margin-bottom:1.1rem}label{display:block;margin-bottom:8px;font-size:.9rem;font-weight:500;color:var(--t-light)}input[type=text]{width:100%;padding:12px 15px;border:1px solid var(--b);border-radius:8px;background:var(--c);font-size:.9rem;transition:var(--transition);box-shadow:inset 0 1px 2px rgba(0,0,0,0.03);color:var(--t)}input[type=text]:focus{outline:0;border-color:var(--p);box-shadow:inset 0 1px 2px rgba(0,0,0,0.03), 0 0 0 3px rgba(59,130,246,.15)}input[type=text]::placeholder{color:var(--t-xlight)}.options{display:flex;gap:1.75rem;margin-bottom:1.5rem;padding:0.1rem 0.1rem}.check{display:flex;align-items:center}.check input{margin-right:7px;width:17px;height:17px;accent-color:var(--p);cursor:pointer}.check label{margin:0;font-size:.9rem;color:var(--t-light);font-weight:normal;cursor:pointer}.btn{display:block;width:100%;padding:12px;background:var(--p);color:#fff;border:none;border-radius:8px;font-size:1rem;font-weight:600;cursor:pointer;transition:var(--transition);box-shadow:0 3px 10px rgba(59,130,246,0.2)}.btn:hover{background:var(--p-dark);box-shadow:0 5px 14px rgba(59,130,246,0.28)}.btn:active{transform:translateY(1px);box-shadow:0 2px 8px rgba(59,130,246,0.2)}.section{padding:1.25rem 1.25rem;border-top:1px solid var(--b-light)}.copy{display:flex;margin-bottom:.5rem}.copy input{border-right:0;border-top-right-radius:0;border-bottom-right-radius:0;flex-grow:1;font-size:.85rem;background:var(--g);font-family:ui-monospace,SFMono-Regular,SF Mono,Menlo,Consolas,monospace;padding:10px 12px;}.copy-btn{background:var(--p);color:#fff;border:0;padding:0 18px;border-top-right-radius:8px;border-bottom-right-radius:8px;cursor:pointer;font-size:.85rem;font-weight:500;transition:var(--transition);display:flex;align-items:center;gap:8px}.copy-btn svg{opacity:0.8;width:15px;height:15px;flex-shrink:0}.copy-btn:hover{background:var(--p-dark)}.copy-btn:active{transform:translateY(1px)}.hint{font-size:.75rem;color:var(--t-xlight);margin-top:8px}
/* History styles integrated into the card */
.history-section{padding:1.25rem 1.25rem; border-top:1px solid var(--b-light);}
.history-head{padding-bottom:.8rem;display:flex;justify-content:space-between;align-items:center}.history-title{font-size:.95rem;font-weight:600;color:var(--t-light)}.history-actions{display:flex;gap:8px}.history-btn{display:inline-flex;align-items:center;gap:4px;background:none;border:none;color:var(--t-xlight);font-size:.8rem;cursor:pointer;padding:5px 8px;border-radius:5px;transition:var(--transition);font-weight:500}.history-btn svg{width:13px;height:13px;opacity:0.7}.history-btn:hover{background:var(--b-light);color:var(--t-light)}.history-btn svg{transition:var(--transition)}.history-btn:hover svg{opacity:1}.history-clear{color:var(--error)}.history-clear:hover{color:var(--error)}.history-list{max-height:180px;overflow-y:auto;margin:0;padding:0.5rem;background:var(--b-light);border-radius:8px;scrollbar-width:thin;scrollbar-color:var(--b) transparent;}.history-list::-webkit-scrollbar{width:5px;}.history-list::-webkit-scrollbar-thumb{background-color:var(--b);border-radius:3px;}.history-list::-webkit-scrollbar-track{background:transparent;}.history-item{display:flex;padding:8px 10px;cursor:pointer;transition:var(--transition);position:relative;align-items:center}.history-item:not(:last-child){border-bottom:1px solid var(--b);}.history-item:hover{background:rgba(0,0,0,0.03)}.history-icon{color:var(--t-xlight);margin-right:10px;display:flex;align-items:center;font-size:.85rem}.history-icon svg{width:14px;height:14px;opacity:0.6}.history-text{flex-grow:1;overflow:hidden}.history-url{font-size:.9rem;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;color:var(--t-light);font-weight:500}.history-time{font-size:.75rem;color:var(--t-xlight);margin-top:1px}.history-delete{opacity:0;position:absolute;right:8px;top:50%;transform:translateY(-50%);background:none;border:none;color:var(--t-xlight);padding:5px;border-radius:5px;cursor:pointer;transition:var(--transition);display:flex;align-items:center;justify-content:center}.history-delete svg{width:15px;height:15px}.history-delete:hover{color:var(--error);background:rgba(239,68,68,.1)}.history-item:hover .history-delete{opacity:1}.empty-history{text-align:center;padding:1.5rem 1rem;color:var(--t-xlight);font-size:.9rem;display:flex;flex-direction:column;align-items:center;gap:8px}.empty-history svg{width:32px;height:32px;opacity:0.2;margin-bottom:4px}.footer{padding:14px 0 0;text-align:center;font-size:.75rem;color:var(--t-xlight)}.ver{display:inline-block;margin-left:4px;opacity:.7}.copied-toast{position:fixed;bottom:15px;left:50%;transform:translateX(-50%);background:rgba(0,0,0,0.8);color:white;padding:7px 14px;border-radius:6px;font-size:13px;pointer-events:none;opacity:0;transition:opacity 0.2s ease;z-index:100}
/* 语言切换按钮样式 */
.card { position: relative; }
.lang-switch {
  position: absolute;
  top: 0.75rem;
  right: 0.75rem;
  display: flex;
  align-items: center;
  background: var(--c);
  border: 1px solid var(--b);
  border-radius: 6px;
  overflow: hidden;
  box-shadow: var(--shadow);
  cursor: pointer;
  z-index: 10;
}
.lang-btn {
  padding: 6px 12px;
  font-size: .8rem;
  font-weight: 500;
  color: var(--t-light);
  background: none;
  border: none;
  cursor: pointer;
  transition: var(--transition);
  line-height: 1.5; /* 确保文本垂直居中，有助于背景填充 */
  text-align: center; /* 确保文本水平居中 */
  min-width: 40px; /* 给按钮一个最小宽度，确保EN也能填满 */
}
.lang-btn.active {
  background: var(--p);
  color: white;
}
.lang-btn:hover:not(.active) {
  background: var(--b-light);
}

/* 复制按钮样式调整 */
.copy-btn {
  background: var(--p);
  color: #fff;
  border: 0;
  padding: 0 18px; /* 稍微减少padding，依赖span的nowrap */
  border-top-right-radius: 8px;
  border-bottom-right-radius: 8px;
  cursor: pointer;
  font-size: .85rem; /* 保持原字体大小 */
  font-weight: 500;
  transition: var(--transition);
  display: flex;
  align-items: center;
  gap: 6px; /* 减小图标和文字的间距 */
}
.copy-btn svg {
  opacity: 0.8;
  width: 15px;
  height: 15px;
  flex-shrink: 0; /* 防止图标被压缩 */
}
.copy-btn span { /* 新增，确保"复制"不换行 */
  white-space: nowrap;
}
@media(max-width:480px){body{padding:0.75rem}.container{max-width:100%}.card{border-radius:10px}.header{padding:1.5rem 1rem 1.25rem;gap:10px}.logo{width:40px;height:40px}.title{font-size:1.5rem}.sub-title{font-size:0.85rem}.main-form,.section,.history-section{padding:1rem 1rem}.tip{padding:10px 14px;font-size:0.8rem}label{font-size:0.85rem}input[type=text]{padding:11px 12px;font-size:0.85rem;border-radius:6px}.options{gap:1.5rem}.check label{font-size:0.85rem}.btn{padding:11px;font-size:0.95rem;border-radius:6px}.section-title,.history-title{font-size:0.9rem}.copy input{padding:9px 10px;font-size:0.8rem}.copy-btn{padding:0 12px;font-size:0.8rem}.hint{font-size:0.7rem}.history-list{max-height:160px;padding:0.4rem;border-radius:6px;}.history-item{padding:7px 8px}.history-url{font-size:0.85rem}.history-time{font-size:0.7rem}.history-delete svg{width:14px;height:14px}.empty-history{padding:1.25rem 1rem;font-size:0.85rem}.lang-switch{top:0.5rem;right:0.5rem;} /* 移动端微调 */
.lang-btn{padding:5px 10px;font-size:0.75rem; min-width: 35px;}
.copy-btn{padding:0 14px; gap: 5px;} /* 移动端也对应调整 */
}@media(prefers-color-scheme:dark){:root{--p:#60a5fa;--p-dark:#3b82f6;--p-light:#93c5fd;--p-xlight:rgba(59,130,246,0.1);--g:#111827;--c:#1f2937;--t:#f9fafb;--t-light:#e5e7eb;--t-xlight:#9ca3af;--b:#374151;--b-light:rgba(255,255,255,0.05);--shadow:0 4px 15px -3px rgba(0,0,0,0.2),0 4px 6px -4px rgba(0,0,0,0.15)}
.tip{background:var(--p-xlight);border-left-color:var(--p);color:var(--p-light)}input[type=text]{background:var(--c);border-color:var(--b);color:var(--t)}input[type=text]:focus{box-shadow:inset 0 1px 2px rgba(0,0,0,0.03), 0 0 0 3px rgba(96,165,250,.25)}input[type=text]::placeholder{color:var(--t-xlight)}.history-list{background:var(--g)}.history-item:hover{background:rgba(255,255,255,0.04)}.history-item:not(:last-child){border-bottom-color:var(--b)}.section,.history-section{border-top-color:var(--b)}.copy input{background:var(--g);border-color:var(--b)} .copy-btn{background:var(--p);}.copy-btn:hover{background:var(--p-dark)}.lang-switch{background:var(--c);border-color:var(--b)}
.lang-btn:not(.active){color:var(--t-light)}
.lang-btn.active { background: var(--p-dark); /* 暗色模式下激活颜色也深一点 */ }
.lang-btn:hover:not(.active){background:var(--b)}</style></head><body><div class="container"><div class="card"><div class="lang-switch"><button type="button" class="lang-btn" data-lang="zh-CN">中文</button><button type="button" class="lang-btn" data-lang="en-US">EN</button></div><div class="header"><svg class="logo" viewBox="0 0 24 24" xmlns="http://www.w3.org/2000/svg"><path d="M19.35 10.04C18.67 6.59 15.64 4 12 4 9.11 4 6.6 5.64 5.35 8.04 2.34 8.36 0 10.91 0 14c0 3.31 2.69 6 6 6h13c2.76 0 5-2.24 5-5 0-2.64-2.05-4.78-4.65-4.96zM19 18H6c-2.21 0-4-1.79-4-4 0-2.05 1.53-3.76 3.56-3.97l1.07-.11.5-.95C8.08 7.14 9.94 6 12 6c2.62 0 4.88 1.86 5.39 4.43l.3 1.5 1.53.11c1.56.1 2.78 1.41 2.78 2.96 0 1.65-1.35 3-3 3z"/></svg><h1 class="title" data-i18n="title">云速通道</h1></div><div class="main-form"><div class="tip" data-i18n="tip">在下方输入目标网址即可开始访问加速</div><form id="f"><div class="form-group"><label for="s" data-i18n="target-label">目标网址</label><input type="text" id="s" placeholder="请输入您要访问的网站地址" data-i18n-placeholder="target-placeholder" required autocomplete="off"></div><div class="options"><div class="check"><input type="checkbox" id="sv"><label for="sv" data-i18n="remember-option">记住此地址</label></div><div class="check"><input type="checkbox" id="at"><label for="at" data-i18n="auto-option">自动进入</label></div></div><button type="submit" class="btn" data-i18n="submit-btn">开始访问</button></form></div><div class="section"><div class="copy"><input type="text" id="cf" readonly><button id="cp" class="copy-btn"><svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="9" y="9" width="13" height="13" rx="2" ry="2"></rect><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"></path></svg><span data-i18n="copy-btn">复制</span></button></div><div class="hint" data-i18n="copy-hint">请复制并保存此链接，以便日后返回该页面</div></div>
<div class="history-section" id="history-section">
  <div class="history-head">
    <div class="history-title" data-i18n="history-title">历史记录</div>
    <div class="history-actions">
      <button class="history-btn history-clear" id="history-clear">
        <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
          <polyline points="3 6 5 6 21 6"></polyline>
          <path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"></path>
        </svg>
        <span data-i18n="clear-btn">清空</span>
      </button>
    </div>
  </div>
  <div class="history-list" id="history-list">
    <!-- History items will be loaded here -->
  </div>
</div>
</div><div class="footer"><span data-i18n="footer-text">云速通道</span> <span class="ver">v1.0</span></div></div>

<div class="copied-toast" id="copied-toast" data-i18n="copied-toast">已复制到剪贴板</div>

<script>!function(){
  // 语言支持
  const i18n = {
    'zh-CN': {
      'title': '云速通道',
      'tip': '在下方输入目标网址即可开始访问加速',
      'target-label': '目标网址',
      'target-placeholder': '请输入您要访问的网站地址',
      'remember-option': '记住此地址',
      'auto-option': '自动进入',
      'submit-btn': '开始访问',
      'copy-btn': '复制',
      'copy-hint': '请复制并保存此链接，以便日后返回该页面',
      'history-title': '历史记录',
      'clear-btn': '清空',
      'empty-history': '暂无历史记录',
      'copied-toast': '已复制到剪贴板',
      'copy-failed': '复制失败，请手动复制',
      'clear-confirm': '确定要清空所有历史记录吗？',
      'history-cleared': '历史记录已清空',
      'footer-text': '云速通道',
      'month-format': '{0}月{1}日',
      'time-format': '{0}:{1}'
    },
    'en-US': {
      'title': 'Cloud Express',
      'tip': 'Enter the target URL below to start accelerated access',
      'target-label': 'Target URL',
      'target-placeholder': 'Please enter the website address',
      'remember-option': 'Remember address',
      'auto-option': 'Auto-enter',
      'submit-btn': 'Start Access',
      'copy-btn': 'Copy',
      'copy-hint': 'Please copy and save this link for future use',
      'history-title': 'History',
      'clear-btn': 'Clear',
      'empty-history': 'No history records',
      'copied-toast': 'Copied to clipboard',
      'copy-failed': 'Copy failed, please copy manually',
      'clear-confirm': 'Are you sure to clear all history records?',
      'history-cleared': 'History cleared',
      'footer-text': 'Cloud Express',
      'month-format': '{1}/{0}',
      'time-format': '{0}:{1}'
    }
  };
  
  // 设置当前语言
  let currentLang = localStorage.getItem('lang') || 'zh-CN';
  
  // 应用语言
  function applyLanguage(lang) {
    currentLang = lang;
    localStorage.setItem('lang', lang);
    
    // 更新语言按钮状态
    document.querySelectorAll('.lang-btn').forEach(btn => {
      btn.classList.toggle('active', btn.dataset.lang === lang);
    });
    
    // 更新所有带data-i18n属性的元素
    document.querySelectorAll('[data-i18n]').forEach(el => {
      const key = el.getAttribute('data-i18n');
      if (i18n[lang][key]) {
        el.textContent = i18n[lang][key];
      }
    });
    
    // 更新placeholder
    document.querySelectorAll('[data-i18n-placeholder]').forEach(el => {
      const key = el.getAttribute('data-i18n-placeholder');
      if (i18n[lang][key]) {
        el.placeholder = i18n[lang][key];
      }
    });
    
    // 刷新历史记录以更新日期格式
    loadHistory();
  }
  
  // 语言切换事件
  document.querySelectorAll('.lang-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      const lang = btn.dataset.lang;
      if (lang !== currentLang) {
        applyLanguage(lang);
      }
    });
  });
  
  // 格式化日期时间（根据当前语言）
  function formatDateTime(timestamp) {
    const date = new Date(timestamp);
    const month = date.getMonth() + 1;
    const day = date.getDate();
    const hours = date.getHours().toString().padStart(2, '0');
    const minutes = date.getMinutes().toString().padStart(2, '0');
    
    const monthFormat = i18n[currentLang]['month-format'].replace('{0}', month).replace('{1}', day);
    const timeFormat = i18n[currentLang]['time-format'].replace('{0}', hours).replace('{1}', minutes);
    
    return \`\${monthFormat} \${timeFormat}\`;
  }
  
  // 使用文档片段和缓存DOM引用
  const formEl = document.getElementById("f"),
        inputEl = document.getElementById("s"),
        saveCheckEl = document.getElementById("sv"),
        autoCheckEl = document.getElementById("at"),
        clipboardEl = document.getElementById("cf"),
        copyBtnEl = document.getElementById("cp"),
        historyListEl = document.getElementById("history-list"),
        historyClearEl = document.getElementById("history-clear"),
        toastEl = document.getElementById("copied-toast"),
        myOrigin = location.origin,
        settingsUrl = myOrigin+"/set";
  
  // 设置链接值
  clipboardEl.value = settingsUrl;

  // 显示提示信息函数
  function showToast(message, duration = 2000) {
    toastEl.textContent = message;
    toastEl.style.opacity = '1';
    setTimeout(() => toastEl.style.opacity = '0', duration);
  }

  // 复制功能
  copyBtnEl.addEventListener('click', () => {
    clipboardEl.select();
    try {
      if (navigator.clipboard) {
        navigator.clipboard.writeText(settingsUrl)
          .then(() => showToast(i18n[currentLang]['copied-toast']))
          .catch(() => {
            document.execCommand("copy");
            showToast(i18n[currentLang]['copied-toast']);
          });
      } else {
        document.execCommand("copy");
        showToast(i18n[currentLang]['copied-toast']);
      }
    } catch(e) {
      showToast(i18n[currentLang]['copy-failed']);
    }
  });

  // 历史记录管理 - 使用本地缓存和文档片段优化
  let historyCache = null;
  
  function loadHistory() {
    try {
      // 使用缓存避免重复解析
      if (!historyCache) {
        historyCache = JSON.parse(localStorage.getItem('history') || '[]');
      }
      
      if (historyCache.length === 0) {
        historyListEl.innerHTML = \`<div class="empty-history"><svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"></circle><line x1="12" y1="8" x2="12" y2="12"></line><line x1="12" y1="16" x2="12.01" y2="16"></line></svg>\${i18n[currentLang]['empty-history']}</div>\`;
        return;
      }
      
      // 预先排序一次
      historyCache.sort((a, b) => b.t - a.t);
      
      // 使用文档片段减少DOM重绘
      const fragment = document.createDocumentFragment();
      const tempContainer = document.createElement('div');
      
      // 单次循环生成所有项的HTML
      let html = '';
      
      historyCache.forEach(item => {
        const formattedDate = formatDateTime(item.t);
        
        let displayUrl = item.url;
        if (displayUrl.length > 50) {
          displayUrl = displayUrl.substring(0, 47) + '...';
        }
        
        html += \`<div class="history-item" data-url="\${item.url}" data-id="\${item.t}">
          <div class="history-icon">
            <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
              <circle cx="12" cy="12" r="10"></circle>
              <polyline points="12 6 12 12 16 14"></polyline>
            </svg>
          </div>
          <div class="history-text">
            <div class="history-url" title="\${item.url}">\${displayUrl}</div>
            <div class="history-time">\${formattedDate}</div>
          </div>
          <button class="history-delete" title="删除此记录">
            <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
              <polyline points="3 6 5 6 21 6"></polyline>
              <path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"></path>
            </svg>
          </button>
        </div>\`;
      });
      
      // 一次性更新DOM
      historyListEl.innerHTML = html;
    } catch (e) {
      console.error('加载历史记录失败', e);
      historyListEl.innerHTML = \`<div class="empty-history"><svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"></circle><line x1="12" y1="8" x2="12" y2="12"></line><line x1="12" y1="16" x2="12.01" y2="16"></line></svg>加载历史记录失败</div>\`;
    }
  }
  
  // 使用事件委托处理历史记录的点击事件
  historyListEl.addEventListener('click', (e) => {
    const item = e.target.closest('.history-item');
    if (!item) return;
    
    const deleteBtn = e.target.closest('.history-delete');
    if (deleteBtn) {
      // 删除操作
      e.stopPropagation();
      const id = parseInt(item.dataset.id);
      removeHistoryItem(id);
    } else {
      // 点击记录进入链接
      location.href = myOrigin + "/" + encodeURIComponent(item.dataset.url);
    }
  });

  function addHistoryItem(url) {
    try {
      // 使用缓存避免重复解析
      if (!historyCache) {
        historyCache = JSON.parse(localStorage.getItem('history') || '[]');
      }
      
      const existingIndex = historyCache.findIndex(item => item.url === url);
      if (existingIndex !== -1) {
        historyCache[existingIndex].t = Date.now();
      } else {
        historyCache.push({
          url: url,
          t: Date.now()
        });
      }
      
      // 限制历史记录数量
      if (historyCache.length > 20) {
        historyCache.sort((a, b) => b.t - a.t);
        historyCache = historyCache.slice(0, 20);
      }
      
      localStorage.setItem('history', JSON.stringify(historyCache));
      loadHistory();
    } catch (e) {
      console.error('添加历史记录失败', e);
    }
  }

  function removeHistoryItem(timestamp) {
    try {
      historyCache = historyCache.filter(item => item.t !== timestamp);
      localStorage.setItem('history', JSON.stringify(historyCache));
      loadHistory();
    } catch (e) {
      console.error('删除历史记录失败', e);
    }
  }

  // 清空历史记录确认
  historyClearEl.addEventListener('click', () => {
    if (confirm(i18n[currentLang]['clear-confirm'])) {
      localStorage.removeItem('history');
      historyCache = [];
      loadHistory();
      showToast(i18n[currentLang]['history-cleared']);
    }
  });

  // 初次加载
  loadHistory();

  // 保存配置和处理自动跳转 - 优化读取逻辑
  try {
    const savedConfig = localStorage.getItem("c");
    if (savedConfig) {
      const config = JSON.parse(atob(savedConfig));
      if (config && config.s) {
        inputEl.value = config.s;
        saveCheckEl.checked = true;
        autoCheckEl.checked = !!config.a;
        
        // 使用单一条件检查优化
        const shouldRedirect = config.a && !location.pathname.endsWith("/set");
        if (shouldRedirect) {
          // 使用requestAnimationFrame延迟执行，优化页面加载性能
          requestAnimationFrame(() => {
            location.href = myOrigin + "/" + encodeURIComponent(config.s);
          });
        }
      }
    }
  } catch(e) {
    console.error('读取配置失败', e);
  }

  // 表单体验增强
  inputEl.addEventListener('focus', function() {
    this.parentNode.classList.add('focused');
  });

  inputEl.addEventListener('blur', function() {
    this.parentNode.classList.remove('focused');
  });

  // 表单提交处理 - 优化逻辑和DOM操作
  formEl.addEventListener('submit', function(e) {
    e.preventDefault();
    const url = inputEl.value.trim();
    if (!url) return;
    
    // 保存配置
    if (saveCheckEl.checked) {
      try {
        localStorage.setItem("c", btoa(JSON.stringify({
          s: url,
          a: autoCheckEl.checked,
          t: Date.now()
        })));
      } catch(e) {
        console.error('保存配置失败', e);
      }
    } else {
      localStorage.removeItem("c");
    }
    
    // 添加到历史记录
    addHistoryItem(url);
    
    // 跳转
    location.href = myOrigin + "/" + encodeURIComponent(url);
  });
  
  // 初始化应用语言
  applyLanguage(currentLang);
}();</script></body></html>`;
}
