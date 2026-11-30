// Extensions to the published U3 week. Existing question IDs retain their progress.
export function extendWeek(week, bank) {
  const words = new Map(bank.cards.map((c) => [c.id, c]));
  const choices = [
    [
      "office",
      "Ms Li works in the school ____.（办公室）",
      "office|gym|field|hall",
      "办公室是 office，不是上体育课的 gym。",
    ],
    [
      "drawer",
      "I open the ____ of my desk to get my pencil.（我拉开课桌的抽屉。）",
      "locker|drawer|screen|seat",
      "课桌上可以拉开的小格子是 drawer。",
    ],
    [
      "whiteboard",
      "Our teacher writes on the smart ____.（智能白板）",
      "flag|building|whiteboard|locker",
      "smart whiteboard 合起来表示智能白板。",
    ],
    [
      "sports-field",
      "Where do we run on Sports Day? We run on the ____.（运动场）",
      "bookcase|office|dining hall|sports field",
      "run 是跑步，这里说的是室外运动场 sports field。",
    ],
    [
      "in-front-of",
      "I stand ____ the school gate.（我站在校门前。）",
      "in front of|across from|between|at the back of",
      "校门前用 in front of；across from 表示隔着某处相对。",
    ],
    [
      "across-from",
      "The two buildings face each other on opposite sides of the road. They are ____ each other.",
      "in|across from|between|behind",
      "on opposite sides of the road 表示在路的两侧相对。",
    ],
    [
      "in-the-middle-of",
      "The flag is ____ the field.（旗子在场地正中央。）",
      "behind|next to|in the middle of|across from",
      "正中央是 in the middle of，不是在旁边。",
    ],
    [
      "bookcase",
      "There is ____ old bookcase in this room.",
      "two|a|some|an",
      "只有一个书柜；old 开头是元音音素，用 an。",
    ],
    [
      "locker",
      "Are there two lockers here? Yes, ____.",
      "there are|they do|there is|it is",
      "用 Are there 提问，肯定简答是 Yes, there are。",
    ],
    [
      "screen",
      "I can see the picture on the ____.（我在屏幕上看到图片。）",
      "seat|screen|flag|drawer",
      "显示图片的屏幕是 screen。",
    ],
    [
      "building",
      "This is ____ classroom building. We have English here.（这是我们的教学楼。）",
      "we|us|our|ours",
      "名词 classroom building 前用 our 表示“我们的”。",
    ],
    [
      "gym",
      "My friends ____ to the gym after school.",
      "goes|going|is|go",
      "friends 是多个人，一般现在时用 go。",
    ],
    [
      "notice",
      "Please ____ the notice on the wall.（请把通知张贴在墙上。）",
      "put up|sit down|come in|stand up",
      "把通知贴上去，用 put up。",
    ],
    [
      "corner",
      "The bookcase is in the ____ of the classroom.（书柜在教室内的角落。）",
      "centre|corner|screen|office",
      "in the corner of 表示在某个空间内部的角落。",
    ],
  ];
  const gaps = [
    [
      "locker",
      "教室里有一个储物柜。",
      "There | a | in the classroom.",
      "is/are/am|locker/lockers/flags",
      "a 提示一个，前面用 is，后面用单数 locker。",
    ],
    [
      "bookcase",
      "两个书柜都在教室后部。",
      "The two bookcases | at the | of the classroom.",
      "are/is/am|back/front/centre",
      "两个书柜配 are；at the back of 表示在后部。",
    ],
    [
      "across-from",
      "食堂在运动场对面。",
      "The dining hall | across | the sports field.",
      "is/are/am|from/with/to",
      "一个食堂用 is；across from 两个词连用。",
    ],
    [
      "gym",
      "体育馆和办公室之间有一棵树。",
      "There is a tree | the gym | the office.",
      "between/behind/across|and/or/but",
      "说清两个地点之间，用 between A and B。",
    ],
    [
      "whiteboard",
      "教室里没有智能白板。",
      "There | not a smart | in the classroom.",
      "is/are/am|whiteboard/locker/flag",
      "一个用 is；smart whiteboard 是智能白板。",
    ],
    [
      "drawer",
      "抽屉里有铅笔吗？",
      "| there | pencils in the drawer?",
      "Are/Is/Am|any/a/an",
      "pencils 是多支，问句用 Are there any ...?",
    ],
    [
      "building",
      "那是我的教学楼。我每天都去那里。",
      "That is | classroom building. | go there every day.",
      "my/I/me|I/My/Me",
      "名词前用 my；第二句说谁去，用 I。",
    ],
    [
      "office",
      "这是李老师。她的办公室在楼里。",
      "This | Ms Li. | office is in the building.",
      "is/are/am|Her/She/He",
      "This is 用来介绍一个人；office 前用 Her。",
    ],
    [
      "sports-field",
      "我弟弟放学后在运动场踢足球。",
      "My brother | football on the sports field | school.",
      "plays/play/playing|after/between/across",
      "my brother 是一个人，用 plays；放学后是 after school。",
    ],
    [
      "flag",
      "我们早上升旗。",
      "We | the flag | the morning.",
      "raise/raises/raising|in/on/at",
      "We 后面用 raise；在早上是 in the morning。",
    ],
    [
      "seat",
      "这些是我们的座位。",
      "| are | seats.",
      "These/This/That|our/we/us",
      "seats 是多个，用 These；座位前用 our。",
    ],
    [
      "large",
      "我们的学校很大。里面有两个运动场。",
      "Our school | large. There | two sports fields in it.",
      "is/are/am|are/is/am",
      "一所学校用 is；两个运动场用 are。",
    ],
  ];
  const rotate = (a, n) =>
    a.slice(n % a.length).concat(a.slice(0, n % a.length));
  function make(id, key, prompt, hint, read, extra, mini, solution, foil) {
    const word = words.get("u3-" + key);
    if (!word) throw Error(key);
    const n = Number(id.slice(1));
    const foils = [...words.values()].filter(c=>c.unit === "U3" && c.zh !== word.zh && c.kind === word.kind);
    return {
      id: "u3w2_" + id,
      tag: word.en,
      prompt,
      scaffold_hint: hint,
      explanation: read + " " + hint,
      source_note: week.stage1_base[0].source_note,
      support: {
        word_ids: [word.id],
        reading_hint: read + "\n" + hint,
        checks: [
          {
            prompt: `${word.en} 的意思是？`,
            options: rotate([word.zh, foils[n % foils.length].zh], n),
            answer: word.zh,
            explanation: `${word.en} 表示${word.zh}。`,
          },
          {
            prompt: mini,
            options: rotate([solution, foil], id.length % 2),
            answer: solution,
            explanation: hint,
          },
        ],
      },
      ...extra,
    };
  }
  choices.forEach(([key, prompt, list, hint], i) => {
    const options = list.split("|"),
      answer = options[i % 4],
      read = prompt.split("（")[0].replace("____", answer).trim();
    week.stage1_base.push(
      make(
        "c" + (7 + i),
        key,
        prompt,
        hint,
        read,
        { type: "choice", options, answer },
        prompt,
        answer,
        options.find((o) => o !== answer),
      ),
    );
  });
  // Keep the old concepts/IDs and support tasks; the same sentences are now completed in two gaps.
  const converted = [
    {
      segments: ["There ", " a library ", " the gym."],
      options: [
        ["are", "is", "am"],
        ["next to", "between", "across"],
      ],
      answer: ["is", "next to"],
    },
    {
      segments: ["", " there any books ", " the bookcase?"],
      options: [
        ["Is", "Are", "Am"],
        ["between", "across", "in"],
      ],
      answer: ["Are", "in"],
    },
  ];
  week.stage2_grammar.slice(-2).forEach((q, i) => {
    delete q.tokens;
    Object.assign(q, converted[i], {
      type: "cloze",
      tag: i ? "There be 问句" : "校园方位",
    });
  });
  gaps.forEach(([key, prompt, line, lists, hint], i) => {
    const segments = line.split("|"),
      opts = lists.split("|").map((s) => s.split("/")),
      answer = opts.map((o) => o[0]),
      read = segments.map((s, j) => s + (answer[j] ?? "")).join("");
    week.stage2_grammar.push(
      make(
        "g" + (7 + i),
        key,
        prompt,
        hint,
        read,
        {
          type: "cloze",
          segments,
          options: opts.map((o, j) => rotate(o, i + j)),
          answer,
        },
        segments[0] + "____" + segments[1] + answer[1] + segments[2],
        answer[0],
        opts[0][1],
      ),
    );
  });
  week.memory_required_count = 20;
  week.targets[3] = "读懂简短校园介绍，用词块补全校园描述。";
}
