// Pure SQL plan shared by local D1 setup and the SQLite initializer.
// Content is schema-checked by the server/importer and by the content tests.
export function columnSeedStatements(columns, now = Date.now()) {
  return columns.flatMap(({ lessons, ...column }) => [
    {
      sql: "INSERT OR IGNORE INTO learning_columns(id,content,created_at) VALUES(?,?,?)",
      values: [column.id, JSON.stringify(column), now],
    },
    ...lessons.map((lesson, index) => ({
      sql: "INSERT OR IGNORE INTO column_lessons(column_id,id,version,sort_order,status,content,created_at) VALUES(?,?,?,?,?,?,?)",
      values: [
        column.id,
        lesson.id,
        lesson.version,
        index,
        lesson.status,
        JSON.stringify(lesson),
        now,
      ],
    })),
  ]);
}
