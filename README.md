<img src="android/app/src/main/res/mipmap-xxxhdpi/ic_launcher.png" width="88" alt="蓝色玻璃行星与金色星环">

# 太阳系 · 拟真星历模拟

[打开在线模拟器](https://fbimayo1.github.io/solar-system/) · [本地打包 APK](#本地打包-apk) · [GitHub 手动构建](https://github.com/FBIMAYO1/solar-system/actions/workflows/build-apk.yml)

这是一款基于 Three.js 和 WebGL2 的中文 3D 太阳系模拟器。你可以从地球的晨昏线出发，转到夜面看城市灯光，再飞到土星旁观察星环和环影。选定一个 UTC 时刻，暂停、加速或倒放时间，就能比较太阳、八大行星和月球的相对位置。Android 版通过 Capacitor 打包，贴图和程序随包分发，安装后可离线运行。

## 如何观察

- **看轨道**　选择「全景」，在显示设置中打开轨道与标签。切换到真实比例后，可从底部导航直接聚焦天体。
- **看细节**　拖动旋转视角，滚动鼠标或双指缩放。打开「天体详情」查看物理参数。
- **比较距离**　观赏比例会调整画面中的大小和间距。面板上的距离和光行时间仍按轨道模型计算。

模拟器以 J2000 轨道根数为基础，用开普勒方程估算天体位置，适合直观观察轨道运动。模型未计入完整的多体摄动，精密星历请以专业数据为准。

## 运行网页版

使用 Node.js 22.12 或更高的 22.x 版本，在仓库根目录执行以下命令。

```sh
npm ci
npm run dev
```

打开终端给出的本地地址，使用支持 WebGL2 的浏览器。执行 `npm run build` 生成 `dist/`，执行 `npm run preview` 检查生产版本。

## 本地打包 APK

日常打包使用 Windows 和 PowerShell 7，无需推送代码。准备好 Node.js 22、JDK 21、Android SDK Platform 36、Build Tools 35.0.0 和 Gradle 9.1.0。将 `ANDROID_HOME` 指向 SDK 根目录，将 `JAVA_HOME` 指向 JDK，并确保可从 PATH 或本机 Gradle 缓存找到 Gradle。

```powershell
npm ci
pwsh -NoProfile -File ./scripts/build-apk.ps1
```

脚本会构建网页、同步 Capacitor、编译 Android 应用并校验安装包。成功后，终端会显示 SHA-256，安装包位于 **`android/app/build/outputs/apk/debug/app-debug.apk`**。

已安装 npm 依赖且 Gradle 缓存完整时，可使用 `-Offline`。也可以显式指定本机工具路径。

```powershell
pwsh -NoProfile -File ./scripts/build-apk.ps1 -Offline -Sdk 'D:\Android\Sdk' -Gradle 'D:\Gradle\gradle-9.1.0\bin\gradle.bat'
```

## GitHub 手动构建

1. 打开 [Actions → Android APK](https://github.com/FBIMAYO1/solar-system/actions/workflows/build-apk.yml)，点击 **Run workflow**，选择 `main` 并运行。
2. 构建完成后，进入该次运行的 **Artifacts**，下载 `solar-system-apk` 并解压。构建产物保留 14 天。
3. 压缩包包含以提交短哈希命名的 APK 和对应的 `.sha256` 文件。可用 PowerShell 的 `Get-FileHash -Algorithm SHA256` 核对 APK。

推送代码不会自动打包。工作流使用仓库中的 Gradle Wrapper。两种方式均会检查 APK 签名、文件对齐、包名，并逐个核对包内网页资源与本次 `dist/` 文件的 SHA-256。

> **安装与更新**　两种方式生成的都是调试包，包名为 `com.solarsystem.app`。不同机器或不同次云端构建的签名可能不同。若无法覆盖安装，请先备份应用数据，再卸载旧版。长期在同一台机器打包时，请妥善保留本地调试密钥。

## 数据与素材

轨道参数以 NASA / JPL 的 J2000 数据为基础。天体贴图来自 [Solar System Scope](https://www.solarsystemscope.com/)（[CC BY 4.0](https://creativecommons.org/licenses/by/4.0/)）、NASA 和 Three.js 示例，部分贴图已调整分辨率或亮度。界面图标使用 [Phosphor](https://phosphoricons.com/)（[许可证](public/phosphor-LICENSE.txt)）。
