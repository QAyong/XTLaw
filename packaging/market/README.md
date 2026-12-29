# 市场目录签名

XTLaw 只把官方 `index.json` 和 `packs.json` 转发给已启用的镜像。镜像返回的每份文件都要通过 Ed25519 验签。客户端内置了 `xtlaw-market` 提交 `0bd398a51568acc7caf6efe40ca640b5cbd596b4` 对应的两份签名，兼容当时未发布签名文件的目录。内容有任何变化时，客户端会从同一镜像读取对应的 `.sig`。镜像失效或验签失败时继续尝试其他来源，最后可通过 GitHub 原地址的 HTTPS 连接获取目录。安装包仍按目录中的大小和 SHA-256 校验。

## 后续发布

1. 按原有流程同步插件，在 `xtlaw-market` 构建并审核最终的 `catalog/v1/index.json` 和 `catalog/v1/packs.json`。外部插件更新和只改能力包时也需要签名。
2. 在 Lexora 仓库运行 `pnpm market:sign`，然后运行 `pnpm market:sign --check`。签名脚本默认使用相邻的 `../xtlaw-market`，也可用 `XTLAW_MARKET_DIR` 指定市场仓库根目录。检查命令只需要公钥。
3. 按市场仓库的流程先发布对应安装包，再把两个 JSON 与同目录的 `index.json.sig`、`packs.json.sig` 放到同一个发布提交。签名文件为 64 字节二进制，签名后不要改动 JSON 的换行或编码。旧客户端仍读取原有 JSON。

默认私钥文件为 `~/.config/xtlaw-market/catalog-v1.pem`，可用 `XTLAW_MARKET_SIGNING_KEY` 指定其他安全位置的文件路径。仅在受信任的发布机上保存和备份私钥，禁止把它放入 Git、客户端或构建产物。客户端公钥位于 `apps/buddy/platform/extensions/marketTrust.json`。私钥遗失或需要轮换时，须安排新版客户端的公钥更新。验签证明文件由发布方签发，不保证镜像提供的是最新版本。
