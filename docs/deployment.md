# 本地与部署

项目支持本地开发、Cloudflare Pages / D1 与 Node / SQLite 部署。部署地址和凭据由每个部署环境自行配置，不保存在仓库。Node / SQLite 运行、备份和更新步骤见 [VPS 部署](vps.md)。

## 本地

`npm run dev` 幂等初始化 `.dev.vars` 和本地 D1，再启动 5174 / 8789。样本仅首次写入，不重置作答。不要提交 `.dev.vars`、数据库、学生记录或明文口令清单；更改环境后重启 API。

学生访问 `/`，可填写原账号，也可通过小字“体验演示”免密进入现有演示账号 `111111`。所有已登录账号可从顶部“信息后台”进入 `/teacher`，浏览统计后通过“返回学习／返回演示”回到原路径，保留同一会话。信息后台只提供报告与筛选，不提供发布、导入、建号或核查修改操作。

电脑演示账号可从“多人刷题”进入 `/whiteboard`，一到三栏分别进行练习或专栏。需要迁移 `0010_whiteboard.sql`，并允许同源 iframe（已同步到 Node 与 Cloudflare 响应头）；API 沿用 `/api/auth` 和既有学习接口，无需另开端口。临时身份与普通进度、班级报表及周天梯隔离，详见 [白板模式](whiteboard.md)。

旧书签 `/teacher/login` 会跳转到信息后台或学生登录页。管理工作由 Agent 通过 `POST /api/auth/login` 获取教师会话，再使用受保护的 API 完成。普通账号按代号查看聚合学情，实名、个人逐题答案和作答时段由教师会话读取。生产初始化不自动创建演示账号，免密入口使用已存在且 `is_demo=1` 的 `111111`。

## 可选 AI

本地在 `.dev.vars` 配置三个值，生产中将密钥设为 secret：

```dotenv
AI_BASE_URL=模型服务的HTTPS接口前缀
AI_MODEL=实际开通并验证的模型标识
AI_API_KEY=服务商密钥
```

服务需支持 `POST /chat/completions`、`messages`、`response_format: {type: "json_object"}` 和非流式响应。接口前缀不要包含 `/chat/completions`，代码会追加它。这三个值同时用于学生作文反馈和 Agent 调用的 AI 备课草稿 API；未配齐时只做规则检查。信息后台没有 AI 起草表单。未硬编码模型版本、可用性和费用假设。

配置后需确认作文外发；反馈可能错误，不能当正式考试评分。响应经 Zod 校验，超时或格式异常时回退为标识清楚的规则反馈并退回本次次数。Prompt 约束只能降低注入风险，不保证绝对安全。

接入真实 AI 后，每天按中国标准时间，每账号最多3次 AI 建议，数据库原子计数，重新登录不重置。未接入 AI 的基础规则检查不限次数，不读取或扣除 AI 额度；历史误计的次数也不影响基础检查。模型调用失败后退回本次额度并显示基础检查结果。请求限额不是服务商账单的绝对封顶，正式使用仍应配服务商预算。

## 登录限流与来源

登录限流按“来源 + 账号”分桶。Cloudflare 运行环境使用平台覆盖的 `CF-Connecting-IP`；VPS 运行环境由 Nginx 覆盖 `X-Real-IP`，仅监听 loopback 的 Node 服务按明确的代理策略重写客户端地址，并忽略外部自带的 CF IP 和转发协议。其他自建环境也应采用经过校验的代理链。

## Cloudflare 准备

Cloudflare 路径尚未创建云资源或发布。若选择此路径，按账号中当前CLI提示执行：

```powershell
npx wrangler login
npx wrangler d1 create weekly-learn
```

将实际UUID写入 `wrangler.toml` 的 `database_id`，保留绑定名 `DB` 和迁移目录。不要把演示数据库当学生生产库上传。

```powershell
npm run db:migrate:remote
npm run build
npx wrangler pages project create weekly-learn
npx wrangler pages secret put TEACHER_PASSWORD --project-name weekly-learn
# 可选：确认模型和数据处理要求后配置
npx wrangler pages secret put AI_API_KEY --project-name weekly-learn
npm run deploy
```

教师密码至少12位；生产拒绝本地默认密码。公网 `APP_ENV` 保持 `production`。非密钥的 `AI_BASE_URL` / `AI_MODEL` 在配置中设置，预览环境也要单独配置绑定及 secret。

首次部署由维护者初始化公开内容、通过受保护的管理 API 校验发布并导入账号。迁移不自动导入虚拟账号；信息后台可在有账号后查看。演示入口需要另外准备明确标记的 `111111` 账号，不使用学生账号替代。

上线后还需验收 Functions 路由、D1 绑定、会话 cookie、静态安全响应头、深链接刷新、模型回退与实际手机网络访问。自动化验证的是本地环境，不等于已验证云端。

## 试用边界

当前是单教师、单逻辑班级原型。VPS 已配置每日 SQLite 快照；尚无多租户、找回口令、管理员审计、删除界面、自动留存清理或异地备份。迁移和数据恢复需由维护者操作。

代号、学号、作文和答题仍可能关联具体学生，不等于匿名。真实未成年人参与前，按学校及所在地要求确认监护人知情、信息最小化、权限、留存期限、退出删除、模型外发及存储/跨境处理要求。界面确认框不能替代学校或监护人的必要流程。

域名实名、ICP备案、接入备案和实际服务要求，应分别向服务商与主管部门核实。查询无记录、使用某种DNS、没有聊天框或改成子域名，都不足以直接认定无需其他手续。本项目没有完成这些核查，也未提供绕过审核的部署方案。大陆访问质量应实测，不承诺免费额度、秒开、固定成本和可用性。
