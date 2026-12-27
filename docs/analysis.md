# 二梅K歌台 v68 代码分析

来源：从小米盒子（192.168.1.41）里把 `com.ktv.app` 的安装包直接 pull 出来拆的，就是**原版代码**，没有经过任何修改。

## 一句话结论

**这不是开源项目，是私人打包的 WebView 套壳 App。** 真正的程序只有 35KB（一个壳），全部"代码"在下面两个文件里：

| 文件 | 体积 | 作用 |
|---|---|---|
| `ktv.html` | 524 KB | 整个点歌界面（样式 + 歌手/歌单数据 + 交互逻辑，单文件全内联） |
| `ktv-inject.js` | 22 KB | 注入到 B 站网页里，自动点开搜索结果、接管遥控器方向键 |

APK 里另外 34.5 MB 是 9 张广告图（`assets/advert/ad_1.png` ~ `ad_9.png`），下载来源就是靠这些开屏广告变现。

## 点歌链路（核心只有几行）

`ktv.html` 第 15084 行附近：

```js
function douyinUrl(keyword, mode){
  mode = mode || 'karaoke';
  var suffix = mode === 'karaoke' ? " 伴奏" : " 原唱";
  var q = keyword + suffix;
  return "https://search.bilibili.com/video?keyword=" + encodeURIComponent(q);
}
function openDouyin(songName, mode){
  var url = douyinUrl(songName, mode);
  inAppOpen(url);          // 交给原生壳： window.AndroidKtv.openDouyin(url)
}
```

所以流程是：

1. 你在界面点《稻香》→ 选「伴奏 / 原唱」
2. 拼出 `https://search.bilibili.com/video?keyword=稻香 伴奏`
3. 原生壳用 WebView 打开这个地址
4. `ktv-inject.js` 注入进去，等搜索结果加载完，**自动点第 N 个卡片**（`TARGET` 参数，默认第 1 个）
5. 进入 B 站视频页播放

函数名还叫 `douyin`（抖音）是历史遗留，实际曲源**全是 B 站**，一点抖音接口都没有。

## 另外两个发现

- **歌手/歌单是写死在 ktv.html 里的**（`allSingers`、`songIndex` 两个数组），不是从服务器拉，所以断网也能翻列表，但点唱必须联网去 B 站。
- **支持 B 站扫码登录**（`window.AndroidKtv.openBiliLogin()` → `passport.bilibili.com`）。登录后才给 720P；不登录只能看低清，还会被 B 站自己的广告打断。登录态存在本地，重启回填。

## 本次改动：加了「手动输入歌名」（已实现并测通）

原版只能靠拼音首字母在内置歌手库里翻（库里就 1300 多个歌手），想唱库外的歌没入口。现在加了：

- **入口**：右侧键盘底部多了一个金色按钮「⌨ 手动输入歌名」
- **面板**：一个大输入框 + 「搜 伴 奏 / 搜 原 唱」两个大按钮 + 最近唱过的记录（点一下直接重唱，最多存 8 条）
- **输入任意内容**：`稻香`、`周杰伦 稻香`、`告白气球` 都行，不用管内置库里有没有，拼好关键词直接去 B 站搜
- **遥控器可用**：焦点系统已支持，方向键能走到输入框，按 OK 唤起盒子输入法；返回键先清字、再关面板
- **回车即搜**：接键盘/手机的话直接回车

改动只在 `ktv.html` 里，四块：一段 `<style>` + `#manualModal` 弹窗、键盘区多一个按钮、一段 `manual*` 函数、`tvCollect/tvOk/tvBack` 三个焦点函数加分支。语法已 `node --check` 通过，实测点《稻香》能正确跳到 `search.bilibili.com/video?keyword=稻香%20伴奏`。

## 想改的话，改这几个点

1. **换曲源**：把 `douyinUrl()` 的返回改成本地地址（比如飞牛那台的点歌页），注入脚本就不要了。
2. **换搜索关键词**：`suffix` 那行改成 `" KTV伴奏"` 命中率会比 `" 伴奏"` 高。
3. **跳广告**：删 `assets/advert/` 整个目录，`ktv.html` 里搜 `advert` 把引用去掉，重新签名打包即可。
4. **自动点第几个结果**：原生壳调用注入脚本时传的第一个参数 `targetN`，改它就能固定挑第几个搜索结果。

## 和"卡"这件事的关系

二梅走的是 B 站 CDN（外网），不经过你家 NAS；麦动走的是飞牛 OpenList。今天实测飞牛那台出数据只有约 2.4 MB/s、一首 40MB 的歌打开要 17 秒才吐第一个字节，麦动播放器 8 秒读不到数据就报 `SocketTimeoutException` 退出——所以麦动卡，二梅反而不卡。想继续用麦动，得先解决飞牛的读写速度（网线/硬盘），或者把歌压小。
