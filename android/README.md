# Android 端

应用标识为 `cn.goesm.jcp`，最低 Android 8.0（API 26），目标 API 35。请使用近期版本的 Android System WebView。前端脚本以 Chromium 100 为构建目标，旧设备应先更新 WebView。界面资源随 APK 打包，可以离线使用。

## 在 Windows 上打包

在仓库根目录安装 Node.js 项目依赖后执行 `npm run package:android`。构建脚本调用 Android SDK 和 JDK 自带的工具，不需要 Gradle。本次验证使用 JDK 25，SDK Build Tools 36.1.0 和 Platform android-36.1。可以在 PowerShell 中设置下列环境变量。

| 变量 | 用途 | 示例 |
| --- | --- | --- |
| `JAVA_HOME` | 包含 javac、jar 与 keytool 的 JDK | `E:\AndroidStudio\jbr` |
| `ANDROID_HOME` | Android SDK 根目录 | `E:\AndroidSdk` |
| `ANDROID_BUILD_TOOLS` | SDK 的 build-tools 子目录名 | `36.1.0` |
| `ANDROID_PLATFORM` | SDK 的 platforms 子目录名 | `android-36.1` |

脚本读取 `package.json` 的三段数字版本，按主版本 × 1,000,000 + 次版本 × 1,000 + 修订号计算 versionCode。每段最多三位。打包后会执行 apksigner 签名验证和 zipalign 对齐检查，通过后写入 `release/J-Personal-CP-<版本>-android.apk`。

首次构建会在 `env/signing/` 生成本项目独有的签名文件和密码。请加密备份此目录，保存在源码仓库和共享数据仓库之外。**迁移开发机时先恢复原签名，再打包正式版本。** 同一应用换签后，原设备不能直接覆盖安装。不要为更新而直接卸载，卸载会清空本地记录、令牌和未同步的改动。

## 运行行为

- 应用私有目录使用 AtomicFile 保存状态，关闭 Android 系统备份。令牌由 Android Keystore 的密钥加密。WebView 通过原生桥调用限定的 GitHub 接口。更新请求不携带数据仓库令牌。
- 启用提醒时，Android 13 及以上版本需要通知权限。系统按本地时区安排下一次通知。同日多项合并发送，锁屏时隐藏。设备重启、安装新版本、修改系统时间或切换时区后重新计算。系统省电策略可能推迟送达，手动强制停止应用后应重新打开以恢复提醒。
- 更新包从公开 Release 下载到应用缓存。应用先核对 SHA-256、包名、版本与签名，再向系统安装器提供只读访问。首次安装可能需要在系统提示中允许该来源安装应用。最终安装由用户确认。

## 回归检查

建议使用空白模拟器和虚构数据。检查首次启动、中文和表情录入、键盘遮挡、弹窗返回、冷启动后记录恢复、通知权限拒绝和重新开启。校验升级时使用同一签名的更高版本，并确认 SHA-256 不符、包名不符或版本错误的文件无法启动安装器。测试中不要复用个人令牌或真实数据仓库。
