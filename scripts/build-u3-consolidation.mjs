import { extendWeek } from "./extend-u3-week.mjs";
import { readFileSync, writeFileSync } from "node:fs";

// Original practice material. Check against the class's physical textbook before publication.
const source = "项目原创巩固题；按任课教师提供的进度编排，非教材逐字摘录";
const check = (prompt, options, answer, explanation) => ({
  prompt,
  options,
  answer,
  explanation,
});
const support = (word_ids, reading_hint, checks) => ({
  word_ids,
  reading_hint,
  checks,
});
const make = (
  id,
  tag,
  prompt,
  answer,
  scaffold_hint,
  explanation,
  extra,
  help,
  scope = "Section A",
) => ({
  id: `u3w2_${id}`,
  tag,
  prompt,
  answer,
  scaffold_hint,
  explanation,
  source_note: `${source} · ${scope}`,
  support: help,
  ...extra,
});
const choice = (options) => ({ type: "choice", options });
const cloze = (segments, options) => ({ type: "cloze", segments, options });
const order = (tokens) => ({ type: "order", tokens });
const week = {
  schema_version: 1,
  week_id: "2026-G7-U3-W2-r1",
  unit_title: "Unit 3 · My School",
  week_label: "U3 · 巩固周",
  edition_note: "人教版七上主题原创练习，待对照本班教材核定",
  source_status: "demo",
  source_reference: source,
  focus_summary:
    "先认词，再读句子：巩固 Section A 和旧知，初步读懂 Section B 的校园介绍。",
  targets: [
    "认出校园地点和常用方位词块",
    "分清 There is / There are，并补全问答",
    "复习 be、物主代词和第三人称单数",
    "读懂简短校园介绍，并排出两个短句",
  ],
  learning_support: true,
  memory_unit: "U3",
  memory_required_count: 12,
  memory_priority_ids: [
    "u3-dining-hall",
    "u3-gym",
    "u3-sports-field",
    "u3-building",
    "u3-in-front-of",
    "u3-across-from",
    "u3-in-the-middle-of",
    "u3-locker",
    "u3-drawer",
    "u3-whiteboard",
    "u3-bookcase",
    "u3-at-the-back-of",
  ],
  study_plan: {
    study_week: 9,
    textbook_progress: "Unit 3 · Section A 巩固；Section B 开头",
    knowledge_points: [
      "校园地点与方位",
      "There be 陈述与问答",
      "旧知：be、物主代词、likes",
      "Section B：简短校园介绍",
    ],
  },
  stage1_base: [
    make(
      "c1",
      "校园地点",
      "We have lunch in the ______.\n我们在这里吃午饭。",
      "dining hall",
      "lunch 是午饭。想想大家一起吃饭的地方。",
      "dining hall 是食堂。gym 是体育馆，sports field 是运动场。",
      choice(["gym", "dining hall", "sports field", "classroom building"]),
      support(
        ["u3-dining-hall", "u3-gym"],
        "We / have lunch / in the dining hall.\n我们 / 吃午饭 / 在食堂。",
        [
          check(
            "have lunch 的意思是？",
            ["吃午饭", "上体育课"],
            "吃午饭",
            "have lunch 是吃午饭。",
          ),
          check(
            "We have lunch in the dining hall. 这句话告诉我们什么？",
            ["吃饭的地点", "午饭的颜色"],
            "吃饭的地点",
            "in the dining hall 告诉我们在食堂。",
          ),
        ],
      ),
    ),
    make(
      "c2",
      "方位：next to",
      "Look at the map. The library is ______ the gym.",
      "next to",
      "找一找 library 和 gym，中间隔着马路吗？",
      "library 与 gym 紧挨着，用 next to。隔着马路的对面才用 across from。",
      {
        ...choice(["across from", "at the back of", "next to", "in"]),
        scene: "campus",
      },
      support(
        ["u2-next-to", "u3-across-from"],
        "The library / is next to / the gym.\n图书馆 / 紧挨着 / 体育馆。",
        [
          check(
            "next to 表示哪种位置？",
            ["紧挨着", "在……里面"],
            "紧挨着",
            "next to 表示在旁边、紧挨着。",
          ),
          check(
            "A is next to B. 说明 A 和 B 怎样？",
            ["挨在一起", "一定隔着一条路"],
            "挨在一起",
            "先确定两处地点，再看它们的位置关系。",
          ),
        ],
      ),
    ),
    make(
      "c3",
      "There are：多个东西",
      "There ______ two lockers in our classroom.",
      "are",
      "看横线后面的 two lockers，是一个还是两个？",
      "two lockers 是两个储物柜。说某处有多个东西，用 There are。",
      choice(["is", "are", "am", "has"]),
      support(
        ["u3-locker", "u3-drawer"],
        "There are / two lockers / in our classroom.\n有 / 两个储物柜 / 在我们的教室里。",
        [
          check(
            "two lockers 是几个储物柜？",
            ["一个", "两个"],
            "两个",
            "two 是两个，lockers 的 s 也提示有多个。",
          ),
          check(
            "说教室里有两张桌子：There ______ two desks.",
            ["are", "is"],
            "are",
            "two desks 是多个，用 are。",
          ),
        ],
      ),
    ),
    make(
      "c4",
      "旧知：他喜欢什么",
      "My brother ______ ping-pong every day.",
      "plays",
      "My brother 是他一个人。后面的动作词需要怎样变化？",
      "My brother 表示他一个人；一般现在时的 play 要变成 plays。",
      choice(["play", "plays", "is play", "are"]),
      support(
        ["u2-play-ping-pong", "u2-every-day"],
        "My brother / plays ping-pong / every day.\n我哥哥 / 打乒乓球 / 每天。",
        [
          check(
            "My brother 可以换成哪个词？",
            ["He", "They"],
            "He",
            "哥哥是他一个人，可以用 He。",
          ),
          check(
            "He ______ ping-pong.",
            ["plays", "play"],
            "plays",
            "说他平时做的动作，play 后加 s。",
          ),
        ],
      ),
      "旧知复习",
    ),
    make(
      "c5",
      "旧知：these 与 be",
      "These ______ my books.",
      "are",
      "These 是“这些”，后面 books 也是多本。",
      "These are my books. 表示“这些是我的书”。these 与多个东西相配，用 are。",
      choice(["am", "is", "are", "be"]),
      support(
        ["u1-classmate", "u3-bookcase"],
        "These / are / my books.\n这些 / 是 / 我的书。",
        [
          check(
            "These 指的是？",
            ["这些", "这个"],
            "这些",
            "this 是这个，these 是这些。",
          ),
          check(
            "These ______ my classmates.",
            ["are", "is"],
            "are",
            "这些同学是多个人，用 are。",
          ),
        ],
      ),
      "旧知复习",
    ),
    make(
      "c6",
      "Section B：读校园介绍",
      "Our school is large. There is a gym and a sports field.\nWhich place can you find at this school?",
      "a gym",
      "先找 There is 后面列出的地点。",
      "原文直接提到了 a gym 和 a sports field；a dining hall 没有在这段话里出现。",
      choice(["a dining hall", "a gym", "a zoo", "a shop"]),
      support(
        ["u3-large", "u3-sports-field"],
        "Our school is large. / There is a gym and a sports field.\n我们的学校很大。/ 有一个体育馆和一个运动场。",
        [
          check(
            "large 在这段话里表示？",
            ["大的", "小的"],
            "大的",
            "large 表示大的。",
          ),
          check(
            "There is a gym. 这句话告诉我们？",
            ["学校里有什么", "体育馆是什么颜色"],
            "学校里有什么",
            "There is 后面说这里有什么。",
          ),
        ],
      ),
      "Section B 入门",
    ),
  ],
  stage2_grammar: [
    make(
      "g1",
      "There be 问答",
      "图书馆旁边有一个体育馆吗？\n有的。",
      ["Is", "is"],
      "a gym 是一个体育馆；问句和简短回答里的 be 要对应。",
      "Is there a gym next to the library? Yes, there is. 询问一个东西用 Is there，肯定回答用 there is。",
      cloze(
        ["", " there a gym next to the library? Yes, there ", "."],
        [
          ["Are", "Is", "Do"],
          ["are", "have", "is"],
        ],
      ),
      support(
        ["u3-gym", "u2-next-to"],
        "Is there / a gym / next to the library?\n有没有 / 一个体育馆 / 在图书馆旁边？",
        [
          check(
            "a gym 表示？",
            ["一个体育馆", "几个体育馆"],
            "一个体育馆",
            "a 提示是一个。",
          ),
          check(
            "Is there a gym? 肯定回答选哪句？",
            ["Yes, there is.", "Yes, there are."],
            "Yes, there is.",
            "用 is 提问，这里的简短回答也用 is。",
          ),
        ],
      ),
    ),
    make(
      "g2",
      "There are 与方位",
      "教室里有两个储物柜，它们在书柜旁边。",
      ["are", "next to"],
      "two lockers 是多个；“旁边”是 next to。",
      "There are two lockers next to the bookcase. 多个东西用 are，next to 表示在旁边。",
      cloze(
        ["There ", " two lockers ", " the bookcase."],
        [
          ["is", "are", "has"],
          ["across from", "next to", "under"],
        ],
      ),
      support(
        ["u3-locker", "u3-bookcase"],
        "There are / two lockers / next to the bookcase.\n有 / 两个储物柜 / 在书柜旁边。",
        [
          check(
            "two lockers 应该与哪个词搭配？",
            ["are", "is"],
            "are",
            "两个储物柜是多个，用 are。",
          ),
          check(
            "next to the bookcase 表示？",
            ["在书柜旁边", "在书柜里面"],
            "在书柜旁边",
            "next to 是在旁边，不是里面。",
          ),
        ],
      ),
    ),
    make(
      "g3",
      "旧知：is 与 her",
      "这是我的朋友，她叫 Emma。",
      ["is", "Her"],
      "my friend 在这里是一个人；后一句是“她的名字”。",
      "My friend is Emma. Her name is Emma. 一个朋友用 is；说她的名字用 Her name。",
      cloze(
        ["My friend ", " Emma. ", " name is Emma."],
        [
          ["are", "is", "am"],
          ["She", "His", "Her"],
        ],
      ),
      support(
        ["u1-classmate", "u1-first-name"],
        "My friend is Emma. / Her name is Emma.\n我的朋友是 Emma。/ 她的名字是 Emma。",
        [
          check(
            "my friend 这里说的是？",
            ["一个朋友", "很多朋友"],
            "一个朋友",
            "没有复数 s，这里是一个朋友。",
          ),
          check(
            "“她的名字”选哪个？",
            ["Her name", "She name"],
            "Her name",
            "她是 she，她的用 her。",
          ),
        ],
      ),
      "旧知复习",
    ),
    make(
      "g4",
      "旧知：have 与 our",
      "我们有一个很大的教室。我们的教室很漂亮。",
      ["have", "Our"],
      "We 后面表示拥有用 have；“我们的”是 Our。",
      "We have a large classroom. Our classroom is nice. we 是我们，our 是我们的。",
      cloze(
        ["We ", " a large classroom. ", " classroom is nice."],
        [
          ["has", "have", "is"],
          ["We", "Our", "Us"],
        ],
      ),
      support(
        ["u3-large", "u3-building"],
        "We have / a large classroom. / Our classroom / is nice.\n我们有 / 一间大教室。/ 我们的教室 / 很漂亮。",
        [
          check(
            "We have a classroom. 中 We have 是？",
            ["我们有", "他有"],
            "我们有",
            "We 是我们，have 是有。",
          ),
          check(
            "“我们的教室”应该选？",
            ["Our classroom", "We classroom"],
            "Our classroom",
            "名词 classroom 前表示我们的，用 Our。",
          ),
        ],
      ),
      "旧知复习",
    ),
    make(
      "g5",
      "between ... and ...",
      "看地图：体育馆在图书馆和美术楼之间。",
      ["between", "and"],
      "先在上排找到 gym，两边分别是什么？",
      "The gym is between the library and the art building. between ... and ... 把两边的地点连起来。",
      {
        ...cloze(
          ["The gym is ", " the library ", " the art building."],
          [
            ["between", "across from", "in"],
            ["but", "and", "of"],
          ],
        ),
        scene: "campus",
      },
      support(
        ["u3-gym", "u3-building"],
        "The gym / is between / the library and the art building.\n体育馆 / 在……之间 / 图书馆和美术楼。",
        [
          check(
            "between A and B 中，一共提到了两边的几个地点？",
            ["两个", "一个"],
            "两个",
            "A 和 B 是两边的两个地点。",
          ),
          check(
            "between the library ______ the gym",
            ["and", "of"],
            "and",
            "between 与 and 搭配，表示在两者之间。",
          ),
        ],
      ),
    ),
    make(
      "g6",
      "Section B：补全介绍",
      "我们的学校很大，里面有一个体育馆。",
      ["is", "is"],
      "Our school 是一个学校；a gym 是一个体育馆。",
      "Our school is large. There is a gym in it. 两处都在说一个事物，用 is。",
      cloze(
        ["Our school ", " large. There ", " a gym in it."],
        [
          ["are", "is", "am"],
          ["are", "have", "is"],
        ],
      ),
      support(
        ["u3-large", "u3-gym"],
        "Our school is large. / There is a gym in it.\n我们的学校很大。/ 里面有一个体育馆。",
        [
          check(
            "Our school is large. 说的是？",
            ["学校很大", "体育馆很小"],
            "学校很大",
            "这一句介绍学校的大小。",
          ),
          check(
            "There ______ a gym in it.",
            ["is", "are"],
            "is",
            "a gym 是一个体育馆，用 is。",
          ),
        ],
      ),
      "Section B 入门",
    ),
    make(
      "o1",
      "短句组句：校园方位",
      "图书馆在体育馆旁边。",
      ["There is", "a library", "next to", "the gym."],
      "先说“有一个图书馆”，再说在哪里。",
      "There is a library next to the gym. There is 表示这里有，next to the gym 说清位置。",
      order(["the gym.", "next to", "There is", "a library"]),
      support(
        ["u2-next-to", "u3-gym"],
        "There is / a library / next to / the gym.\n有 / 一个图书馆 / 在……旁边 / 体育馆。",
        [
          check(
            "先说“有一个图书馆”，应选？",
            ["There is a library", "A library there is"],
            "There is a library",
            "先用 There is 说这里有，再接地点。",
          ),
          check(
            "说“在体育馆旁边”，应选？",
            ["next to the gym", "the gym next to"],
            "next to the gym",
            "next to 放在地点 the gym 前面。",
          ),
        ],
      ),
    ),
    make(
      "o2",
      "短句组句：有没有",
      "书柜里有书吗？",
      ["Are there", "any books", "in", "the bookcase", "?"],
      "books 是多本；先找提问的开头，再找“在书柜里”。",
      "Are there any books in the bookcase? 询问多个东西用 Are there；in the bookcase 表示在书柜里。",
      order(["the bookcase", "any books", "?", "Are there", "in"]),
      support(
        ["u3-bookcase", "u3-locker"],
        "Are there / any books / in the bookcase?\n有没有 / 一些书 / 在书柜里？",
        [
          check(
            "询问“有没有多本书”，开头选？",
            ["Are there", "Is there"],
            "Are there",
            "books 是多个，用 Are there。",
          ),
          check(
            "“在书柜里”的顺序是？",
            ["in the bookcase", "the bookcase in"],
            "in the bookcase",
            "先放 in，再接 the bookcase。",
          ),
        ],
      ),
    ),
  ],
  stage3_challenge: {
    title: "介绍校园一角",
    prompt:
      "用三句话介绍校园的一角。说说有什么、在哪里；用上 There is / There are 和一个方位词块。",
    min_sentences: 3,
    required_keywords: [
      "next to",
      "across from",
      "in front of",
      "between",
      "at the back of",
    ],
    target_phrases: ["There is", "There are"],
  },
};
extendWeek(
  week,
  JSON.parse(
    readFileSync(
      new URL("../content/vocabulary.json", import.meta.url),
      "utf8",
    ),
  ),
);
writeFileSync(
  new URL("../content/u3-consolidation-week.json", import.meta.url),
  JSON.stringify(week, null, 2) + "\n",
);
