/** Original illustrations for the home page banners. */

/** A tote bag with fresh produce, for the main banner. */
export function BagArt({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 520 600" className={className} aria-hidden="true">
      {/* Handles */}
      <path
        d="M205 330C205 180 265 120 300 128M325 330C325 200 305 150 300 128"
        fill="none"
        stroke="#f4f2ee"
        strokeWidth="16"
        strokeLinecap="round"
      />
      {/* Leaves and produce behind the bag top */}
      <g>
        <ellipse
          cx="170"
          cy="300"
          rx="62"
          ry="26"
          fill="#5a9a3d"
          transform="rotate(-28 170 300)"
        />
        <ellipse
          cx="205"
          cy="262"
          rx="70"
          ry="28"
          fill="#6fb04a"
          transform="rotate(-62 205 262)"
        />
        <ellipse
          cx="350"
          cy="268"
          rx="66"
          ry="26"
          fill="#4f8f3a"
          transform="rotate(58 350 268)"
        />
        <ellipse
          cx="395"
          cy="305"
          rx="58"
          ry="24"
          fill="#6fb04a"
          transform="rotate(24 395 305)"
        />
        {/* Carrot */}
        <path d="M268 335 296 190l34 150z" fill="#f08a1c" />
        <path d="M296 190c-14-26-6-46 4-60 12 14 14 36-4 60Z" fill="#4f8f3a" />
        {/* Broccoli */}
        <rect x="378" y="268" width="22" height="64" rx="8" fill="#8ec06a" />
        <circle cx="362" cy="258" r="34" fill="#3f7d3a" />
        <circle cx="398" cy="248" r="36" fill="#4a8d41" />
        <circle cx="428" cy="274" r="30" fill="#3f7d3a" />
        <circle cx="388" cy="282" r="30" fill="#4a8d41" />
        {/* Peppers */}
        <path
          d="M205 330c-34-8-46-52-26-78 26-8 54 14 56 50 2 14-10 30-30 28Z"
          fill="#f2b705"
        />
        <path
          d="M250 336c-26-14-30-56-8-80 24-6 50 16 46 48-2 18-16 36-38 32Z"
          fill="#e23c2e"
        />
        <path
          d="M192 250c2-12 10-18 18-20"
          fill="none"
          stroke="#3a6a2c"
          strokeWidth="7"
          strokeLinecap="round"
        />
        {/* Onion */}
        <ellipse cx="320" cy="330" rx="38" ry="34" fill="#7b2d64" />
        <path
          d="M320 296c-6-14 0-22 6-28"
          fill="none"
          stroke="#c7a0b6"
          strokeWidth="5"
          strokeLinecap="round"
        />
      </g>
      {/* Bag body */}
      <path d="M120 345h290l24 255H96z" fill="#f4f2ee" />
      <path d="M120 345h290l6 58H114z" fill="#e6e3dd" />
      <path d="M410 345l24 255h-46z" fill="#dedad3" opacity="0.7" />
    </svg>
  );
}

/** A grocery pouch, for the tall banner. */
export function PouchArt({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 400 520" className={className} aria-hidden="true">
      <path
        d="M96 70c30-14 178-14 208 0l22 400c-70 28-182 28-252 0z"
        fill="#0e7a66"
      />
      <path
        d="M96 70c30-14 178-14 208 0l3 50c-70-18-146-18-214 0z"
        fill="#0a5f50"
      />
      <path
        d="M120 140h160"
        stroke="#aaf27f"
        strokeWidth="6"
        strokeLinecap="round"
        opacity="0.5"
      />
      <ellipse cx="200" cy="290" rx="78" ry="92" fill="#f6efe0" />
      <path d="M200 214c-40 4-62 38-52 78 40 4 66-26 52-78Z" fill="#5aa845" />
      <path
        d="M200 214c-12 34-8 68 10 98"
        fill="none"
        stroke="#2f6f2a"
        strokeWidth="5"
        strokeLinecap="round"
      />
      <path d="M206 230c36 6 54 34 44 66-36 2-56-22-44-66Z" fill="#7cc15a" />
      <rect
        x="150"
        y="372"
        width="100"
        height="10"
        rx="5"
        fill="#0e7a66"
        opacity="0.6"
      />
      <rect
        x="168"
        y="394"
        width="64"
        height="8"
        rx="4"
        fill="#0e7a66"
        opacity="0.45"
      />
    </svg>
  );
}

/** A ring of text around a truck, for the delivery banner. */
export function RoundBadge({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 200 200" className={className} aria-hidden="true">
      <defs>
        <path
          id="badge-ring"
          d="M100 100m-74 0a74 74 0 1 1 148 0a74 74 0 1 1-148 0"
        />
      </defs>
      <circle cx="100" cy="100" r="97" fill="none" stroke="#dfe3e8" />
      <text
        fontSize="13.5"
        fontWeight="700"
        letterSpacing="3.2"
        className="fill-primary"
      >
        <textPath href="#badge-ring">
          LOCAL DELIVERY • LOCAL STOCK • LOCAL DELIVERY • LOCAL STOCK •
        </textPath>
      </text>
      <circle cx="100" cy="100" r="40" className="fill-primary" />
      <g
        transform="translate(78 78) scale(1.83)"
        fill="none"
        stroke="#aaf27f"
        strokeWidth="1.8"
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        <path d="M2.5 6h11v10h-11zM13.5 9.5h4l3 3.5v3h-7" />
        <circle cx="7" cy="17.5" r="1.8" />
        <circle cx="17" cy="17.5" r="1.8" />
      </g>
    </svg>
  );
}

/** Fine grain over a flat colour, like printed paper. */
export const grain =
  "url(\"data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='160' height='160'%3E%3Cfilter id='n'%3E%3CfeTurbulence type='fractalNoise' baseFrequency='.9' numOctaves='2' stitchTiles='stitch'/%3E%3CfeColorMatrix values='0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 .55 0'/%3E%3C/filter%3E%3Crect width='160' height='160' filter='url(%23n)'/%3E%3C/svg%3E\")";
