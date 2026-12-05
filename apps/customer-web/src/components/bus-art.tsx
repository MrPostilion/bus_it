import type { SVGProps } from 'react';

/**
 * Self-contained coach illustration used on the home hero and route cards. Drawn inline so the
 * app ships no third-party photography and needs no image host configuration.
 */
export function BusArt({
  variant = 'hero',
  ...props
}: SVGProps<SVGSVGElement> & {
  variant?: 'hero' | 'card';
}) {
  const hero = variant === 'hero';
  return (
    <svg viewBox="0 0 320 140" role="presentation" aria-hidden="true" {...props}>
      <defs>
        <linearGradient id={`bus-body-${variant}`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="#FFFFFF" />
          <stop offset="55%" stopColor="#E8EEF9" />
          <stop offset="100%" stopColor="#B9C7E4" />
        </linearGradient>
        <linearGradient id={`bus-glass-${variant}`} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stopColor="#0A1F4D" />
          <stop offset="100%" stopColor="#2B4C86" />
        </linearGradient>
      </defs>
      {/* shadow */}
      <ellipse cx="160" cy="126" rx="128" ry="8" fill="#000000" opacity="0.18" />
      {/* body */}
      <rect x="18" y="34" width="284" height="74" rx="14" fill={`url(#bus-body-${variant})`} />
      {/* green swoosh */}
      <path
        d="M18 96c46 14 96 18 150 12 44-5 84-16 116-30v16c-34 16-76 26-120 30-52 5-102 0-146-14z"
        fill="#1E9E1E"
        opacity="0.95"
      />
      {/* windscreen */}
      <path
        d="M30 44h58c6 0 10 4 10 10v26H30z"
        fill={`url(#bus-glass-${variant})`}
        opacity="0.92"
      />
      {/* side windows */}
      {[110, 152, 194, 236].map((x) => (
        <rect
          key={x}
          x={x}
          y={44}
          width={34}
          height={26}
          rx={4}
          fill={`url(#bus-glass-${variant})`}
          opacity="0.9"
        />
      ))}
      {/* headlight + grille */}
      <rect x="22" y="86" width="16" height="8" rx="3" fill="#F5C542" />
      <rect x="272" y="86" width="16" height="8" rx="3" fill="#F5C542" />
      {/* wheels */}
      <circle cx="82" cy="110" r="15" fill="#0A1F4D" />
      <circle cx="82" cy="110" r="6" fill="#B9C7E4" />
      <circle cx="238" cy="110" r="15" fill="#0A1F4D" />
      <circle cx="238" cy="110" r="6" fill="#B9C7E4" />
      {hero ? (
        <text x="160" y="80" textAnchor="middle" fontSize="15" fontWeight="700" fill="#0A1F4D">
          bus-it
        </text>
      ) : null}
    </svg>
  );
}
