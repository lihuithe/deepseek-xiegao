# 小黑写稿

在 macOS 上使用 Electron 内嵌 DeepSeek 网页版，生成并编辑本地 Markdown 口播文稿。应用通过网页操作，无需配置 API 密钥。

## 从源码启动

安装 Node.js 24 和 Git 后运行以下命令。

```sh
git clone https://github.com/lihuithe/deepseek-xiegao.git
cd deepseek-xiegao
npm ci
npm start
```

项目自带[默认写稿 Skill](./硬核李奥深度内容生产skill.md)，首次使用请登录自己的 DeepSeek 账号。点击生成后，应用会把选中的整份 Markdown 文件和填入标题的提示词发送到 DeepSeek。请勿在 Skill 或提示词中放入密钥。Skill 中的语音合成、剪辑等步骤仅为创作背景，应用只执行写稿流程。

## 使用

1. 启动应用后点击右上角“登录 DeepSeek”，在独立弹窗中完成登录。登录本身不会发送内容。网页可能显示“使用环境异常”提示，请自行查看并决定是否继续。
2. 填写视频标题。可先点“立即创建项目文件夹”，也可以等生成完成后自动建目录。预建后按钮变为“打开项目文件夹”。
3. 检查提示词、Skill 文件和工作目录。模板里的 `{{标题}}` 或 `{{title}}` 会替换成输入的标题。省略占位符时会自动把《视频标题》放在提示词前面。设置自动保存在本机。
4. 点击“生成口播文稿”，或在标题和模板输入区按 ⌘Enter。应用打开新对话，确认深度思考已开启，再向 DeepSeek 上传所选 Markdown 文件并发送提示词。智能搜索沿用网页状态。生成时请勿手动切换聊天、发送消息或操作网页停止按钮，应用内可取消任务。
5. 完成后自动打开文稿预览。直接点击正文编辑，点“保存”或按 ⌘S 写回原文件。“历史文稿”可按日期和标题搜索工作目录中的文稿。字数只作参考，正文按实际回复保存。
6. 点击“退出登录”清除应用独立网页会话，之后可以登录其他账号。退出不删除本机文稿、配置，也不会删除 DeepSeek 服务器上的聊天。

## 目录与数据

- 默认工作目录为 `~/Downloads/小黑宣传`。开发时默认读取项目根目录下的 `硬核李奥深度内容生产skill.md`，打包时会将同一文件复制到应用的 `Contents/Resources` 目录。选择“更换”即可使用自己的 Markdown 文件，无需修改仓库。升级时，旧版下载目录中的默认路径会自动切换到内置文件，其他自选路径继续保留。
- 文件路径示例为 `12月16日3-为什么美国的快乐教育不会影响到美国的根本实力？/口播文稿.md`。取本机日期，按根目录内当天匹配的文件夹最大序号加一，包含空目录。日期不含年份。文件名中的路径分隔符会替换为全角字符，过长的目录名会截短，提示词保留原始标题。
- 预建目录按工作目录与标题匹配，保存在本地设置中。修改标题或切换工作目录后会重新计算。切回原来的标题、目录可复用尚未写入文稿的预建项目。生成不会覆盖已有文稿。
- 应用设置位于 `~/Library/Application Support/小黑写稿/writing.json`。网页使用独立持久化会话。用户在 DeepSeek 网页登录，程序不保存账号密码到配置文件。
- 网页生成完成由发送按钮恢复、回复操作栏出现和正文稳定共同判断。只提取本次回答正文，移除网页搜索引用、工具按钮等元素，保留段落和 Markdown 格式。若网页改版导致识别失败，可查看 DeepSeek 网页核对对话。未确认发送时不会自动重发。
- 磁盘保存失败可在当前窗口更换工作目录后重试。编辑时如检测到磁盘内容已变化会拒绝覆盖，先复制未保存的修改再重新打开原稿。

## 开发与验证

已在 Apple Silicon、Node.js 24、Electron 45 环境验证。

```sh
npm ci
npm start
npm test
npm run build
npm run dist
```

- `npm test` 包含 Node.js 单元测试和 Electron 集成测试。集成测试在临时配置目录内模拟网页与账号切换，不使用实际账号或向 DeepSeek 发送消息。
- `npm run build` 生成本地应用（Apple Silicon 上为 `release/mac-arm64/小黑写稿.app`），`npm run dist` 另生成 ZIP。构建使用本地临时签名，未进行 Apple 公证。修改图标后可用 `./node_modules/.bin/electron assets/icon.mjs` 重建 icns。
- 主要代码分布在 `app/studio.mjs`（窗口、会话及 IPC）、`app/page.mjs`（网页结构）、`app/deepseek.mjs`（生成与 Markdown 转换）、`app/library.mjs`（配置、目录与文稿）、`app/ui/`（本地界面）。
- 网页流程参考了小黑日报助手的 `desktop-app/electron/services/deepseek-chat.service.ts`，项目运行不依赖该仓库。
