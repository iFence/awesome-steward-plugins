# Awesome Steward Plugins

Steward 第三方插件的提交、审核和静态市场目录仓库。

插件市场地址：

```text
https://ifence.github.io/awesome-steward-plugins/catalog.json
```

## 工作方式

```text
提交签名 ZIP + registry 元数据
  -> PR 校验签名、公开准入和能力契约
  -> 合并到 main
  -> GitHub Actions 生成 catalog.json
  -> GitHub Pages 发布目录和版本化插件包
  -> Steward 客户端与官网读取同一份目录
```

目录只引用已提交的 Steward 签名包。CI 不会执行第三方插件源码，也不会把 `registry/` 中手写的版本信息当作发布真源。

## 提交插件

1. 使用 Steward 支持的 NSH CLI 构建并签名插件。
2. 确认包是可分发的两文件 ZIP：`<plugin-id>/plugin.json` 和
   `<plugin-id>/plugin.nshpkg`。
3. 把 ZIP 放到：

   ```text
   packages/<plugin-id>/<version>/<plugin-id>-<version>.zip
   ```

4. 新增 `registry/plugins/<plugin-id>.json`，填写市场展示信息和 artifact
   路径。
5. 运行本地校验：

   ```bash
   node scripts/build-catalog.mjs --check
   ```

6. 提交 PR。CI 会重新验证签名包和公开准入。

完整元数据说明和审核要求见 [CONTRIBUTING.md](CONTRIBUTING.md)。

## 仓库结构

```text
registry/plugins/<plugin-id>.json   # 人工维护的市场元数据
packages/.../*.zip                  # 签名分发包
schemas/                            # 提交和目录 JSON Schema
scripts/build-catalog.mjs           # 校验与目录生成
site/                               # 静态市场首页
.github/workflows/                  # PR 校验与 Pages 发布
```

`catalog.json`、`_site/` 和下载包副本不提交到仓库，由 CI 生成。

## 安全边界

- 只接受带有效 NSH 签名、可信证书链和匹配包/清单身份的 ZIP。
- 发布包必须通过 Steward 当前公开准入策略。
- `artifactSha256` 和 `packageSha256` 由 CI 重新计算，不信任手写值。
- 发布者 key 由包证书提供，不由作者名称推断。
- 删除插件目录不会撤销已安装版本；应提交 `revoked: true` 保留记录。

Steward 客户端安装时仍会重新验证签名、信任根、包身份、版本、能力和权限策略。本仓库生成的目录不是代码可信根的替代品。

## 生成产物

目录构建同时生成两种公开投影：

- `catalog.json`：供 Steward 客户端解析、下载和重新验证的安全目录。
- `search-index.json`：只含展示与筛选字段的精简网页搜索索引，不包含已撤销条目，
  并记录对应目录序列和 SHA-256。

目录序列默认取构建时的毫秒时间戳，保证本地与 CI 构建保持单调可比；发布流水线
如需显式控制，可设置正整数 `MARKETPLACE_SEQUENCE`。

## License

仓库工具和目录采用 MIT。各插件包沿用其自身许可证。
