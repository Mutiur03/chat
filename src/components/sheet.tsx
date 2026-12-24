import { useEffect, useState } from 'react';
import { BackHandler, Platform, Pressable, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Action, Text } from '@/components/ui';
import { onChoose, type Question } from '@/lib/dialogs';
import { useColors, useWide } from '@/lib/theme';

/**
 * Shows what `choose` asks. A plain view and not a Modal, because iOS cannot open
 * the photo picker while a Modal is still closing.
 */
export function Sheet() {
  const c = useColors();
  const wide = useWide();
  const insets = useSafeAreaInsets();
  const [question, setQuestion] = useState<Question | null>(null);
  useEffect(() => onChoose(setQuestion), []);
  useEffect(() => {
    if (!question) return;
    const close = () => {
      setQuestion(null);
      return true;
    };
    if (Platform.OS === 'web') {
      const onKey = (e: KeyboardEvent) => e.key === 'Escape' && close();
      window.addEventListener('keydown', onKey);
      return () => window.removeEventListener('keydown', onKey);
    }
    const back = BackHandler.addEventListener('hardwareBackPress', close);
    return () => back.remove();
  }, [question]);

  if (!question) return null;
  const close = () => setQuestion(null);
  return (
    <View style={StyleSheet.absoluteFill} accessibilityViewIsModal onAccessibilityEscape={close}>
      <Pressable accessibilityRole="button" accessibilityLabel="Close" onPress={close} style={[StyleSheet.absoluteFill, { backgroundColor: c.scrim }]} />
      <View pointerEvents="box-none" style={[StyleSheet.absoluteFill, { alignItems: 'center', justifyContent: wide ? 'center' : 'flex-end', padding: 12, paddingBottom: insets.bottom + 12 }]}>
        <View style={{ width: '100%', maxWidth: wide ? 360 : 480, paddingVertical: 10, borderRadius: 30, overflow: 'hidden', backgroundColor: c.card }}>
          <Text numberOfLines={2} size={15} color={c.muted} style={{ paddingHorizontal: 20, paddingVertical: 8 }}>{question.title}</Text>
          {question.choices.map((x) => (
            <Action
              key={x.text} icon={x.icon} title={x.text} color={x.destructive ? c.danger : undefined}
              onPress={() => {
                close();
                x.onPress();
              }}
            />
          ))}
          <Action icon="close" title="Cancel" color={c.muted} onPress={close} />
        </View>
      </View>
    </View>
  );
}
