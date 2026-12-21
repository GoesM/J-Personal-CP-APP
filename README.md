# J人情侣APP 私人空间部署

适用于 Ubuntu 22.04。一个实例提供一个共享空间，每台设备用独立设备码登录。持有有效设备码的人可以读写空间内全部记录，包括经期和日记。数据库以明文保存业务数据，只保存设备密钥的摘要。请限制主机、备份和管理终端的访问权限。

## 首次安装

以下命令在服务器上以管理员身份运行。先确认 HTTPS 端口可用，云安全组和主机防火墙允许需要的设备访问 TCP 443。Gunicorn 只监听本机 Unix 套接字，SQLite 无需开放端口。

**已有网站或反向代理时先检查配置。** 首次安装探测到 443 被占用时会退出。安装脚本仅在 `/etc/nginx/conf.d/jcp.conf` 不存在时创建该文件，已有配置原样保留。更新时若提示存在差异，请先备份，再手动合并限流与 `/jcp/` 路由，执行 `nginx -t && systemctl reload nginx` 并验证各站点。不要覆盖其他项目的站点或证书。

```bash
apt-get update
apt-get install -y git nginx gunicorn python3 openssl curl iproute2 util-linux sqlite3
git clone --single-branch --branch deploy-server https://github.com/GoesM/J-Personal-CP-APP.git jcp-server
cd jcp-server
python3 -B -m unittest -v test_api
read -r -p '客户端访问的公网 IPv4 地址：' public_address
bash install.sh "$public_address"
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

## MBTI 与旧版兼容

请先升级服务器，再启用客户端的 MBTI 功能。无需改动数据库结构、重写旧记录或重新签发设备码。MBTI 属于两人共用的云端资料，设置前无需填写昵称或相恋日期。两人的选择随其他记录一起保存和备份。

- 新版客户端在读取和写入时使用 `/jcp/v1/data?features=mbti`。如有自定义反向代理，请保留查询参数。成功返回的记录包含 `data.mbti`，例如 `{"male":"INTJ","female":"ENFP"}`。两个字段都必须提供，每个值只能是 16 种大写 MBTI 类型之一或空字符串。清除一方时传空字符串，保留另一方的选择。
- 旧版 v1.1.0 继续使用 `/jcp/v1/data`，收到的数据格式保持不变。旧版保存或导入旧记录时没有提供 `mbti`，服务器会保留当前选择。同一空间内各版本共用版本号，并发写入仍需核对版本。
- 恢复包含 MBTI 的历史版本会恢复当时的选择。恢复到尚无 MBTI 字段的旧版本时，新版客户端看到两项都未设置。

## 设备撤销与证书更新

设备遗失或设备码泄露时，立即在服务器执行以下命令，示例撤销名为 `android` 的设备。退出应用只清除本机登录信息。需要重新授权时重新签发设备码。

```bash
runuser -u jcp -- python3 -B /opt/jcp/manage.py revoke android
```

安装脚本首次生成的自签证书有效期为 730 天，普通更新不会续期。用 `openssl x509 -in /etc/jcp/server.crt -noout -dates` 检查有效期。到期前或公网地址变更时，按 `install.sh` 的证书生成步骤在私有临时目录生成新证书和私钥，确认地址匹配，备份原文件后替换，保持私钥仅管理员可读。运行 `nginx -t && systemctl reload nginx` 并复查 HTTPS。证书变化后请为所有设备重新签发含新指纹的设备码，撤销旧码，退出并重新登录。

## 版本和备份

查询最近 30 个版本及其 UTC 时间。恢复历史会新增一个版本，当前版本变化时拒绝恢复。

```bash
runuser -u jcp -- python3 -B /opt/jcp/manage.py history
```

例如，确认当前版本为 12 且需要恢复第 9 版时，执行 `runuser -u jcp -- python3 -B /opt/jcp/manage.py restore 9 --expected 12`。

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
