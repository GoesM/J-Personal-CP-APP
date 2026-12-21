# 发行说明

## J人情侣APP v1.0.0

首次发布 Android 和 Windows 版。首页可以设置相恋起始日，月历显示纪念日、经期、约会与回忆。清单按共同兴趣排序，也可以随机挑选下一场约会。

| 文件 | 使用方式 |
| --- | --- |
| `J-Personal-CP-1.0.0-android.apk` | Android 8 及以上，建议使用新版系统 WebView。安装时按系统提示确认。 |
| `J-Personal-CP-1.0.0-win-x64.zip` | Windows 10/11 x64。解压整个目录，运行 `J人情侣APP.exe`。EXE 未做 Authenticode 签名，Windows 可能显示未知发布者。 |
| `SHA256SUMS.txt` | 包含上述两个安装包的 SHA-256，可用 PowerShell 的 `Get-FileHash` 核对。 |

在「设置 → 检查更新」查看新版本。下载后校验发行附件的 SHA-256。Android 还会检查包名、版本和签名，再打开系统安装器。Windows 会打开下载目录，退出旧版本后解压新版到新目录即可，保留原 Windows 账户下的应用数据。

**隐私提醒**　默认只在本机保存。手动共享需要另建 GitHub 私有仓库，确认后经期和日记会一起进入 Git 历史。首版同步文件上限 1 MB。通知在每台设备独立开启。Windows 完全退出后不会提醒，Android 可能受省电策略影响。经期预计日期仅供参考。

[使用与同步说明](https://github.com/GoesM/J-Personal-CP-APP#readme)
