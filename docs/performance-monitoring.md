# VPS 性能观测

`ops/vps/performance/` 提供独立的 Nginx 请求日志和系统资源采集器。安装时由部署者明确设置观测窗口和公开入口，配置中不应保存学生账号、请求正文或个人名单。

## 采集范围

- Nginx 请求数、状态码、固定路由标签、返回字节、请求耗时和上游耗时。
- CPU、负载、可用内存、swap、磁盘空间、应用进程资源、SQLite 数据库与 WAL 大小。
- 本机健康检查与采集缺口。

日志不应记录学生 ID、IP 地址、查询字符串、Cookie、请求正文、作文或答题内容。性能采集只用于观察服务运行，不自动认定学习行为或触发应用重启。

## 安装示例

先将 `ops/vps/performance/` 上传至受保护的暂存目录，再按实际部署配置执行：

```sh
python3 /protected/staging/install.py \
  --until <UTC-deadline> \
  --host "$PUBLIC_ORIGIN"
```

安装器会校验来源、更新 Nginx 配置并启动独立采集服务。操作前备份受影响配置，完成后检查 `nginx -t`、systemd 服务状态和应用健康检查。

## 查看报告

```sh
systemctl status weekly-learn-monitor --no-pager
cat /var/lib/weekly-learn-monitor/report.md
journalctl -u weekly-learn-monitor --since '1 hour ago' --no-pager
```

报告应说明采集时间范围、服务器位置、测试网络和缺失数据。单一地区或线路的结果不能代表所有学生家庭网络。
