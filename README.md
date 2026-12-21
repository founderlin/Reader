# Reader

从文章生成中文一段、英文一段的可检索 PDF。支持插图、校对、历史版本。

## 本地运行

从 Releases 下载对应的 ZIP，解压后在 macOS 双击 `Start.command`，Windows 双击 `Start.cmd`。默认浏览器会打开单页应用。启动包自带 Node 运行环境。macOS 包当前由流水线生成，尚无 Developer ID 签名或公证。可在已安装 Node 24 或更新版本的环境使用下方源码方式。

在页面设置里配置自己的 OpenAI API 密钥，本次服务运行期间有效。也可用解压目录中的 `.env.local` 配置 `OPENAI_API_KEY`。离线可以打开示例、编辑、恢复版本和导出已完成作品。关闭终端可停止本机服务，数据保存在用户目录的 `.personal-apps/reader`。

## 源码和独立云端部署

用 Node.js 24 或更新版本运行以下命令。

```sh
npm ci
npm test
npm run build
npm start
```

私有 Codex Sites 部署使用独立站点。复制 `hosting.example.json` 为 `.openai/hosting.json`，填入自己的项目标识并在站点设置中配置 `OPENAI_API_KEY`。数据库绑定名为 `DB`，SQL 迁移在 `drizzle/`。Worker 入口为 `dist/server/index.js`，静态资源为 `dist/client/`。Reader 另用 `BUCKET` 对象存储保存图像，云端允许直读的额外域名可通过 `READER_ALLOWED_HOSTS` 以逗号分隔配置。X 公开长文经用户确认后交由 FxTwitter 读取，外链帖可跳到原站。只开放到自己的授权范围。

本机与云端各存各的历史版本。示例用虚构材料。源码首次构建时下载并校验对应版本的 Noto Sans SC，许可见 `public/OFL.txt`。启动包已内置字体。角色图片属于独立的品牌素材。

GitHub Actions 在主分支更新后测试并创建对应提交的 Release，附启动包、云端源码和 SHA-256 校验值。
