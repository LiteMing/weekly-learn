import { writeFileSync } from "node:fs";
const point = (x, y) => ({ x, y });
const lesson = (id, title, summary, goals, instruction, robot, previous) => ({
  id,
  version: 1,
  title,
  summary,
  goals,
  status: "draft",
  source_note:
    "项目原创校园网格活动；绝对方向上北下南，非机器人硬件仿真或测距实验。",
  prerequisites: previous ? [previous] : [],
  steps: [
    {
      id: "mission",
      kind: "robot",
      title,
      instruction,
      robot: {
        width: 5,
        height: 4,
        start: point(0, 3),
        target: point(2, 3),
        target_label: "library",
        clue: "The library is next to the gym.",
        obstacles: [],
        landmarks: [
          { ...point(2, 3), label: "library" },
          { ...point(3, 3), label: "gym" },
        ],
        starter_program: [],
        allow_repeat: false,
        require_repeat: false,
        ...robot,
      },
    },
  ],
});
const column = {
  schema_version: 1,
  id: "campus-robot",
  title: "校园机器人",
  subtitle: "读懂位置，给机器人一串指令",
  description:
    "在校园地图里寻找地点、安排路线、修正错误，再试着用重复指令简化路线。",
  category: "兴趣探索",
  subject: "英语 × 算法",
  edition_label: "第一期",
  cover_text: "GO",
  sort_order: 30,
  status: "draft",
  lessons: [
    lesson(
      "find-library",
      "01 找到图书馆",
      "认识指令：一次移动一格。",
      ["看懂 next to", "用方向指令移动两格"],
      "图书馆在体育馆旁边。点两次“向右”，再运行，让机器人停在 library。",
      {},
    ),
    lesson(
      "order-matters",
      "02 指令有先后",
      "同样的方向，顺序不同，结果也可能不同。",
      ["看懂 across from", "按顺序绕过障碍"],
      "机器人要去上方的 art building。先向右走到空地，再向上；灰色格子不能走。",
      {
        target: point(2, 0),
        target_label: "art building",
        clue: "The art building is across from the classroom building.",
        obstacles: [point(0, 2), point(1, 2)],
        landmarks: [
          { ...point(2, 0), label: "art building" },
          { ...point(2, 3), label: "classroom building" },
        ],
      },
      "find-library",
    ),
    lesson(
      "debug-route",
      "03 找出走错的一步",
      "先运行，再修改错误指令。",
      ["理解 debug：找出并修正错误", "利用每一步轨迹检查路线"],
      "程序里藏着一个错误。先运行看看停在哪里，点指令卡上的 × 删除错误步骤，再补上正确方向。",
      {
        target: point(3, 3),
        target_label: "dining hall",
        clue: "There is a dining hall next to the sports field.",
        obstacles: [point(2, 2)],
        landmarks: [
          { ...point(3, 3), label: "dining hall" },
          { ...point(4, 3), label: "sports field" },
        ],
        starter_program: [
          { direction: "right", repeat: 1 },
          { direction: "right", repeat: 1 },
          { direction: "up", repeat: 1 },
        ],
      },
      "order-matters",
    ),
    lesson(
      "repeat-route",
      "04 一条指令，多走几格",
      "用重复减少相同的步骤。",
      ["理解重复的次数", "用至少一个重复指令到达终点"],
      "先向右走 4 格，再向上走 3 格就能到 gym。用指令卡上的 + 设置重复次数，至少合并一组相同方向。",
      {
        target: point(4, 0),
        target_label: "gym",
        clue: "There is a gym in front of the sports field.",
        landmarks: [
          { ...point(4, 0), label: "gym" },
          { ...point(4, 3), label: "sports field" },
        ],
        allow_repeat: true,
        require_repeat: true,
      },
      "debug-route",
    ),
  ],
};
writeFileSync(
  new URL("../content/campus-robot-column.json", import.meta.url),
  JSON.stringify(column, null, 2) + "\n",
);
