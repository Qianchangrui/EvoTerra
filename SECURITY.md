# EvoTerra 安全政策 · Security policy

## 如何报告安全问题

**请勿在公开 Issue、合并请求、评论或截图中披露安全问题的细节。** 如果只是小车没有到达目标、评分不符合预期或界面出错，可以提交[普通故障反馈](https://github.com/Qianchangrui/EvoTerra/issues/new?template=01-bug.yml)。

1. 打开仓库的 [Security 页面](https://github.com/Qianchangrui/EvoTerra/security)。如果看到 **Report a vulnerability**，请使用该入口私下报告。
2. 如果没有这个按钮，请在[新建 Issue](https://github.com/Qianchangrui/EvoTerra/issues/new/choose) 中选择空白 Issue，只询问“请提供一个私下报告安全问题的渠道”。这条询问是公开的。请等维护者确认私下渠道后再分享细节。
3. 在私下报告中注明受影响的提交版本、系统、运行方式、涉及的组件、预期行为、观察到的现象及影响。可以附上已脱敏的最小示例。请勿附上密钥、模型权重、私有数据、完整运行日志或个人信息。

## 适用范围与本地运行

当前开发版本位于 `main` 分支。旧版本的报告请注明原始版本或提交号，便于定位差异。范围包括模拟器、本地运行器、模型导入、评测、回放和导出。

在本机检测或运行 Python 和 JavaScript 算法或自定义评测脚本时，代码会获得当前用户的权限。请先核实来源并检查代码，只运行可信的包。请把本地开发和评测服务保留在回环地址。对外分享报告前检查其中的提示词、相对文件名和截图。

## Reporting a security concern

**Keep sensitive details out of public issues, pull requests, comments and screenshots.** For ordinary navigation, scoring or interface problems, use the [bug report form](https://github.com/Qianchangrui/EvoTerra/issues/new?template=01-bug.yml).

1. Visit the repository’s [Security page](https://github.com/Qianchangrui/EvoTerra/security). If **Report a vulnerability** is available, use it to submit a private report.
2. If the button is absent, choose a blank issue from [New issue](https://github.com/Qianchangrui/EvoTerra/issues/new/choose) and ask only “How can I contact the maintainer privately about a security concern?” This request is public. Wait for confirmation of a private channel before sharing details.
3. In private, include the revision, platform, launch method, affected component, expected and observed behavior and impact. A minimal redacted example can help. Omit credentials, model weights, private data, full run logs and personal information.

## Scope and local execution

The current development version is on `main`. For older versions, include the original version or commit ID. Reports can cover the simulator, local runner, policy import, evaluation, replay and export.

Checking or running a Python or JavaScript policy or a custom evaluator executes code with your local user permissions. Review the source and run only trusted packages. Keep development and evaluation services on loopback. Check prompts, relative file names and screenshots before sharing a report.

[GitHub 私下报告说明](https://docs.github.com/zh/code-security/how-tos/report-and-fix-vulnerabilities/report-privately) · [GitHub private reporting guide](https://docs.github.com/en/code-security/how-tos/report-and-fix-vulnerabilities/report-privately)
