import "./paige-command-mark.css";

const platedMark = `${import.meta.env.BASE_URL}paige-command-mark.svg`;

export function PaigeCommandMark({
  className = "",
  animated = false,
  label = "Ask PAIGE",
  plated = true,
}: {
  className?: string;
  animated?: boolean;
  label?: string | null;
  plated?: boolean;
}) {
  const classes = ["pcm", animated && "pcm--animated", className].filter(Boolean).join(" ");
  return (
    <span className={classes}>
      {plated ? <img className="pcm-glyph" src={platedMark} alt={label ?? ""} /> : (
        <svg
          viewBox="0 0 48 48"
          fill="none"
          className="pcm-glyph"
          role={label ? "img" : undefined}
          aria-label={label ?? undefined}
          aria-hidden={label ? undefined : true}
        >
          <polygon points="21,13.6 30.5,13.6 21,34.4 11.5,34.4" className="pcm-slash" />
          <circle cx="34.5" cy="30.5" r="5.5" className="pcm-orb" />
        </svg>
      )}
    </span>
  );
}

export default PaigeCommandMark;
