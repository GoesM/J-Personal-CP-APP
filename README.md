# J人情侣APP 私人空间部署

适用于 Ubuntu 22.04。一个实例提供一个共享空间，每台设备用独立设备码登录。持有有效设备码的人可以读写空间内的共同资料，查看照片、经期、日记和操作日志。数据库以明文保存业务数据，只保存设备密钥的摘要。请限制主机、备份和管理终端的访问权限。

## 首次安装

以下命令在服务器上以管理员身份运行。先确认 HTTPS 端口可用，云安全组和主机防火墙允许需要的设备访问 TCP 443。Gunicorn 只监听本机 Unix 套接字，SQLite 无需开放端口。

**已有网站或反向代理时先检查配置。** 首次安装探测到 443 被占用时会退出。安装脚本仅在 `/etc/nginx/conf.d/jcp.conf` 不存在时创建该文件，已有配置原样保留。更新时若提示存在差异，请先备份，再手动合并限流与 `/jcp/` 路由，执行 `nginx -t && systemctl reload nginx` 并验证各站点。不要覆盖其他项目的站点或证书。

```bash
apt-get update
apt-get install -y git nginx gunicorn python3 python3-pil openssl curl iproute2 util-linux sqlite3
git clone --single-branch --branch deploy-server https://github.com/GoesM/J-Personal-CP-APP.git jcp-server
cd jcp-server
python3 -B -m unittest -v test_api
read -r -p '客户端访问的公网 IPv4 地址：' public_address
bash install.sh "$public_address"
runuser -u jcp -- python3 -B /opt/jcp/manage.py migrate
systemctl is-active jcp nginx
curl -fsS --cacert /etc/jcp/server.crt --connect-to "$public_address:443:localhost:443" "https://$public_address/jcp/health"
```

执行安装前请审阅下载的脚本。主分支中的同一套文件位于 `server/`。安装后，程序在 `/opt/jcp`，数据库在 `/var/lib/jcp/jcp.sqlite3`，证书和私钥在 `/etc/jcp`。服务由 systemd 管理并开机启动。上面的健康检查通过本机 Nginx，应返回 `{"ok":true}`。再用不同网络下的客户端验证外部可达性。

## 设备配对

在受信任、不会记录输出的终端中，分别为各台设备生成唯一设备码。每条签发命令只显示一次完整设备码，包含证书指纹和随机密钥。请通过私密渠道交付给对应使用者，禁止把输出写到仓库、工单或 CI 日志。

```bash
/opt/jcp/device.sh windows
/opt/jcp/device.sh android
runuser -u jcp -- python3 -B /opt/jcp/manage.py list
```

在应用的「私人空间」中填写 `https://<公网地址>/jcp` 和完整设备码，登录后本机加密保存凭据。旧版记录可在云空间为空时确认导入一次。云端为准，断网时无法确认写入成功，重新连接后请刷新并核对记录。

## 已有空间升级到相册和日记版

1. 按下文「版本和备份」先做完整备份，核实可恢复。安装 `python3-pil`，按「更新和排查」安装新服务端。安装脚本不会自动迁移，原设备码继续有效。
2. 执行 `runuser -u jcp -- python3 -B /opt/jcp/manage.py migrate --dry-run`。这会在写事务内演练全部步骤后回滚，期间其他写入可能短暂等待。演练不产生备份。迁移前旧端仍能读写，新端请求返回 426 和 `migration_required`。
3. 两台设备都已备好新版客户端时，暂停编辑，更新备份，然后执行 `runuser -u jcp -- python3 -B /opt/jcp/manage.py migrate`。成功后立即生效，重复执行不会重复写入日志。失败会回滚。正式迁移后请在两端重新打开空间，分别选择本机身份，核对旧日记、资料和操作日志。
4. 旧端仍可按旧格式读取。独立日记、缺日期的日记、相册和图片无法在旧端展示。旧端写入返回 426 和 `upgrade_required`，避免新字段被覆盖。不要让旧服务程序直接打开已迁移的数据库。需要回退时，先备份最新数据库，再恢复迁移前整库和匹配版本的服务程序。回退后新写入仅在最新备份中保留。

迁移保留已有版本号和时间，将旧日记作者及历史操作按约定统一标为男方。系统根据保留的相邻快照逐项重建操作，缺少前一版时标为「历史导入」，时间为该快照的 UTC 保存时间。无法还原快照之前的真实创建时间和已完全消失的记录。迁移之后，身份由客户端在本机选择并随写入声明，持有设备码的人可选择任一身份。服务端要求新日记和照片的作者与操作者一致，编辑或删除后重建同一条目也不能更换作者。归属用于共同记录，不能作为独立的身份认证凭证。

## 数据接口

所有数据请求都走 `/jcp/v1/data` 并携带 `Authorization: Bearer <设备密钥>`，自定义反向代理须保留查询参数。请求体为 JSON，单次最多 4 MiB。以下查询参数互斥。

| 查询参数 | 用途 |
| --- | --- |
| `?features=memories` | GET 返回 `{revision,data}`。PUT 发送 `{revision,data,actor}`，`actor` 为 `male` 或 `female`，成功返回新版本和完整数据。两端同时写入时先成功的一方生效，另一方需刷新核对。 |
| `?media=<小写 UUID>` | PUT 先上传 `{image,thumb}`，均为不带前缀的 Base64 JPEG，长边最多 2560 和 480 像素。两份内容完全相同可以重试，不能覆盖已有图片。GET 返回 `{image}`。 |
| `?thumb=<小写 UUID>` | GET 仅返回缩略图 `{image}`。 |
| `?audit=0` | GET 每页最多 50 条，按编号倒序，`more` 表示是否还有下一页。下一页传 `?audit=<上页最后一条的编号>`。PUT 仅允许 `{actor,action}`，动作限 `identity`、`preferences`、`login`、`logout`。 |
| `?features=mbti` 或无参数 | 兼容旧客户端。无参数的 v1.1.0 不接收 MBTI，迁移前保存也会保留其他设备的 MBTI 设置。 |

业务快照仅含照片索引和标签。上传图片后，仍须在一次版本写入中保存照片条目才会在相册中显示。相册标题最多 40 个 Unicode 字符。日记与照片的日期、活动、纪念日、相册可分别留空，非空引用必须存在。首页封面必须引用当前照片或留空。两人 MBTI 可在填写昵称前设置，`data.mbti` 的 `male` 和 `female` 各自使用大写类型或空字符串。

服务端与业务写入一同提交逐项变更日志，不记录日记正文、同行人、经期日期和图片像素。日志可能保留活动、纪念日、相册的名称以及日记和照片的日期，删除对象后仍会保留。请勿把凭据写进名称。上传暂存图片本身不生成业务日志。登录、退出、切换身份及偏好设置依赖客户端上报，离线操作可能缺失。

## 设备撤销与证书更新

设备遗失或设备码泄露时，立即在服务器执行以下命令，示例撤销名为 `android` 的设备。退出应用只清除本机登录信息。需要重新授权时重新签发设备码。

```bash
runuser -u jcp -- python3 -B /opt/jcp/manage.py revoke android
```

安装脚本首次生成的自签证书有效期为 730 天，普通更新不会续期。用 `openssl x509 -in /etc/jcp/server.crt -noout -dates` 检查有效期。到期前或公网地址变更时，按 `install.sh` 的证书生成步骤在私有临时目录生成新证书和私钥，确认地址匹配，备份原文件后替换，保持私钥仅管理员可读。运行 `nginx -t && systemctl reload nginx` 并复查 HTTPS。证书变化后请为所有设备重新签发含新指纹的设备码，撤销旧码，退出并重新登录。

## 版本和备份

查询最近 30 个版本及其 UTC 时间。恢复历史会新增一个版本，当前版本变化时拒绝恢复。已迁移空间恢复时保留历史日记作者和照片标注，恢复操作记为未知操作者。恢复到尚无 MBTI 的版本会清空两人的选择。

```bash
runuser -u jcp -- python3 -B /opt/jcp/manage.py history
```

例如，确认当前版本为 12 且需要恢复第 9 版时，执行 `runuser -u jcp -- python3 -B /opt/jcp/manage.py restore 9 --expected 12`。

原图和缩略图单独存于同一 SQLite 库，每个保留版本只引用一份图片。暂存超过 24 小时且所有保留版本都不再引用的图片，在后续上传或保存时自动清理，也可运行 `runuser -u jcp -- python3 -B /opt/jcp/manage.py cleanup`。清理不保证立即缩小数据库文件。操作日志和作者归属不随快照轮换清除。请监测磁盘余量。

版本历史与数据库同机存放。建议定期用 SQLite 在线备份接口生成一致副本，检查结果为 `ok` 后加密转存到独立位置，定期演练恢复。数据库使用 WAL，运行时单独复制主文件可能遗漏新数据。

```bash
install -d -m 700 -o jcp -g jcp /var/backups/jcp
backup="/var/backups/jcp/$(date -u +%Y%m%dT%H%M%SZ).sqlite3"
runuser -u jcp -- sqlite3 -readonly /var/lib/jcp/jcp.sqlite3 ".backup '$backup'"
sqlite3 -readonly "$backup" 'PRAGMA integrity_check;'
```

整库恢复前，核实备份来源和完整性，停止 `jcp` 服务，将现有数据目录连同 WAL、SHM 移入独立保留目录，再创建归属 `jcp:jcp`、权限 `0700` 的新数据目录。将备份安装为 `/var/lib/jcp/jcp.sqlite3`，归属 `jcp:jcp`、权限 `0600`。**备份也会恢复当时的授权状态**，启动前先用 `list` 和 `revoke` 核对并撤销失效授权。启动后验证健康检查，让各端重新登录并核对数据。

## 更新和排查

主分支的后端文件通过 GitHub Actions 同步到 `deploy-server`。分支更新不会直接修改运行中的服务器。备份后在服务器的部署仓库中执行 `git pull --ff-only`，审核差异和本机配置，重跑测试，再手动执行 `bash install.sh`。已有证书时可省略地址参数。检查 `systemctl status jcp nginx` 和 `journalctl -u jcp -n 50`，分享日志前去除隐私内容。

公开的 `GET /jcp/health` 只返回健康状态。`GET /jcp/v1/data` 和 `PUT /jcp/v1/data` 均需设备密钥。读取支持 ETag，版本未变返回 304。写入完整数据和当前版本号，单次请求上限 4 MiB。401 请核实设备授权，409 需刷新后核对改动，413 表示请求过大，429 请稍后重试。
