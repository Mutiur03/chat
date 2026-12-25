import { HankenGrotesk_400Regular } from '@expo-google-fonts/hanken-grotesk/400Regular';
import { HankenGrotesk_500Medium } from '@expo-google-fonts/hanken-grotesk/500Medium';
import { HankenGrotesk_600SemiBold } from '@expo-google-fonts/hanken-grotesk/600SemiBold';
import { useFonts } from 'expo-font';
import { DarkTheme, DefaultTheme, Stack, ThemeProvider } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import type { ReactNode } from 'react';
import { ActivityIndicator, useColorScheme, View } from 'react-native';
import { CallBar } from '@/components/call-bar';
import { Shell } from '@/components/shell';
import { Sheet } from '@/components/sheet';
import { Unlock } from '@/components/unlock';
import { CallProvider } from '@/lib/calls';
import { ChatProvider } from '@/lib/chat';
import { usePush } from '@/lib/push';
import { SessionProvider, useLocked, useSession } from '@/lib/session';
import { font, useColors } from '@/lib/theme';

// Opening a chat from a notification still leaves the chat list behind the back button.
export const unstable_settings = { anchor: '(tabs)' };

export default function RootLayout() {
  return (
    <SessionProvider>
      <Root />
    </SessionProvider>
  );
}

function Root() {
  const { user, loading } = useSession();
  const locked = useLocked();
  const [fontsLoaded, fontError] = useFonts({ HankenGrotesk_400Regular, HankenGrotesk_500Medium, HankenGrotesk_600SemiBold });
  const c = useColors();
  const base = useColorScheme() === 'dark' ? DarkTheme : DefaultTheme;
  const theme = {
    ...base,
    colors: { ...base.colors, primary: c.accent, background: c.bg, card: c.bg, text: c.text, border: c.line },
  };
  if (loading || !(fontsLoaded || fontError)) {
    return (
      <View style={{ flex: 1, justifyContent: 'center', backgroundColor: c.bg }}>
        <ActivityIndicator color={c.accent} />
      </View>
    );
  }
  const stack = (
    <Stack screenOptions={{ headerBackButtonDisplayMode: 'minimal', headerShadowVisible: false, headerTintColor: c.text, headerTitleStyle: { fontFamily: font[600], fontSize: 17 } }}>
      <Stack.Protected guard={!!user}>
        <Stack.Screen name="(tabs)" options={{ headerShown: false }} />
        <Stack.Screen name="chat/[id]" />
        <Stack.Screen name="info/[id]" options={{ title: 'Details', headerTitle: '' }} />
        <Stack.Screen name="message/[id]" options={{ title: 'Message info', headerTitle: '' }} />
        <Stack.Screen name="security/[id]" options={{ title: 'Security code', headerTitle: '' }} />
        <Stack.Screen name="recovery" options={{ title: 'Recovery code', headerTitle: '' }} />
        <Stack.Screen name="new" options={{ title: 'New chat', headerTitle: '', presentation: 'modal' }} />
        <Stack.Screen name="call" options={{ headerShown: false, presentation: 'fullScreenModal', gestureEnabled: false }} />
      </Stack.Protected>
      <Stack.Protected guard={!user}>
        <Stack.Screen name="sign-in" options={{ headerShown: false }} />
      </Stack.Protected>
    </Stack>
  );
  return (
    <ThemeProvider value={theme}>
      <StatusBar style="auto" />
      {user && locked ? <Unlock publicKey={locked} /> : user ? <SignedIn key={user.uid}>{stack}</SignedIn> : stack}
    </ThemeProvider>
  );
}

function SignedIn({ children }: { children: ReactNode }) {
  usePush();
  return (
    <ChatProvider>
      <CallProvider>
        <CallBar />
        <Shell>{children}</Shell>
        <Sheet />
      </CallProvider>
    </ChatProvider>
  );
}
