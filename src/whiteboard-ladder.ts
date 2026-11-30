import { requestId } from "./api";
import {
  comboScore,
  publicLadderQuestion,
  questionBaseScore,
  rankProgress,
  type LadderAnswer,
  type LadderOverview,
  type LadderQuestion,
  type LadderTicket,
  type PlayMode,
  type Pool,
} from "../shared/ladder";
import { answersEqual, type Answer } from "../shared/answers";

export const boardAttemptEndpoint = "/ladder/board-attempt";

export type BoardAttempt = {
  action: "answer" | "abandon" | "preview";
  mode: PlayMode;
  question_id: string;
  duration_ms: number;
  answer?: Answer;
};

export type BoardCursor = {
  id: string;
  questionId: string;
  startedAt: number;
};

const cursorKey = (account: string) => `wl-board-ladder:${account}`;

export function readBoardCursor(account: string): BoardCursor | null {
  try {
    const cursor = JSON.parse(
      localStorage.getItem(cursorKey(account)) || "null",
    );
    if (
      cursor &&
      typeof cursor.questionId === "string" &&
      /^[a-f0-9-]{36}$/.test(cursor.id) &&
      Number.isFinite(cursor.startedAt)
    )
      return cursor;
  } catch {
    // The answer queue reports storage failures when the learner attempts to save.
  }
  return null;
}

export function saveBoardCursor(account: string, cursor: BoardCursor | null) {
  try {
    if (cursor)
      localStorage.setItem(cursorKey(account), JSON.stringify(cursor));
    else localStorage.removeItem(cursorKey(account));
  } catch {
    // A missing cursor only affects which unanswered question is shown on reload.
  }
}

export function boardQuestion(
  questions: LadderQuestion[],
  seen: Set<string>,
  pool: Pool,
): LadderQuestion {
  const candidates = questions.filter((question) => question.pool === pool);
  const fresh = candidates.filter((question) => !seen.has(question.id));
  if (fresh.length) return fresh[Math.floor(Math.random() * fresh.length)];
  const oldest = [...seen].find((id) =>
    candidates.some((question) => question.id === id),
  );
  return candidates.find((question) => question.id === oldest) ?? candidates[0];
}

export function boardTicket(
  question: LadderQuestion,
  data: LadderOverview,
  seen: Set<string>,
  cursor?: BoardCursor,
): LadderTicket {
  const mode = data.joined ? "ranked" : "practice";
  const repeated = seen.has(question.id);
  const base = data.joined ? questionBaseScore(question.pool, repeated) : 0;
  return {
    id: cursor?.id ?? requestId(),
    mode,
    question: publicLadderQuestion(question),
    expires_at: data.season.ends_at,
    issued_at: cursor?.startedAt ?? Date.now(),
    repeat_question: repeated,
    base_score: base,
    potential_score: comboScore(base, data.combo[mode].current + 1).score,
  };
}

export function boardRank(data: LadderOverview, potential = 0) {
  return data.me
    ? rankProgress(
        data.me.rating,
        data.leaderboard.filter((row) => !row.is_me).map((row) => row.rating),
        potential,
      )
    : null;
}

export function applyOptimisticStanding(
  data: LadderOverview,
  mode: PlayMode,
  correct: boolean,
  score: number,
  recordAnswer = true,
) {
  const previous = data.combo[mode];
  const streak = correct ? previous.current + 1 : 0;
  const best = Math.max(streak, previous.best);
  const combo = { ...data.combo, [mode]: { current: streak, best } };
  const me = data.me;
  if (mode !== "ranked" || !me || !recordAnswer)
    return {
      data: { ...data, combo },
      streak,
      previous_streak: previous.current,
      best,
    };
  const rating = me.rating + score;
  const provisional = {
    ...me,
    rating,
    answered: me.answered + 1,
    correct: me.correct + Number(correct),
    best_streak: best,
  };
  const inBoard = data.leaderboard.some((row) => row.is_me);
  const rankRows = (
    inBoard
      ? data.leaderboard.map((row) => (row.is_me ? provisional : row))
      : [...data.leaderboard, provisional]
  ).sort((a, b) => b.rating - a.rating);
  const leaderboard = rankRows.slice(0, 20).map((row) => ({
    ...row,
    rank:
      row.rating > 0
        ? rankRows.findIndex((other) => other.rating === row.rating) + 1
        : 0,
  }));
  const next = {
    ...data,
    combo,
    leaderboard,
    me: leaderboard.find((row) => row.is_me) ?? provisional,
  };
  return {
    data: { ...next, rank_progress: boardRank(next) },
    streak,
    previous_streak: previous.current,
    best,
  };
}

export function applyOptimisticLadderAnswer(
  data: LadderOverview,
  ticket: LadderTicket,
  correct: boolean,
  answer: Answer,
  explanation: string,
  recordAnswer = true,
): { data: LadderOverview; feedback: LadderAnswer } {
  const previous = data.combo[ticket.mode];
  const streak = correct ? previous.current + 1 : 0;
  const points = comboScore(
    correct && ticket.mode === "ranked" ? ticket.base_score : 0,
    streak,
  );
  const updated = applyOptimisticStanding(
    data,
    ticket.mode,
    correct,
    points.score,
    recordAnswer,
  );
  return {
    data: updated.data,
    feedback: {
      ...points,
      ticket_id: ticket.id,
      correct,
      answer,
      explanation,
      streak: updated.streak,
      previous_streak: updated.previous_streak,
      repeat_question: ticket.repeat_question,
      replayed: false,
    },
  };
}

export function applyBoardAttempt(
  data: LadderOverview,
  seen: Set<string>,
  question: LadderQuestion,
  attempt: BoardAttempt,
  id: string,
): { data: LadderOverview; feedback: LadderAnswer } {
  const repeated = seen.delete(question.id);
  seen.add(question.id);
  const correct =
    attempt.answer !== undefined &&
    answersEqual(attempt.answer, question.answer);
  const { mode, action } = attempt;
  const previous = data.combo[mode];
  const streak = correct ? previous.current + 1 : 0;
  const points = comboScore(
    correct && mode === "ranked"
      ? questionBaseScore(question.pool, repeated)
      : 0,
    streak,
  );
  const feedback: LadderAnswer = {
    ...points,
    ticket_id: id,
    correct,
    answer: question.answer,
    explanation: question.explanation,
    streak,
    previous_streak: previous.current,
    repeat_question: repeated,
    replayed: false,
  };
  if (action === "preview") return { data, feedback };
  const updated = applyOptimisticStanding(
    data,
    mode,
    correct,
    points.score,
    action !== "abandon",
  );
  return { data: updated.data, feedback };
}
