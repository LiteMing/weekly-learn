import { useLayoutEffect, useRef, type ReactNode } from "react";

export default function AnswerCard({
  title,
  children,
  action,
}: {
  title: string;
  children: ReactNode;
  action?: ReactNode;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useLayoutEffect(() => {
    const card = ref.current!;
    card.showModal();
    return () => card.close();
  }, []);
  return (
    <dialog
      className="answer-card"
      ref={ref}
      aria-label={title}
      onCancel={(e) => e.preventDefault()}
    >
      <h2>{title}</h2>
      <div className="answer-card-copy">{children}</div>
      {action && <footer>{action}</footer>}
    </dialog>
  );
}
