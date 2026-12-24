import { useColorScheme, useWindowDimensions } from 'react-native';

const light = {
  bg: '#F6F7F8', card: '#FFFFFF', sunk: '#E9ECED', line: '#DFE3E4', text: '#0E1416', muted: '#566064',
  accent: '#0B4A54', onAccent: '#FFFFFF', mine: '#0B4A54', onMine: '#FFFFFF', onMineMuted: '#B9D3D7',
  selected: '#E1EAEB', danger: '#A12F28', seen: '#0A7EB5', scrim: 'rgba(9,16,18,0.42)', tick: '#A3AFB2',
  tones: [['#D5E0E2', '#0B3A42'], ['#DAD9E3', '#33304F'], ['#E3DBD8', '#4F332B'], ['#D8E1D9', '#24432E'], ['#E2DED0', '#463E1F'], ['#D3DCE6', '#1F3A56']],
};
const dark: typeof light = {
  bg: '#0A0F11', card: '#151D20', sunk: '#1B2528', line: '#263236', text: '#EDF1F2', muted: '#97A4A8',
  accent: '#9CD0D7', onAccent: '#06262B', mine: '#12525D', onMine: '#FFFFFF', onMineMuted: '#B9D3D7',
  selected: '#22373D', danger: '#F0918A', seen: '#53BDEB', scrim: 'rgba(0,0,0,0.6)', tick: '#5E6D71',
  tones: [['#1D3B41', '#C4DEE2'], ['#2E2D42', '#D3D1EA'], ['#402E29', '#EBD3CB'], ['#23382B', '#CBE0D1'], ['#393420', '#E6DEBD'], ['#21354A', '#C8DAEE']],
};

/** Call screens look the same in light and dark mode. */
export const call = {
  bg: '#07282E', text: '#FFFFFF', muted: '#B9D3D7', plate: 'rgba(7,40,46,0.88)', button: 'rgba(255,255,255,0.13)',
  end: '#C23B32', tick: '#4B7078', tickOn: '#E9F3F4', tones: light.tones,
};

export const font = { 400: 'HankenGrotesk_400Regular', 500: 'HankenGrotesk_500Medium', 600: 'HankenGrotesk_600SemiBold' };

export type Colors = typeof light;
export const useColors = () => (useColorScheme() === 'dark' ? dark : light);

/** Room for the list and the chat side by side: tablets and laptops, not a phone on its side. */
export function useWide() {
  const { width, height } = useWindowDimensions();
  return width >= 760 && height >= 480;
}
