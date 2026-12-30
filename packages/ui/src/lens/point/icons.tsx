type IconProps = { size?: number };

const Icon = ({ children, size = 16 }: IconProps & { children: React.ReactNode }) => (
  <svg
    aria-hidden="true"
    width={size}
    height={size}
    viewBox="0 0 20 20"
    fill="none"
    stroke="currentColor"
    strokeWidth="1.7"
    strokeLinecap="round"
    strokeLinejoin="round"
  >
    {children}
  </svg>
);

export const ArrowUp = ({ size }: IconProps) => (
  <Icon size={size}>
    <path d="M10 16V4m-5 5 5-5 5 5" />
  </Icon>
);
export const Check = ({ size }: IconProps) => (
  <Icon size={size}>
    <path d="m4 10 4 4 8-9" />
  </Icon>
);
export const ExternalLink = ({ size }: IconProps) => (
  <Icon size={size}>
    <path d="M11 4h5v5M9 11l7-7M15 11v5H4V5h5" />
  </Icon>
);
export const ImageOff = ({ size }: IconProps) => (
  <Icon size={size}>
    <path d="m3 3 14 14M5 5H3v12h14v-2M8 13l2-2 3 3" />
  </Icon>
);
export const Mic = ({ size }: IconProps) => (
  <Icon size={size}>
    <rect x="7" y="2" width="6" height="10" rx="3" />
    <path d="M4 9a6 6 0 0 0 12 0M10 15v3" />
  </Icon>
);
export const More = ({ size }: IconProps) => (
  <Icon size={size}>
    <circle cx="4" cy="10" r=".8" fill="currentColor" />
    <circle cx="10" cy="10" r=".8" fill="currentColor" />
    <circle cx="16" cy="10" r=".8" fill="currentColor" />
  </Icon>
);
export const Plus = ({ size }: IconProps) => (
  <Icon size={size}>
    <path d="M10 4v12M4 10h12" />
  </Icon>
);
export const Pointer = ({ size }: IconProps) => (
  <Icon size={size}>
    <path d="m4 3 11 7-5 1-2 5z" />
  </Icon>
);
export const Square = ({ size }: IconProps) => (
  <Icon size={size}>
    <rect x="5" y="5" width="10" height="10" rx="1" fill="currentColor" />
  </Icon>
);
export const X = ({ size }: IconProps) => (
  <Icon size={size}>
    <path d="m5 5 10 10M15 5 5 15" />
  </Icon>
);
