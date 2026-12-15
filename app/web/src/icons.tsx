// The app's icons: a small set of inline SVGs, drawn on a 16 px grid with 1.5 px strokes.

import type { SVGProps } from 'react';

type IconProps = SVGProps<SVGSVGElement> & { size?: number };

function Svg({ size = 16, children, ...rest }: IconProps) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.5}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
      {...rest}
    >
      {children}
    </svg>
  );
}

/** The PyroNudge mark: a flame with a pointer nudging its core (design/icon/pyronudge.svg, without the tile). */
export const LogoMark = ({ size = 18 }: { size?: number }) => (
  <svg width={size} height={size} viewBox="14 4 44 50" aria-hidden="true" focusable="false">
    <defs>
      <linearGradient id="pn-flame" x1="0" y1="1" x2="0.3" y2="0">
        <stop offset="0" stopColor="#FF3D1A" />
        <stop offset="0.5" stopColor="#FF8A1C" />
        <stop offset="1" stopColor="#FFD54A" />
      </linearGradient>
    </defs>
    <path
      d="M34 5c1 8 7 11 10.5 17C48 28 49 33 47 39c-2.5 8-9 13-15 13s-13-5-15-13c-1.6-6.5 1-12 5-16c0 4.5 1.5 7.5 4.5 9C25 24 28 14 34 5z"
      fill="url(#pn-flame)"
    />
    <path d="M27.5 27.5l15.5 8.2-7 1.8 4 7.4-3.4 1.8-4-7.4-5 5z" fill="var(--panel, #16181D)" />
    <circle cx="49.5" cy="13" r="2.6" fill="#FFD54A" />
    <circle cx="54.5" cy="20.5" r="1.5" fill="#FF8A1C" />
  </svg>
);

export const PlusIcon = (p: IconProps) => (
  <Svg {...p}>
    <path d="M8 3v10M3 8h10" />
  </Svg>
);

export const UploadIcon = (p: IconProps) => (
  <Svg {...p}>
    <path d="M8 10.5V2.5M4.5 6 8 2.5 11.5 6M2.5 10.5v3h11v-3" />
  </Svg>
);

export const ImportIcon = (p: IconProps) => (
  <Svg {...p}>
    <path d="M9.5 2.5h-6v11h9v-8l-3-3v3h3M8 7.5v4M6 9.5l2 2 2-2" />
  </Svg>
);

export const MoreIcon = (p: IconProps) => (
  <Svg {...p} stroke="none" fill="currentColor">
    <circle cx="3.5" cy="8" r="1.25" />
    <circle cx="8" cy="8" r="1.25" />
    <circle cx="12.5" cy="8" r="1.25" />
  </Svg>
);

export const CloseIcon = (p: IconProps) => (
  <Svg {...p}>
    <path d="M4 4l8 8M12 4l-8 8" />
  </Svg>
);

export const PictureIcon = (p: IconProps) => (
  <Svg {...p}>
    <rect x="2" y="3" width="12" height="10" rx="1" />
    <path d="M2.5 11.5 6 8l2.5 2.5L10.5 8.5l3 3" />
    <circle cx="10.5" cy="6" r="1" />
  </Svg>
);

export const VideoIcon = (p: IconProps) => (
  <Svg {...p}>
    <rect x="2" y="3.5" width="12" height="9" rx="1" />
    <path d="M6.75 6v4l3.5-2z" />
  </Svg>
);

export const FileIcon = (p: IconProps) => (
  <Svg {...p}>
    <path d="M9.5 2.5h-6v11h9v-8zM9.5 2.5v3h3" />
  </Svg>
);

export const ChevronRightIcon = (p: IconProps) => (
  <Svg {...p}>
    <path d="M6 3.5 10.5 8 6 12.5" />
  </Svg>
);

export const SparkIcon = (p: IconProps) => (
  <Svg {...p}>
    <path d="M8 1.5v3M8 11.5v3M1.5 8h3M11.5 8h3M3.6 3.6l2 2M10.4 10.4l2 2M12.4 3.6l-2 2M5.6 10.4l-2 2" />
  </Svg>
);

export const ChevronDownIcon = (p: IconProps) => (
  <Svg {...p}>
    <path d="M3.5 6 8 10.5 12.5 6" />
  </Svg>
);

export const EyeIcon = (p: IconProps) => (
  <Svg {...p}>
    <path d="M1.5 8s2.4-4.5 6.5-4.5S14.5 8 14.5 8 12.1 12.5 8 12.5 1.5 8 1.5 8Z" />
    <circle cx="8" cy="8" r="2" />
  </Svg>
);

export const EyeOffIcon = (p: IconProps) => (
  <Svg {...p}>
    <path d="M3.2 5.2C2.1 6.4 1.5 8 1.5 8s2.4 4.5 6.5 4.5c1.2 0 2.3-.4 3.2-.9M6.3 3.7c.5-.1 1.1-.2 1.7-.2 4.1 0 6.5 4.5 6.5 4.5s-.5 1-1.5 2.1M2 2l12 12" />
  </Svg>
);

export const PanelLeftIcon = (p: IconProps) => (
  <Svg {...p}>
    <rect x="1.75" y="2.75" width="12.5" height="10.5" rx="1" />
    <path d="M6 2.75v10.5" />
  </Svg>
);

export const PanelRightIcon = (p: IconProps) => (
  <Svg {...p}>
    <rect x="1.75" y="2.75" width="12.5" height="10.5" rx="1" />
    <path d="M10 2.75v10.5" />
  </Svg>
);

export const PanelBottomIcon = (p: IconProps) => (
  <Svg {...p}>
    <rect x="1.75" y="2.75" width="12.5" height="10.5" rx="1" />
    <path d="M1.75 9.5h12.5" />
  </Svg>
);

export const FocusIcon = (p: IconProps) => (
  <Svg {...p}>
    <path d="M2 5.5V2.5h3M11 2.5h3v3M14 10.5v3h-3M5 13.5H2v-3" />
  </Svg>
);

export const PlayIcon = (p: IconProps) => (
  <Svg {...p}>
    <path d="M4.5 3 12.5 8l-8 5Z" fill="currentColor" />
  </Svg>
);

export const PauseIcon = (p: IconProps) => (
  <Svg {...p}>
    <path d="M5 3v10M11 3v10" />
  </Svg>
);

export const GripIcon = (p: IconProps) => (
  <Svg {...p}>
    <path d="M6 4h.01M10 4h.01M6 8h.01M10 8h.01M6 12h.01M10 12h.01" strokeWidth={2} />
  </Svg>
);

export const SpeakerIcon = (p: IconProps) => (
  <Svg {...p}>
    <path d="M2.5 6h2.5L8.5 3v10L5 10H2.5Z" />
    <path d="M10.5 5.8a3 3 0 0 1 0 4.4M12.3 4a5.5 5.5 0 0 1 0 8" />
  </Svg>
);

export const SpeakerOffIcon = (p: IconProps) => (
  <Svg {...p}>
    <path d="M2.5 6h2.5L8.5 3v10L5 10H2.5Z" />
    <path d="m10.5 6 4 4M14.5 6l-4 4" />
  </Svg>
);

/** Settings: a gear wheel with eight teeth. */
export const GearIcon = (p: IconProps) => (
  <Svg {...p}>
    <path d="M7.04 3.19 L7.29 1.54 L8.71 1.54 L8.96 3.19 L10.72 3.93 L12.06 2.93 L13.07 3.94 L12.07 5.28 L12.81 7.04 L14.46 7.29 L14.46 8.71 L12.81 8.96 L12.07 10.72 L13.07 12.06 L12.06 13.07 L10.72 12.07 L8.96 12.81 L8.71 14.46 L7.29 14.46 L7.04 12.81 L5.28 12.07 L3.94 13.07 L2.93 12.06 L3.93 10.72 L3.19 8.96 L1.54 8.71 L1.54 7.29 L3.19 7.04 L3.93 5.28 L2.93 3.94 L3.94 2.93 L5.28 3.93Z" />
    <circle cx="8" cy="8" r="1.9" />
  </Svg>
);
