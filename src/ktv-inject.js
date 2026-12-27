// 二梅K歌台 · B站播放层自动脚本 v3
// 由 App 注入调用：  (function(){...})(targetN, searchUrl, account, password)
// targetN: 要自动播放的搜索结果序号（从 1 开始）
// v3 新增：TV 遥控焦点导航层（方向键移动黄色焦点框，OK 键选择），适配 B 站新版搜索结果卡片
function(){
  var TARGET = arguments[0] || 1;
  var SEARCH_URL = arguments[1] || "";

  function $(s){ return document.querySelector(s); }
  function $$(s){ return Array.prototype.slice.call(document.querySelectorAll(s)); }
  function visible(el){ return !!(el && el.offsetParent !== null && el.getClientRects().length > 0); }
  function setTitle(s){ try { document.title = s; } catch(e){} }

  function waitFor(fn, step, timeout){
    return new Promise(function(res, rej){
      var t0 = Date.now();
      (function loop(){
        var r;
        try { r = fn(); } catch(e){ r = null; }
        if (r) return res(r);
        if (Date.now() - t0 > timeout) return rej(new Error("timeout"));
        setTimeout(loop, step);
      })();
    });
  }

  // 尝试多种方式触发点击（WebView中.click()可能不触发导航）
  function smartClick(el){
    if (!el) return false;
    try {
      // 方式1：原生 click
      var ev = new MouseEvent('click', { bubbles: true, cancelable: true, view: window });
      el.dispatchEvent(ev);
    } catch(e){}
    try {
      // 方式2：直接调用元素 click 方法
      el.click();
    } catch(e){}
    // 方式3：如果元素是 <a>，直接读取 href 跳转
    var href = el.getAttribute('href') || '';
    if (href && href.indexOf('/video/') >= 0) {
      var full = href.indexOf('http') === 0 ? href : ('https:' + (href.indexOf('//') === 0 ? '' : '//www.bilibili.com') + href);
      setTimeout(function(){ location.href = full; }, 200);
      return true;
    }
    // 方式4：向上查找父级 <a>
    var p = el.closest ? el.closest('a[href]') : null;
    if (p) {
      var ph = p.getAttribute('href') || '';
      if (ph && ph.indexOf('/video/') >= 0) {
        var pfull = ph.indexOf('http') === 0 ? ph : ('https://www.bilibili.com' + ph);
        setTimeout(function(){ location.href = pfull; }, 200);
        return true;
      }
    }
    return true;
  }

  // 登录态探针：DedeUserID 为非 httpOnly cookie，可读；SESSDATA 是 httpOnly 读不到。
  // 结果仅输出到 logcat（console -> chromium CONSOLE 行），不改动 document.title 以免干扰原生层信号
  function reportLoginState(tag){
    try {
      var c = document.cookie || "";
      var logged = c.indexOf("DedeUserID=") >= 0;
      console.log("KTVDBG:INJECT loginState=" + (logged ? "LOGGED_IN" : "ANONYMOUS") + " host=" + location.host + " at=" + (tag || ""));
      return logged;
    } catch(e){ return null; }
  }

  // 读取搜索页回跳地址（未登录跳转登录页时通过 ktv_ret 携带）
  function getKtvRet(){
    try {
      var m = location.search.match(/[?&]ktv_ret=([^&]+)/);
      if (m) return decodeURIComponent(m[1]);
    } catch(e){}
    return "";
  }
  // 回跳地址持久化到 .bilibili.com cookie：B站扫码成功后常自动跳首页，
  // 用 cookie 兜底，任何 bilibili.com 页面都能读回并跳回原搜索页续播。
  function setKtvRetCookie(ret){
    try { if (ret) document.cookie = "ktv_ret=" + encodeURIComponent(ret) + ";domain=.bilibili.com;path=/;max-age=600"; } catch(e){}
  }
  function getKtvRetCookie(){
    try { var m = document.cookie.match(/(?:^|;\s*)ktv_ret=([^;]+)/); if (m) return decodeURIComponent(m[1]); } catch(e){}
    return "";
  }
  function clearKtvRetCookie(){
    try { document.cookie = "ktv_ret=;domain=.bilibili.com;path=/;max-age=0"; } catch(e){}
  }

  // 永久记录登录态：写入可持久化标记 + 可读 cookie 备份（HttpOnly 的 SESSDATA 由原生层全局 CookieManager 负责持久化）。
  // 同时尽量通知原生层（若桥接存在），让首页“已登录”永久显示。
  function persistLoginState(){
    try {
      localStorage.setItem("ktv_bili_logged", "1");
      localStorage.setItem("ktv_bili_cookies", document.cookie || "");
      var m = document.cookie.match(/(?:^|;\s*)DedeUserID=([^;]+)/);
      if (m) localStorage.setItem("ktv_bili_uid", m[1]);
      console.log("KTVDBG:INJECT persistLoginState ok uid=" + (m ? m[1] : "?"));
    } catch(e){}
    try {
      if (window.AndroidKtv && typeof window.AndroidKtv.setBiliLoginState === "function")
        window.AndroidKtv.setBiliLoginState(true);
    } catch(e){}
  }

  // 进入任意 B站页时尝试恢复可读 cookie（防止全局 CookieManager 丢失非 HttpOnly 部分导致误判未登录）
  function restoreCookies(){
    try {
      if (localStorage.getItem("ktv_bili_logged") !== "1") return;
      if (document.cookie.indexOf("DedeUserID=") >= 0) return; // 已具备登录态
      var saved = localStorage.getItem("ktv_bili_cookies");
      if (!saved) return;
      saved.split(";").forEach(function(pair){
        try { if (pair.trim()) document.cookie = pair.trim() + ";domain=.bilibili.com;path=/;max-age=2592000"; } catch(e){}
      });
      console.log("KTVDBG:INJECT restoreCookies applied");
    } catch(e){}
  }

  // 续播线索（pending）：搜索页未登录时写入，登录成功后由“原生回调”或“本脚本”二者之一消费并重新打开搜索页播放。
  // 用 consume-once 语义避免双重打开。
  function setPending(url, song){
    try { localStorage.setItem("ktv_pending_play", JSON.stringify({ url: url, at: Date.now(), song: song || "" })); } catch(e){}
    try { window.ktvPendingPlay = { url: url, at: Date.now(), song: song || "" }; } catch(e){}
  }
  function consumePending(){
    var v = null;
    try { var s = localStorage.getItem("ktv_pending_play"); if (s) v = JSON.parse(s); } catch(e){}
    if (v){ try { localStorage.removeItem("ktv_pending_play"); } catch(e){} }
    try { if (window.ktvPendingPlay){ v = v || window.ktvPendingPlay; window.ktvPendingPlay = null; } } catch(e){}
    return v;
  }
  function clearPending(){
    try { localStorage.removeItem("ktv_pending_play"); } catch(e){}
    try { window.ktvPendingPlay = null; } catch(e){}
  }

  // 原生登录层扫码成功后，全局 CookieManager 会写入登录态；此处轮询当前页 cookie，
  // 一旦检测到 DedeUserID 即视为登录成功：消费 pending 并重新打开本曲搜索页播放（全屏）。
  // 若 pending 已被原生回调消费，则什么都不做（避免双重打开）。
  function waitForLoginThenResume(){
    var t0 = Date.now();
    (function loop(){
      var ok = reportLoginState("resume-poll");
      if (ok){
        var p = consumePending();
        if (p && p.url){
          console.log("KTVDBG:INJECT resumed login detected, reopen search " + p.url);
          persistLoginState();
          try { location.href = p.url; } catch(e){}
        } else {
          console.log("KTVDBG:INJECT resumed login detected, pending already consumed by native callback");
        }
        return;
      }
      if (Date.now() - t0 < 180000){
        setTimeout(loop, 2000);
      }
    })();
  }

  // 登录引导覆盖层（不遮挡二维码，pointer-events:none）
  function showLoginGuide(kind){
    try {
      var old = document.getElementById("ktvLoginGuide");
      if (old && old.parentNode) old.parentNode.removeChild(old);
      var d = document.createElement("div");
      d.id = "ktvLoginGuide";
      d.style.cssText = "position:fixed;left:0;right:0;top:0;z-index:2147483646;text-align:center;" +
        "padding:14px 18px;background:rgba(0,0,0,.72);color:#ffd21d;font-size:20px;line-height:1.5;" +
        "pointer-events:none;font-family:sans-serif;letter-spacing:1px;";
      d.textContent = (kind === "scan")
        ? "请使用手机 B站 App 扫描屏幕二维码登录，登录成功后自动播放"
        : "正在打开 B站 登录页…";
      document.documentElement.appendChild(d);
    } catch(e){}
  }

  // 启发式清除登录浮层：大面积 fixed/absolute 覆盖层且含“登录”字样（不触碰含 <video> 的播放器本体）
  function hideLoginWalls(){
    var killed = 0;
    var nodes = document.querySelectorAll('div,section,aside');
    for (var i = 0; i < nodes.length; i++){
      var el = nodes[i];
      if (el.getAttribute && el.getAttribute('data-ktv-killed')) continue;
      var cs;
      try { cs = getComputedStyle(el); } catch(e){ continue; }
      if (cs.position !== 'fixed' && cs.position !== 'absolute') continue;
      var r;
      try { r = el.getBoundingClientRect(); } catch(e){ continue; }
      if (r.width < window.innerWidth * 0.3 || r.height < window.innerHeight * 0.3) continue;
      var txt = "";
      try { txt = el.innerText || ""; } catch(e){}
      if (txt.indexOf('登录') < 0) continue;
      try { if (el.querySelector('video')) continue; } catch(e){} // 绝不动播放器本体
      el.setAttribute('data-ktv-killed', '1');
      el.style.display = 'none';
      killed++;
    }
    if (killed > 0) console.log("KTVDBG:INJECT hideLoginWalls killed=" + killed + " host=" + location.host);
    return killed;
  }

  // 关闭 B 站登录弹窗（多种选择器，覆盖新版 login-panel-popover / v-popover）
  function closeLoginModal(){
    var closers = [
      '.login-panel .close-btn',
      '.login-panel .close',
      '.login-wrapper .close',
      '.login-box .close',
      '.login-popup .close',
      '[class*="login"] [class*="close"]',
      '.login-panel-popover [class*="close"]',
      '.login-panel-popover .close-btn',
      '.login-panel-popover .close',
      '.v-popover-content [class*="close"]',
      '.bili-mini-close',
      '.login-tip .close',
      '.modal-close'
    ];
    for (var i = 0; i < closers.length; i++){
      var c = $(closers[i]);
      if (c && visible(c)){
        try { c.click(); } catch(e){}
        return true;
      }
    }
    // 兜底：直接移除整块登录浮层（登录态由 App 内已保持的 Cookie 提供，移除弹层不影响播放）
    try {
      var panel = $('.login-panel-popover');
      if (panel){ panel.style.display = 'none'; return true; }
    } catch(e){}
    try {
      var vp = $('.v-popover-content');
      if (vp && vp.offsetParent !== null){ vp.style.display = 'none'; return true; }
    } catch(e){}
    // 备选：按 ESC 键关闭
    try {
      var ke = new KeyboardEvent('keydown', { key: 'Escape', code: 'Escape', keyCode: 27, bubbles: true });
      document.dispatchEvent(ke);
    } catch(e){}
    return false;
  }

  // B站搜索结果视频卡片选择器（多层级备选）
  function findResultLinks(){
    var selectors = [
      '.bili-video-card a[href*="/video/"]',
      '.bili-video-card__wrap a[href*="/video/"]',
      '.video-list-item a[href*="/video/"]',
      '.search-result-item a[href*="/video/"]',
      'li[data-vid] a[href*="/video/"]',
      '.card-list a[href*="/video/"]',
      '.search-list-item a[href*="/video/"]',
      'a[href*="/video/BV"]'
    ];
    var links = [];
    selectors.forEach(function(sel){
      $$(sel).forEach(function(a){ if (visible(a)) links.push(a); });
    });
    // 去重
    var uniq = [];
    var seen = {};
    links.forEach(function(a){
      var key = a.getAttribute('href') || ('_' + Math.random());
      if (!seen[key]){ seen[key] = true; uniq.push(a); }
    });
    return uniq.length > 0 ? uniq : null;
  }

  // TV 遥控焦点导航层：方向键38/40/37/39移动黄色焦点框，OK键13/32/66/160选择
  function setupTvNav(links){
    if (!links || links.length === 0) return null;
    var idx = Math.max(0, Math.min(TARGET - 1, links.length - 1));
    var box = document.createElement('div');
    box.style.cssText =
      'position:fixed;z-index:2147483647;pointer-events:none;box-sizing:border-box;display:none;' +
      'border:4px solid #ffd21d;border-radius:8px;' +
      'box-shadow:0 0 0 2px rgba(0,0,0,.6), 0 0 20px 5px rgba(255,210,29,.6);' +
      'transition:left .08s ease,top .08s ease,width .08s ease,height .08s ease;';
    document.documentElement.appendChild(box);

    function rect(el){
      try { return el.getBoundingClientRect(); } catch(e){ return {left:0,top:0,width:0,height:0}; }
    }

    function place(){
      var a = links[idx];
      if (!a) return;
      var r = rect(a);
      if (!r || (r.width === 0 && r.height === 0)) return;
      box.style.display = 'block';
      box.style.left = (r.left + (window.scrollX||0) - 4) + 'px';
      box.style.top  = (r.top  + (window.scrollY||0) - 4) + 'px';
      box.style.width  = (r.width  + 8) + 'px';
      box.style.height = (r.height + 8) + 'px';
      try { if (a.scrollIntoView) a.scrollIntoView({block:'nearest'}); } catch(e){}
    }

    // 按方向寻找最近候选（允许轻微偏差的网格导航）
    function move(dx, dy){
      var cur = links[idx];
      if (!cur) return;
      var c = rect(cur);
      var cxc = c.left + c.width/2, cyc = c.top + c.height/2;
      var best = -1, bestScore = 1e18;
      for (var i = 0; i < links.length; i++){
        if (i === idx) continue;
        var r = rect(links[i]);
        if (r.width === 0 && r.height === 0) continue;
        var cx = r.left + r.width/2, cy = r.top + r.height/2;
        var ddx = cx - cxc, ddy = cy - cyc;
        // 必须朝向目标方向
        if (dx > 0 && ddx <= 1) continue;
        if (dx < 0 && ddx >= -1) continue;
        if (dy > 0 && ddy <= 1) continue;
        if (dy < 0 && ddy >= -1) continue;
        var d = Math.abs(ddx) + Math.abs(ddy);
        var penalty = (Math.abs(ddy) > Math.abs(ddx) ? 1.5 : 1) * (Math.abs(ddx) + Math.abs(ddy));
        if (d < bestScore){ bestScore = d; best = i; }
      }
      if (best >= 0){ idx = best; place(); }
    }

    function ok(){
      var a = links[idx];
      if (a){
        setTitle("KTV_NAV_OK_" + (idx + 1));
        smartClick(a);
      }
    }

    window.addEventListener('keydown', function(e){
      var k = e.keyCode || e.which || 0;
      if (k === 38){ move(0, -1); e.preventDefault(); e.stopPropagation(); }
      else if (k === 40){ move(0, 1); e.preventDefault(); e.stopPropagation(); }
      else if (k === 37){ move(-1, 0); e.preventDefault(); e.stopPropagation(); }
      else if (k === 39){ move(1, 0); e.preventDefault(); e.stopPropagation(); }
      else if (k === 13 || k === 32 || k === 66 || k === 96 || k === 160){ ok(); e.preventDefault(); e.stopPropagation(); }
    }, true);

    place();
    return {
      index: function(){ return idx; },
      setLinks: function(newLinks){
        if (newLinks && newLinks.length > 0){
          if (idx >= newLinks.length) idx = newLinks.length - 1;
          links = newLinks;
          place();
        }
      }
    };
  }

  // 检测并尝试关闭登录弹窗（轮询，时长可配；除点关闭按钮外叠加启发式清除；
  // 若弹窗曾暂停视频，清除后自动恢复播放）
  function pollCloseLogin(duration){
    var t0 = Date.now();
    (function loop(){
      var acted = closeLoginModal();
      try { if (hideLoginWalls() > 0) acted = true; } catch(e){}
      if (acted){
        try {
          var v = document.querySelector('video');
          if (v && v.paused) v.play();
        } catch(e){}
      }
      if (Date.now() - t0 < duration) setTimeout(loop, 1200);
    })();
  }

  // DOM 变化监听：登录弹窗一出现立刻清除（节流 800ms），全程防御而非只靠轮询窗口
  var _lastObsAct = 0;
  function observeLoginWalls(duration){
    if (!window.MutationObserver) return;
    var t0 = Date.now();
    var mo = null;
    try {
      mo = new MutationObserver(function(){
        var now = Date.now();
        if (now - _lastObsAct < 800) return;
        _lastObsAct = now;
        var acted = false;
        try { acted = closeLoginModal(); } catch(e){}
        try { if (hideLoginWalls() > 0) acted = true; } catch(e){}
        if (acted){
          try {
            var v = document.querySelector('video');
            if (v && v.paused) v.play();
          } catch(e){}
        }
      });
      mo.observe(document.documentElement, { childList: true, subtree: true });
    } catch(e){ return; }
    (function stop(){
      if (Date.now() - t0 > duration){ try { mo.disconnect(); } catch(e){} return; }
      setTimeout(stop, 1000);
    })();
  }

  // 搜索页主流程：轮询结果 -> 建立遥控导航 -> 自动点击第 TARGET 个
  function songFromSearchUrl(u){
    try {
      var m = u.match(/[?&]keyword=([^&]+)/);
      if (m){ var q = decodeURIComponent(m[1]); return q.replace(/\s*(伴奏|原唱)$/, ""); }
    } catch(e){}
    return "";
  }

  function searchFlow(){
    setTitle("KTV_SEARCH");
    restoreCookies();
    reportLoginState("search");   // 仅记录日志，不阻断：登录流程已移除，未登录也直接播放
    pollCloseLogin(20000);      // 持续尝试关闭登录弹窗（匿名播放的关键防御）
    observeLoginWalls(60000);   // 弹窗一出现立即清除
    var t0 = Date.now();
    var nav = null;
    var clicked = false;

    (function loop(){
      var links = findResultLinks();
      if (links && links.length > 0){
        // 建立（或刷新）TV 遥控导航层，让遥控器随时可手动选择
        if (nav) nav.setLinks(links);
        else nav = setupTvNav(links);

        if (!clicked){
          var idx = Math.min(TARGET - 1, links.length - 1);
          var target = links[idx];
          // 优先提取 BV 号直接跳裸播放器，绕过 /video/ 详情页（避免 SPA 不触发 onPageFinished）
          var bvMatch = target.href && target.href.match(/\/video\/(BV\w+)/);
          if (bvMatch) {
            clearKtvRetCookie();   // 已成功进入播放，清除回跳线索，避免 homepage 兜底反复跳
            try { location.href = 'https://player.bilibili.com/player.html?bvid=' + bvMatch[1] + '&autoplay=1&high_quality=1'; } catch(e){}
            clicked = true;
            setTitle("KTV_PLAY_" + TARGET);
            return;
          }
          try {
            clearKtvRetCookie();
            smartClick(target);
            clicked = true;
            setTitle("KTV_PLAY_" + TARGET);
            return;
          } catch(e){}
        }
      }

      if (Date.now() - t0 > 30000){
        // 超时：保留遥控导航层供手动选择（配合 polyfill 注入后结果一般会出现）
        if (!nav) nav = setupTvNav(links || []);
        setTitle("KTV_NO_RESULT");
        return;
      }
      setTimeout(loop, 900);
    })();
  }

  // 视频详情页：提取BV号，跳转到裸播放器页（player.bilibili.com 无导航栏/侧栏，video在顶层文档可直接全屏）
  function videoPlayFlow(){
    setTitle("KTV_VIDEO_PLAYING");
    reportLoginState("video");
    pollCloseLogin(12000);
    var m = location.href.match(/\/video\/(BV\w+)/);
    if (m) {
      // 等1.2秒让页面加载稳定后跳转裸播放器
      setTimeout(function(){
        location.href = 'https://player.bilibili.com/player.html?bvid=' + m[1] + '&autoplay=1&high_quality=1';
      }, 1200);
      return;
    }
  }

  // 裸播放器页（player.bilibili.com）：自动播放 + 播放结束自动返回
  function playerPlayFlow(){
    setTitle("KTV_PLAYER_PAGE");
    var loggedIn = reportLoginState("player");
    // 播放全程防御登录弹窗：轮询 90 秒 + DOM 监听 15 分钟（播放中途弹出也能立即清除）
    pollCloseLogin(90000);
    observeLoginWalls(900000);

    waitFor(function(){ return $('video'); }, 500, 15000).then(function(video){
      // 确保自动播放
      try { if (video.paused) video.play(); } catch(e){}

      // 尝试进入原生全屏（裸播放器本身已近全屏，此处为老WebView下的兜底；失败静默忽略）
      setTimeout(function(){
        try {
          if (document.fullscreenElement !== video && video.requestFullscreen) video.requestFullscreen();
          else if (!document.webkitFullscreenElement && video.webkitEnterFullscreen) video.webkitEnterFullscreen();
          else if (!document.webkitFullscreenElement && document.documentElement.webkitRequestFullscreen) document.documentElement.webkitRequestFullscreen();
        } catch(e){}
      }, 600);

      // ========== 播放结束自动返回点歌台 ==========
      var hasFinished = false;
      var hasStarted = false;
      function onPlaybackFinished(){
        if (hasFinished) return;
        hasFinished = true;
        setTitle("KTV_PLAYBACK_FINISHED");
        try {
          if (window.AndroidKtv && window.AndroidKtv.closePage) {
            window.AndroidKtv.closePage();
          }
        } catch(e) {}
      }
      // 监听 playing 事件：确认视频真正开始播放后才允许检测结束
      try { video.addEventListener('playing', function(){ hasStarted = true; }, {once:true}); } catch(e){}
      // 监听 ended 事件：仅在确认视频曾播放过后才返回，防止初始加载误触发
      try { video.addEventListener('ended', function(){ if (hasStarted) onPlaybackFinished(); }, false); } catch(e){}
      // ========== 播放结束自动返回点歌台（结束） ==========

      // 裸播放器页本身已是无导航栏的纯净播放器，无需额外全屏操作
      // 保持原生播放体验，避免 DOM 操作破坏 B 站播放器事件系统
    }).catch(function(){ setTitle("KTV_PLAYER_NOVIDEO"); });
  }

  // ============ 主流程 ============
  var here = location.href;
  restoreCookies();   // 兜底恢复已记住的登录态（可读 cookie 部分）

  // B站登录页：登录流程已移除。若被 B站重定向到登录页，直接回到本曲搜索页继续匿名播放。
  if (here.indexOf("passport.bilibili.com") >= 0){
    setTitle("KTV_LOGIN_PAGE");
    var back = getKtvRet() || getKtvRetCookie() || SEARCH_URL;
    console.log("KTVDBG:INJECT on passport (login removed), back to search: " + (back || "(none)"));
    if (back){
      setTimeout(function(){ location.href = back; }, 400);
    }
    return;
  }

  // 搜索页
  if (here.indexOf("search.bilibili.com") >= 0 || here.indexOf("/video?keyword=") >= 0 || here.indexOf("search?keyword=") >= 0){
    searchFlow();
    return;
  }

  // 视频详情页：跳裸播放器
  if (here.indexOf("/video/") >= 0){
    videoPlayFlow();
    return;
  }

  // 裸播放器页：自动播放+全屏
  if (here.indexOf("player.bilibili.com") >= 0){
    playerPlayFlow();
    return;
  }

  // 首页/其它页：回到本曲搜索页继续播放
  var gotoUrl = SEARCH_URL;
  if (gotoUrl){
    setTitle("KTV_GOTO_SEARCH");
    setTimeout(function(){ location.href = gotoUrl; }, 400);
    return;
  }

  setTitle("KTV_READY");
}