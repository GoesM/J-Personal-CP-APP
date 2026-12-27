# J人情侣APP 私人空间部署

适用于 Ubuntu 22.04。一个实例提供一个共享空间，每台设备用独立设备码登录。持有有效设备码的人可以读写共同资料，查看经期、日记和操作日志，也可以下载照片原文件。**原文件保留拍摄时间、设备信息、GPS 等已有元数据。** 数据库以明文保存业务数据，只保存设备密钥的摘要。请限制主机、备份和管理终端的访问权限。

## 首次安装

以下命令在服务器上以管理员身份运行。先确认 HTTPS 端口可用，云安全组和主机防火墙允许需要的设备访问 TCP 443。Gunicorn 只监听本机 Unix 套接字，SQLite 无需开放端口。

**已有网站或反向代理时先检查配置。** 首次安装探测到 443 被占用时会退出。安装脚本仅在 `/etc/nginx/conf.d/jcp.conf` 不存在时创建该文件，已有配置原样保留。更新时若提示存在差异，请先备份，再手动合并限流与 `/jcp/` 路由，执行 `nginx -t && systemctl reload nginx` 并验证各站点。不要覆盖其他项目的站点或证书。

```bash
apt-get update
apt-get install -y git nginx gunicorn python3 python3-pil openssl curl iproute2 util-linux sqlite3
git clone --single-branch --branch deploy-server https://github.com/GoesM/J-Personal-CP-APP.git jcp-server
cd jcp-server
python3 -B -m unittest discover -v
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

## 已有空间启用喜好手册和身份密码

v1.6.0 使用数据库结构版本 4。已有版本 3 的空间只增加身份、会话、喜好和分类等表，保留设备授权、原照片、共同记录、历史快照、版本号和操作日志。两个身份初始均未设密码。迁移前新接口返回 426。

1. 按「版本和备份」备份并验证整库。如有其他应用共用 HTTPS 入口，请保留既有配置。本次继续使用相同路径和认证请求头，无需更换证书或修改代理。
2. 审阅部署分支，运行 `python3 -B -m unittest discover -v`。从新版后端目录指向同一数据目录执行 `manage.py migrate --dry-run`，验证成功后暂停编辑、更新备份并停下旧服务。不要将版本 4 的库交给旧程序运行。
3. 在已部署新版模块的目录执行下面的命令。手动更新服务文件时，除原有模块外还要安装 `identity.py`、`likes.py`。旧于版本 3 的空间还会按下文的顺序完成早期迁移。

```bash
runuser -u jcp -- python3 -B /opt/jcp/manage.py migrate
systemctl restart jcp
systemctl is-active jcp
curl -fsS --unix-socket /run/jcp/api.sock http://localhost/health
```

确认健康接口、未授权访问保护和两台设备的身份选择功能，再让两位使用者各自设置密码。若需回退，先备份当前整库，再一起恢复升级前的程序和数据库。普通记录的版本还原不包含身份和喜好表。

### 保护范围

- 每个身份可设置独立的 6 位数字密码，允许前导零。首次设置前，任何持有效设备码的人均可选择未上锁的身份。两人应在受信任设备上各自尽早设定。旧客户端继续读取共同内容，对于已设密的身份，旧端无法以其名义写入共同记录或提交操作日志。
- 身份密码使用独立随机盐和 [PBKDF2-HMAC-SHA256](https://cheatsheetseries.owasp.org/cheatsheets/Password_Storage_Cheat_Sheet.html) 保存校验值。单一身份连续输错 5 次后，各台设备共同等待 15 分钟。凭据或会话不得进入 URL、访问日志、仓库或截图。身份会话绑定设备码，最长有效 12 小时。改密或关闭密码会撤销该身份此前的全部会话。使用 `revoke` 撤销设备码也会移除该设备的会话。
- 条目默认共享。私密条目只能由已设置密码的创建者读写，无论记录的是谁的喜好。有私密条目时必须先将它们改为共享或删除，才能关闭密码。共享改私密之后，系统不能收回另一方已经看过、复制或保存到本地的资料。分类名称始终共享，请勿将惊喜内容写在分类名称里。
- 服务器管理员或能读取备份的人仍能读取库中业务数据。密码校验不提供端到端加密，忘记密码没有客户端免验证重置入口。请妥善保管密码、服务器和备份。

## 已有约会计划的空间启用半星

仅升级到 v1.5.0 时，已启用约会计划的空间保持数据库结构版本 3，无需运行迁移。升级到 v1.6.0 请按上节迁移。原有整数评分和历史快照均保留。写入半星后，旧服务程序无法正确处理这些快照，回退前请先备份最新数据。

## 已有空间升级到约会计划和爱称版

适用于已有相册或原图功能的空间。尚未启用相册的早期空间请先阅读下一节。服务端通过 `PRAGMA user_version` 管理库结构版本，客户端文档仍用 `version: 1`。

1. 按「版本和备份」备份并验证完整数据库。检查剩余空间，保留原文件会增加数据库和备份体积。
2. 按「更新和排查」安装服务端。`python3-pil` 必须支持 JPEG、PNG 和 WebP，安装脚本会预检。保留原有 Nginx 配置和 4 MiB 请求限制。安装脚本不会自动迁移。
3. 在管理员终端先执行第一条命令演练。它会回滚所有数据库修改，不产生备份。确认演练成功且备份可用后，暂停编辑，必要时更新备份，再运行第二条。

```bash
runuser -u jcp -- python3 -B /opt/jcp/manage.py migrate --dry-run
runuser -u jcp -- python3 -B /opt/jcp/manage.py migrate
```

迁移在一次事务内完成。版本 1 的库先增加原文件信息和分片表，版本 2 的库直接进入计划迁移。升级到版本 3 时，服务端会逐个转换所有保留的历史快照，并核对转换后的数据能完整还原旧客户端视图。格式非法或超过请求容量时整次回滚。成功后立即生效，重复执行不会改写数据。

- 原 `profile.nameA` 和 `profile.nameB` 原文分别作为男方、女方姓名，爱称默认为空。原本为空的 `profile` 仍是 `{}`。
- 每个非空的 `activities[].plan` 转为一条待实现计划，计划编号和关联活动编号均取原活动编号，计划日期取原 `plan`。同行信息从该版本的活动复制过来，计划备注及关联日记编号留空。活动本身保留同行信息和活动备注。空日期不建立计划。历史中的同一活动始终得到同一个迁移编号。
- 保留版本号、保存时间、日记、作者、日志、照片原文件、子相册关联及设备授权。结构迁移不会新增用户操作日志，也不会根据历史日记推断计划已经实现。

升级前新版计划接口返回 426 和 `migration_required`，已有相册接口仍可用。迁移后请在两端重新打开空间，核对姓名、爱称、计划日期和已保存照片。旧相册端上传的 JPEG 无法补回本机原件。需要回退时先备份最新整库，再恢复升级前的备份和匹配版本的服务程序。回退后新写入仅保留在最新备份中。

### 尚未启用相册的早期空间

1. 按下文「版本和备份」先做完整备份，核实可恢复。安装 `python3-pil`，按「更新和排查」安装新服务端。安装脚本不会自动迁移，原设备码继续有效。
2. 执行 `runuser -u jcp -- python3 -B /opt/jcp/manage.py migrate --dry-run`。这会在写事务内演练相册、原图、约会计划和爱称的全部升级步骤后回滚，期间其他写入可能短暂等待。演练不产生备份。迁移前旧端仍能读写，新端请求返回 426 和 `migration_required`。
3. 两台设备都已备好新版客户端时，暂停编辑，更新备份，然后执行 `runuser -u jcp -- python3 -B /opt/jcp/manage.py migrate`。成功后立即生效，重复执行不会重复写入日志。失败会回滚。正式迁移后请在两端重新打开空间，分别选择本机身份，核对旧日记、资料和操作日志。
4. 无相册功能的旧端仍可按旧格式读取。独立日记、缺日期的日记、相册和图片无法在这些旧端展示，其写入返回 426 和 `upgrade_required`，避免新字段被覆盖。不要让旧服务程序直接打开已迁移的数据库。

迁移保留已有版本号和时间，将旧日记作者及历史操作按约定统一归给男生。系统根据保留的相邻快照逐项重建操作，缺少前一版时标为「历史导入」，时间为该快照的 UTC 保存时间。无法还原快照之前的真实创建时间和已完全消失的记录。服务端要求新日记和照片的作者与操作者一致，编辑或删除后重建同一条目也不能更换作者。新版本的身份保护范围见上文。

## 数据接口

所有数据请求都走 `/jcp/v1/data` 并携带 `Authorization: Bearer <设备密钥>`。身份登录后改用 `Authorization: Bearer <设备密钥>.<身份会话>`。自定义反向代理须保留查询参数和认证头，禁止记录认证头及请求体。请求体为 JSON，单次最多 4 MiB。以下查询参数互斥。

| 查询参数 | 用途 |
| --- | --- |
| `?identity=1` | GET 返回 `{locked:{male,female},actor}`。无有效会话时 actor 为空字符串。 |
| `?identity=login` | PUT `{actor,pin}`。未设密时 pin 为字符串空值，已设密时为 6 位 ASCII 数字字符串。成功替换请求携带的旧会话，返回 `{actor,locked,token}`。 |
| `?identity=pin` | PUT `{current,next}`。首次设置时 current 为空，取消密码时 next 为空。返回格式同登录。 |
| `?identity=logout` | PUT `{}` 注销当前会话，保留设备授权。 |
| `?likes=1` | GET 当前身份可见的喜好。PUT 按版本保存、删除单条喜好或更新分类，返回最新可见清单。 |
| `?likeOriginal=<小写 UUID>&index=<片号>` | 喜好图片按原文件协议上传和下载，须有身份会话。 |
| `?likeMedia=<小写 UUID>`、`?likeThumb=<小写 UUID>` | GET 喜好图片预览或缩略图，响应格式与相册对应接口相同，需检查可见性。 |
| `?features=stars` | GET 返回 `{revision,data}`。PUT 发送 `{revision,data,actor}`，`actor` 为 `male` 或 `female`，成功返回新版本和完整数据。活动兴趣值支持半星。 |
| `?features=plans` | 与 `stars` 结构相同，活动兴趣值限定为 1 至 5 的整数。 |
| `?features=memories` | 旧相册端沿用同样的版本号及操作者机制。返回旧格式，支持能安全转换的写入。 |
| `?original=<小写 UUID>&index=<从 0 开始的片号>` | PUT 顺序上传原文件，GET 按相同片号下载。详情见下节。 |
| `?media=<小写 UUID>` | GET 返回 `{image,original,size,name,mime}`。`image` 始终为 Base64 JPEG 预览，其余字段描述可下载文件。旧相册客户端仍可 PUT `{image,thumb}`，均为不带前缀的 Base64 JPEG，长边最多 2560 和 480 像素。两份内容完全相同可以重试，不能覆盖已有图片。 |
| `?thumb=<小写 UUID>` | GET 仅返回缩略图 `{image}`。 |
| `?audit=0` | GET 每页最多 50 条，按编号倒序，`more` 表示是否还有下一页。下一页传 `?audit=<上页最后一条的编号>`。PUT 仅允许 `{actor,action}`，动作限 `identity`、`preferences`、`login`、`logout`。 |
| `?features=mbti` 或无参数 | 兼容旧客户端。无参数的 v1.1.0 不接收 MBTI，迁移前保存也会保留其他设备的 MBTI 设置。 |

### 喜好手册

`?likes=1` 要求有效身份会话，返回 `{revision,categories,items}`。共享喜好和分类的变化会更新两人的手册版本，私密条目的增删改只更新作者的手册版本。共享改私密或转为共享时两端都会刷新。共同记录和手册分别处理版本冲突。手册按身份单独同步，不能把上一个身份的版本号用于另一个身份。

- PUT `{revision,action:"save",item}`。单条字段为 `{id,subject,categoryId,attitude,title,notes,private,pinned,photoId}`。条目 id 使用小写 UUID，subject 表示谁的喜好，attitude 为 `love/like/dislike/caution/info` 之一。标题非空、最长 120，备注最长 4000。私密和置顶为布尔值。photoId 为当前会话已完整上传的一张喜好图片编号或空字符串。作者、编辑者和 UTC 时间由服务器写入 `author/editor/createdAt/updatedAt`。只有作者可以更改可见性。
- PUT `{revision,action:"delete",id}` 删除条目。移除或替换配图时清理该图的原件和预览。喜好和相册图片不共用编号空间，无法将喜好图片直接引用到相册、合照或旧版快照。暂存上传仅在发起上传的会话内可用，绑定条目后改按当前可见性授权。共用喜好条目和每人的私密条目各自限制为 2 MiB 的 JSON，图片另计。
- PUT `{revision,action:"categories",categories}` 按新顺序保存分类数组。分类含 `{id,title,icon}`，自定义 id 为小写 UUID，标题最长 16 且不可重复，图标选项在 `likes.py`。分类最多 30 个，必须保留 `other`。已有条目引用的分类无法删除，返回 409 和 `category_in_use`。
- 公共操作日志保存共享条目和分类的动作，不复制正文或图片。私密操作仅在独立表中保存时间、操作者和动作，不进入共享日志。身份失效或未授权访问返回 403，达到密码重试上限返回 429 和 `pin_limited`，无权查看的图片返回 404。

### 兴趣值、约会计划和爱称

`?features=stars` 的 `activities[].score` 为 0.5 至 5 的数字，步长 0.5。两端共用一个评分和同一份数据版本号。两端同时写入时先成功的一方生效，另一方收到 409 后需刷新核对。

`?features=stars` 和 `?features=plans` 接收的 `profile` 为空对象或 `{nameA,nameB,nickA,nickB,since}`。五项均为字符串，`since` 可留空或填写有效的 `YYYY-MM-DD` 日期。两人 MBTI 可在填写姓名前设置，`data.mbti` 的 `male` 和 `female` 各自使用大写类型或空字符串。

`activities` 中移除旧 `plan` 字段，同一活动可有多条 `plans`。每条为 `{id,activityId,date,companions,notes,logId}`，编号在计划集合中唯一。活动必须存在，日期必填且为有效的 `YYYY-MM-DD`。同行和备注可为空字符串。`logId` 为空字符串表示待实现，非空时须关联同一活动的现有日记，且一篇日记最多对应一条计划。关联日记被删除或更换活动时，客户端须在同一次提交中处理对应的计划关联。

操作日志按实际变化记录计划的新增、编辑、实现、撤销实现和删除。详情包含日期与活动名称，不记录计划备注、姓名、爱称、日记正文、同行人、经期日期或照片内容。历史日志不随条目删除而清空，请勿把凭据写进名称。登录、退出、切换身份及偏好设置依赖客户端上报，离线操作可能缺失。

### 旧端兼容

- 所有旧端看到的半星向上取整，例如 0.5 显示为 1，4.5 显示为 5。`plans` 和 `memories` 端保存时，服务器按活动编号核对原分数。提交的整星与显示值相同会保留精确评分，改为其他整数则按新值保存。将 4.5 改为 5 需使用支持半星的客户端。恢复历史版本时使用快照里的精确值。
- 早于 `plans` 的旧端按原格式读取，姓名位置优先显示爱称，留空时回退到姓名。每个活动只显示最早一条待实现计划的日期，已实现的计划不参与选择。
- 带操作者的 `?features=memories` 保存时，服务器先核对版本号，保留旧端看不到的姓名、计划和日记关联。旧端改昵称只更新爱称。支持单条待办改期、新增首条待办，以及旧端勾选完成并同时新增唯一一篇同活动日记。
- 有多条待办时改动日期、删除仍有计划的活动、删除或改动已关联日记的活动标签、清空含隐藏备注或独立同行信息的待办等无法安全转换的写入，返回 426 和 `upgrade_required`。此时使用新版客户端重新读取并处理。没有操作者信息的更早版本仅支持读取。

### 图片和历史子相册

业务快照仅含照片索引和标签。上传图片后，仍须在一次版本写入中保存照片条目才会显示。上传暂存文件本身不生成业务日志。新版界面取消子相册入口，数据协议保留 `albums` 与历史 `albumId`。旧端的相册标题最多 40 个 Unicode 字符。日记与照片的日期、活动、纪念日、相册可分别留空，非空引用必须存在。首页封面必须引用当前照片或留空。

### 原文件上传和下载

- 单文件最多 50 MiB。每片取 2 MiB 原始字节，最后一片可以更短，再逐片编码为无前缀的标准 Base64。PUT 请求体为 `{chunk,size,sha256,name,mime}`。每片携带同一份总字节数、整个文件的 64 位小写十六进制 SHA-256、文件名和 MIME 类型。类型限 `image/jpeg`、`image/png`、`image/webp`，必须与实际内容匹配。服务端会去掉文件路径，处理保留名、非法字符和不匹配的后缀，文件名含后缀最多 180 个 UTF-8 字节。文件内部的原始字节和元数据保持不变。
- PUT 返回 `{ok:true,complete:boolean}`。依次提交 0 至最后一片，内容和信息相同的分片可重试。只有最后一片校验并生成预览成功才返回 `complete:true`。在此之前不能下载或在业务快照中引用。乱序、复用其他文件的编号或尝试覆盖已接收的内容返回 409。摘要不符返回 400。需要改传其他文件时请使用新编号。
- GET 返回 `{chunk,size,sha256,name,mime,original}`。按片号解码拼接，核对总长度和整个文件的 SHA-256 后再保存。`original:true` 表示来自原始上传文件。历史照片仅有旧端上传的 JPEG 时，返回 `original:false`，名称为 `JCP-<编号>.jpg`，长度和摘要取自实际保留的 JPEG。
- 为限制解码峰值，单边最多 65535 像素，JPEG、PNG 和 WebP 总像素分别最多 8000 万、4000 万和 1300 万。超出像素限制返回 422，超过文件或请求大小限制返回 413。校验时分片依次写入私有临时文件，计算摘要后用 Pillow 解码。Linux 使用文件锁限制同时生成预览的数量。预览按 EXIF 方向转正，透明区域衬白，浏览图长边最多 2560 像素，缩略图最多 480 像素。预览不携带原始 EXIF。

## 设备撤销与证书更新

设备遗失或设备码泄露时，立即在服务器执行以下命令，示例撤销名为 `android` 的设备。退出应用只清除本机登录信息。需要重新授权时重新签发设备码。

```bash
runuser -u jcp -- python3 -B /opt/jcp/manage.py revoke android
```

安装脚本首次生成的自签证书有效期为 730 天，普通更新不会续期。用 `openssl x509 -in /etc/jcp/server.crt -noout -dates` 检查有效期。到期前或公网地址变更时，按 `install.sh` 的证书生成步骤在私有临时目录生成新证书和私钥，确认地址匹配，备份原文件后替换，保持私钥仅管理员可读。运行 `nginx -t && systemctl reload nginx` 并复查 HTTPS。证书变化后请为所有设备重新签发含新指纹的设备码，撤销旧码，退出并重新登录。

## 版本和备份

查询普通共同记录最近 30 个版本及其 UTC 时间。恢复历史会新增一个版本，当前版本变化时拒绝恢复。已迁移空间恢复时保留历史日记作者和照片标注，恢复操作记为未知操作者。恢复到尚无 MBTI 的版本会清空两人的选择。喜好、身份、密码和会话独立于这份版本历史，恢复共同记录不会更改这些内容。

```bash
runuser -u jcp -- python3 -B /opt/jcp/manage.py history
```

例如，确认当前版本为 12 且需要恢复第 9 版时，执行 `runuser -u jcp -- python3 -B /opt/jcp/manage.py restore 9 --expected 12`。

原件分片、预览和缩略图都保存在同一个 SQLite 库，多个版本共用一份图片。上传中断后 24 小时未继续的分片，以及暂存超过 24 小时且所有保留版本都不再引用的图片，在后续上传或保存时自动清理。也可运行 `runuser -u jcp -- python3 -B /opt/jcp/manage.py cleanup`。清理图片会一并移除对应原件，数据库文件未必立即缩小。操作日志和作者归属不随快照轮换清除。请监测磁盘余量。

版本历史与数据库同机存放。建议定期用 SQLite 在线备份接口生成一致副本，检查结果为 `ok` 后加密转存到独立位置，定期演练恢复。数据库使用 WAL，运行时单独复制主文件可能遗漏新数据。

```bash
install -d -m 700 -o jcp -g jcp /var/backups/jcp
backup="/var/backups/jcp/$(date -u +%Y%m%dT%H%M%SZ).sqlite3"
runuser -u jcp -- sqlite3 -readonly /var/lib/jcp/jcp.sqlite3 ".backup '$backup'"
sqlite3 -readonly "$backup" 'PRAGMA integrity_check;'
```

整库恢复前，核实备份来源和完整性，停止 `jcp` 服务，将现有数据目录连同 WAL、SHM 移入独立保留目录，再创建归属 `jcp:jcp`、权限 `0700` 的新数据目录。将备份安装为 `/var/lib/jcp/jcp.sqlite3`，归属 `jcp:jcp`、权限 `0600`。**备份也会恢复当时的身份密码和授权状态**，启动前先用 `list` 和 `revoke` 核对并撤销失效授权。对于版本 4 的恢复副本，在服务仍停止时以服务用户运行 `sqlite3 /var/lib/jcp/jcp.sqlite3 'DELETE FROM identity_sessions;'` 清除旧会话。启动后验证健康检查，让各端重新登录并核对数据。

## 更新和排查

主分支的后端文件通过 GitHub Actions 同步到 `deploy-server`。分支更新不会直接修改运行中的服务器。备份后在服务器的部署仓库中执行 `git pull --ff-only`，审核差异和本机配置，重跑测试，再手动执行 `bash install.sh`。已有证书时可省略地址参数。检查 `systemctl status jcp nginx` 和 `journalctl -u jcp -n 50`，分享日志前去除隐私内容。

公开的 `GET /jcp/health` 只返回健康状态。`GET /jcp/v1/data` 和 `PUT /jcp/v1/data` 均需设备密钥。读取支持 ETag，版本未变返回 304。写入完整数据和当前版本号，单次请求上限 4 MiB。401 请核实设备授权，409 需刷新后核对改动，413 表示请求过大，429 请稍后重试。
