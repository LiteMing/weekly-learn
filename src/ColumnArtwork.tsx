import { useId, useState } from "react";
import { RotateCcw } from "lucide-react";
import type { GuideLetter } from "../shared/columns";

// Original monoline writing models. Four lines: ascender, x-height, baseline, descender.
const strokes: Record<GuideLetter, string[]> = {
  m: [
    "M20 73V43",
    "M20 54C20 38 45 38 45 55V73",
    "M45 54C45 38 70 38 70 55V73",
  ],
  M: ["M19 73V17", "M19 17L46 53L73 17", "M73 17V73"],
  a: [
    "M67 58C67 49 59 43 47 43C35 43 27 49 27 58C27 67 35 73 47 73C59 73 67 67 67 58Z",
    "M67 43V73",
  ],
  A: ["M18 73L46 17L74 73", "M29 51H63"],
  t: ["M43 24V63C43 76 55 76 61 68", "M28 44H63"],
  T: ["M19 18H75", "M47 18V73"],
  s: ["M65 47C52 36 30 42 32 51C34 61 65 55 65 65C65 79 40 78 28 68"],
  S: ["M72 25C56 9 23 15 25 34C27 52 73 42 73 59C73 80 39 82 21 65"],
  p: ["M28 44V99", "M28 55C35 35 68 39 69 58C70 78 37 80 28 65"],
  P: ["M25 74V18", "M25 18H48C81 18 81 48 48 48H25"],
  i: ["M47 45V73", "M47 31V32"],
  I: ["M27 18H67", "M47 18V73", "M27 73H67"],
  n: ["M25 73V43", "M25 56C30 37 65 37 65 56V73"],
  N: ["M23 73V18", "M23 18L70 73", "M70 73V18"],
};

export function LetterModel({
  letter,
  animate = false,
  labelled = true,
}: {
  letter: GuideLetter;
  animate?: boolean;
  labelled?: boolean;
}) {
  const id = useId();
  return (
    <svg
      viewBox="0 0 96 116"
      className={`letter-model${animate ? " is-playing" : ""}`}
      role={labelled ? "img" : undefined}
      aria-label={labelled ? `${letter} 的四线格写法` : undefined}
      aria-hidden={!labelled || undefined}
    >
      <defs>
        <pattern id={id} width="96" height="116" patternUnits="userSpaceOnUse">
          <path
            d="M0 17H96 M0 44H96 M0 73H96 M0 100H96"
            fill="none"
            stroke="#c9d5d5"
            strokeWidth="0.7"
          />
          <path d="M0 73H96" stroke="#7faaa3" strokeWidth="1.1" />
        </pattern>
      </defs>
      <rect width="96" height="116" fill={`url(#${id})`} />
      {strokes[letter].map((d, i) => (
        <g key={i}>
          <path
            d={d}
            fill="none"
            stroke="#dce9e5"
            strokeWidth="4"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <path
            className="letter-stroke"
            d={d}
            pathLength="1"
            fill="none"
            stroke="currentColor"
            strokeWidth="3.3"
            strokeLinecap="round"
            strokeLinejoin="round"
            style={{ animationDelay: `${i * 0.85}s` }}
          />
        </g>
      ))}
    </svg>
  );
}

export function LetterGuide({ letters }: { letters: GuideLetter[] }) {
  const [letter, setLetter] = useState(letters[0]);
  const [play, setPlay] = useState(0);
  return (
    <div className="letter-guide">
      <div className="letter-picker" role="group" aria-label="选择书写字母">
        {letters.map((char) => (
          <button
            key={char}
            aria-pressed={char === letter}
            onClick={() => {
              setLetter(char);
              setPlay((n) => n + 1);
            }}
            className={char === letter ? "selected" : ""}
          >
            {char}
            <span>{char === char.toUpperCase() ? "大写" : "小写"}</span>
          </button>
        ))}
      </div>
      <div className="letter-demonstration">
        <LetterModel key={`${letter}-${play}`} letter={letter} animate />
      </div>
      <button
        className="column-text-button"
        onClick={() => setPlay((n) => n + 1)}
      >
        <RotateCcw size={15} />
        重看写法
      </button>
    </div>
  );
}

export function WordPicture({
  kind,
}: {
  kind: "mat" | "map" | "sit" | "person" | "pan" | "pin";
}) {
  return (
    <svg
      className="word-picture"
      viewBox="0 0 240 140"
      role="img"
      aria-label={
        {
          mat: "门前的一块垫子",
          map: "展开的地图",
          sit: "一个人坐在椅子上",
          person: "一个站立的人",
          pan: "平底锅",
          pin: "大头针",
        }[kind]
      }
    >
      <rect x="2" y="2" width="236" height="136" rx="16" fill="#f1f6f0" />
      {kind === "mat" && (
        <>
          <path
            d="M86 88V18h68v70"
            fill="#e0d4bd"
            stroke="#9f947c"
            strokeWidth="3"
          />
          <circle cx="142" cy="58" r="3" fill="#82745f" />
          <path
            d="M55 89h130l17 32H38z"
            fill="#c28a50"
            stroke="#9a6a39"
            strokeWidth="3"
          />
          <path
            d="M67 100h108M62 110h118"
            stroke="#e7c398"
            strokeWidth="3"
            strokeLinecap="round"
          />
        </>
      )}
      {kind === "map" && (
        <>
          <path
            d="M30 37l60-17 60 17 60-17v89l-60 17-60-17-60 17z"
            fill="#d8e8ce"
            stroke="#64826e"
            strokeWidth="3"
          />
          <path d="M90 20v89m60-72v89" stroke="#a1baa1" strokeWidth="2" />
          <path
            d="M44 91l39-22 30 12 37-28 40 9"
            fill="none"
            stroke="#78b8c7"
            strokeWidth="9"
          />
          <path
            d="M61 53l25 6 31-20 47 59"
            fill="none"
            stroke="#fff9df"
            strokeWidth="6"
          />
          <circle cx="165" cy="58" r="7" fill="#c37649" />
        </>
      )}
      {kind === "sit" && (
        <>
          <path
            d="M143 50v44h-51m51 0v28m-51-28v28"
            fill="none"
            stroke="#9f947c"
            strokeWidth="7"
            strokeLinecap="round"
          />
          <circle cx="100" cy="29" r="13" fill="#d5ae8a" />
          <path
            d="M101 50v34h-35v34m35-60 26 17"
            fill="none"
            stroke="#427c72"
            strokeWidth="12"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </>
      )}
      {kind === "person" && (
        <>
          <circle cx="120" cy="29" r="15" fill="#d5ae8a" />
          <path d="M104 50h32l9 40h-50z" fill="#4e8a7d" />
          <path
            d="m108 87-8 37m32-37 8 37M103 57 82 87m55-30 21 30"
            stroke="#456358"
            strokeWidth="9"
            fill="none"
            strokeLinecap="round"
          />
        </>
      )}
      {kind === "pin" && (
        <>
          <path
            d="M144 43 85 116"
            stroke="#657b7c"
            strokeWidth="6"
            strokeLinecap="round"
          />
          <circle cx="150" cy="36" r="22" fill="#bc784a" />
          <circle cx="144" cy="29" r="6" fill="#e6b68f" />
        </>
      )}
      {kind === "pan" && (
        <>
          <ellipse
            cx="101"
            cy="76"
            rx="56"
            ry="34"
            fill="#72827f"
            stroke="#415953"
            strokeWidth="6"
          />
          <path
            d="m155 73 60-18"
            stroke="#415953"
            strokeWidth="13"
            strokeLinecap="round"
          />
        </>
      )}
    </svg>
  );
}
