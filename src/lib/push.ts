import { addVoIPPushTokenUpdatedListener, getVoIPPushToken, registerVoIPPush, type PushTokenType } from 'expo-callkit-telecom';
import * as Notifications from 'expo-notifications';
import { router } from 'expo-router';
import { useEffect } from 'react';
import { Platform } from 'react-native';
import { api } from '../../convex/_generated/api';
import { convex } from './backend';
import { useReady } from './session';

let openConversation: string | null = null;
/** No banner for the chat that is already on screen. */
export function setOpenConversation(id: string | null) {
  openConversation = id;
}

const conversationOf = (n: Notifications.Notification) => {
  const { data } = n.request.content;
  // iOS puts custom keys on the raw payload instead of `data`.
  const trigger = n.request.trigger as { payload?: Record<string, unknown> } | null;
  const id = data?.conversationId ?? trigger?.payload?.conversationId;
  return typeof id === 'string' ? id : null;
};

Notifications.setNotificationHandler({
  handleNotification: async (n) => {
    const show = conversationOf(n) !== openConversation;
    return { shouldShowBanner: show, shouldShowList: show, shouldPlaySound: show, shouldSetBadge: false };
  },
});

const tokens = new Set<string>();
async function save(token: string, kind: 'fcm' | 'apns' | 'apns_voip') {
  tokens.add(token);
  await convex.mutation(api.users.registerDevice, { token, kind }).catch((e) => console.warn('Could not register for notifications', e));
}
const saveVoip = (token: string, type: PushTokenType) => save(token, type === 'FCM' ? 'fcm' : 'apns_voip');

/** Stops notifications to this phone. Call before signing out. */
export async function unregisterPush() {
  // Offline, the request would wait for ever: give up after 3 seconds so signing out still works.
  if (tokens.size) {
    const removed = convex.mutation(api.users.removeDevices, { tokens: [...tokens] }).catch(() => {});
    await Promise.race([removed, new Promise((r) => setTimeout(r, 3000))]);
  }
  tokens.clear();
}

export function usePush() {
  const ready = useReady();
  useEffect(() => {
    if (!ready) return;
    const subscription = addVoIPPushTokenUpdatedListener(({ token, type }) => {
      if (token) saveVoip(token, type);
    });
    (async () => {
      if (Platform.OS === 'android') {
        await Notifications.setNotificationChannelAsync('messages', {
          name: 'Messages',
          // eslint-disable-next-line import/namespace -- it exists; the linter misses re-exported enums
          importance: Notifications.AndroidImportance.HIGH,
        });
      }
      registerVoIPPush(); // on Android this one token covers calls and messages
      const voip = getVoIPPushToken();
      if (voip) saveVoip(voip.token, voip.type);
      const { granted } = await Notifications.requestPermissionsAsync();
      if (granted && Platform.OS === 'ios') save((await Notifications.getDevicePushTokenAsync()).data, 'apns');
    })().catch((e) => console.warn('Notifications are unavailable', e));
    return () => subscription.remove();
  }, [ready]);

  const response = Notifications.useLastNotificationResponse();
  useEffect(() => {
    const id = response && conversationOf(response.notification);
    if (!id) return;
    Notifications.clearLastNotificationResponse();
    router.navigate(`/chat/${id}`);
  }, [response]);
}
