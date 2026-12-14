# 按节点部署

推送 main 或手动运行 Build and deploy by node。手动输入节点 ID 可以只更新一台，留空更新本仓库负责的所有节点。使用 main 分支运行。每次对源码测试、编译和打包一次。节点并行下载同一构建包，在目标机器上用 Docker 缓存构建镜像。单个节点失败不会取消其他节点，任务摘要会显示部署完成的节点与 Git 提交。

## 配置

- primary 继续读取现有 DEPLOY_HOST、DEPLOY_USER 和 DEPLOY_SSH_KEY。推荐将主机公钥的类型与内容放在 DEPLOY_HOST_KEY Secret。未配置时主站维持旧版首次连接方式。原有管理员、德州 TLS 配置仅向主站发送。
- 如果没有设置 DEPLOY_NODES 变量，只需增加 NODE2_DEPLOY 这个 Actions Secret 即可启用第二节点，两款游戏各在自己的仓库设置。先部署德州，再部署大厅。额外节点只使用本机的管理员、证书和共享登录密钥。
- 更多节点通过 Actions 变量 DEPLOY_NODES 配置。设置后以它为准，列表只写附加节点。两个仓库使用一致的清单。例如下面的配置让 node2 运行两款游戏，node3 只运行大富翁。

```json
[{"id":"node2","games":["rento","holdem"]},{"id":"node3","games":["rento"]}]
```

每个节点配置一个大写 ID 加 _DEPLOY 的 Secret。值是单行 Base64 编码的 JSON，字段为 host、user、hostKey 和 key。hostKey 是经独立核对的 ssh-ed25519 公钥（不含末尾注释），key 是部署账号专用 OpenSSH 私钥全文。Base64 不提供加密，必须使用 Secrets，勿放到变量、仓库或日志。节点 ID 只用小写字母、数字和下划线，首字符为字母，避免重复配置同一主机。

## 节点准备与验证

需要 Linux、Bash、curl、flock、OpenSSL、Docker Compose v2 或以上。部署账号需要 Docker 权限，能写入对应的 /opt/rento-fortune、/opt/texas-holdem 目录。为同机两个游戏准备同一份 /opt/game-hall.key，内容为 64 位十六进制随机数，限制读取权限。不同机器独立生成。禁止把生产凭据放入构建包。保留同名 Compose 项目与数据卷，额外节点上预先配置 deploy/.env、/opt/rento-certs 和 data/tls。德州首次注册需按服务端提示使用本机管理员邀请。新增大富翁节点应预建管理员。使用独立账号存储，不共享房间。

部署检查旧服务健康状态和空闲状态，已有大富翁房间或德州在线连接时停止本次更新，空闲后手动选择该节点重跑。部署后核验容器内的提交号、健康接口及大富翁目录的游戏、端口和 hallLogin。德州用无效票据检查兑换端点已启用。该检查不验证真实账号、密钥一致性或云防火墙，仍应从外部测试。失败不会自动回滚，应检查对应节点日志并从 main 发布修复。移除清单中的节点只会停止后续发布，不会移除服务器上的容器和数据。
