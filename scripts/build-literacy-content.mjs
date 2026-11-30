import { writeFileSync } from "node:fs";
import { pronunciationColumn } from "./pronunciation-content.mjs";

// Original draft lessons for local teacher review. Change the lesson version
// when revising material that already has saved progress.
const root = "/media/columns/english-start/v1/";
const clip = (name, label, text, meaning) => ({
  label,
  text,
  ...(meaning ? { meaning } : {}),
  src: `${root}${name}.mp3`,
});
const sound = (letter) => clip(`sound-${letter}`, "词里的声音", letter);
const name = (letter) =>
  clip(`name-${letter}`, "字母的名称", `${letter.toUpperCase()} ${letter}`);
const word = (en, zh) => clip(`word-${en.toLowerCase()}`, "读这个词", en, zh);
const explain = (id, title, instruction, paragraphs, extra = {}) => ({
  id,
  kind: "explain",
  title,
  instruction,
  paragraphs,
  ...extra,
});
const listen = (
  id,
  title,
  clips,
  instruction = "点声音听一听，再跟着读。想多听几次都可以。",
) => ({ id, kind: "listen", title, instruction, clips });
const choice = (
  id,
  title,
  prompt,
  options,
  answer,
  hint,
  explanation,
  clips,
) => ({
  id,
  kind: "practice",
  title,
  instruction: "点选你的答案。",
  question: {
    id,
    type: "choice",
    prompt,
    options,
    answer,
    tag: "读写起步",
    scaffold_hint: hint,
    explanation,
    source_note: "原创教学练习，待任课教师核验",
  },
  ...(clips ? { clips } : {}),
});
const paper = (id, letters, samples, extra) => ({
  id,
  kind: "paper",
  title: "拿出纸笔，写一写",
  instruction: "找一张纸和一支笔。可以先看上面的写法，再慢慢写。",
  letters,
  tasks: [
    { mode: "copy", instruction: "看着范字，每个写一次。", sample: samples[0] },
    {
      mode: "copy",
      instruction: "看着这个词或句子，照着写一次。",
      sample: samples[1],
    },
    {
      mode: "cover",
      instruction: "遮住范字，试着写一次；想不起来可以回来再看。",
      sample: samples[1],
    },
    ...(extra ? [extra] : []),
  ],
});
const letters = (id, title, chars, paragraphs) =>
  explain(id, title, "点一个字母，看它怎么写。", paragraphs, {
    letters: chars,
  });
const vocabulary = (id, en, zh, picture, paragraphs = []) =>
  explain(
    id,
    `认识 ${en}`,
    "先弄懂意思，再看着字把它读出来。",
    [`${en}：${zh}。`, ...paragraphs],
    { example: { en, zh }, picture },
  );
const lesson = (id, title, summary, goals, steps) => ({
  id,
  version: 1,
  title,
  summary,
  goals,
  status: "draft",
  source_note:
    "原创零起点读写草案；音频为本地离线语音合成，字形为原创 SVG 示范。声音、写法、词义与教学顺序待任课教师核验。",
  prerequisites: [],
  steps,
});
const lessons = [
  lesson(
    "first-letters",
    "从 m、a、t 开始",
    "认识第一组字母，读一个词，亲手写一写。",
    [
      "认出 m/a/t 和它们的大写",
      "跟着示范读 mat，知道它的意思",
      "用笔写出教过的字母",
    ],
    [
      explain(
        "start",
        "从这三个字母开始",
        "准备好声音，再找一张纸和一支笔。",
        [
          "英语由字母组成。字母可以拼成一个词，词和词之间要留空。",
          "这节先认识 m、a、t。顺着页面一步步来，没记住就回看。",
        ],
        { example: { en: "m   a   t", zh: "三个字母" } },
      ),
      letters(
        "letter-shapes",
        "认一认，看怎么写",
        ["m", "M", "a", "A", "t", "T"],
        [
          "M 和 m 是同一个字母的大写和小写。A/a、T/t 也是这样。",
          "看四条线的位置，再用手在空中跟着比画一下。",
        ],
      ),
      listen(
        "letter-sounds",
        "名称和词里的声音",
        [name("m"), sound("m"), name("a"), sound("a"), name("t"), sound("t")],
        "字母有自己的名称，在词里还会发出声音。两种都听一听，不用背声音符号。",
      ),
      choice(
        "match-m",
        "找一找",
        "小写 m 对应哪个大写字母？",
        ["A", "M", "T"],
        "M",
        "回看刚才的 M/m，注意它们中间的形状。",
        "M 和 m 是同一个字母的大写和小写。",
      ),
      vocabulary("meet-mat", "mat", "垫子", "mat", [
        "把刚才学过的三个声音连起来，听一听 mat。不要把三个字母的名称连读成词。",
      ]),
      listen("read-mat", "把声音连起来", [
        sound("m"),
        sound("a"),
        sound("t"),
        word("mat", "垫子"),
      ]),
      choice(
        "mat-meaning",
        "读词，想意思",
        "mat 是什么？",
        ["垫子", "地图"],
        "垫子",
        "想一想刚才门口那块垫子的图。",
        "mat 的意思是垫子。再看一眼这个词，读给自己听。",
      ),
      paper("write-mat", ["m", "a", "t"], ["m  a  t", "mat"]),
    ],
  ),
  lesson(
    "meet-s",
    "加入 s，认识 Sam",
    "复习旧字母，学会一个新字母和一个名字。",
    ["认出 s/S", "读出已经教过的 mat 和 Sam", "写 s/S 和 Sam"],
    [
      explain(
        "recall",
        "先想起上次的三个",
        "看着字母，试着读一读。需要时去上一课再听。",
        ["我们已经见过 m、a、t，也见过 mat（垫子）。这次加入 s。"],
        { example: { en: "m  a  t → mat", zh: "从字母到一个词" } },
      ),
      letters(
        "letter-s",
        "认识 s 和 S",
        ["s", "S"],
        ["s 和 S 的形状很像，大小和占格不同。"],
      ),
      listen("sound-s", "听一听 s", [name("s"), sound("s")]),
      vocabulary("meet-sam", "Sam", "人名：Sam", "person", [
        "Sam 是一个人的名字。英文人名开头用大写字母，这里先记住大写 S。",
      ]),
      listen("read-sam", "读两个教过的词", [
        word("Sam", "人名"),
        word("mat", "垫子"),
      ]),
      choice(
        "hear-sam",
        "听声音，找词",
        "声音里读的是哪个词？",
        ["mat", "Sam"],
        "Sam",
        "再听一次，留意开头的声音。",
        "读的是 Sam，开头是 s 的声音。",
        [word("Sam", "人名")],
      ),
      paper("write-sam", ["s", "S"], ["s  S  m  a  t", "Sam"]),
    ],
  ),
  lesson(
    "meet-p",
    "加入 p，读懂 map",
    "分清两个很像的短词，也看清字母的方向。",
    ["认出并写出 p/P", "知道 map 是地图", "比较 mat 和 map 的结尾"],
    [
      letters(
        "letter-p",
        "认识 p 和 P",
        ["p", "P"],
        ["小写 p 的竖要向下伸。看清方向和占格，再慢慢写。"],
      ),
      listen("sound-p", "听一听 p", [name("p"), sound("p")]),
      vocabulary("meet-map", "map", "地图", "map", [
        "前面两个声音和 mat 一样，结尾换成了 p。",
      ]),
      listen("compare-map-mat", "结尾变了，词也变了", [
        word("map", "地图"),
        word("mat", "垫子"),
      ]),
      choice(
        "choose-map",
        "看意思，找词",
        "哪个词是“地图”？",
        ["mat", "Sam", "map"],
        "map",
        "地图是 map。留意最后一个字母的长竖。",
        "map 是地图，mat 是垫子。它们最后一个字母不同。",
      ),
      choice(
        "hear-map",
        "听声音，找词",
        "这次听到的是哪个词？",
        ["map", "mat"],
        "map",
        "再听一次结尾，把两个词对照着看。",
        "读的是 map，结尾是 p 的声音。",
        [word("map", "地图")],
      ),
      paper("write-map", ["p", "P"], ["p  P  m  a", "map"]),
    ],
  ),
  lesson(
    "meet-i",
    "加入 i，读出 sit",
    "认识一个动作，让字形、声音和意思连起来。",
    ["认出 i/I", "知道 sit 表示坐、坐下", "看着已教字母读 sit 并试着写"],
    [
      letters(
        "letter-i",
        "认识 i 和 I",
        ["i", "I"],
        ["小写 i 上面的点别漏掉。大写 I 没有这个点。"],
      ),
      listen(
        "sound-i",
        "名称和词里的声音",
        [name("i"), sound("i")],
        "先听字母名称，再听它在接下来这个词里的声音。两种声音不同。",
      ),
      vocabulary("meet-sit", "sit", "坐；坐下", "sit", [
        "可以一边说 sit，一边做坐下的动作。",
      ]),
      listen("read-sit", "把三个声音连起来", [
        sound("s"),
        sound("i"),
        sound("t"),
        word("sit", "坐；坐下"),
      ]),
      choice(
        "sit-meaning",
        "看词，想动作",
        "sit 表示什么？",
        ["坐；坐下", "地图", "垫子"],
        "坐；坐下",
        "想起刚才坐下的动作，再读一次 sit。",
        "sit 表示坐、坐下。可以边读边做动作。",
      ),
      paper("write-sit", ["i", "I"], ["i  I  s  t", "sit"], {
        mode: "dictation",
        instruction: "最后试一次：只听声音，把这个教过的词写出来。",
        sample: "sit",
        clip: word("sit", "坐；坐下"),
      }),
    ],
  ),
  lesson(
    "meet-n",
    "加入 n，看清 m 和 n",
    "再学一个字母，用少量新词练习听、读和写。",
    [
      "比较 m 和 n 的形状",
      "认识 man 和 pin 的意思与读音",
      "尝试遮住范词写一个词",
    ],
    [
      letters(
        "letter-n",
        "认识 n 和 N",
        ["n", "N", "m", "M"],
        ["对照 m 和 n 的弯，看清楚再写。先读、先写慢一点都可以。"],
      ),
      listen("sound-n", "听一听 n", [name("n"), sound("n")]),
      vocabulary("meet-man", "man", "成年男子", "person"),
      listen("read-man", "读出 man", [
        sound("m"),
        sound("a"),
        sound("n"),
        word("man", "成年男子"),
      ]),
      vocabulary("meet-pin", "pin", "大头针", "pin"),
      listen("read-pin", "再读一个词", [
        sound("p"),
        sound("i"),
        sound("n"),
        word("pin", "大头针"),
      ]),
      choice(
        "pin-meaning",
        "读词，想意思",
        "pin 是什么？",
        ["地图", "大头针", "垫子"],
        "大头针",
        "想起刚才带圆头、细针身的物品。",
        "pin 是大头针。试着把 p、i、n 的声音连起来。",
      ),
      paper("write-n", ["n", "N", "m"], ["n  N  m", "man"], {
        mode: "copy",
        instruction: "还有余力的话，再照着写一次 pin。",
        sample: "pin",
      }),
    ],
  ),
  lesson(
    "first-sentence",
    "读写第一句：I am Sam.",
    "把已经学过的词用起来，完成一句自我介绍。",
    [
      "听懂并读出 I am Sam.",
      "区分独立单词 I 和词中的 i",
      "写句子时留空格、用大写和句号",
    ],
    [
      explain(
        "meet-i-word",
        "这个 I 是一个词",
        "听下面的示范，再试着用它说“我”。",
        ["单独的 I 表示“我”，总是用大写。它的读音和 sit 中的 i 不同。"],
        { example: { en: "I", zh: "我" } },
      ),
      listen("read-i-am", "认识 I 和 am", [
        word("I", "我"),
        word("am", "在 I am 中搭配表达“我是”"),
        word("Sam", "人名"),
      ]),
      explain(
        "meet-sentence",
        "把它们连成一句话",
        "先听懂意思，再跟着说。",
        [
          "I am Sam. 表示“我是 Sam”。这里 am 跟 I 搭配。",
          "词和词之间留空格，I 和人名 Sam 的开头大写，句末放一个句号。",
        ],
        { example: { en: "I am Sam.", zh: "我是 Sam。" } },
      ),
      listen("read-sentence", "跟着读，再独立读", [
        clip("sentence-i-am-sam", "读这句话", "I am Sam.", "我是 Sam。"),
      ]),
      {
        id: "sentence-capitals",
        kind: "practice",
        title: "把这句话补完整",
        instruction: "先选句首，再选人名开头。",
        question: {
          id: "sentence-capitals",
          type: "cloze",
          prompt: "我是 Sam。",
          tag: "短句读写",
          segments: ["", " am ", "."],
          options: [
            ["I", "i"],
            ["sam", "Sam"],
          ],
          answer: ["I", "Sam"],
          scaffold_hint: "“我”这个单词要大写，人名 Sam 的开头也要大写。",
          explanation:
            "I am Sam. 中的 I 和 Sam 开头要大写，词间留空格，最后用句号。",
          source_note: "原创教学练习，待任课教师核验",
        },
      },
      paper("write-sentence", ["I", "S"], ["I  am  Sam", "I am Sam."], {
        mode: "dictation",
        instruction: "能跟着读了，再试着只听声音写一次。",
        sample: "I am Sam.",
        clip: clip("sentence-i-am-sam", "听写示范", "I am Sam."),
      }),
    ],
  ),
];
const columns = [
  {
    schema_version: 1,
    id: "english-start",
    title: "英语起步",
    subtitle: "从字母，到自己读写第一句话。",
    description:
      "认识字母，听清声音，把词读出来，再拿起笔写一写。每次走一小步，按自己的节奏继续。",
    category: "基础读写",
    subject: "英语",
    edition_label: "第一期 · 字母与第一句话",
    cover_text: "Aa",
    status: "draft",
    lessons,
  },
  pronunciationColumn,
];
writeFileSync(
  new URL("../content/learning-columns.json", import.meta.url),
  JSON.stringify(columns, null, 2) + "\n",
);
console.log(
  `Prepared ${columns.length} local draft columns: ${lessons.length} literacy and ${pronunciationColumn.lessons.length} pronunciation lessons.`,
);
