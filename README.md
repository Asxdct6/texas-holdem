# ♠ 好友德州扑克 · Texas Hold'em Web

轻量级、低内存占用的 **2–9 人联机无限注德州扑克（No-Limit Texas Hold'em）** 网页应用。专为朋友私下开黑与 **2C2G / 低带宽云服务器** 设计，无需安装 App，打开浏览器即可开局；没有域名也能用 HTTPS（见 [HTTPS](#-https私有根证书不用域名)），只有收到邀请链接的朋友才能进来（见 [账号](#-账号邀请制)）。

---

## ✨ 核心特性

- **服务端权威防作弊**：洗牌（`node:crypto` `randomInt`）、发牌、下注校验与视角裁剪全部在服务端完成；未到多人摊牌阶段，对手底牌绝对不会下发到客户端。
- **完整无限注规则与边界保障**：
  - 庄家位（Button）顺时针轮转，自动识别 **2 人局（Heads-Up）** 特殊规则（庄家即小盲，翻前先行动、翻后后行动）。
  - 多人不同筹码 All-in 自动拆分**主池 / 多级边池**，自动退还未被跟注的超额筹码（Uncalled Bet）。
  - **平分底池（Split Pot）** 整数结算，余数筹码按标准规则从庄位左侧起顺时针分配。
  - 精确处理 **短筹码 All-in（Short All-in）**：未达到最小加注增量时不重开已行动玩家的加注权。
- **好友私房与便捷体验**：
  - 好友账号：管理员发邀请链接，朋友点开设个昵称和密码就能玩，之后这台设备一直保持登录（180 天未打开才需重新登录）；建房或凭 6 位房号加入（支持可选密码与 `?room=XXXXXX` 一键邀请链接）。同一账号在别的设备上进房会接管原座位。
  - 房主可配置座位数（2–9 人，默认优化 5–6 人椭圆牌桌）、初始筹码、大小盲注、按手数自动升盲、是否允许中途补码（Rebuy）、操作倒计时。
  - **断线重连**：基于 `localStorage` 保存临时 `sessionToken`，刷新网页或手机切后台断线后无缝回到原座位。
  - **交互与音效**：`1/4 池`、`1/3 池`、`1/2 池`、`3/4 池`、`满池`、`2 倍`/`3 倍`（面对下注时，加注到当前注的 N 倍）、`All-in` 快捷下注；滑块与 −/+ 按“场上最小筹码面额”取整（盲注 5/10 时步长 5，25/50 起为 25，100/200 起为 100；最小加注与 All-in 保持精确值），输入框仍可填任意整数；牌局操作日志；Web Audio 实时合成音效（发牌、筹码、过牌、弃牌、All-in、派奖、轮到你、倒计时等，可调音量 / 静音）。
  - **提醒与快捷键**：轮到自己时提示音 + 手机振动，页面在后台时标题闪烁提醒；入座后保持屏幕常亮；电脑上 `F` 弃牌、`C` 过牌/跟注、`R` 下注/加注、`1`–`8` 快捷金额、`↑`/`↓` 增减一个筹码面额；房主可在设置里开启“牌型提示”（默认关闭）：从翻牌起在每个人自己的名牌上提示当前牌型与听牌，只发给本人。
  - **稳定的牌桌画面**：操作区尺寸固定（竖屏在底部，宽屏和横屏在右侧），座位和公共牌位也固定大小，一手牌打下来牌桌不会跳动。
- **极简战绩流水**：通过原子写入 JSON 文件（`data/ledger-<roomCode>.json`）持久化每间房的带入、补码与每局筹码盈亏明细，无原生 C++ 依赖，低配服务器零编译风险。
- **极致轻量化**：扑克牌面与牌桌质感全部由纯 CSS/SVG 实现，生产环境前端首屏资源 Gzip 后仅约 **80 KB**，服务端运行内存约 **24–75 MB**。

---

## 🧱 技术栈与项目结构

| 模块 | 技术选型 | 说明 |
| :--- | :--- | :--- |
| **共享类型** (`shared/`) | TypeScript | 前后端共享状态视图、Socket 事件与载荷类型 |
| **服务端** (`server/`) | Node.js 22 + Express + Socket.IO + `@pokertools/evaluator` | 状态机、房间与倒计时管理、防作弊视图分发、JSON 流水 |
| **前端** (`client/`) | React 18 + TypeScript + Vite + Tailwind CSS + `lucide-react` | 响应式椭圆牌桌（PC / 手机浏览器适配）、SVG 扑克牌、Web Audio 音效 |
| **测试** (`server/`) | Vitest + `socket.io-client` | 牌桌规则单元测试 + Socket.IO 端到端集成测试 |

```text
texas-holdem/
├── shared/                     # @holdem/shared 共享类型定义
│   └── src/types.ts
├── server/                     # @holdem/server 后端与核心引擎
│   └── src/
│       ├── engine/
│       │   ├── deck.ts         # Fisher-Yates 安全洗牌
│       │   ├── evaluator.ts    # @pokertools/evaluator 7张牌评估封装
│       │   ├── pots.ts         # 主池/边池拆解与余数筹码分配
│       │   ├── PokerTable.ts   # 无限注德州状态机与视角裁剪
│       │   └── __tests__/      # 引擎边界单元测试
│       ├── rooms/
│       │   ├── RoomManager.ts  # 房间、倒计时、重连、All-in分步亮牌
│       │   └── __tests__/      # Socket.IO 集成测试
│       ├── storage/ledger.ts   # 极简战绩流水持久化
│       └── index.ts            # Express + Socket.IO 入口与静态资源托管
├── client/                     # @holdem/client React 前端
│   └── src/
│       ├── components/         # Lobby、PokerTableView、SeatBadge、PlayingCard、弹窗等
│       └── utils/sound.ts      # Web Audio API 合成音效
├── deploy/                     # 生产部署配置
│   ├── Dockerfile.prod         # 基于本地预构建 dist 的极轻量化镜像
│   ├── docker-compose.prod.yml # 生产 Compose（限制 256MB 内存）
│   └── nginx.conf.example      # Nginx WebSocket + Gzip 反向代理配置
├── ecosystem.config.cjs        # PM2 单实例配置（低内存首选）
├── Dockerfile                  # 完整源码多阶段构建 Dockerfile
└── docker-compose.yml          # 标准源码构建 Compose
```

---

## 🚀 本地开发与测试

### 环境要求
- Node.js >= 20（推荐 Node.js 22+）
- npm >= 10

### 常用命令

```bash
# 1. 安装依赖
npm install

# 2. 构建共享包、前端与后端
npm run build

# 3. 运行单元测试与 Socket.IO 集成测试
npm test

# 4. 启动本地开发模式（后端 :3000，前端 Vite 热更新 :5173）
npm run dev

# 5. 模拟跨洋网络（约 400ms 往返 + 100ms 抖动）进行开发调试
npm run dev:lag
```

> `dev:lag` 在服务端对每个收发包注入延迟（仅非生产环境生效），用于在本机复现澳洲 ↔ 美国这类高延迟链路下的手感。也可以自定义：`npm run dev -w server -- --sim-rtt=600 --sim-jitter=150`。

第一次启动时还没有账号，终端会打印一个 `http://localhost:5173/invite/…` 的管理员注册链接（同时写在 `server/data/first-admin-invite.txt`）。注册后在大厅点“成员”生成邀请链接，用无痕窗口或手机浏览器打开，注册第二个账号测试多人联机。只想快速试玩可以用 `AUTH=off npm run dev` 关闭账号功能。

---

## ☁️ 服务器部署指南

### 环境变量

| 变量名 | 默认值 | 说明 |
| :--- | :--- | :--- |
| `PORT` | `3000` | HTTP 与 WebSocket 监听端口 |
| `HOST` | `0.0.0.0` | 监听地址（若配合本机 Nginx 反代可设为 `127.0.0.1`） |
| `NODE_ENV` | `development` | 生产环境请设为 `production` |
| `DATA_DIR` | `./data` | 数据目录：战绩流水、房间存档 `rooms.json`、账号 `users.json`、证书 `tls/` |
| `AUTH` | （开启） | 设为 `off` 关闭账号功能，回到“输入昵称即玩”（不建议在公网这样用） |
| `TLS_DIR` | `$DATA_DIR/tls` | 服务器证书目录（`server.key`、`server.crt`、`ca.crt`）；有证书就在同一端口启用 HTTPS |
| `ANTHROPIC_API_KEY` | — | Claude API 玩家密钥（也支持 `CLAUDE_API_KEY`、`ANTHROPIC_MODEL`、`ANTHROPIC_BASE_URL`） |
| `OPENAI_API_KEY` | — | OpenAI API 玩家密钥（也支持 `OPENAI_MODEL`、`OPENAI_BASE_URL`） |
| `DEEPSEEK_API_KEY` | — | DeepSeek API 玩家密钥（也支持 `DEEPSEEK_MODEL`、`DEEPSEEK_BASE_URL`） |
| `LLM_TIMEOUT_MS` | `20000` | 单次大模型 API 决策超时时间（毫秒），超时后自动过牌/弃牌 |

健康检查接口：`GET /api/health`（返回房间数、运行时间与内存占用；启用 HTTPS 后用 http:// 和 https:// 访问都能拿到）。

---

### 方案一：Docker 部署（推荐宿主机已有 Docker 的低配服务器）

若服务器内存较小（如 2C2G），建议**在本地执行 `npm run build`** 后，仅将 `package.json`、`*/package.json`、`*/dist` 与 `deploy/` 上传到服务器，使用 `deploy/Dockerfile.prod` 启动，避免在服务器上运行 Vite 打包：

```bash
# 在本地构建并打包部署文件
npm run build
tar -czf holdem-deploy.tar.gz \
  package.json shared/package.json shared/dist \
  server/package.json server/dist \
  client/package.json client/dist \
  deploy/Dockerfile.prod deploy/docker-compose.prod.yml

# 在服务器解压并启动
mkdir -p /opt/texas-holdem/data
tar -xzf holdem-deploy.tar.gz -C /opt/texas-holdem
cd /opt/texas-holdem
docker compose -f deploy/docker-compose.prod.yml up -d --build
```

若服务器性能充足，也可直接完整源码构建：

```bash
docker compose up -d --build
```

> **阿里云轻量应用服务器提示**：记得在控制台 **服务器详情 → 防火墙 → 添加规则** 中放行 TCP `3000` 端口（或通过下方的 Nginx 反代暴露 `80/443`）。

---

### 方案二：宿主机 Node.js + PM2 + Nginx（极致省内存）

若宿主机未装 Docker，直接用 PM2 托管单进程 Node.js 可节省约 100–150 MB 容器守护进程开销：

```bash
npm install -g pm2
npm install --no-audit --no-fund
npm run build

pm2 start ecosystem.config.cjs
pm2 save
pm2 startup
```

> ⚠️ **注意**：由于房间实时状态保存在单进程内存中，`ecosystem.config.cjs` 必须保持 `instances: 1`。

---

## 🔄 GitHub Actions 自动部署（Push 即同步）

仓库已内置 [`.github/workflows/deploy.yml`](.github/workflows/deploy.yml)。每次向 `main` 分支推送代码后，GitHub Actions 会自动：
1. 安装依赖并运行 `npm test` 与 `npm run build`（测试与前端打包全部在 GitHub Runner 完成，不消耗低配服务器资源）。
2. 将构建产物打包并上传至服务器 `/opt/texas-holdem`。
3. 自动执行 `docker compose -f deploy/docker-compose.prod.yml up -d --build` 重启容器并校验 `/api/health`。

需在 GitHub 仓库 `Settings → Secrets and variables → Actions` 配置以下 3 个 Secret：
- `DEPLOY_HOST`：服务器公网 IP
- `DEPLOY_USER`：SSH 用户名（如 `root`）
- `DEPLOY_SSH_KEY`：用于免密登录服务器的 SSH 私钥

可选：再配置 `TLS_SERVER_KEY`、`TLS_SERVER_CERT`、`TLS_CA_CERT` 三个 Secret（见下一节），部署时会校验它们是否配套、是否过期，然后放到服务器 `/opt/texas-holdem/data/tls/`（权限 600，日志里不打印内容），证书有变化时自动重启容器。不配置就不动服务器上已有的证书。

---

#### Nginx 反向代理（含 WebSocket 与 Gzip）

参考 [`deploy/nginx.conf.example`](deploy/nginx.conf.example) 将配置放入 `/etc/nginx/conf.d/holdem.conf` 并重载 Nginx：

```bash
nginx -t && systemctl reload nginx
```

> 用 Nginx 做 HTTPS 时，证书配在 Nginx 上，**不要**再往 `data/tls/` 放证书（否则 Nginx 用 http:// 转发过来只会看到证书安装页）。

---

## 🔐 HTTPS（私有根证书，不用域名）

没有域名，也能让大家用 `https://服务器IP:3000` 加密访问：我们自己做一张**私有根证书**（2 年有效），每台设备装上并信任它，服务器拿根证书签发的证书提供 HTTPS。证书只管“连的是真服务器、传输加密”；谁能进来由[账号](#-账号邀请制)决定。

### 1. 做证书（在保管根证书的那台电脑上）

需要 `bash` 和 OpenSSL 3 以上（Linux 自带；macOS 自带的是 LibreSSL，也能用，但根证书私钥只能用较弱的方式加密，建议 `brew install openssl`）。

```bash
scripts/tls/holdem-ca.sh init 服务器公网IP     # 生成根证书，2 年有效；会让你设一个口令
scripts/tls/holdem-ca.sh issue                # 签服务器证书，和根证书同时到期（提前 1 天）
scripts/tls/holdem-ca.sh rotate [新IP]        # 快到期时：换一个新根证书并签好服务器证书
scripts/tls/holdem-ca.sh show                 # 查看指纹和到期时间
```

文件默认放在 `~/holdem-ca/`（可用 `HOLDEM_CA_DIR` 改）。`ca.key` 是根证书私钥，用口令加密（AES-256，口令经 scrypt 加固，每猜一次都要耗费可观的内存和时间）：**只留在这台电脑上，口令另外记好，两样都不要放进仓库或服务器**。谁拿到它们，谁就能签出所有装了根证书的设备都信任的证书；所以根证书被限定为只对这一个 IP 有效、只能用于网站（nameConstraints + extendedKeyUsage），别的网站和用途一律无效，而且 2 年后自动失效。

**算法**：证书用 ECDSA **P-384** + SHA-384。2026 年 12 月 NSA 的公告把 256 位椭圆曲线（P-256、X25519、Ed25519）列为需要清点替换的对象，根证书推荐 RSA-3072 或 P-384；浏览器目前还不接受后量子签名（ML-DSA）的证书，所以先用 P-384，以后浏览器支持了再换。服务器只接受 TLS 1.3，密钥交换只用后量子混合的 **X25519MLKEM768**（iOS/macOS 26 起的 Safari、新版 Chrome/Edge/Firefox）或 **P-384**（其他设备），不接受单独的 X25519 或 P-256。不支持后量子的旧设备建立连接时会多一次往返（握手时服务器要求它改用 P-384），只影响连接建立那一下。服务器启动时如果发现证书还是 256 位曲线，日志会提醒用新脚本重新生成。

### 2. 把服务器证书交给服务器（二选一）

`issue` 生成的 `~/holdem-ca/server/` 里有三个文件：`server.key`（服务器私钥）、`server.crt`、`ca.crt`（公开的根证书，安装页提供下载）。

- **走自动部署**：仓库管理员设置三个 Secret，下次部署自动放上去：
  ```bash
  gh secret set TLS_SERVER_KEY  < ~/holdem-ca/server/server.key
  gh secret set TLS_SERVER_CERT < ~/holdem-ca/server/server.crt
  gh secret set TLS_CA_CERT     < ~/holdem-ca/server/ca.crt
  ```
- **手动**：复制到服务器的 `/opt/texas-holdem/data/tls/`，再重启容器（`docker compose -f deploy/docker-compose.prod.yml restart`）。

服务器启动时日志会显示 `[TLS] HTTPS 已启用，服务器证书还有 N 天到期`。

**每 2 年换一次**：还剩不到 30 天时，服务器日志、管理员的“成员管理”面板都会提醒，**大厅也会提醒所有人**到期日期，以及换证书后要重新装一次。到时在同一台电脑上运行 `rotate`（旧的根证书会移到 `~/holdem-ca/archive/`），按上面的方法把新的三个文件交给服务器。换上之后，每台设备打开 `http://服务器IP:3000` 按安装页重新装一次新证书，旧的可以删掉。证书名字里带着到期年月（如 `Clown Major Root CA (until 2028-12)`），新旧一眼能分开。

只是服务器私钥泄露、根证书没问题时，用 `issue` 重新签一个服务器证书就够了，大家设备上不用动。

### 3. 每台设备装根证书（每 2 年一次）

HTTPS 和 HTTP 共用 3000 端口。还没装证书的设备打开 `http://服务器IP:3000`（包括以前的旧链接和书签），会看到一个安装说明页：按 iPhone/iPad、安卓、Mac、Windows 分别写好了步骤，提供证书下载（iPhone 是描述文件 `.mobileconfig`）和 SHA-256 指纹（可以和管理员在群里发的核对）。装好后点“装好了，进入”，页面检测到证书已被信任就自动跳到 https://。已经装好的设备打开 http:// 链接也会自动跳转；用 https 打开过一次之后，浏览器会记住（一个与根证书绑定的 Cookie，换根证书后作废），以后服务器直接跳转，不再先下载安装页、再检测证书。牌桌上“复制邀请链接”给出的也是 http:// 地址，所以发给还没装证书的朋友，他会先看到安装页，而不是浏览器的安全警告。

要点：iPhone 上装完描述文件后，还要去 **设置 → 通用 → 关于本机 → 证书信任设置** 打开开关，这步最容易漏；iPhone 上的 Chrome 也用系统的证书，装一次 Safari 和 Chrome 都能用。火狐浏览器有自己的证书库，建议用 Safari、Chrome 或 Edge。安装页底部写了各平台删除旧证书的位置（iPhone 在 **设置 → 通用 → VPN 与设备管理**）。

---

## 👤 账号（邀请制）

账号靠**邀请链接**注册，登录状态存在 HttpOnly Cookie 里。账号要传密码和登录凭证，请先启用上面的 [HTTPS](#-https私有根证书不用域名)；没有证书时服务器日志会提醒“登录信息以明文传输”。

- **第一个管理员**：服务器第一次启动、还没有任何账号时，会在数据目录写一个一次性的管理员邀请链接 `data/first-admin-invite.txt`（30 天有效，用完自动删除；日志里只写文件位置，不打印链接）。有服务器权限的人查看它，把“服务器地址”换成实际的 `IP:3000` 后打开，注册的账号就是管理员。
- **邀请朋友**：管理员在大厅点“成员” → “生成邀请链接”（7 天有效，只能注册一个账号，可勾选“注册后成为管理员”），发给朋友。链接是 http:// 开头的，这样新设备会先看到证书安装页。
- **公共账号**：不想在每台设备上登录个人账号的，可以用公共账号。管理员在“成员”里新建一个（账号名 + 密码），把生成的一段话发到群里；大家用它登录后各自填昵称，在牌桌上带“游客”标记。游客昵称不能和已注册的账号重名；座位跟着设备走，同一台设备断线能回到原座位，换设备就是新玩家。公共账号不能改自己的密码、不能当管理员；管理员改它的密码或停用它，所有用它登录的设备立刻退出，个人账号不受影响。成员面板会显示有几台设备正用它登录。公共账号的密码至少 8 位；大家输错它不会互相连累：同一 IP 15 分钟内可以错 30 次，所有人合计 100 次，而且不影响同一网络下个人账号的登录。
- **换设备**：用昵称和密码登录。登录 180 天内一直有效，期间用过就自动续期。
- **忘记密码**：管理员在成员列表里点“重设密码链接”（24 小时有效）发给他；设好新密码后他所有设备上的旧登录都会退出。
- **停用账号**：管理员点“停用”，对方立刻被退出登录且无法再登录，直到恢复。不能停用自己，也不能去掉最后一个管理员。
- **管理员都登不上了**：在服务器数据目录建一个名为 `admin-recovery` 的空文件，重启容器，会重新生成 `first-admin-invite.txt`（之前的账号都保留）。
- **安全细节**：传输见上面的“算法”；密码用 scrypt 加盐哈希；登录凭证和邀请码在服务器上只存 SHA-256；Cookie 为 HttpOnly、SameSite=Lax，HTTPS 下带 Secure；同一 IP 或同一昵称 15 分钟内密码错 10 次会被暂时拒绝（公共账号单独计算，上限见上）；所有修改类接口只接受 JSON 且校验 Origin，Socket.IO 连接也校验来源并要求登录。
- 账号数据在 `data/users.json`（权限 600），和战绩、房间存档一起随数据目录备份即可。

---

## 🔌 Socket.IO 通信事件一览

- **客户端发送（带 Ack 回调）**：
  - `room:create`：创建房间并入座，返回 `roomCode`、`playerId`、`sessionToken`
  - `room:join`：凭房间号（及可选密码）加入牌桌
  - `room:reconnect`：携带 `roomCode` + `sessionToken` 断线重连
  - `room:leave`：主动离开房间
  - `room:update_config`：房主在局间修改规则或密码
  - `room:kick`：房主在局间移除离线/指定玩家
  - `room:ledger`：获取本房间玩家盈亏榜与近期流水明细
  - `game:start`：房主开始牌局 / 立即下一局（携带 `afterHand`，迟到的重复点击会被当作无操作）
  - `game:toggle_pause`：房主暂停或恢复自动开局（携带目标状态 `paused`，重复点击幂等）
  - `game:action`：执行玩家操作（`fold` / `check` / `call` / `bet` / `raise`），携带 `turnSeq`；牌桌已变化时返回 `code: "STALE"` 并忽略，避免延迟或连点落到下一轮
  - `game:preaction`：预选操作（过牌/弃牌、过牌、跟注 X、跟任何注），轮到该玩家时由服务端立即执行，省去一次网络往返。过牌/弃牌和过牌不会多投筹码，会保留到该玩家的下一次决策（可以跨到下一条街）；跟注类只在本街有效
  - `game:rebuy`：玩家在允许条件下进行补码
  - `net:ping`：心跳与时钟同步（返回服务器时间，客户端据此校准倒计时；连续两次无响应会主动重连）
- **服务端推送**：
  - `room:state`：按玩家视角脱敏后的牌桌全量状态
  - `room:kicked` / `room:replaced`：被房主移出或在其他标签页重连通知
  - `auth:ended`：账号被停用、密码被重设或在别处退出登录，随后服务器断开连接
- **连接要求**：账号功能开启时，Socket.IO 握手须带有效的登录 Cookie（否则 `connect_error: unauthorized`），房间里显示的昵称就是账号名（公共账号登录的设备用自己填的昵称，状态里带 `guest: true`）

### 高延迟与断线处理

- 倒计时以服务器时钟为准（客户端用 `net:ping` 估算时钟偏差），服务端在显示的截止时间之后再留 1.5 秒宽限，最后一秒点出的操作即使还在路上也会被接受。
- 短暂断线由 Socket.IO 连接状态恢复无缝接回。刷新或重新打开页面时，客户端在建立连接的握手包里就带上座位凭证，连上即回到牌桌；之后再发一次 `room:reconnect` 作为兜底（已回到座位时直接确认，不重复广播）。
- 少等来回：
  - 服务器关闭了 Nagle 算法，连发的小消息不再互相等确认；
  - 空闲连接保留 2 分钟，填表、看牌后再点按钮不用重新握手；
  - 设备记住上次登录的账号，打开页面直接进大厅、同时开始连接，账号在后台核对；
  - 打包的静态文件长期缓存；
  - 用 https 打开过本站的浏览器，再打开 http:// 链接时由服务器直接跳转，不再先下载安装页、再检测证书。
- 牌桌更新经过压缩（permessage-deflate，压缩窗口在消息之间保留）：一条 3～5 KB 的状态在线路上约 200 字节，一个 TCP 包就能装下。跨洋线路丢包时，一条消息拆成的包越少，需要等重传的概率越小。每位玩家平均流量约 1 KB/s，带宽不是瓶颈。
- 牌桌上点延迟数字可以看“网络状况”：
  - 最近一分钟的最低、中位、最高延迟；
  - 卡住的次数；
  - 服务器自己的卡顿（事件循环延迟，随每次 ping 回传，`/api/health` 里的 `loopLagMs` 也是这个值）；
  - 连接方式（WebSocket，或被网络拦截后的备用轮询）；
  - 一句话判断波动来自网络线路还是服务器。
- 延迟突然飙高时不会被当成掉线：心跳回包来得晚也算数，只显示“网络不稳定”；只有连续 15 秒收不到服务器任何消息才强制重连。
- **服务器重启不丢房间**：房间（含进行中的一手牌、座位、筹码、重连凭证）随时保存在数据目录的 `rooms.json`（每秒最多写一次，文件权限 600），收到 `SIGTERM` 时（部署时 `docker compose up` 会发）先通知客户端“服务器正在更新”再保存一次；新进程启动时恢复，玩家自动重连回原座位，轮到谁就接着由谁行动（倒计时重新计算）。
- 牌局中途离开：本手内先自动弃牌并保留其已下注筹码在底池（All-in 玩家的牌仍然有效），本手结束后再离座。

---

## 📄 开源协议

本项目基于 [MIT License](LICENSE) 开源。
