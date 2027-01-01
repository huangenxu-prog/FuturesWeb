# 期汇 Windows 主图指标库

本分支仅发布指标公式，不提供行情、账户、登录或交易服务。Windows r10 及以后从固定 HTTPS 路径读取 manifest.json，仅下载用户所选指标；内置 BRT/VZT 在远程不可用时仍可打开。

新增主图：上传规范命名的 `<id>.pine`（小写字母、数字、横线或下划线，保留原作者和许可），然后在 manifest.json 的 indicators 中添加 `id`、`title`、`file`、`placement: "overlay"` 和文件的 SHA-256 小写十六进制摘要。更新文件及清单应在同一次提交完成。退出并重新打开 Windows 版（或刷新页面）即可获得新目录，不需要重新打包。

BRT：© Uptrick，CC BY-SA 4.0。Value Zone Trend：© QuantAlgo，CC BY-NC-SA 4.0；中文输入、红涨绿跌及细线/标签修改保留，VZT 仅供非商业分享。
