/** Minimal stroke icon set (24px, currentColor) — keeps the bundle tiny and consistent. */
import type { SVGProps } from 'react';

type P = SVGProps<SVGSVGElement> & { size?: number };

const Svg = ({ size = 18, children, ...rest }: P & { children: React.ReactNode }) => (
  <svg
    width={size}
    height={size}
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth={1.7}
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden="true"
    {...rest}
  >
    {children}
  </svg>
);

export const IconPlay = ({ size = 18, ...p }: P) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="currentColor" aria-hidden="true" {...p}>
    <path d="M8 5.14v13.72a1 1 0 0 0 1.52.85l11.14-6.86a1 1 0 0 0 0-1.7L9.52 4.29A1 1 0 0 0 8 5.14Z" />
  </svg>
);
export const IconPause = ({ size = 18, ...p }: P) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="currentColor" aria-hidden="true" {...p}>
    <rect x="6" y="4.5" width="4.2" height="15" rx="1.2" />
    <rect x="13.8" y="4.5" width="4.2" height="15" rx="1.2" />
  </svg>
);
export const IconNext = ({ size = 18, ...p }: P) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="currentColor" aria-hidden="true" {...p}>
    <path d="M6 5.5v13a1 1 0 0 0 1.54.84l9.2-6.5a1 1 0 0 0 0-1.68l-9.2-6.5A1 1 0 0 0 6 5.5Z" />
    <rect x="17.6" y="5" width="2.4" height="14" rx="1" />
  </svg>
);
export const IconPrev = ({ size = 18, ...p }: P) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="currentColor" aria-hidden="true" {...p}>
    <path d="M18 5.5v13a1 1 0 0 1-1.54.84l-9.2-6.5a1 1 0 0 1 0-1.68l9.2-6.5A1 1 0 0 1 18 5.5Z" />
    <rect x="4" y="5" width="2.4" height="14" rx="1" />
  </svg>
);

export const IconShuffle = ({ size = 18, ...p }: P) => (
  <Svg size={size} {...p}>
    <path d="M16 4h4v4M20 4l-5.5 5.5M4 20l6-6M16 20h4v-4M20 20l-5.5-5.5M4 4l6 6" />
  </Svg>
);
export const IconRepeat = ({ size = 18, ...p }: P) => (
  <Svg size={size} {...p}>
    <path d="M17 3l3 3-3 3M20 6H8a4 4 0 0 0-4 4v1M7 21l-3-3 3-3M4 18h12a4 4 0 0 0 4-4v-1" />
  </Svg>
);
export const IconHeart = ({ size = 18, filled = false, ...p }: P & { filled?: boolean }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill={filled ? 'currentColor' : 'none'} stroke="currentColor" strokeWidth={1.7} aria-hidden="true" {...p}>
    <path d="M12 20s-7.5-4.6-7.5-9.4A4.1 4.1 0 0 1 12 7.7a4.1 4.1 0 0 1 7.5 2.9C19.5 15.4 12 20 12 20Z" strokeLinejoin="round" />
  </svg>
);
export const IconQueue = ({ size = 18, ...p }: P) => (
  <Svg size={size} {...p}>
    <path d="M4 7h11M4 12h11M4 17h7M18 9v9l3-2" />
  </Svg>
);
export const IconVolume = ({ size = 18, muted = false, ...p }: P & { muted?: boolean }) => (
  <Svg size={size} {...p}>
    <path d="M4 10v4h3l4 3V7L7 10H4Z" />
    {muted ? <path d="M16 9l4 6M20 9l-4 6" /> : <path d="M15.5 9a4 4 0 0 1 0 6M18 6.5a7.5 7.5 0 0 1 0 11" />}
  </Svg>
);
export const IconExpand = ({ size = 18, ...p }: P) => (
  <Svg size={size} {...p}>
    <path d="M9 4H4v5M15 4h5v5M15 20h5v-5M9 20H4v-5" />
  </Svg>
);
export const IconCollapse = ({ size = 18, ...p }: P) => (
  <Svg size={size} {...p}>
    <path d="M4 9h5V4M20 9h-5V4M20 15h-5v5M4 15h5v5" />
  </Svg>
);
export const IconClose = ({ size = 18, ...p }: P) => (
  <Svg size={size} {...p}>
    <path d="M6 6l12 12M18 6L6 18" />
  </Svg>
);
export const IconSearch = ({ size = 18, ...p }: P) => (
  <Svg size={size} {...p}>
    <circle cx="11" cy="11" r="6.5" />
    <path d="M16 16l4 4" />
  </Svg>
);
export const IconHome = ({ size = 18, ...p }: P) => (
  <Svg size={size} {...p}>
    <path d="M4 11l8-7 8 7v8a1 1 0 0 1-1 1h-4v-6H9v6H5a1 1 0 0 1-1-1v-8Z" />
  </Svg>
);
export const IconEras = ({ size = 18, ...p }: P) => (
  <Svg size={size} {...p}>
    <rect x="3.5" y="3.5" width="7" height="7" rx="1.5" />
    <rect x="13.5" y="3.5" width="7" height="7" rx="1.5" />
    <rect x="3.5" y="13.5" width="7" height="7" rx="1.5" />
    <rect x="13.5" y="13.5" width="7" height="7" rx="1.5" />
  </Svg>
);
export const IconLibrary = ({ size = 18, ...p }: P) => (
  <Svg size={size} {...p}>
    <path d="M5 4v16M9.5 4v16M14 6l5 14" />
  </Svg>
);
export const IconSparkle = ({ size = 18, ...p }: P) => (
  <Svg size={size} {...p}>
    <path d="M12 3l1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8L12 3Z" />
    <path d="M18.5 15.5l.9 2.2 2.1.8-2.1.8-.9 2.2-.9-2.2-2.1-.8 2.1-.8.9-2.2Z" />
  </Svg>
);
export const IconWrapped = ({ size = 18, ...p }: P) => (
  <Svg size={size} {...p}>
    <path d="M4 16V9M9 19V5M14 16V8M19 19v-6" />
  </Svg>
);
export const IconJam = ({ size = 18, ...p }: P) => (
  <Svg size={size} {...p}>
    <circle cx="9" cy="8" r="3" />
    <path d="M3.5 20a5.5 5.5 0 0 1 11 0M16.5 11a3 3 0 1 0-1.4-5.6M17 20a5.6 5.6 0 0 0-2.2-4.4" />
  </Svg>
);
export const IconMix = ({ size = 18, ...p }: P) => (
  <Svg size={size} {...p}>
    <path d="M3 12h3M8 8v8M13 5v14M18 9v6M21 12h-1" />
  </Svg>
);
export const IconSettings = ({ size = 18, ...p }: P) => (
  <Svg size={size} {...p}>
    <circle cx="12" cy="12" r="3" />
    <path d="M19.4 15a1.7 1.7 0 0 0 .3 1.9l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-2.9 1.2 2 2 0 1 1-4 0 1.7 1.7 0 0 0-2.9-1.2l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1A1.7 1.7 0 0 0 3 15a2 2 0 1 1 0-4 1.7 1.7 0 0 0 1.2-2.9l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1A1.7 1.7 0 0 0 10 4.2a2 2 0 1 1 4 0 1.7 1.7 0 0 0 2.9 1.2l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1A1.7 1.7 0 0 0 21 11a2 2 0 1 1 0 4Z" />
  </Svg>
);
export const IconAdmin = ({ size = 18, ...p }: P) => (
  <Svg size={size} {...p}>
    <path d="M12 3l7 3v6c0 4.2-2.9 7.5-7 9-4.1-1.5-7-4.8-7-9V6l7-3Z" />
    <path d="M9.5 12l1.8 1.8 3.4-3.6" />
  </Svg>
);
export const IconPlus = ({ size = 18, ...p }: P) => (
  <Svg size={size} {...p}>
    <path d="M12 5v14M5 12h14" />
  </Svg>
);
export const IconTrash = ({ size = 16, ...p }: P) => (
  <Svg size={size} {...p}>
    <path d="M4 7h16M9 7V5h6v2M6 7l1 13h10l1-13M10 11v6M14 11v6" />
  </Svg>
);
export const IconEdit = ({ size = 16, ...p }: P) => (
  <Svg size={size} {...p}>
    <path d="M4 20h4l10-10-4-4L4 16v4ZM14.5 5.5l4 4" />
  </Svg>
);
export const IconSync = ({ size = 16, ...p }: P) => (
  <Svg size={size} {...p}>
    <path d="M20 12a8 8 0 1 1-2.3-5.6M20 4v4h-4" />
  </Svg>
);
export const IconDownload = ({ size = 16, ...p }: P) => (
  <Svg size={size} {...p}>
    <path d="M12 4v10M8 11l4 4 4-4M5 19h14" />
  </Svg>
);
export const IconEqualizer = ({ size = 18, ...p }: P) => (
  <Svg size={size} {...p}>
    <path d="M6 20V10M6 6V4M12 20v-6M12 10V4M18 20v-4M18 12V4" />
    <circle cx="6" cy="8" r="1.6" />
    <circle cx="12" cy="12" r="1.6" />
    <circle cx="18" cy="14" r="1.6" />
  </Svg>
);
export const IconCheck = ({ size = 16, ...p }: P) => (
  <Svg size={size} {...p}>
    <path d="M4 12.5l5 5L20 6.5" />
  </Svg>
);
export const IconClock = ({ size = 14, ...p }: P) => (
  <Svg size={size} {...p}>
    <circle cx="12" cy="12" r="8.5" />
    <path d="M12 7.5V12l3 2" />
  </Svg>
);
export const IconUser = ({ size = 18, ...p }: P) => (
  <Svg size={size} {...p}>
    <circle cx="12" cy="8.5" r="3.6" />
    <path d="M5 20a7 7 0 0 1 14 0" />
  </Svg>
);
export const IconBell = ({ size = 18, ...p }: P) => (
  <Svg size={size} {...p}>
    <path d="M6 9a6 6 0 1 1 12 0c0 4 1.5 5.5 1.5 5.5h-15S6 13 6 9ZM10 19a2 2 0 0 0 4 0" />
  </Svg>
);
export const IconUpload = ({ size = 16, ...p }: P) => (
  <Svg size={size} {...p}>
    <path d="M12 16V5M8 9l4-4 4 4M5 19h14" />
  </Svg>
);
export const IconUndo = ({ size = 16, ...p }: P) => (
  <Svg size={size} {...p}>
    <path d="M4 10h9a5 5 0 1 1 0 10H8M4 10l4-4M4 10l4 4" />
  </Svg>
);
export const IconChain = ({ size = 16, ...p }: P) => (
  <Svg size={size} {...p}>
    <path d="M10 14a4 4 0 0 0 5.7 0l2.6-2.6a4 4 0 0 0-5.7-5.7L11 7.3M14 10a4 4 0 0 0-5.7 0l-2.6 2.6a4 4 0 0 0 5.7 5.7L13 16.7" />
  </Svg>
);

export const CartiLogo = ({ size = 30 }: { size?: number }) => (
  <svg width={size} height={size} viewBox="0 0 40 40" aria-hidden="true">
    <rect width="40" height="40" rx="10" fill="#0d0d11" />
    <rect x="0.6" y="0.6" width="38.8" height="38.8" rx="9.4" fill="none" stroke="rgba(255,255,255,0.1)" />
    <path d="M16.4 11.5 29 20l-12.6 8.5V11.5Z" fill="#ff2d2d" />
    <path d="M11 13.5v13" stroke="#f4f4f6" strokeWidth="2.6" strokeLinecap="round" />
  </svg>
);
