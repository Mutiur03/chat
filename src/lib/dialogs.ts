import { Alert, Keyboard, Platform } from 'react-native';
import type { IconName } from '@/components/icon';

// Alert does nothing in a browser, so the preview uses the browser's own dialogs.
export function notice(title: string, message: string) {
  if (Platform.OS === 'web') window.alert(`${title}\n${message}`);
  else Alert.alert(title, message);
}

export function confirm(title: string, message: string, action: string, onConfirm: () => void) {
  if (Platform.OS === 'web') {
    if (window.confirm(`${title}\n${message}`)) onConfirm();
    return;
  }
  Alert.alert(title, message, [
    { text: 'Cancel', style: 'cancel' },
    { text: action, style: 'destructive', onPress: onConfirm },
  ]);
}

export type Choice = { text: string; icon?: IconName; destructive?: boolean; onPress: () => void };
export type Question = { title: string; choices: Choice[] };
let ask: ((question: Question) => void) | null = null;
/** Only the Sheet listens. */
export function onChoose(listener: (question: Question) => void) {
  ask = listener;
  return () => {
    ask = null;
  };
}

export function choose(title: string, choices: Choice[]) {
  Keyboard.dismiss();
  ask?.({ title, choices });
}
