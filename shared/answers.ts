import { z } from "zod";

export const answerSchema = z.union([
  z.string().min(1).max(240),
  z.array(z.string().min(1).max(80)).min(1).max(24),
]);
export type Answer = z.infer<typeof answerSchema>;
export type AnswerShape =
  | { type: "choice"; options: string[] }
  | { type: "order"; tokens: string[] }
  | { type: "cloze"; segments: string[]; options: string[][] };
export const sameTokens = (left: string[], right: string[]) =>
  JSON.stringify([...left].sort()) === JSON.stringify([...right].sort());
export const answersEqual = (left: Answer, right: Answer) =>
  JSON.stringify(left) === JSON.stringify(right);
export function validAnswer(question: AnswerShape, answer: Answer) {
  if (question.type === "choice")
    return typeof answer === "string" && question.options.includes(answer);
  if (!Array.isArray(answer)) return false;
  return question.type === "order"
    ? sameTokens(question.tokens, answer)
    : answer.length === question.options.length &&
        answer.every((word, index) => question.options[index].includes(word));
}
export function answerText(question: AnswerShape, answer: Answer) {
  if (typeof answer === "string") return answer;
  if (question.type === "cloze" && answer.length === question.options.length)
    return question.segments.reduce(
      (sentence, part, index) =>
        sentence + (index ? answer[index - 1] : "") + part,
      "",
    );
  return answer.join(" ").replace(/\s+([.,!?])/g, "$1");
}
