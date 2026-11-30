const PARTICLES = Array.from({ length: 14 }, (_, idx) => idx);

export default function AnswerEffect() {
  return (
    <span className="cosmetic-effect" aria-hidden="true">
      <span className="fx-flash" />
      <span className="fx-ring" />
      <span className="fx-ring fx-ring-2" />
      {PARTICLES.map((idx) => (
        <i key={idx} />
      ))}
    </span>
  );
}
