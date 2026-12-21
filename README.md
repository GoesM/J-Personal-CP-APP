# J人情侣APP

碎冰蓝的双人日历、约会清单和回忆册。v1.1.0 起，Android 和 Windows 连接同一个自托管私人空间，记录保存在你们自己的服务器上。

[下载正式版](https://github.com/GoesM/J-Personal-CP-APP/releases/latest) · [部署后端](server/README.md) · [更新记录](docs/CHANGELOG.md) · [发行与校验](release/README.md)

![首页示例，昵称与日期为虚构数据](docs/preview/home.png)

[手机首页](docs/preview/mobile.png) · [日历](docs/preview/calendar.png) · [约会清单](docs/preview/activities.png) · [首次启动](docs/preview/welcome.png) · [登录](docs/preview/login.png) · [手机端冲突处理](docs/preview/android.png)

## 选择情侣图标

打开「设置 → 我们俩 → 情侣图标」。先选男生的 MBTI，再选女生的 MBTI，中央会预览两人的近景。点上方的左侧或右侧可以重选。两人可以同型，支持全部 256 种有序组合。

点「保存并应用」后，两人的选择会保存在私人空间。其他已登录的新版客户端在下一次刷新时自动应用。任一方未选时显示原来的碎冰蓝爱心，已填的一项仍保留。「恢复默认」会清空两项，需要保存才生效。直接关闭只取消本次编辑。

![在电脑上预览男生 INTJ、女生 ENFP 的图标](docs/preview/mbti.png)

[手机端预览](docs/preview/mbti-mobile.png) · [在设置中找到图标入口](docs/preview/mbti-settings.png)

- Windows 会更新窗口、托盘与指向当前程序的桌面快捷方式。EXE 文件本身保留原图标。固定到任务栏的旧入口可能仍显示系统缓存的图标。
- Android 会更换应用列表中的启动图标。部分桌面需要稍等片刻，或从应用列表重新拖出快捷方式。
- 两人的 MBTI 在私人空间内可见，设备上的图标也会体现配对。退出登录可恢复本机默认图标，云端选择不会删除。
- 自托管用户请先升级后端。v1.1.0 客户端仍可读写其他记录，无法设置图标。

## 第一次连接

**使用前需要部署后端，或向你们的服务器管理员获取 HTTPS 地址和本机专用的设备码。** 下载安装包不会自动开通云空间。一个服务实例对应一个共享空间，未授权设备无法读写记录。

1. 管理员按 [部署手册](server/README.md) 安装服务，为每台手机和电脑分别签发设备码。
2. 打开「连接私人空间」，填写完整服务地址，例如 `https://example.com/jcp`。粘贴完整设备码，点「连接并登录」。设备码由本机加密保存，以后自动登录。
3. 在另一台设备填写同一地址和它自己的设备码。登录后双方都可以查看、编辑和删除空间内的全部记录，包括经期和日记。

更换服务器或设备码前，在「私人空间」退出登录。退出会清除本机登录凭据并停止本机提醒，其他设备和云端记录不受影响。设备遗失或设备码泄露时，请让管理员立即撤销对应授权。

### 从 v1.0.0 升级

如果曾使用 GitHub 私有仓库共享记录，先用旧版在一台设备上完成最后一次同步并核对数据。保留这台设备的应用数据，Android 请直接覆盖安装。新版只读取本机已有的旧版记录。

在这台设备登录后，**先别新建资料或活动**。打开「私人空间 → 导入旧版记录」，核实目标地址并确认导入。只有云空间为空时才允许导入。若云端已有记录或导入期间发生变化，应用会停止导入，避免覆盖对方的内容。确认导入成功后，再让其他设备连接。

新版停止通过 GitHub 读写情侣记录。旧仓库和 Git 历史仍可能包含隐私数据，请自行管理其访问权限，确认迁移完成后可撤销旧版专用令牌。

## 开始使用

1. 在「我们」设置昵称和在一起的日子。当天是第 1 天，可以同时添加恋爱纪念日。
2. 在「日历 → 纪念日」选择常用节日，或创建公历、农历日期。七夕按农历七月初七计算，春节按农历正月初一计算，跳过闰月。平年 2 月 29 日和农历小月的三十按当月最后一天计算。列表中的次数从在一起当天算起。
3. 在「日历 → 经期」记下开始日，结束日可以补填。实色为已记录，虚线为预计。仅有一条记录时用设定的初始周期。有多次记录时，取最近六个间隔中 10～90 天的平均值，四舍五入到天，推算下一次开始日。预测仅供生活安排参考。
4. 在「约会清单」写下想做的事，两人共用一个 1～5 分的兴趣值。填入计划日期后会出现在日历。每次赴约点「记一次」，写下小日记和同行人。留空表示只有两个人。次数按记录自动统计，颜色随次数加深。点「随机选」可以抽一个主意。
5. 在「设置 → 每日提醒与周期设置」开启本机通知。每个纪念日可以单独开关，从上一个自然月的对应日逐日提醒至当天。经期默认提前 3 天，约会在当天提醒。多项合成一条，默认隐藏详情。应用每次启动、跨天或修改后更新未来 400 天的提醒。

Windows 需保留应用或托盘运行，退出后停止提醒。Android 需允许通知，系统节电设置可能影响送达时间。开启提醒前，首页铃铛也能查看当天安排。

## 记录如何更新

- **保存和刷新**　每次保存都需要服务器确认。应用在前台每 15 秒检查云端版本，数据有变化时才重新获取。编辑期间暂停自动刷新，也可以在「私人空间」选择「立即刷新」。
- **断网**　无法确认保存时请保留正在编辑的内容。恢复网络后重新连接，先核对云端记录，再决定是否重试，避免重复添加。
- **同时编辑**　不同字段的改动可以自动合并。遇到同一字段的冲突、删除与编辑相撞或重叠的经期记录时，逐项比较「本次编辑」与「云端内容」，选好后点「确认保存」。

![两台设备同时编辑时，逐项核对要保留的内容](docs/preview/conflict.png)

## 服务器和隐私

服务使用 HTTPS、独立设备授权和 SQLite。每次写入完整的共享记录，请求上限为 4 MiB。数据库以明文保存业务记录，保留最近 30 个版本。拥有数据库或备份访问权的人能够读取这些内容。请妥善保护服务器、证书私钥和备份，定期验证恢复流程。

后端源码位于 `server/`。GitHub Actions 将后端文件同步至 [deploy-server 分支](https://github.com/GoesM/J-Personal-CP-APP/tree/deploy-server)。服务器管理员需审核变更、备份并手动执行安装脚本。生产配置和私人记录不进入源码仓库。

## 本地开发

在 Windows x64、Node.js 24 环境中运行。Android 的环境配置、密钥备份和覆盖安装见 [Android 构建说明](android/README.md)。

构建依赖 [J-Persona-Design v0.5.0](https://github.com/GoesM/J-Persona-Design/tree/db2a470be8a9c72a4ffda3707bcff0b0c74ed99b)。已有同级 `J人形象设计` 目录时直接使用，也可将 `J_COUPLE_DESIGN` 指向设计仓库根目录。首次准备素材时可运行以下命令。

```powershell
git clone --filter=blob:none --sparse https://github.com/GoesM/J-Persona-Design.git "../J人形象设计"
git -C "../J人形象设计" sparse-checkout set src
git -C "../J人形象设计" checkout --detach db2a470be8a9c72a4ffda3707bcff0b0c74ed99b
```

构建时会离线生成 16 张头像和 256 组预览、Android 及 Windows 启动图标。人物来自 16Personalities / NERIS Analytics Limited，配对布局与调色由 J-Persona-Design 适配。请保留[素材来源说明](https://github.com/GoesM/J-Persona-Design/blob/db2a470be8a9c72a4ffda3707bcff0b0c74ed99b/LICENSE.md)。

```powershell
npm ci
npm start
npm test
npm run test:ui
npm run package:android
npm run package:win
npm run checksums
```

- `src/` 包含共用视图、日期规则、提醒、云端读写与冲突处理。`desktop/`、`android/` 各自实现凭据保护、联网、通知与更新。`assets/` 下的 SVG 由项目维护，构建时自动输出图标。
- `npm run test:ui` 使用隔离的临时目录和虚构记录，禁用网络及真实托盘提醒。`tests/` 还包含模拟两台设备交错写入的测试。
- 在 `server/` 目录用 Python 3.10 或更高版本执行 `python -B -m unittest -v test_api`，验证设备鉴权、版本冲突、数据校验与历史恢复。部署流程见 [后端手册](server/README.md)。
- `npm run package:win` 验证并生成发行包后，会在当前用户桌面创建或更新 `J人-情侣APP.lnk`。已有当前版本的解压目录时，可直接运行 `npm run shortcut:win` 恢复快捷方式。
- Windows 本机配置位于当前用户的 `%APPDATA%/j-personal-cp`，Android 使用应用私有目录。提醒偏好独立保存在每台设备上。卸载或清除数据前请先确认旧版记录已妥善迁移，并确保可以重新获取设备码。
- 第三方前端依赖的许可文本随安装包放在 `THIRD_PARTY_NOTICES.txt` 中。
