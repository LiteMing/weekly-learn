# Roll-call 班级名册离线对接

## 已实现范围

`scripts/rollcall-roster.py` 把 Roll-call 的单班 StudentBundle JSON 转为每周自检的现有账号班级映射。只使用 Python 标准库，不启动或连接两个应用，不写数据库，不创建或重编号账号，不处理口令。

适用场景：教师在本机拥有 Roll-call 名册导出，以及之前印发账号所用的 `其他材料/账号打印单/账号信息_教师保管.json`。两个系统的随机内部 ID 不相同，转换器通过现有印发名册建立明确映射。

## 使用

先在本地 Roll-call 导出目标班级的 StudentBundle JSON。现有接口为 `GET /api/classes/:id/export-student-bundle`，格式：

```json
{
  "class_id": "cls_example",
  "class_name": "班级显示名",
  "students": [
    {
      "student_id": "stu_example",
      "student_no": "990701",
      "name": "本地学生姓名",
      "aliases": []
    }
  ]
}
```

保存到本机受保护目录，例如 `artifacts/rollcall-sample-a.json`，执行：

```powershell
python -X utf8 scripts/rollcall-roster.py `
  --bundle artifacts/rollcall-sample-a.json `
  --class-id sample-a `
  --roster "其他材料/账号打印单/账号信息_教师保管.json" `
  --output artifacts/rollcall-class-sample-a.json
```

第二个合成班级独立导出并再执行一次，明确指定 `--class-id sample-b`。不从显示名或平台账号前缀推测班级。平台显示名由导入时的班级 ID 生成；Roll-call 原班级随机 ID 作为 `external_id` 保留。

输出示例：

```json
{
  "schema_version": 1,
  "classes": [
    {
      "id": "sample-a",
      "name": "sample-a班",
      "external_source": "rollcall",
      "external_id": "cls_example"
    }
  ],
  "students": [
    {
      "id": "990701",
      "class_id": "sample-a",
      "external_source": "rollcall",
      "external_id": "stu_example"
    }
  ]
}
```

该结构面向每周自检的教师班级接口 `POST /api/teacher/classes`，需通过教师登录后的受保护接口提交。本转换器只生成文件，不自动上传或宣称已导入。输出不含姓名、原名册中的 PIN、哈希或别名。

## 匹配与失败处理

1. 只在 `--class-id` 指定的原印发班级中查找。
2. `student_no` 与平台账号字符串精确相同时，优先用账号匹配。同名学生可由已知账号区分。
3. 未命中平台账号时，按姓名做 Unicode NFKC、去空白、英文字母大小写折叠，然后要求本班恰好一人精确命中。不删除标点，不做相似度、拼音、别名或跨班匹配。
4. 已知账号属于另一班时直接失败，不退回同名猜测。重复外部学生 ID、重复非空学号、重复目标账号、源名册重复账号、姓名歧义或未匹配都使整批失败。
5. 原名册及 StudentBundle 严格只读；所有匹配通过后，输出先写临时文件再原子替换。失败不生成部分导入文件，也不覆盖上一次成功输出。

控制台只输出计数和错误类型。失败返回退出码 `2`，并在输出旁生成 `rollcall-class-sample-a.review.local.json` 等本地核对文件；该文件包含需核对的姓名、行号和错误类型，不含口令或哈希，且标明 `not_for_import: true`。不要把核对文件当导入包。成功返回 `0`。上次失败的核对文件不会自动删除，请以本次退出码和成功输出为准。

请将原始 bundle 和核对文件留在 `artifacts/` 等已被 Git 忽略的本地目录。示例名称均为占位内容。转换器允许单班子集映射，只输出本次 bundle 中的学生，不自动删除未列出的成员；是否完成全班导入需对比控制台的 `bundle_students` 与 `source_class_students`。

## 已核对的 Roll-call 代码依据

适配器依据 StudentBundle 的公开字段结构实现。没有连接 Roll-call 服务，也没有读取真实名册或数据库。

- `internal/repository/migrations/001_init.sql:27`：学生与非空学号唯一索引。
- 同文件 `:68` / `:86`：班级、班级成员关系，名册序号与座位属于成员关系。
- 同文件 `:48`：`student_aliases` 支持外部学生引用。
- `internal/http/router.go:47` / `:50` / `:59`：班级列表、单班学生、StudentBundle 导出。
- `internal/service/export.go:5`：导出实现；`internal/service/types.go:346`：输出字段。
- `internal/service/util.go:174`：`cls_...`、`stu_...` 为随机内部 ID，不应覆盖每周自检的现有账号。
- `internal/service/bindings.go:137`：内部 ID、学号、姓名的绑定路径。

无需共享双方 SQLite 文件。名册离线交换也不要求在线学习依赖教师电脑或额外部署 Go 服务。

## 暂未实现

- 不自动从运行中的 Roll-call 拉取或回写名册，也不做定时双向同步。
- 不自动为本地名册新增线上账号，不重置任何学生学习进度。
- 不合并课堂积分与天梯成绩，不自动回流周报。
- Roll-call 现有 `/api/imports/openllm` 能读取 JSON 数组或 `results`，但目前偏工具/作文结果，重复导入会创建新的结果行。未来回流每周自检前，需要设计稳定的学生、学习周、结果类型外部键与专用去重规则，不能宣称现有流程幂等。
- 不在仓库保存真实名册或生产账号清单；只有本地明确提供的 bundle 才进入转换与检查。

## 验证

```powershell
$env:PYTHONDONTWRITEBYTECODE='1'
python -X utf8 -m unittest discover -s tests/ops -p test_rollcall_roster.py -v
```

测试覆盖账号优先、规范化姓名匹配、同名冲突、未知学生、跨班拒绝、外部 ID 和目标账号重复、源名册重复、输出凭证白名单、源文件哈希保持、失败原子性及输入输出路径重叠保护。测试只用临时合成名册，不连接生产服务。
