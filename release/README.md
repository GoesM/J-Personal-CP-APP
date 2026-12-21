# J人情侣APP v1.3.0 · 原图相册

**正在使用 v0.0.1 时，请手动下载本页安装包升级一次。** 该版只识别 `0.0.x` 更新。此次恢复 `1.x.y` 版本号，原有设备码、本机身份、相册和日记继续使用。

## 把原图存到自己的服务器

- 在「回忆册 → 上传照片」选择 JPG、PNG 或 WebP。每次最多 12 张，每张最多 50 MiB。上传的是所选文件本身，包含文件已有的拍摄时间、设备和定位信息。只有需要快速浏览时才使用服务器单独生成的预览图和缩略图。
- 点开照片可以查看原文件名和大小，点「下载原图」取回原文件。上传和下载都会核对 SHA-256。Windows 保存在下载文件夹，Android 10 及以上保存到相册，Android 8～9 可选择另存位置。
- 旧版上传时已经压缩的照片仍可查看并下载已有 JPEG，无法恢复丢失的细节。需要保存原件时请用新版重新上传。受预览解码内存限制，JPEG、PNG、WebP 分别支持最高 8000 万、4000 万、1300 万像素，超出限制会明确拒绝上传。
- 首页和加载页的合照统一从已有相册选择。可按子相册筛选，上传新照片不会自动改变合照。
- MBTI 图标改用男左女右的全身构图，避开 Windows 快捷方式左下角标和 Android 圆形遮罩。未配对时沿用默认爱心。

## 安装与升级

1. 自托管管理员先按[部署手册](https://github.com/GoesM/J-Personal-CP-APP/blob/main/server/README.md)备份数据库并更新后端，运行 `manage.py migrate --dry-run` 检查，再执行 `manage.py migrate` 启用原图存储。请为原图和备份预留空间。
2. **Android** 下载 `J-Personal-CP-1.3.0-android.apk`，使用相同签名覆盖安装，无需卸载旧版。内部版本号为 `3003000`。
3. **Windows** 从托盘完全退出旧版，将 `J-Personal-CP-1.3.0-win-x64.zip` 解压到新目录，打开 `J人情侣APP.exe`。EXE 未做 Authenticode 签名，可能提示未知发布者。
4. 可用 PowerShell 的 `Get-FileHash -Algorithm SHA256` 与附件 `SHA256SUMS.txt` 核对安装包。

[使用说明](https://github.com/GoesM/J-Personal-CP-APP#readme) · [更新历史](https://github.com/GoesM/J-Personal-CP-APP/blob/main/docs/CHANGELOG.md)
