import type { ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';
import Svg, { Path } from 'react-native-svg';

type Shades = { on: string; off: string };

/** Watch-dial marks in a ring. The first `lit` of them are bright. */
export function Ring({ size, count = 60, lit = 0, length, width = 1.5, on, off, children }: Shades & {
  size: number; count?: number; lit?: number; length: number; width?: number; children?: ReactNode;
}) {
  const mid = size / 2;
  const marks = (from: number, to: number) => {
    let d = '';
    for (let k = from; k < to; k++) {
      const angle = (2 * Math.PI * k) / count - Math.PI / 2;
      const at = (r: number) => `${(mid + r * Math.cos(angle)).toFixed(2)} ${(mid + r * Math.sin(angle)).toFixed(2)}`;
      d += `M${at(mid - width - length)}L${at(mid - width)}`;
    }
    return d;
  };
  return (
    <View style={{ width: size, height: size, alignItems: 'center', justifyContent: 'center' }}>
      <Svg width={size} height={size} style={StyleSheet.absoluteFill} aria-hidden>
        <Path d={marks(lit, count)} stroke={off} strokeWidth={width} strokeLinecap="round" />
        <Path d={marks(0, lit)} stroke={on} strokeWidth={width} strokeLinecap="round" />
      </Svg>
      {children}
    </View>
  );
}

/** The same marks in a row, as a progress bar. Every fifth one is taller. */
export function Ruler({ count = 31, lit, on, off }: Shades & { count?: number; lit: number }) {
  const marks = (from: number, to: number) => {
    let d = '';
    for (let k = from; k < to; k++) {
      const half = k % 5 ? 5 : 9;
      d += `M${k * 5 + 1} ${10 - half}v${2 * half}`;
    }
    return d;
  };
  return (
    <Svg width={count * 5 - 3} height={20} aria-hidden>
      <Path d={marks(lit, count)} stroke={off} strokeWidth={1.75} strokeLinecap="round" />
      <Path d={marks(0, lit)} stroke={on} strokeWidth={1.75} strokeLinecap="round" />
    </Svg>
  );
}
