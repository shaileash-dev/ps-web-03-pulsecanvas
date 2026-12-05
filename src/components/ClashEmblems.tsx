import React from 'react';

interface IconProps {
  size?: number;
  className?: string;
}

/**
 * Classic Clash-style split cream & crimson heater shield with gold rim and crossed arrows.
 */
export const ClashShieldSvg: React.FC<IconProps> = ({ size = 32, className }) => (
  <svg
    width={size}
    height={size}
    viewBox="0 0 64 64"
    fill="none"
    xmlns="http://www.w3.org/2000/svg"
    className={className}
    aria-hidden="true"
  >
    <defs>
      <linearGradient
        id="clashGoldRim"
        x1="12"
        y1="6"
        x2="52"
        y2="58"
        gradientUnits="userSpaceOnUse"
      >
        <stop offset="0%" stopColor="#FFF1A8" />
        <stop offset="45%" stopColor="#F5B82E" />
        <stop offset="100%" stopColor="#9A5404" />
      </linearGradient>
      <linearGradient
        id="clashCream"
        x1="14"
        y1="12"
        x2="32"
        y2="52"
        gradientUnits="userSpaceOnUse"
      >
        <stop offset="0%" stopColor="#FFFDF5" />
        <stop offset="100%" stopColor="#D7C8A3" />
      </linearGradient>
      <linearGradient
        id="clashCrimson"
        x1="32"
        y1="12"
        x2="50"
        y2="52"
        gradientUnits="userSpaceOnUse"
      >
        <stop offset="0%" stopColor="#EF3E36" />
        <stop offset="100%" stopColor="#9B1111" />
      </linearGradient>
      <clipPath id="shieldFaceClip">
        <path d="M13 13C19.5 11.2 26.2 10.5 32 10.5C37.8 10.5 44.5 11.2 51 13V29.5C51 41.2 42.6 49.4 32 54.5C21.4 49.4 13 41.2 13 29.5V13Z" />
      </clipPath>
    </defs>

    {/* Outer drop rim */}
    <path
      d="M9 10.5C17 8.2 24.5 7.2 32 7.2C39.5 7.2 47 8.2 55 10.5V29.8C55 44.1 44.8 53.8 32 59.5C19.2 53.8 9 44.1 9 29.8V10.5Z"
      fill="#3A1D06"
    />
    {/* Metallic gold bevel */}
    <path
      d="M10.5 11.5C18 9.4 25 8.5 32 8.5C39 8.5 46 9.4 53.5 11.5V29.6C53.5 42.8 44 52 32 57.5C20 52 10.5 42.8 10.5 29.6V11.5Z"
      fill="url(#clashGoldRim)"
    />

    {/* Split Cream / Crimson inner face */}
    <g clipPath="url(#shieldFaceClip)">
      <rect x="10" y="9" width="22" height="48" fill="url(#clashCream)" />
      <rect x="32" y="9" width="22" height="48" fill="url(#clashCrimson)" />
      <rect x="31.2" y="9" width="1.6" height="48" fill="rgba(45, 18, 5, 0.45)" />
      {/* Gloss sheen */}
      <ellipse cx="32" cy="14" rx="18" ry="6" fill="rgba(255,255,255,0.22)" />
    </g>

    {/* Two arrows stuck into the shield face */}
    <g strokeLinecap="round">
      <line x1="8" y1="6" x2="29" y2="27" stroke="#5C3210" strokeWidth="3.4" />
      <line x1="8" y1="6" x2="29" y2="27" stroke="#A66B32" strokeWidth="1.6" />
      <polygon points="6,4 13,5.5 9.5,11" fill="#E11D48" stroke="#450A0A" strokeWidth="1" />
      <circle cx="29" cy="27" r="2.2" fill="#2A1205" />

      <line x1="25" y1="3" x2="40" y2="23" stroke="#5C3210" strokeWidth="3.4" />
      <line x1="25" y1="3" x2="40" y2="23" stroke="#A66B32" strokeWidth="1.6" />
      <polygon points="23,1 30,3.2 26,8.5" fill="#E11D48" stroke="#450A0A" strokeWidth="1" />
      <circle cx="40" cy="23" r="2.2" fill="#2A1205" />
    </g>
  </svg>
);

export const ClashElixirSvg: React.FC<IconProps> = ({ size = 16, className }) => (
  <svg
    width={size}
    height={size}
    viewBox="0 0 24 24"
    fill="none"
    className={className}
    aria-hidden="true"
  >
    <path
      d="M12 2.2C12 2.2 5.2 10.1 5.2 14.9C5.2 18.8 8.2 21.8 12 21.8C15.8 21.8 18.8 18.8 18.8 14.9C18.8 10.1 12 2.2 12 2.2Z"
      fill="#C026D3"
      stroke="#FAE8FF"
      strokeWidth="1.6"
    />
    <path
      d="M9.4 13.8C9.4 11.9 10.8 9.2 11.4 8.2C10 10.2 8.2 12.8 8.2 14.9C8.2 16.5 9.1 17.8 10.4 18.4C9.7 17.2 9.4 15.6 9.4 13.8Z"
      fill="#F5D0FE"
      opacity="0.75"
    />
  </svg>
);
