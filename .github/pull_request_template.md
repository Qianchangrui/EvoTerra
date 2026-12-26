<!-- 中文或英文均可。删除不适用的部分。Use English or Chinese and remove sections that do not apply. -->

## 改动与原因 · What changed and why

<!-- 说明解决了什么问题、影响哪个模式。可链接相关 Issue。Describe the problem, affected mode and related issue. -->

## 验证结果 · How you checked it

<!-- 列出实际运行的命令或手动步骤、结果和未验证项。List the checks you ran, their results and anything untested. -->

## 导航或评测变化 · Navigation or evaluation changes

<!-- 仅在相关时保留。For navigation or evaluation changes only. -->

- 场景、种子、指令与起点 · Scene, seed, instruction and starting pose
- 算法、输入传感器与预算 · Policy, sensors and budget
- 修改前后的结果和失败案例 · Before and after results, including failures

## 提交前检查 · Before submitting

- [ ] 已检查差异，移除密钥、私有路径、模型权重和私人运行记录。I checked the diff for secrets, private paths, weights and private logs.
- [ ] 已说明测试结果和限制。I described the checks and limitations.
- [ ] 若修改算法输入，已核对传感器声明和评测真值隔离。For policy input changes, I checked the declared sensors and kept evaluation ground truth out of observations.
- [ ] 若更改用法或引入资源，已更新说明和来源。For usage or asset changes, I updated the instructions and credits.
