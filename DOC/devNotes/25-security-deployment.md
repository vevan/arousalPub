# 安全部署与硬化 — 定案与实现参考

> **状态（2026-06）**：**已实现**（§2–§10；messages 分页 UI 见 `DOC/devNotes/15` ✅）。  
> **读者**：部署者、后续改 auth / 出站 / 插件的开发者。  
> **关联**：`DOC/devNotes/17`（运维台 loopback）、**§15 API Key**、`DOC/devNotes/24`（审计与 `customParams`）、Codex 2026-06 安全审计。

---

## 1. 威胁模型

| 部署形态 | 主要风险 |
|----------|----------|
| **本机单用户**（`127.0.0.1`） | 低；本地 Ollama 等私网 upstream 为正常用法 |
| **局域网**（`0.0.0.0` + 手机/另一台电脑） | 抢装、开放注册、暴力登录、LAN 内未授权访问 |
| **误暴露公网**（端口转发 / 反代） | 上述 + SSRF、CORS 任意 Origin、插件路径穿越 |

硬化项按**可配置**设计：默认尽量兼容现有单机用法；暴露部署时显式收紧 `config.yaml`。

---

## 2. `config.yaml` 字段

`config.yaml` / `config.example.yaml` 使用 **YAML 原生注释**（`# …`），可直接在键上方或行尾写说明。解析见 `server/src/config.ts`（`yaml` 包）。

```yaml
allowPublicRegister: true # 开放公共注册
```

| 字段 | 默认 | 说明 |
|------|------|------|
| `host` | `0.0.0.0` | **监听地址**（bind），不是客户端白名单。见 §3。 |
| `clientWhitelist` | `[]`（空=不限制） | 客户端源 IP 白名单（SillyTavern 风格 `*` 通配）。非空时**全局**校验 `request.ip`。 |
| `allowPublicRegister` | `true` | `false` 时 `POST /api/auth/register` 返回 `403`；开户改走 `POST /api/admin/users`（`DOC/devNotes/17`）。 |
| `corsOrigins` | `[]` | 允许的浏览器 `Origin` 列表。空=仅放行无 `Origin` 的请求（同源/curl）；**不再** `origin: true`。 |
| `upstreamUrlPolicy` | `"open"` | `"open"`：允许 `127.0.0.1`/私网（本地 Ollama）。`"public-only"`：出站 `baseUrl` 禁止 loopback/私网/链路本地（多用户暴露部署）。 |

环境变量（可选覆盖）：`CLIENT_WHITELIST`（逗号分隔）、`ALLOW_PUBLIC_REGISTER=0|1`、`CORS_ORIGINS`（逗号分隔）、`UPSTREAM_URL_POLICY=open|public-only`。

后端出站代理由 `config.yaml` 的 `enableProxy`、`proxyUrl`、`proxyNoProxy` 控制；`enableProxy` 是唯一启停依据，宿主代理环境变量不会自动启用代理。日志不记录可能含凭据的 URL。详见 `DOC/devNotes/49-backend-outbound-proxy.md`。

**loopback 保底**：`clientWhitelist` 非空时，`127.0.0.1` / `::1` / `::ffff:127.0.0.1` **始终允许**（防配错锁死本机）。

---

## 3. `host` 与 `clientWhitelist`

```text
host: "0.0.0.0"     → 在所有网卡上监听（Docker/LAN 常见）
clientWhitelist      → 连上以后，源 IP 是否在名单内
```

示例（家中 LAN + Tailscale，与 SillyTavern 类似）：

```json
{
  "host": "0.0.0.0",
  "clientWhitelist": [
    "::1",
    "127.0.0.1",
    "192.168.0.*",
    "192.168.1.*",
    "100.*.*.*"
  ]
}
```

| 访问方式 | 源 IP | whitelist | setup（§4.1） | admin（DOC/devNotes/17） |
|----------|-------|-----------|----------------|-----------------|
| 本机 `http://127.0.0.1` | loopback | ✅ | ✅ | ✅ |
| 手机 `http://192.168.1.x` | LAN | ✅（若在名单） | ❌ 仅 loopback | ❌ 仅 loopback |
| 公网扫端口 | 公网 IP | ❌（若未写入名单） | — | — |

**Docker**：宿主机访问容器时源 IP 常为 `172.x` 网桥，需加入 whitelist 或使用 `network_mode: host`（见 `docker-compose.yml` 注释）。

**反代**：默认**不信任** `X-Forwarded-For`（与 `DOC/devNotes/17` 一致）。仅在明确配置 `trustProxy` 后才用代理头解析客户端 IP（后续扩展）。

---

## 4. 认证与限流

### 4.1 首次设置 — 仅 loopback

`POST /api/auth/setup` 除全局 `clientWhitelist` 外，**必须** `isLoopbackAddress(request.ip)`，否则 `403 setup_localhost_only`。

`GET /api/auth/status` 仍公开（前端需知 `setupRequired`）。

### 4.2 公开注册开关

`allowPublicRegister: false` → `POST /api/auth/register` → `403 public_register_disabled`。

### 4.3 按 IP 限流（内存滑动窗口）

| 路由 | 限额（每 IP） |
|------|----------------|
| `POST /api/auth/setup` | 10 次 / 15 分钟 |
| `POST /api/auth/register` | 10 次 / 15 分钟 |
| `POST /api/auth/login` | 30 次 / 15 分钟 |
| `POST /api/auth/refresh` | 60 次 / 15 分钟 |
| `POST /api/api-keys/:id/reveal` | 10 次 / 15 分钟 |

超限 → `429 auth_rate_limited`。密码策略保持 **≥6 位**（不变）。

---

## 5. 插件 ID 与路径

- **ID 格式**：`^[a-z0-9][a-z0-9-]{0,63}$`（与 bundled 插件一致）。
- **路径**：`getInstalledPluginDir` 解析后 `path.resolve` 必须仍在 `data/plugins/` 下。
- **注册表**：`registry.plugins[].id` 须与对应 `manifest.json` 的 `id` **一致**（`PUT /api/plugins/registry` 与加载时校验）。

---

## 6. `customParams` — 保护字段黑名单

`customParams` **不得**覆盖下列顶层键（浅合并时跳过）：

`messages`, `model`, `stream`, `input`, `prompt`, `tools`, `tool_choice`

合并顺序：

```text
结构化采样字段 → 宿主默认（stream / stream_options / thinking 等）→ mergeCustomParams（最后进入，可覆盖非保护键）
```

插件 JSON 出站仍在 customParams 之后写入 `response_format`（宿主契约）。

UI 文案：可覆盖 `thinking` 等扩展字段；不可改 `messages`/`model`/`stream` 等核心键。

审计（`DOC/devNotes/24`）：记录**最终**出站 payload 或与其一致的摘要。

---

## 7. CORS

- 废除全局 `origin: true`。
- `corsOrigins: []`：无 `Origin` 头的请求放行；带 `Origin` 且不在列表 → 浏览器 CORS 失败。
- dev：在 `config.yaml` 增加 Vite 源，如 `http://localhost:6699`、`http://127.0.0.1:6699`。

---

## 8. 出站 URL（SSRF）

`upstreamUrlPolicy`:

| 值 | 行为 |
|----|------|
| `open`（默认） | 允许 `http://127.0.0.1:11434` 等本地推理服务 |
| `public-only` | 拒绝 loopback、RFC1918、链路本地、`169.254.169.254`、**纯数字主机名（十进制 IP）** 等；仅 `http:`/`https:` |

用于：`resolveChatCredentials`、`POST /api/models`、embedding、`plugin-complete` 等一切服务端 `fetch(baseUrl)`。

### 8.1 Docker / VPS 与 Embedding、聊天 API

出站请求由 **Node 服务端**发起（非浏览器直连）。配置里的 `baseUrl` 对服务端进程可见的地址有效：

| 场景 | `127.0.0.1` 是否可用 | 建议 |
|------|----------------------|------|
| 本机直接跑 server | ✅ | 连本机 Ollama 等 |
| Docker 容器内跑 server，推理在**宿主机** | ❌（容器内 127 指向容器自身） | `host.docker.internal`（Linux 需 `extra_hosts: host-gateway`）、docker 网桥网关 IP，或 `network_mode: host` |
| Docker 在 **VPS**，推理在**你家电脑** | ❌ | Tailscale / 内网穿透等，填 PC 可达地址；勿写 127.0.0.1 |
| **公网 API**（OpenRouter、NanoGPT 等 HTTPS） | ✅ | 与 Docker 无关；`upstreamUrlPolicy: public-only` 亦适用 |

`upstreamUrlPolicy: open`（默认）允许容器访问宿主机 loopback（经正确主机名）；`public-only` 会拒绝 loopback/私网，适合多用户暴露部署，此时应使用公网 HTTPS 上游。

**重定向**：`public-only` 下 `fetchWithTimeout` 改用手动跟随（最多 5 跳），每一跳目标 URL 均重新校验；私网/非法目标返回 `502`（`upstream_url_*`）。`open` 策略仍使用原生 `fetch` 默认重定向。

**已知限制**：DNS 重绑定、连接时 IP 与校验时不一致等高级 SSRF 未覆盖；反代场景见 §11 `trustProxy`。

---

## 9. 上游超时

统一 `fetchWithTimeout`（`AbortSignal.timeout`）：

| 用途 | 默认超时 |
|------|----------|
| chat 非流式 / models / embedding / plugin complete | 120s |
| chat SSE 上游 | **空闲 300s**（距上次收到字节；有输出则续命） |

**无整段墙钟上限**：慢速但持续吐字的本地推理可长时间占用连接。响应头到达后若 300s 内无任何 body 字节（含无 SSE 注释心跳），仍按空闲切断。body 读完即停空闲计时，避免落盘阶段被误杀。

客户端断开**不保证**立刻终止上游（已知限制）；空闲超时后释放服务端连接。generation 注册表按 `lastActivityAt` 空闲（300s+60s 余量）sweep。

---

## 10. 聊天富文本

- DOMPurify **禁止** `<style>` 标签（从 `ADD_TAGS` 移除）。
- 完整 HTML 文档解析时**剥离** `head` 内 `<style>`，避免模型输出污染整页 UI。
- 仍允许常见内联标签；脚本类 XSS 继续由 DOMPurify 剔除。

---

## 11. 刻意暂缓

| 项 | 说明 |
|----|------|
| messages 默认分页 | `DOC/devNotes/15` S2–S4；非安全缺陷 |
| `trustProxy` 全自动 | 需与反代文档一并设计 |

---

## 12. 推荐硬化配置（暴露 LAN）

```json
{
  "host": "0.0.0.0",
  "clientWhitelist": ["::1", "127.0.0.1", "192.168.0.*", "192.168.1.*"],
  "allowPublicRegister": false,
  "corsOrigins": [],
  "upstreamUrlPolicy": "public-only"
}
```

仅本机：

```json
{
  "host": "127.0.0.1",
  "allowPublicRegister": false
}
```

---

## 13. 文件速查

| 区域 | 路径 |
|------|------|
| 配置读取 | `server/src/config.ts` |
| 客户端 IP / loopback | `server/src/client-ip.ts` |
| 认证限流 | `server/src/auth-rate-limit.ts` |
| 认证路由 | `server/src/auth.ts` |
| 全局 IP / 插件 ID 钩子 | `server/src/index.ts`（`clientWhitelist`、`preHandler`） |
| 插件 ID | `server/src/plugin-system/plugin-id.ts`、`paths.ts` |
| customParams | `server/src/custom-params-merge.ts` |
| 出站 URL | `server/src/upstream-url-guard.ts` |
| fetch 超时 | `server/src/fetch-with-timeout.ts` |
| 富文本 | `web/src/utils/render-rich-message.ts` |

---

## 14. 修订记录

| 日期 | 说明 |
|------|------|
| 2026-06 | 初版：汇总 Codex 审计定案 + ST 式 clientWhitelist + customParams 黑名单 |
| 2026-06 | 二轮：`public-only` 重定向逐跳校验、十进制 IP 拒绝、插件路由 `invalid_plugin_id`、JSONC 配置注释 |
| 2026-06-10 | §15：合并原 `DOC/devNotes/13`/`DOC/devNotes/16` API Key 定案摘要 |
| 2026-10-28 | §9：chat SSE 由墙钟 300s 改为空闲 300s（有输出续命）；body 结束后停 idle 再 persist |

---

## 15. API Key 隔离与磁盘加密（已实现）

> 原独立文档 `13-api-key-server-side-isolation.md`、`16-api-key-disk-encryption.md` 已归档至此。

### 15.1 服务端隔离

- **GET 脱敏**：`/api/api-keys`、`/api/settings`、`/api/user-preferences` 不返回明文 key（`keyConfigured` / 省略字段）。`keyConfigured` 反映磁盘已存 Key，关闭认证后仍可为 true。
- **`useApiKeyAuth`（缺省开）**：仅显式 `false` 关闭。开启且无有效 Key → 保存 / 出站 / 连通性测试失败（`api_key_auth_required`；密钥库引用失效 `api_key_ref_invalid`）。关闭：保留已存 Key，请求不写 `Authorization`。
- **PUT merge**：省略 `apiKey`/`key` 保留磁盘原值；认证开启时显式 `""` 清空。认证关闭且提交空 Key 时保留磁盘 Key。
- **出站**：`POST /api/chat`、`POST /api/models`、embedding 由 `api-credential-resolve` / `embedding-credential-resolve` 读盘拼 `Authorization`；body **不要求** `apiKey`。有非空 Key 才带 Bearer。
- **检索降级**：对话期 memory / lore / knowledge / agent 检索在 Embedding 认证开启且无 Key 时跳过向量召回；重建索引、测试、保存仍报错。本地 Embedding 一般关认证。
- **Reveal**：`POST /api/api-keys/:id/reveal` 校验**登录密码**后一次性返回；前端不持久化。

实现：`server/src/api-credential-resolve.ts`、`api-keys-file.ts`、`api-settings-file.ts`；前端 `install-authenticated-fetch`、`ConnectionSettingsCard`。

### 15.2 磁盘加密

- **算法**：AES-256-GCM；字段 `keyEnc` / `apiKeyEnc`（`EncryptedSecretV1`：`v/iv/tag/ct`）。
- **DEK**：`DATA_ENCRYPTION_KEY` → `config.yaml` → `data/.data-encryption-key`；AAD 绑定 `userId`。
- **迁移**：**仅** `keyEnc` / `apiKeyEnc` 读盘（2026-07-08 移除 legacy 明文回退）；写路径一律加密。旧明文须在 UI 重新保存或 `rotate-data-key`。
- **轮换**：运维台 `DOC/devNotes/17` → `rotate-data-key`（维护模式 + 进度）。

### 15.3 与备份

全量冷备 zip 含加密 key 文件；恢复后 DEK 须一致。见 `data/README.md`、`DOC/devNotes/03` §8.8。
