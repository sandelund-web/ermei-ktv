# 二梅K歌台 · 手动输入版

一个跑在安卓电视盒子（Android TV / 机顶盒）上的 K 歌点歌台，遥控器操作，曲源直接走哔哩哔哩的公开视频，不需要自建曲库、不需要买曲库包。

本仓库是 v68 的修改版：在原有遥控器点歌的基础上，新增了**「⌨ 手动输入歌名」**面板——遥控器按 OK 唤起输入法直接打歌名，插 USB 键盘或手机端输入法也能打。

## 功能

| 功能 | 说明 |
|---|---|
| 遥控器点歌 | 方向键浏览歌手 / 歌单，OK 选中即跳转搜索并自动播放第一条结果 |
| ⌨ 手动输入歌名 | 新增。金色按钮唤起面板，输入「歌名」或「歌手 歌名」，选搜伴奏 / 搜原唱 |
| 唱过的会记住 | 手动输入面板底部保留最近 8 条，点一下直接重唱 |
| B 站扫码登录 | 登录后可用 720P，不登录只有低清晰度 |
| 断网可浏览 | 歌单 / 歌手是内联硬编码的，没网也能翻列表，只是点了没法播 |

## 安装

1. 到 [Releases](../../releases) 下载 `ermei-ktv-v68-manual.apk`
2. U 盘拷到盒子安装，或者用 adb：

```bash
adb connect 192.168.1.41:5555
adb install -r ermei-ktv-v68-manual.apk
```

> 这个 APK 是自签名（非官方签名），如果盒子上已经装了别的来源的同包名 App（`com.ktv.app`），需要先卸载再装，卸载会清掉 B 站登录态。

## 自己改、自己打包

`src/` 就是 APK 里 `assets/` 目录的原样拷贝，改完直接整体覆盖回去：

```
src/ktv.html        # 全部界面与逻辑，单文件内联（约 530 KB）
src/ktv-inject.js   # 注入到 B 站页面的脚本：自动点搜索结果、接管遥控器方向键
src/advert/ad_1~9.png  # 开屏广告图，9 张，2720×1520
```

改完重新打包（Windows + JDK，不需要 apktool）：

```powershell
# 1. 解包原 APK
Expand-Archive 二梅K歌台-v68-original.apk -DestinationPath ext
# 2. 用仓库里的 src 整体覆盖 assets
Copy-Item src\* ext\assets\ -Recurse -Force
# 3. 删掉原签名
Remove-Item ext\META-INF\*.RSA, ext\META-INF\*.SF, ext\META-INF\MANIFEST.MF
# 4. 重新打包
[IO.Compression.ZipFile]::CreateFromDirectory("ext", "ktv_unsigned.apk")
# 5. 签名（没有 keystore 先 keytool 生成一把）
jarsigner -keystore ktv.keystore -storepass 你的密码 `
  -digestalg SHA-256 -sigalg SHA256withRSA `
  -signedjar ktv_signed.apk ktv_unsigned.apk 你的别名
# 6. 装
adb install -r ktv_signed.apk
```

注意：从 Android 11 起，`targetSdk >= 30` 的包必须带 v2/v3 签名，jarsigner 只做 v1。这个包 `targetSdk=34`，所以在 Android 9 及更老的盒子上能装，Android 11+ 的盒子请用 apksigner 签 v2。

## 开屏广告图

`src/advert/ad_1.png ~ ad_9.png`，9 张，**2720×1520** PNG，合计约 34 MB，是 App 启动时那几张开屏图。

换图规则：

- **文件名保持 `ad_1.png ~ ad_9.png` 不变**，直接同名覆盖。原生层按这个命名加载，改名会导致开屏不显示。
- 尺寸保持 2720×1520（9:5 比例）。尺寸不同会被拉伸。
- 想只留几张也行，但别删中间的序号——按 1 到 9 顺序连续放，删了就留空档容易出问题。
- 图片是原包里带出来的，属于原作者素材；你自己换成自己的图就完全没问题。

## 目录里没放的东西

- **曲库**：没有曲库。点歌是对 B 站公开搜索页发起请求，播的是 B 站上已有的公开视频。

## 说明

- 界面、注入逻辑来自网络上流传的「二梅K歌台」原版，本仓库只是在其基础上加了手动输入面板并调整了面板布局。原作者信息在原包中没有明确署名，如有版权问题请开 issue 联系处理。
- 曲源是哔哩哔哩的公开视频，本项目不托管、不分发任何音频视频文件，也不提供任何付费曲库。
- 仅供个人学习和自用，请勿用于商业用途。
