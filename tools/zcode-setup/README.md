# ZCode 一键接入 Our Free Model

把 [dsh-our-free-model](https://github.com/Ebony-Vinyl/dsh-our-free-model)（OFM）的免费/账号渠道模型接入 **ZCode** 的一键配置脚本。

原理：OFM 的插件形态只支持 DeepSeek Harness，但它自带一个与宿主无关的**独立本地服务**，对外提供 OpenAI 兼容接口（`/v1/models`、`/v1/chat/completions`、`/v1/responses`）。ZCode 支持自定义供应商，所以不需要改 OFM 一行代码——本脚本做的是把这件事自动化：

1. 从 OFM 独立服务的数据目录读出它自己的 API Key（`settings.json` 的 `forwardKey`，全程不打印明文）
2. 探测 OFM 服务的实际端口（`/health`），带 Key 拉取 `/v1/models` 模型清单
3. 把供应商条目合并写入 ZCode 配置 `~/.zcode/v2/config.json`（Windows 为 `%USERPROFILE%\.zcode\v2\config.json`），格式为 ZCode 的 `kind: "openai-compatible"` 自定义供应商；写入前自动备份原文件，不动其它供应商，可重复运行

## 前置条件

- Node.js（OFM 本身要求 `^22.19.0 || >=24.0.0`，装过 OFM 就有）
- OFM 独立服务**正在运行**（配置时要拉模型清单）：
  ```bash
  cd dsh-our-free-model   # 仓库根目录
  npm run start:standalone
  ```
  默认端口 18900，数据目录 `~/.our-free-model`。服务至少完整启动过一次，才会生成带 `forwardKey` 的 `settings.json`。
- ZCode 已安装。若 `~/.zcode/v2/config.json` 还不存在，建议先在 ZCode 里随便完成一次设置让它生成，再跑本脚本（脚本也会新建，但 ZCode 首次启动可能会重写该文件）。

## 用法

Windows（PowerShell）：

```powershell
cd tools/zcode-setup
.\run-windows.ps1            # 正式写入
.\run-windows.ps1 --dry-run  # 先预览将写入的内容（Key 打码，不落盘）
```

macOS / Linux：

```bash
cd tools/zcode-setup
./run-mac-linux.sh            # 或 node setup-zcode-ofm.mjs
./run-mac-linux.sh --dry-run
```

跑完后**重启 ZCode（或新开会话）**，在顶部模型下拉里就能看到「Our Free Model」供应商下的模型。

> 注意：ZCode 使用期间请保持 OFM 独立服务开着；服务停了，模型调不通。

## 常用参数

| 参数 | 说明 |
| --- | --- |
| `--dry-run` | 只预览不落盘 |
| `--uninstall` | 删除本脚本写入的供应商条目（同样先备份） |
| `--plugin-gateway` | 改接装在 dsh 里的插件网关（端口 18899，Key 从 `~/.dsh/our-free-model` 读），不用独立服务 |
| `--ofm-url http://127.0.0.1:18900` | OFM 服务跑在其它地址时直接指定（跳过端口探测） |
| `--ofm-home <目录>` | OFM 数据目录不是默认位置时指定 |
| `--models a,b,c` | 只写入指定模型（默认写入 `/v1/models` 返回的全部） |
| `--provider-id <id>` | 供应商 ID，默认 `our-free-model` |
| `--force` | OFM 服务连不上时也强行写配置（需配合 `--models`，事后要保证服务端口与写入一致） |

## 安全与回滚

- 写入前原配置会备份为同目录下的 `config.json.bak-ofm-<时间戳>`
- 脚本输出只显示打码后的 Key；但请注意，Key 本身会以明文写进 ZCode 的 `config.json`——这是 ZCode 自定义供应商的标准存法（它自己的界面添加也是这么存），请勿把该文件分享出去
- 配置写坏了想回滚：把最新的 `.bak-ofm-*` 备份改名回 `config.json` 即可，或运行 `--uninstall`

## 模型参数映射

- 上下文/最大输出：上游 `/v1/models` 给了 `context_length`、`max_output_tokens` 等字段就用上游的；没给时用兜底值 128000 / 16384，可用 `--default-context`、`--default-output` 调整
- 模态：上游声明支持 image 输入（或带 `vision` 标记）的模型会写 `input: ["text", "image"]`，其余只写 `text`

## 验证记录

脚本已用模拟 OFM 服务 + 模拟 ZCode 配置做过端到端自测（25 项断言全过）：首次写入、字段与清单映射、已有供应商保留、备份生成、Key 不外泄、重复运行幂等、`--dry-run` 不落盘、`--uninstall` 只删自己、服务未启动时拒绝写入且不改文件、`--force` 路径。

尚未验证：在真实 ZCode 客户端里加载该配置后的实际对话与工具调用效果——请在自己机器上跑完后，在 ZCode 里选一个 OFM 模型做一个真实编码任务确认。
