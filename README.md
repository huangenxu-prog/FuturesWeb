# 期汇 Web · 独立个人版

开发候选，暂未发布。来源为 [Futures 已验收 Web 提交 39a55e6c4913faa5263afc4296ac9924a131419f](https://github.com/huangenxu-prog/Futures/tree/39a55e6c4913faa5263afc4296ac9924a131419f)。界面、BRT、MACD 流焰和原 Vela 构建脚本逐文件原样复制。原仓库和生产服务器不变。

- 固定文华主题、五周期、1500根，主图 BRT、副图 MACD 流焰；只读真实合约。
- 使用用户自己的 TqSdk 账号；不含作者的天勤账户、服务器密钥、交易、期权、回测、数据库。
- Windows 第一阶段使用便携 EXE + 系统浏览器；凭据每次输入，不保存；仅监听 127.0.0.1。
- Linux 可先按同一源码本地运行，后续单独实现服务化、HTTPS、访问认证，禁止直接公开未认证接口。

开发构建（Linux）：

```sh
bash scripts/prepare-vela.sh
WEB_OUT="$PWD/standalone/web" bash Experiments/FuturesWeb/build.sh
python3 -m venv .venv
. .venv/bin/activate
pip install -r standalone/requirements.txt
python standalone/launcher.py
```

发布前须完成独立网关离线验证、Windows 实机天勤认证及持续行情、Linux 独立安装测试。必须确认天勤授权，不提供行情转售或转发服务。

第三方许可：Vela、Vela-PineTS 使用上游原有许可，构建脚本保留 LICENSE/NOTICE 与修改记录；BRT 保留 CC BY-SA 4.0 原始许可。MACD 流焰为用户提供源码，不擅自授予新许可。正式分发前须核对各组件完整对应源码、许可和 TqSdk 使用条款；本候选不等于正式发布。当前用户授权限于开发独立候选，尚无正式发行验收。

## Windows r10 独立体验候选

在 r9 原有 Windows 可执行文件、天勤 SDK、行情网关及固定版本 Vela/PineTS 基础上，仅更新网页文件：
- 周期栏右侧可切换 BRT 或 Value Zone Trend，MACD 流焰仍固定为副图。
- 合约旁星标添加或移除自选，左侧自选可收起；浏览器本地保存自选与主图选择，不保存天勤凭据。
- 启动异步读取独立 `indicator-library` 分支的主图清单，远程文件校验 SHA-256，BRT/VZT 本地备用，失败不阻塞行情。
- r10 体验包来自已经验收的 r9 原始包，只替换上述网页与指标文件，不运行实盘测试或登录个人快期账号。
- Value Zone Trend © QuantAlgo，CC BY-NC-SA 4.0，保留原始许可，仅供非商业分享。其它第三方许可不变。
