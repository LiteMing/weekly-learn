import { z } from "zod";

export const parkConfigSchema = z.object({
  season_id: z.string().regex(/^[\w-]{1,64}$/),
  budget: z.number().int().min(12).max(100).default(18),
});
export type ParkConfig = z.infer<typeof parkConfigSchema>;
export const facilities = {
  carousel: {
    en: "carousel",
    zh: "旋转木马",
    cost: 4,
    points: 32,
    kind: "ride",
  },
  wheel: {
    en: "ferris wheel",
    zh: "摩天轮",
    cost: 5,
    points: 40,
    kind: "ride",
  },
  coaster: {
    en: "roller coaster",
    zh: "过山车",
    cost: 6,
    points: 50,
    kind: "ride",
  },
  cafe: { en: "cafe", zh: "小吃店", cost: 3, points: 18, kind: "service" },
  garden: { en: "garden", zh: "花园", cost: 2, points: 10, kind: "green" },
  trees: { en: "trees", zh: "双生树", cost: 1, points: 6, kind: "green" },
  toilets: {
    en: "toilets",
    zh: "洗手间",
    cost: 3,
    points: 16,
    kind: "service",
  },
} as const;
export type Facility = keyof typeof facilities;
export const facilitySchema = z.enum([
  "carousel",
  "wheel",
  "coaster",
  "cafe",
  "garden",
  "trees",
  "toilets",
]);
export const relationLabels = {
  in_front_of: "前面",
  behind: "后面",
  left_of: "左边",
  right_of: "右边",
  across_from: "马路对面",
  next_to: "旁边",
  between: "之间",
  at_the_corner: "道路转角处",
  in_the_corner: "园区内部角落",
} as const;
export const relationEnglish = {
  in_front_of: "in front of",
  behind: "behind",
  left_of: "to the left of",
  right_of: "to the right of",
  across_from: "across from",
  next_to: "next to",
  between: "between",
  at_the_corner: "at the corner of",
  in_the_corner: "in the corner of",
} as const;
export type Relation = keyof typeof relationLabels;
export const relationSchema = z.enum([
  "in_front_of",
  "behind",
  "left_of",
  "right_of",
  "across_from",
  "next_to",
  "between",
  "at_the_corner",
  "in_the_corner",
]);
const pointSchema = z
  .object({
    x: z.number().int().min(0).max(6),
    y: z.number().int().min(0).max(6),
  })
  .strict();
export type Point = z.infer<typeof pointSchema>;
export const placementSchema = pointSchema.extend({ facility: facilitySchema });
export type Placement = z.infer<typeof placementSchema>;
export type Anchor = "entrance" | "fountain" | "park" | "junction" | Facility;
const anchorSchema = z.enum([
  "entrance",
  "fountain",
  "park",
  "junction",
  ...facilitySchema.options,
]);
export const intentSchema = z
  .object({
    action: z.enum(["build", "move", "remove"]),
    facility: facilitySchema,
    target: pointSchema,
    relation: relationSchema,
    anchor: anchorSchema,
    anchor2: anchorSchema.optional(),
  })
  .strict();
export type ParkIntent = z.infer<typeof intentSchema>;
export type ParkEffect = {
  id: string;
  source: Facility;
  target: Facility;
  label: string;
  points: number;
  distance: number;
};
export type ParkBuildingScore = {
  facility: Facility;
  base: number;
  incoming: number;
  total: number;
  received: ParkEffect[];
  outgoing: number;
};
export type ParkScore = {
  total: number;
  base: number;
  neighborhood: number;
  buildings: ParkBuildingScore[];
  effects: ParkEffect[];
  bonuses: { label: string; points: number }[];
};

type InfluenceRule = {
  id: string;
  label: string;
  radius: 1 | 2;
  near: number;
  far?: number;
  targets: readonly Facility[];
};
const rideIds = ["carousel", "wheel", "coaster"] as const;
const allFacilityIds = Object.keys(facilities) as Facility[];
export const influenceRules: Record<Facility, InfluenceRule[]> = {
  carousel: [
    {
      id: "family-traffic",
      label: "家庭客流",
      radius: 1,
      near: 8,
      targets: ["cafe", "toilets"],
    },
  ],
  wheel: [
    {
      id: "landmark-view",
      label: "观景搭配",
      radius: 2,
      near: 8,
      far: 4,
      targets: ["garden", "trees"],
    },
  ],
  coaster: [
    {
      id: "coaster-traffic",
      label: "刺激项目引流",
      radius: 2,
      near: 8,
      far: 4,
      targets: rideIds,
    },
    {
      id: "coaster-noise",
      label: "过山车噪声",
      radius: 2,
      near: -12,
      far: -6,
      targets: ["cafe", "garden"],
    },
  ],
  cafe: [
    {
      id: "food-service",
      label: "餐饮补给",
      radius: 2,
      near: 8,
      far: 4,
      targets: rideIds,
    },
  ],
  garden: [
    {
      id: "garden-view",
      label: "花园景观",
      radius: 2,
      near: 6,
      far: 3,
      targets: allFacilityIds,
    },
  ],
  trees: [
    {
      id: "tree-shade",
      label: "树木遮阴",
      radius: 1,
      near: 5,
      targets: allFacilityIds,
    },
  ],
  toilets: [
    {
      id: "convenient-service",
      label: "便民服务",
      radius: 2,
      near: 6,
      far: 3,
      targets: rideIds,
    },
    {
      id: "toilet-odor",
      label: "洗手间气味",
      radius: 1,
      near: -8,
      targets: ["cafe", "garden"],
    },
  ],
};
export const facilityInfluenceSummary: Record<Facility, string> = {
  carousel: "近邻小吃店、洗手间各 +8，家庭客流带动配套。",
  wheel: "花园、双生树：近邻 +8，外圈 +4，景观围着地标布置。",
  coaster: "其他游乐设施：近邻 +8、外圈 +4；小吃店、花园受噪声影响 −12 / −6。",
  cafe: "游乐设施：近邻 +8，外圈 +4；可以同时服务多处设施。",
  garden: "周围所有设施：近邻 +6，外圈 +3；自己不享受自己的加成。",
  trees: "近邻所有设施各 +5，并将这些设施受到的过山车噪声减半。",
  toilets: "游乐设施：近邻 +6、外圈 +3；紧邻的小吃店、花园各 −8。",
};
export const lotDistance = (a: Point, b: Point) =>
  Math.abs(a.x - b.x) + Math.abs(a.y - b.y);
export const influenceRadius = (id: Facility) =>
  Math.max(...influenceRules[id].map((rule) => rule.radius));
export type ParkHelp = {
  intent: ParkIntent;
  phase: "reason" | "cards" | "check";
  reason: "vocabulary" | "sentence" | "attention" | null;
  index: number;
  flipped: boolean;
};
export type ParkState = {
  revision: number;
  placements: Placement[];
  score: ParkScore;
  budget: number;
  remaining: number;
  correct_commands: number;
  wrong_commands: number;
  moves: number;
  completed: boolean;
  help: ParkHelp | null;
  retry_intent: ParkIntent | null;
};
export type ParkResponse = {
  state: ParkState;
  correct: boolean;
  changed: boolean;
  message: string;
  score_delta: number;
};
export type ParkRanking = {
  scope: string;
  rank: number | null;
  needed: number | null;
  entries: {
    id: string;
    alias: string;
    score: number;
    rank: number;
    self: boolean;
  }[];
};
export const fixedAnchors = [
  { id: "entrance" as const, en: "entrance", zh: "入口", x: 3, y: 6 },
  { id: "fountain" as const, en: "fountain", zh: "喷泉", x: 3, y: 2 },
];
export const parkRoads = {
  avenue: { en: "Park Avenue", zh: "公园大道" },
  garden: { en: "Garden Road", zh: "花园路" },
};
export const areaReferences = {
  park: { en: "park", zh: "游乐场" },
  junction: {
    en: `${parkRoads.avenue.en} and ${parkRoads.garden.en}`,
    zh: "公园大道与花园路交会处",
  },
};
export const parkCorners: Point[] = [
  { x: 1, y: 1 },
  { x: 5, y: 1 },
  { x: 1, y: 5 },
  { x: 5, y: 5 },
];
export const roadCornerLots: Point[] = [{ x: 5, y: 2 }];
export const isCornerRelation = (relation: Relation) =>
  relation === "at_the_corner" || relation === "in_the_corner";
export const bilingualPlaceName = (place: { en: string; zh: string }) =>
  `${place.zh}（${place.en}）`;
export function anchors(placements: Placement[]) {
  return [
    ...fixedAnchors,
    ...placements.map((p) => ({
      id: p.facility,
      en: facilities[p.facility].en,
      zh: facilities[p.facility].zh,
      x: p.x,
      y: p.y,
    })),
  ];
}
export function anchorName(id: Anchor) {
  if (id === "park" || id === "junction") return areaReferences[id];
  return fixedAnchors.find((a) => a.id === id) || facilities[id as Facility];
}
export const samePoint = (a: Point, b: Point) => a.x === b.x && a.y === b.y;
export function isLot(p: Point) {
  return (
    p.x >= 1 &&
    p.x <= 5 &&
    p.y >= 1 &&
    p.y <= 5 &&
    p.y !== 3 &&
    !fixedAnchors.some((a) => samePoint(a, p))
  );
}
export function relationMatches(
  target: Point,
  relation: Relation,
  anchor: Point,
  second?: Point,
) {
  const dx = target.x - anchor.x,
    dy = target.y - anchor.y;
  if (relation === "next_to") return Math.abs(dx) + Math.abs(dy) === 1;
  if (relation === "in_front_of") return dx === 0 && dy === -1;
  if (relation === "behind") return dx === 0 && dy === 1;
  if (relation === "left_of") return dx === -1 && dy === 0;
  if (relation === "right_of") return dx === 1 && dy === 0;
  if (relation === "in_the_corner")
    return parkCorners.some((p) => samePoint(p, target));
  if (relation === "at_the_corner")
    return roadCornerLots.some((p) => samePoint(p, target));
  if (relation === "across_from")
    return (
      dx === 0 &&
      ((target.y === 2 && anchor.y === 4) || (target.y === 4 && anchor.y === 2))
    );
  return Boolean(
    second &&
    !samePoint(anchor, second) &&
    target.x * 2 === anchor.x + second.x &&
    target.y * 2 === anchor.y + second.y &&
    (anchor.x === second.x || anchor.y === second.y),
  );
}
export function placementOptions(
  placements: Placement[],
  facility: Facility,
): ParkIntent[] {
  const existing = placements.find((p) => p.facility === facility),
    others = placements.filter((p) => p.facility !== facility),
    refs = anchors(others),
    options: ParkIntent[] = [];
  for (let y = 1; y <= 5; y++)
    for (let x = 1; x <= 5; x++) {
      const target = { x, y };
      if (
        !isLot(target) ||
        others.some((p) => samePoint(p, target)) ||
        (existing && samePoint(existing, target))
      )
        continue;
      if (parkCorners.some((p) => samePoint(p, target)))
        options.push({
          action: existing ? "move" : "build",
          facility,
          target,
          relation: "in_the_corner",
          anchor: "park",
        });
      if (roadCornerLots.some((p) => samePoint(p, target)))
        options.push({
          action: existing ? "move" : "build",
          facility,
          target,
          relation: "at_the_corner",
          anchor: "junction",
        });
      for (const anchor of refs)
        for (const relation of relationSchema.options) {
          if (isCornerRelation(relation)) continue;
          if (relation === "between") {
            for (const second of refs)
              if (
                anchor.id < second.id &&
                relationMatches(target, relation, anchor, second)
              )
                options.push({
                  action: existing ? "move" : "build",
                  facility,
                  target,
                  relation,
                  anchor: anchor.id,
                  anchor2: second.id,
                });
          } else if (relationMatches(target, relation, anchor))
            options.push({
              action: existing ? "move" : "build",
              facility,
              target,
              relation,
              anchor: anchor.id,
            });
        }
    }
  return options;
}
export function nounTokens(facility: Facility) {
  return facility === "trees"
    ? ["two trees"]
    : facility === "toilets"
      ? ["toilets"]
      : ["a", facilities[facility].en];
}
export function sentenceTokens(intent: ParkIntent) {
  const name = facilities[intent.facility].en;
  if (intent.action === "remove") return ["Remove", "the", name, "."];
  const subject =
    intent.action === "move"
      ? [isCornerRelation(intent.relation) ? "Put" : "Move", "the", name]
      : [
          "There",
          intent.facility === "trees" || intent.facility === "toilets"
            ? "are"
            : "is",
          ...nounTokens(intent.facility),
        ];
  if (intent.relation === "in_the_corner")
    return [
      ...subject,
      "in",
      "the corner of",
      "the",
      areaReferences.park.en,
      ".",
    ];
  if (intent.relation === "at_the_corner")
    return [
      ...subject,
      "at",
      "the corner of",
      parkRoads.avenue.en,
      "and",
      parkRoads.garden.en,
      ".",
    ];
  return [
    ...subject,
    relationEnglish[intent.relation],
    "the",
    anchorName(intent.anchor).en,
    ...(intent.relation === "between" && intent.anchor2
      ? ["and", "the", anchorName(intent.anchor2).en]
      : []),
    ".",
  ];
}
export function intentDescription(intent: ParkIntent, bilingual = false) {
  const label = (id: Anchor) =>
    bilingual ? bilingualPlaceName(anchorName(id)) : anchorName(id).zh;
  const name = label(intent.facility);
  if (intent.action === "remove") return `拆除${name}`;
  const position =
    intent.relation === "in_the_corner"
      ? `${label("park")}内部的角落`
      : intent.relation === "at_the_corner"
        ? `${bilingual ? bilingualPlaceName(parkRoads.avenue) : parkRoads.avenue.zh}与${bilingual ? bilingualPlaceName(parkRoads.garden) : parkRoads.garden.zh}的转角处`
        : intent.relation === "between" && intent.anchor2
          ? `${label(intent.anchor)}和${label(intent.anchor2)}之间`
          : `${label(intent.anchor)}${relationLabels[intent.relation]}`;
  return `${intent.action === "move" ? "把" : "在"}${intent.action === "move" ? name + "移到" : ""}${position}${intent.action === "move" ? "" : "建" + name}`;
}
export function scorePark(placements: Placement[]): ParkScore {
  const effects: ParkEffect[] = [];
  // Effects are directed: a source changes its neighbours' scores, never its
  // own. Score every matching target once, using the same range as the map.
  for (const source of placements)
    for (const rule of influenceRules[source.facility])
      for (const target of placements) {
        const distance = lotDistance(source, target);
        if (
          source.facility === target.facility ||
          distance < 1 ||
          distance > rule.radius ||
          !rule.targets.includes(target.facility)
        )
          continue;
        const points = distance === 1 ? rule.near : (rule.far ?? 0);
        if (points)
          effects.push({
            id: rule.id,
            source: source.facility,
            target: target.facility,
            label: rule.label,
            points,
            distance,
          });
      }
  const trees = placements.find((p) => p.facility === "trees");
  if (trees)
    for (const noise of effects.filter((e) => e.id === "coaster-noise")) {
      const target = placements.find((p) => p.facility === noise.target)!;
      if (lotDistance(trees, target) === 1)
        effects.push({
          id: "tree-buffer",
          source: "trees",
          target: target.facility,
          label: "树木隔音",
          points: -noise.points / 2,
          distance: 1,
        });
    }
  const bonuses: ParkScore["bonuses"] = [],
    get = (id: Facility) => placements.find((p) => p.facility === id),
    rides = placements.filter((p) => facilities[p.facility].kind === "ride");
  if (
    get("wheel") &&
    get("coaster") &&
    relationMatches(get("wheel")!, "across_from", get("coaster")!)
  )
    bonuses.push({ label: "两岸地标呼应", points: 15 });
  if (rides.some((r) => relationMatches(r, "in_front_of", fixedAnchors[0])))
    bonuses.push({ label: "入口迎宾设施", points: 8 });
  if (rides.length === 3) bonuses.push({ label: "三种游乐体验", points: 12 });
  const base = placements.reduce(
    (n, p) => n + facilities[p.facility].points,
    0,
  );
  const neighborhood = effects.reduce((sum, e) => sum + e.points, 0);
  const buildings = placements.map((p) => {
    const received = effects.filter((e) => e.target === p.facility),
      incoming = received.reduce((sum, e) => sum + e.points, 0);
    return {
      facility: p.facility,
      base: facilities[p.facility].points,
      incoming,
      total: facilities[p.facility].points + incoming,
      received,
      outgoing: effects
        .filter((e) => e.source === p.facility)
        .reduce((sum, e) => sum + e.points, 0),
    };
  });
  return {
    base,
    neighborhood,
    buildings,
    effects,
    bonuses,
    total: base + neighborhood + bonuses.reduce((n, b) => n + b.points, 0),
  };
}
export function previewParkIntent(
  placements: Placement[],
  intent: ParkIntent,
  budget: number,
) {
  const next = applyParkIntent(placements, intent, budget),
    before = scorePark(placements),
    after = scorePark(next);
  const changes = allFacilityIds
    .map((facility) => ({
      facility,
      points:
        (after.buildings.find((b) => b.facility === facility)?.total ?? 0) -
        (before.buildings.find((b) => b.facility === facility)?.total ?? 0),
    }))
    .filter((c) => c.points !== 0);
  const own_delta =
    changes.find((c) => c.facility === intent.facility)?.points ?? 0;
  const neighbor_delta = changes
    .filter((c) => c.facility !== intent.facility)
    .reduce((sum, c) => sum + c.points, 0);
  return {
    placements: next,
    before,
    after,
    delta: after.total - before.total,
    own_delta,
    neighbor_delta,
    park_delta: after.total - before.total - own_delta - neighbor_delta,
    changes,
  };
}
export function applyParkIntent(
  placements: Placement[],
  intent: ParkIntent,
  budget: number,
) {
  const existing = placements.find((p) => p.facility === intent.facility);
  if (intent.action === "remove") {
    if (!existing) throw new Error("这处设施还没有建造");
    return placements.filter((p) => p.facility !== intent.facility);
  }
  if (intent.action === "build" && existing)
    throw new Error("这处设施已经建好，试试移动它");
  if (intent.action === "move" && !existing)
    throw new Error("先建好这处设施，再调整位置");
  const others = placements.filter((p) => p.facility !== intent.facility);
  const refs = anchors(others),
    anchor = refs.find((a) => a.id === intent.anchor),
    second = refs.find((a) => a.id === intent.anchor2);
  const validPosition = isCornerRelation(intent.relation)
    ? intent.anchor ===
        (intent.relation === "in_the_corner" ? "park" : "junction") &&
      !intent.anchor2 &&
      relationMatches(intent.target, intent.relation, { x: 0, y: 0 })
    : Boolean(
        anchor &&
        (intent.relation !== "between" || second) &&
        relationMatches(intent.target, intent.relation, anchor, second),
      );
  if (!validPosition) throw new Error("这句话描述的位置和所选位置不一致");
  if (
    !isLot(intent.target) ||
    others.some((p) => samePoint(p, intent.target)) ||
    (existing && samePoint(existing, intent.target))
  )
    throw new Error("换一个空位置试试");
  const next = [...others, { facility: intent.facility, ...intent.target }];
  if (next.reduce((n, p) => n + facilities[p.facility].cost, 0) > budget)
    throw new Error("建造币不够了，可以先调整或拆除已有设施");
  return next;
}
export function helpWords(intent: ParkIntent) {
  return [
    { en: facilities[intent.facility].en, zh: facilities[intent.facility].zh },
    {
      en: relationEnglish[intent.relation],
      zh: relationLabels[intent.relation],
    },
    { en: anchorName(intent.anchor).en, zh: anchorName(intent.anchor).zh },
    ...(intent.action === "move" && isCornerRelation(intent.relation)
      ? [{ en: "put", zh: "放到；放置" }]
      : []),
  ];
}
export function helpChecks(intent: ParkIntent, attention = false) {
  const plural = intent.facility === "trees" || intent.facility === "toilets";
  if (attention)
    return [
      {
        prompt:
          intent.action === "build"
            ? "先看句子开头，这次应该怎么说？"
            : "这是调整布局，要用哪个开头？",
        options:
          intent.action === "build"
            ? ["There is", "There are"]
            : intent.action === "move"
              ? [isCornerRelation(intent.relation) ? "Put" : "Move", "Remove"]
              : ["Remove", "Move"],
        answer:
          intent.action === "build"
            ? plural
              ? "There are"
              : "There is"
            : intent.action === "move"
              ? isCornerRelation(intent.relation)
                ? "Put"
                : "Move"
              : "Remove",
      },
    ];
  return [
    {
      prompt: `${facilities[intent.facility].en} 指什么？`,
      options: [
        facilities[intent.facility].zh,
        ...Object.entries(facilities)
          .filter(([id]) => id !== intent.facility)
          .slice(0, 2)
          .map(([, f]) => f.zh),
      ],
      answer: facilities[intent.facility].zh,
    },
    {
      prompt: `${relationEnglish[intent.relation]} 在这里表示？`,
      options: [
        relationLabels[intent.relation],
        ...Object.entries(relationLabels)
          .filter(([id]) => id !== intent.relation)
          .slice(0, 2)
          .map(([, label]) => label),
      ],
      answer: relationLabels[intent.relation],
    },
  ];
}
