# Contributing

## 必备条件

- Steward v0.4.0 或更高版本生成的签名插件 ZIP。
- `plugin.json` 与 `plugin.nshpkg` 的 ID、版本和 build 完全一致。
- `minHostVersion` 位于当前 Steward Host API 支持范围内。
- 不使用 `steward.*` 通配符或其他迁移期兼容权限。

## 元数据

每个插件对应一个 `registry/plugins/<plugin-id>.json`。文件名必须与 `id`
完全一致。

```json
{
  "schemaVersion": 1,
  "id": "com.example.plugin",
  "artifact": "packages/com.example.plugin/1.0.0/com.example.plugin-1.0.0.zip",
  "description": "Short user-facing description.",
  "categories": ["productivity"],
  "publisherId": "example-publisher",
  "publishedAt": "2026-11-28T00:00:00Z",
  "channel": "stable",
  "sourceUrl": "https://github.com/example/steward-plugin",
  "homepage": "https://example.com/plugin",
  "changelogUrl": "https://github.com/example/steward-plugin/releases",
  "license": "MIT",
  "previousArtifact": null,
  "revoked": false,
  "revokedReason": null
}
```

以下字段不能手写，CI 从签名包读取：

- 插件名称、版本和 build。
- `minHostVersion`。
- 发布者 key ID。
- 包 SHA-256。
- 声明的能力及作用域。
- 图标和命令数量。

`previousArtifact` 可选。发布新版本时填写上一版 ZIP 路径，CI 会生成能力增量
报告并拒绝不一致的插件 ID。

## 版本和撤销

- 每个插件 ID 在目录中只有一个当前 registry 文件。
- 新版本必须提升 SemVer 和 build；同版本内容变化不得覆盖旧 artifact。
- 删除条目会让已安装用户失去更新信号。退役插件时应设置：

  ```json
  {
    "revoked": true,
    "revokedReason": "Replacement: com.example.new-plugin"
  }
  ```

  撤销条目不再复制安装包到 Pages，但目录中保留下架原因。

## 审核

PR CI 会运行：

- 元数据字段、路径、文件名和重复 ID 校验。
- `steward-plugin check <zip> --json`。
- `steward-plugin review <zip> --json`。
- 可选的上一版本能力增量审查。
- `artifactSha256`、包大小、发布者和能力契约重新计算。
- 静态目录 schema 生成校验。
- 官方 Release 入库脚本的元数据与准入报告一致性测试。

官方插件不通过手工 PR 更新 registry。Steward 推送 `<plugin>-v<semver>` tag
并发布不可变 GitHub Release 后，`Ingest official plugin releases` 工作流会重新
计算 artifact 哈希、执行 `steward-plugin check/review`，再生成/更新对应条目。
预发布版本写入 `registry/preview/`，不会覆盖稳定版条目。

以下情况会被拒绝：

- 未签名、不可信、被吊销或身份不匹配的包。
- 危险压缩路径、超出大小限制或不在规定 artifact 路径中的文件。
- 通配符能力、未知能力作用域或需要人工放宽的公开策略。
- 使用其他插件 ID 的上一版本或没有提升版本覆盖同一 artifact。

维护者仍需人工确认插件用途、描述、许可证、隐私影响和作者归属。
