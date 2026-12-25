import Svg, { Path } from 'react-native-svg';

const circle = (x: number, y: number, r: number) => `M${x - r} ${y}a${r} ${r} 0 1 0 ${2 * r} 0a${r} ${r} 0 1 0 ${-2 * r} 0`;
const rect = (x: number, y: number, w: number, h: number, r: number) =>
  `M${x + r} ${y}h${w - 2 * r}a${r} ${r} 0 0 1 ${r} ${r}v${h - 2 * r}a${r} ${r} 0 0 1 ${-r} ${r}h${2 * r - w}a${r} ${r} 0 0 1 ${-r} ${-r}v${2 * r - h}a${r} ${r} 0 0 1 ${r} ${-r}z`;

const PATHS = {
  down: 'm5 9.5 7 7 7-7',
  search: `${circle(11, 11, 6.25)}M16 16l4 4`,
  add: 'M12 5v14M5 12h14',
  phone: 'M6.2 4h2.6l1.5 4-1.9 1.4a11 11 0 0 0 6.2 6.2l1.4-1.9 4 1.5v2.6a2 2 0 0 1-2.2 2A15.8 15.8 0 0 1 4.2 6.2a2 2 0 0 1 2-2.2Z',
  video: `${rect(3, 6.5, 12, 11, 2.5)}M15 11l6-3.5v9L15 13`,
  mic: `${rect(9, 3.5, 6, 11, 3)}M5.5 11.5a6.5 6.5 0 0 0 13 0M12 18v3`,
  micOff: 'M9 9.5V6.5a3 3 0 0 1 6 0v5M5.5 11.5a6.5 6.5 0 0 0 10.6 5M18.5 11.5v.4M12 18v3M4 4l16 16',
  send: 'M12 19V5M6 11l6-6 6 6',
  camera: `M4 8.5h3.2L9 6h6l1.8 2.5H20v10H4z${circle(12, 13, 3.2)}`,
  speaker: 'M4 9.5v5h3.5L12 18.5v-13L7.5 9.5zM15.5 9a4.2 4.2 0 0 1 0 6M18 6.5a7.8 7.8 0 0 1 0 11',
  flip: 'M4.5 12a7.5 7.5 0 0 1 13-5l2 2M19.5 4.5V9H15M19.5 12a7.5 7.5 0 0 1-13 5l-2-2M4.5 19.5V15H9',
  trash: 'M5 7h14M9.5 7V4.5h5V7M7 7l.8 12.5h8.4L17 7',
  play: 'M8 5.5v13l10.5-6.5z',
  pause: 'M8.5 6v12M15.5 6v12',
  file: 'M7 3.5h7l4 4v13H7zM14 3.5v4h4',
  image: `${rect(4, 5, 16, 14, 2)}M4 16l4.5-4.5 4 4 2.5-2.5 5 5`,
  copy: `${rect(8.5, 8.5, 11, 11, 2)}M15.5 5.5v-1h-11v11h1`,
  retry: 'M19 12a7 7 0 1 1-2.2-5.1M19 4v4h-4',
  chat: 'M12 4.5c-4.7 0-8.5 3.2-8.5 7.2 0 2.3 1.2 4.3 3.2 5.6L6 20.5l3.9-1.7c.7.1 1.4.2 2.1.2 4.7 0 8.5-3.2 8.5-7.2S16.7 4.5 12 4.5Z',
  settings: `M4 8h6M16 8h4M4 16h4M14 16h6${circle(13, 8, 3)}${circle(11, 16, 3)}`,
  check: 'm5.5 12.5 4.5 4.5 9-10',
  checks: 'm2 12.5 4.5 4.5 9-10M11.5 16l1 1 9-10',
  lock: `${rect(5.5, 10.5, 13, 9.5, 2.5)}M8.5 10.5V8a3.5 3.5 0 0 1 7 0v2.5`,
  clock: `${circle(12, 12, 8)}M12 7.5V12l3 2`,
  info: `${circle(12, 12, 8)}M12 11.5V16M12 8v.1`,
  close: 'm6 6 12 12M18 6 6 18',
  block: `${circle(12, 12, 8)}M6.5 6.5l11 11`,
  flag: 'M6 21V4h11l-2 4 2 4H6',
  leave: 'M10 4.5H5v15h5M14.5 8l4 4-4 4M18.5 12H9.5',
  people: `${circle(9, 9, 3.25)}M3.5 19a5.5 5.5 0 0 1 11 0M15.5 6a3.25 3.25 0 0 1 0 6M17 14a5.5 5.5 0 0 1 3.5 5`,
};
export type IconName = keyof typeof PATHS;

export function Icon({ name, size = 24, color, width = 1.5, filled = name === 'play' }: {
  name: IconName; size?: number; color: string; width?: number; filled?: boolean;
}) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" aria-hidden>
      <Path
        d={PATHS[name]} stroke={color} fill={filled ? color : 'none'} strokeLinecap="round" strokeLinejoin="round"
        strokeWidth={name === 'pause' ? 3 : width}
      />
    </Svg>
  );
}
