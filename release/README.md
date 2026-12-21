# 发行说明

## J人情侣APP v1.2.0 · 情侣图标

打开「设置 → 情侣图标」，分别点选两人的 MBTI。男生在左，女生在右。中央会即时预览，点「保存并应用」即可更换图标。支持同型配对和全部 256 种有序组合。任一方未选时显示默认爱心，选择「恢复默认」并保存可同时清空两项。

- 选择随私人空间同步。另一台设备打开或刷新应用时会自动应用。退出登录只恢复本机默认图标。
- Android 更换启动图标。个别手机桌面刷新有延迟，若原快捷方式消失，请从应用列表重新拖出。
- Windows 更新窗口、托盘和指向当前程序的桌面快捷方式。EXE 文件图标仍为默认爱心。
- 自托管用户请先更新服务端，原有数据和设备码继续使用。未升级的 v1.1.0 客户端仍可读写原有记录。

[图标预览](https://github.com/GoesM/J-Personal-CP-APP/blob/v1.2.0/docs/preview/mbti.png) · 人物来自 16Personalities / NERIS Analytics Limited，配对布局由 [J-Persona-Design](https://github.com/GoesM/J-Persona-Design/blob/db2a470be8a9c72a4ffda3707bcff0b0c74ed99b/COUPLE.md) 适配。

### 从 v1.0.0 迁移

1. 若使用旧版 GitHub 私有仓库，请先用旧版同步一次，确认一台设备上的记录完整。新版不再访问旧数据仓库。
2. 在这台设备上保留应用数据升级。Android 请覆盖安装。登录后先打开「私人空间 → 导入旧版记录」，核对地址并确认导入。
3. 只有云空间为空时才能导入。核对迁移结果后再连接其他设备，按需撤销旧版专用令牌。旧仓库及历史不会自动删除。

### 安装包

| 文件 | 使用方式 |
| --- | --- |
| `J-Personal-CP-1.2.0-android.apk` | Android 8 及以上，建议使用新版系统 WebView。安装时按系统提示确认。 |
| `J-Personal-CP-1.2.0-win-x64.zip` | Windows 10/11 x64。解压整个目录，运行 `J人情侣APP.exe`。EXE 未做 Authenticode 签名，Windows 可能显示未知发布者。 |
| `SHA256SUMS.txt` | 包含上述两个安装包的 SHA-256，可用 PowerShell 的 `Get-FileHash` 核对。 |

在「设置 → 检查更新」查看新版本。下载后校验发行附件的 SHA-256。Android 还会检查包名、版本和签名，再打开系统安装器。Windows 会打开下载目录，退出旧版本后解压新版到新目录即可，保留原 Windows 账户下的应用数据。

**隐私提醒**　同一空间的授权设备可以查看和编辑包括经期、日记在内的全部记录。服务器数据库以明文保存业务内容，保留最近 30 个版本。请妥善保管设备码和备份。Windows 完全退出后不会提醒，Android 可能受省电策略影响。经期预计日期仅供参考。

[使用说明](https://github.com/GoesM/J-Personal-CP-APP#readme) · [部署手册](https://github.com/GoesM/J-Personal-CP-APP/blob/main/server/README.md) · [更新历史](https://github.com/GoesM/J-Personal-CP-APP/blob/main/docs/CHANGELOG.md)
