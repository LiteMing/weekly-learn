# Node 与 SQLite 部署

本项目可以在 Linux VPS 上使用 Node 和 SQLite 运行。部署地址、教师密码、数据库位置和模型密钥由部署者通过环境配置提供，不能写入代码、文档或仓库历史。

## 运行结构

- Node.js 22.12+，使用原生 `node:sqlite`。
- 应用默认只监听 `127.0.0.1:18080`，公网流量由 Nginx 反向代理。
- SQLite 数据库放在发布目录之外，启用 WAL 和外键。
- `PUBLIC_ORIGIN` 必须设置为部署使用的完整来源，不能依赖请求中的 Host 推断。
- `TEACHER_PASSWORD`、`AI_API_KEY` 等凭据仅通过服务端环境注入。

## 构建与初始化

```powershell
npm ci
npm test
npm run build:vps
```

`artifacts/vps-release/` 是可上传的发布目录。不要上传 `.dev.vars`、数据库、学生账号清单或本地报告。

首次部署时准备独立的数据目录与环境文件，然后初始化数据库：

```sh
DATABASE_PATH=/var/lib/weekly-learn/app.sqlite \
RELEASE_ROOT=/opt/weekly-learn/releases/<release-id> \
runuser -u weekly-learn -- /usr/bin/node /opt/weekly-learn/releases/<release-id>/server.mjs --init
```

账号导入文件只允许包含平台账号、代号、加盐哈希与盐，不得包含明文口令或姓名。部署前先验证迁移和内容初始化，应用运行后不要直接覆盖数据库文件。

## 备份与更新

使用 SQLite 在线备份 API 创建一致快照。上传新发布目录后，停止应用、执行迁移，再切换版本并启动。迁移使用校验和台账，已经执行的迁移不可修改。保留可验证的数据库备份与前一应用版本，确认健康检查后再清理旧版本。

```sh
systemctl status weekly-learn --no-pager
journalctl -u weekly-learn -n 50 --no-pager
curl -f http://127.0.0.1:18080/__weekly_health
```

回退应用时切回已验证版本。涉及不兼容迁移时，停止服务后再按备份流程恢复数据库，不要在运行中替换 SQLite 文件。

## 网络与监控

Nginx 应覆盖并转发可信客户端地址，Node 只信任明确配置的代理策略。不要把外部请求自带的转发头当作真实来源。性能观测配置见 [性能观测说明](performance-monitoring.md)。

公网验证应使用隔离的合成账号，不要使用正式学生账号提交测试作答。网络结论应注明实际测试的运营商、地区、终端和时间段。
