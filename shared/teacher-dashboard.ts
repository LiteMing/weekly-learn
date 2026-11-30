export type DashboardWeek = {
  id: string;
  label: string;
  number: number | null;
  seasonId: string;
};

export type DashboardSeason = {
  id: string;
  start: number;
  end: number;
};

export type HomeworkMetrics = {
  memory: number;
  memoryGoal: number;
  memoryReviewed: number;
  choiceDone: number;
  choiceScore: number;
  choiceTotal: number;
  clozeDone: number;
  clozeScore: number;
  clozeTotal: number;
  firstAnswers: number;
  corrected: number;
  pending: number;
  averageMs: number | null;
  totalMs: number;
  lastSubmissionDay: number | null;
  completed: boolean;
};

export type LadderMetrics = {
  score: number;
  answered: number;
  correct: number;
  averageMs: number | null;
  late: number;
};

export type DashboardStudent = {
  id: string;
  name: string | null;
  alias: string;
  classId: string;
  className: string;
  homework: HomeworkMetrics;
  ladder: LadderMetrics;
  allTimeScore: number;
  rank: number | null;
  tags: ("双料拔尖" | "订正先锋" | "关注作息" | "暂无参与")[];
};

export type DashboardData = {
  classes: { id: string; name: string }[];
  weeks: DashboardWeek[];
  seasons: DashboardSeason[];
  period: {
    weekIds: string[];
    seasonIds: string[];
    label: string;
    ladderLabel: string;
    end: number | null;
  };
  students: DashboardStudent[];
  commonErrors?: Record<string, DashboardError[]>;
};

export type DashboardError = {
  id: string;
  prompt: string;
  tag: string;
  wrong: number;
  total: number;
};

export type StudentProfile = {
  student: DashboardStudent;
  currentScore: number;
  firstAnswerHonor: string | null;
  studyHistory: (DashboardWeek & { homework: HomeworkMetrics })[];
  ladderHistory: (DashboardSeason & {
    ladder: LadderMetrics;
    change: number | null;
  })[];
  wrong:
    | {
        id: string;
        weekLabel: string;
        prompt: string;
        selected: string;
        expected: string;
        corrected: boolean;
        durationMs: number | null;
      }[]
    | null;
  hours: number[] | null;
};
