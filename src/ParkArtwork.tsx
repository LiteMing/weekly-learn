import type { Facility } from "../shared/park";

export default function ParkArtwork({
  kind,
}: {
  kind: Facility | "entrance" | "fountain";
}) {
  return (
    <svg viewBox="0 0 100 100" fill="none" aria-hidden="true" focusable="false">
      <ellipse cx="50" cy="86" rx="35" ry="8" fill="#335e4820" />
      {kind === "wheel" && (
        <>
          <path
            d="M32 85 50 43 68 85M27 85h46"
            stroke="#326768"
            strokeWidth="6"
            strokeLinecap="round"
          />
          <g className="park-wheel-spin" stroke="#e9a53f" strokeWidth="3">
            <circle cx="50" cy="39" r="30" fill="#fff9e3" />
            {[0, 45, 90, 135].map((a) => (
              <path key={a} d="M50 10v58" transform={`rotate(${a} 50 39)`} />
            ))}
            {[0, 60, 120, 180, 240, 300].map((a, i) => (
              <g key={a} transform={`rotate(${a} 50 39)`}>
                <rect
                  x="44"
                  y="4"
                  width="12"
                  height="12"
                  rx="4"
                  fill={["#e77c5f", "#6daea2", "#8e8dc8"][i % 3]}
                  stroke="white"
                  strokeWidth="2"
                />
              </g>
            ))}
          </g>
          <circle cx="50" cy="39" r="5" fill="#e77c5f" />
        </>
      )}
      {kind === "carousel" && (
        <>
          <path d="M23 82h54l7 6H16z" fill="#c96e56" />
          <rect x="23" y="45" width="54" height="35" rx="5" fill="#fff2cb" />
          <path d="M49 16 10 45h80L51 16" fill="#f0b349" />
          <path d="m50 16-16 29h32z" fill="#e87760" />
          <path
            d="M50 16V6l15 4-15 4"
            fill="#659d91"
            stroke="#659d91"
            strokeWidth="2"
          />
          {[30, 50, 70].map((x) => (
            <g key={x}>
              <path d={`M${x} 46v33`} stroke="#c79658" strokeWidth="3" />
              <path
                d={`m${x - 6} 64 2-8 7 4 4 1v9h-13z`}
                fill={x === 50 ? "#d99774" : "#80afa4"}
              />
            </g>
          ))}
          <path
            d="M14 45h72"
            stroke="#b35b45"
            strokeWidth="5"
            strokeLinecap="round"
          />
        </>
      )}
      {kind === "coaster" && (
        <>
          {[20, 35, 55, 75].map((x, i) => (
            <path
              key={x}
              d={`M${x} ${[41, 27, 44, 61][i]}v43`}
              stroke="#65a196"
              strokeWidth="4"
            />
          ))}
          <path
            d="M8 70C14 63 9 24 32 24S53 83 92 52M8 76C16 69 13 30 32 30S53 89 94 58"
            stroke="#df7657"
            strokeWidth="4"
          />
          <path
            d="m22 17 19 2-3 9-17-2z"
            fill="#f2bc4c"
            stroke="#ac663c"
            strokeWidth="2"
          />
          <circle cx="25" cy="30" r="3" fill="#3e6760" />
          <circle cx="36" cy="31" r="3" fill="#3e6760" />
        </>
      )}
      {kind === "cafe" && (
        <>
          <rect x="20" y="38" width="61" height="45" rx="4" fill="#f7dc9c" />
          <path d="m15 39 12-19h47l12 19z" fill="#d98065" />
          <path d="M17 39h67v12H17z" fill="#fff3de" />
          {[20, 38, 56, 74].map((x) => (
            <path key={x} d={`M${x} 39v12`} stroke="#db8465" strokeWidth="9" />
          ))}
          <rect x="28" y="59" width="18" height="16" rx="2" fill="#8bc0ba" />
          <rect x="56" y="58" width="14" height="25" rx="3" fill="#a67b56" />
          <rect x="35" y="9" width="31" height="17" rx="5" fill="#fff9e9" />
          <path
            d="M44 13h10v6H44zM54 13h4v4h-4"
            stroke="#9d6b48"
            strokeWidth="2"
          />
        </>
      )}
      {kind === "garden" && (
        <>
          <ellipse cx="50" cy="75" rx="37" ry="14" fill="#73a85e" />
          <path d="M19 78q30-17 60 0" stroke="#9ac47d" strokeWidth="8" />
          {[
            { x: 30, y: 48, c: "#e58081" },
            { x: 53, y: 40, c: "#ecc25a" },
            { x: 71, y: 55, c: "#a596cb" },
          ].map((p) => (
            <g key={p.x}>
              <path d={`M${p.x} ${p.y}v28`} stroke="#4e8c61" strokeWidth="4" />
              <path
                d={`m${p.x} ${p.y + 18}-9-7m9 3 8-8`}
                stroke="#659c65"
                strokeWidth="4"
              />
              {[0, 72, 144, 216, 288].map((a) => (
                <ellipse
                  key={a}
                  cx={p.x}
                  cy={p.y - 6}
                  rx="5"
                  ry="7"
                  fill={p.c}
                  transform={`rotate(${a} ${p.x} ${p.y})`}
                />
              ))}
              <circle cx={p.x} cy={p.y} r="4" fill="#fff2b5" />
            </g>
          ))}
        </>
      )}
      {kind === "trees" && (
        <>
          <path
            d="M35 80V48m32 34V42"
            stroke="#a78059"
            strokeWidth="7"
            strokeLinecap="round"
          />
          <path d="M16 57 35 16l20 41z" fill="#74a882" />
          <path d="M45 52 67 9l21 43z" fill="#509280" />
          <path d="m20 64 15-28 17 28z" fill="#79b18a" />
          <path d="m49 63 18-30 18 30z" fill="#60a18a" />
        </>
      )}
      {kind === "toilets" && (
        <>
          <rect x="18" y="33" width="65" height="50" rx="5" fill="#a5c7bc" />
          <path d="m13 34 12-15h51l12 15z" fill="#5d9086" />
          {[30, 55].map((x) => (
            <g key={x}>
              <rect x={x} y="48" width="17" height="35" rx="3" fill="#fff5d9" />
              <circle cx={x + 8.5} cy="57" r="3" fill="#658d88" />
              <path d={`M${x + 8.5} 62v11`} stroke="#658d88" strokeWidth="3" />
            </g>
          ))}
        </>
      )}
      {kind === "fountain" && (
        <>
          <ellipse cx="50" cy="75" rx="36" ry="13" fill="#659d9e" />
          <ellipse cx="50" cy="70" rx="36" ry="13" fill="#b1dfe0" />
          <ellipse cx="50" cy="68" rx="28" ry="9" fill="#7dbdc3" />
          <path
            d="M50 66V30m0 14Q30 23 28 48m22-9q22-19 25 8M50 30q-3-16-9-14m9 14q7-18 14-10"
            stroke="#97d2da"
            strokeWidth="5"
            strokeLinecap="round"
          />
          <ellipse cx="50" cy="67" rx="8" ry="4" fill="#e2f8ef" />
        </>
      )}
      {kind === "entrance" && (
        <>
          <path d="M20 85V28h60v57" stroke="#e0ac65" strokeWidth="10" />
          <path d="M15 31q35-34 70 0v16H15z" fill="#5b9789" />
          <path
            d="M31 80V48m19 32V48m19 32V48"
            stroke="#b57e4b"
            strokeWidth="3"
          />
          <path
            d="M18 24V9l15 5-15 5m64 5V9l-15 5 15 5"
            fill="#e88365"
            stroke="#bb7b52"
            strokeWidth="2"
          />
          <text
            x="50"
            y="37"
            fill="#fff8df"
            textAnchor="middle"
            fontSize="12"
            fontWeight="800"
          >
            PARK
          </text>
        </>
      )}
    </svg>
  );
}
