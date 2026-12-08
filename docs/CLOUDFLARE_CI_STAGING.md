# Cloudflare CI 发布中转

发布账户凭据留在 Cloudflare 连接器内。GitHub Actions 仅获取针对指定构建的短期静态资源上传令牌；没有 Cloudflare 账户令牌被写入 GitHub Secrets、源码或日志。

## 操作顺序

1. 完整 Verify workflow 校验后生成公开专用发布包，版本标签绑定源码 SHA。包内逐文件核对 SHA，ZIP 再回读核对 CRC/大小/SHA。
2. 读取 GitHub 公开 release API 的 relay-manifest.json SHA-256。对中转 Worker 只设置本次 EXPECTED_SOURCE_SHA、EXPECTED_RUN_ID、EXPECTED_REF、EXPECTED_MANIFEST_SHA256 和短时 ENABLED_UNTIL（Unix 毫秒）。
3. CI 使用 GitHub OIDC，固定 repository/id、ref、sha、workflow_ref/sha、run_id、audience、subject、有效期与 RSA 签名。将固定摘要的 manifest 和两份同清单摘要的编译 Worker 暂存到专用 KV，一小时自动过期。
4. 操作者通过 Cloudflare API 从 KV 读取已核验的 asset manifest，创建 assets-upload-session，并将 session 以同一 sourceRevision、releaseId、assetManifestSHA256 绑定写回对应 KV key。CI 只读取本次会话，按清单从公开发布 ZIP 读取实际字节，复核摘要后上传。
5. CI 暂存完成令牌。操作者再次检查 Worker 字节摘要、现有线上版本与绑定，继承 Secret 后上传前后台 Worker，核验部署和真实入口。
6. 关闭 ENABLED_UNTIL，保留无秘密部署记录；成功的 CI 构建、文件暂存都不能替代真实线上验收。

中转只允许 /ci/<source-sha>/manifest、session、completion 与两份固定 Worker 文件，不支持任意目标 URL、任意 KV key、通用文件上传或 Worker 发布。KV 的 :sha 仅优化重复提交；固定公开摘要决定可接受内容，不依赖 KV 的强一致性。跨 PoP 暂时未见 manifest 时，客户端仅作有界重试。

## 客户端标识

Cloudflare 管理的 workers.dev 会对默认 Python urllib User-Agent 返回 1010；发布客户端按官方文档声明 TensorArchitect-Release-Stager/1.0，不伪装浏览器，也不改变 WAF、Access 或业务身份边界。

- https://developers.cloudflare.com/workers/configuration/routing/workers-dev/
- https://developers.cloudflare.com/support/troubleshooting/http-status-codes/cloudflare-1xxx-errors/error-1010/
- https://docs.github.com/en/actions/reference/security/oidc

## 恢复

发布 job 可重跑：已有公开 release 必须逐文件摘要和大小与当前同次构建产物一致才能重用，不覆盖已有发布资源。编译、CAD/BIM/工程测试按原有门禁执行；这里只重跑失败发布 job 不会把未执行验证写为通过。

## 可选激活与明确的发布状态

`verify.yml` 的 publisher 先完成公开 bundle 发布或既有 release 的逐文件摘要核对，然后执行：

```bash
python scripts/stage-cloudflare-publish.py publish --optional-activation
```

只有这一次调用的**第一次 manifest 请求**返回 HTTP 503，且响应为合法 JSON 对象、`error` 精确等于 `release_not_authorized`，可选模式才退出 0，并输出：

```json
{
  "status": "verified-bundle-published",
  "staging": "staging-not-authorized",
  "workerDeployed": false
}
```

实际记录还包括本次 sourceRevision 和 releaseId。这表示 CI 已发布经过验证的构建文件，但本次没有获准进入中转；它不声称 OIDC 已验证、资源已上传或 Worker 已上线。操作者读取公开 digest 后，按上述精确 source/ref/run/manifest 授权，并重跑同一 publisher，即可继续真实暂存流程。

不带该参数的显式必需模式保留首次授权窗口的有界等待；超时仍失败：

```bash
python scripts/stage-cloudflare-publish.py publish
```

401、400、摘要拒绝、任意其他 503，以及第二次 manifest 请求才出现的闭窗，均不能被可选模式变成成功。manifest 已接收后，任一 Worker/session/completion 的授权撤销立即失败。KV 短暂缺少 manifest 时的 HTTP 409 `manifest_required` 仍作有界重试。两份编译 Worker 的大小与 SHA，以及 relay manifest 和本地发布清单的一致性，在首次身份或 relay 请求之前检查，防止早退出掩盖本地损坏。

正常暂存完成继续输出 `assets-staged-awaiting-operator-worker-publication` 和 `workerDeployed: false`。公开包、完成暂存、激活前后台 Worker、线上验收是分别记录的结果。

## 已验证的中转运行配置

当前中转使用 `redirect: "error"` 获取固定 GitHub JWKS 地址。兼容日期为 `2026-12-08` 时，必须显式启用：

```json
{
  "compatibility_date": "2026-12-08",
  "compatibility_flags": ["fetch_redirect_error"]
}
```

Cloudflare 文档规定该功能从 `2026-12-22` 起默认启用；更早日期未配置 flag 会在发送请求前抛出 TypeError。当前已通过实际 CI 的配置保留上述 flag，不降低 JWKS 的重定向拒绝要求。[Cloudflare 兼容说明](https://developers.cloudflare.com/workers/configuration/compatibility-flags/#reject-redirects-in-fetch)

中转使用以下固定身份，除这两个允许 ref 的精确变化外不接受宽泛 subject：

| 字段 | 固定值 |
| --- | --- |
| repository | `cxs503/TensorArchitect` |
| repository_id | `1485040497` |
| repository_owner_id | `31194764` |
| audience | `tensorarchitect-cloudflare-release` |
| main subject | `repo:cxs503@31194764/TensorArchitect@1485040497:ref:refs/heads/main` |
| release subject | `repo:cxs503@31194764/TensorArchitect@1485040497:ref:refs/heads/release/cloudflare-publish` |

旧的纯名称 subject 会被拒绝。source SHA、workflow SHA、workflow path、run ID、issuer、public visibility、push event、时效和 RS256 签名仍逐项核对。GitHub 对 2026-07-15 之后创建的仓库使用包含 owner/repository ID 的不可变 subject；此处保留本仓库已经实际通过的精确形式。[GitHub OIDC 说明](https://docs.github.com/en/actions/reference/security/oidc#immutable-subject-claims)

诊断只输出固定事件 `release_identity_rejected` 与固定类别；claim 拒绝只列固定字段名，不输出 claim 值、JWT、会话令牌或网络错误正文。已部署并实际验证的诊断 Worker 为 9,723 字节，SHA-256 为 `fd30499cefa99e1497cd0bc292f94be9713d3df0af162757bcfd4edceb1c9daf`。

[实际 publisher 验证：run 48060074949，attempt 4，job 147476740533](https://github.com/cxs503/TensorArchitect/actions/runs/48060074949/job/147476740533) 已成功完成公开文件发布与授权后的暂存。该次中转成功没有激活旧版本应用；操作者另行关闭授权窗口并删除临时 session/completion 密钥。本次可选模式的新增测试是完全离线策略回归，不冒称一次新的远程暂存。

## 离线策略回归

`release-staging-policy` CI job 是主 verify 的前置条件，使用标准库与公开合成字节执行：

```bash
python -m unittest discover -s tests -p test_stage_cloudflare_publish.py -v
node --test tests/release-relay.test.mjs
```

Python 测试拦截全部 HTTP 请求，使用临时目录、虚构的令牌，并阻断实际 socket 连接；覆盖闭窗跳过、必需模式失败、先等待后授权、身份与摘要拒绝、错误 JSON、第二次响应闭窗、各阶段中途撤销、正常资源上传与完成、KV 可见性重试、本地 Worker/清单不匹配、session 身份不匹配及 ZIP 摘要不匹配。还检查这些虚构令牌不进入输出。现有 RSA 测试继续验证精确身份、不可变清单、两份编译 Worker、session 和 completion 边界。
