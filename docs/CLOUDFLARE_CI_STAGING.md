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
