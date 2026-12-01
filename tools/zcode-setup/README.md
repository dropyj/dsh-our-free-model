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

## 注意事项（必读）

### 一、ZCode 接入

- **使用期间必须保持 OFM 服务运行。** ZCode 里配的只是一个指向本机服务的供应商条目，独立服务（或 dsh 插件网关）停了，模型立刻调不通，且报错看起来像模型本身的问题，先检查服务再怀疑配置。
- **两种接法不要混用。** 独立服务默认端口 18900、数据目录 `~/.our-free-model`；dsh 插件网关端口 18899、数据目录 `~/.dsh/our-free-model`，两者的 Key 互相独立。用哪种接法，脚本就用哪种的参数（插件网关加 `--plugin-gateway`），写错目录会读不到 Key。
- **Key 会以明文存在 ZCode 配置里。** 这是 ZCode 自定义供应商的标准存法（界面手工添加同样如此），`~/.zcode/v2/config.json` 不要分享、不要提交进任何仓库。OFM 侧轮换 Key 后，必须重跑本脚本刷新 ZCode 里的旧 Key。
- **先让 ZCode 生成配置文件再跑脚本。** `config.json` 不存在时脚本会新建，但 ZCode 首次启动可能重写该文件把条目冲掉；顺序反了就重跑一次脚本即可。
- **模型清单是跑脚本那一刻的快照。** OFM 上游新增/下线模型后，ZCode 里不会自动同步，需要重跑脚本刷新（幂等，重复跑安全）。
- **兜底的上下文/输出值不是模型真实上限。** 上游没给参数的模型按 128000 / 16384 写入，个别模型实际能力与此不符时，用 `--default-context` / `--default-output` 调整，或直接改 `config.json` 里对应模型的 `limit`。
- **免费车道的隐私边界来自上游。** 免费额度由上游单方面提供，可能限流、收费或下线；Kilo 免费池明确声明 prompt 可能被上游记录并用于改进服务，不要用免费车道发密码、密钥、个人身份信息或商业机密（详见 OFM 仓库的免责声明）。

### 二、集成进 DeepSeek Harness（dropyj/deepseek-harness 的 integrate-our-free-model 分支）

- **peer 版本范围不覆盖当前 harness 版本（最重要）。** OFM 2.9.2 对 `@deepseek-ai/dsh-llm`、`dsh-commands`、`dsh-credentials` 的 peer 范围只到 0.2.2-rc，而该 fork 已是 0.2.3-alpha.3。`pnpm install` 出现 peer 警告是预期的；插件在 0.2.3-alpha 上的运行时行为**尚未验证**，首次跑通前不要默认它可用——先开 Web 界面确认设置里有 Our Free Model 页面、模型列表里有免费模型，再做真实对话验证。
- **首次 checkout 必须先跑普通 `pnpm install`。** 集成分支没有手改 `pnpm-lock.yaml`（手改必错），直接用 `--frozen-lockfile` 安装会失败；先普通 install 让 pnpm 补齐 OFM 依赖的解析，并把更新后的锁文件作为后续提交。
- **只认带 scope 的 npm 包名。** 集成引用的是官方发布的 `@ebony-vinyl/dsh-our-free-model`；npm 上裸名 `dsh-our-free-model` 是第三方重打包、与源码不一致，不要替换使用。
- **集成是可整体移除的。** 删除 `packages/bundle/web-app/presets/our-free-model.patch.yml`，并去掉 web-app `package.json` 里对应的三处登记（依赖、`dsh.bundle.patch`、`files`），即恢复原状。
- **插件自带应用内升级。** OFM 有自己的签名升级链，集成进 bundle 后它仍可能自行热更新到新版本；升级后的版本与 harness 的兼容性同样受上面 peer 范围一条约束。

### 三、构建 Windows 包

- **只能在 Windows x64 上构建。** 官方打包文档明确 Linux 不是受支持的桌面发布目标；仓库自带的 Windows 打包工作流只跑在 DeepSeek 自己的自托管打包机上（带机器预设与 EV 签名令牌），fork 仓库里触发它只会一直排队，不要指望用 GitHub Actions 出包。
- **构建机工具链要齐。** Node 24（CI 用 24，本仓库 engines 为 `^24.22.3 || >=26.13.1`）、pnpm 11.28.5（corepack 准备）、Git、PowerShell 7、Python、Visual C++ Build Tools 与 Windows SDK；先跑 `pnpm run package:desktop:win:x64:unsigned --check` 校验配置与工具，再正式打包。打包过程需要能访问 npm、GitHub release 资源与 nodejs.org。
- **未签名包的定位是本机测试。** 产物带 DSH Local Build 标记、不含普通自动更新配置、不生成发布记录；首次运行会被 Windows SmartScreen 拦截（「更多信息 → 仍要运行」），不要把未签名包对外分发或当正式版使用，正式分发必须走签名流程。
- **`.env.windows` 有两个必填要点。** 强制更新策略的服务源必须是真实 HTTPS origin（测试包同样必填）；`DOWNLOAD_TEST_RELEASE_ID` 是 32 位小写十六进制，同一批次的升级测试必须保持同一个值，换了值等于换了一条测试发布线。一键脚本 `build-windows-package.ps1` 会自动生成这两项，已有 `.env.windows` 时不会覆盖。
- **版本号不要随手改。** 测试包版本跟随产品版本（当前 0.2.3-alpha.3）按官方规则追加日期序号；仓库文档要求打包前先确认完整版本字符串，不要用已发布过的版本号。
- **装好后先验集成、再验功能。** 先确认设置里有 Our Free Model 页面、模型选择器里有免费模型（证明 OFM 依赖进了桌面运行时），再做真实对话；阶段日志在 `apps/desktop/.desktop-build/packaging-runs/`，打包失败先看那里。产物位于 `apps/desktop/.desktop-build/targets/win-x64/unsigned-artifacts/`。
