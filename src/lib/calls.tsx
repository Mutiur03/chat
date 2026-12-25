// Joins three things: our server (who is calling whom), the phone's own call system
// (ringing, lock screen, audio route) and RealtimeKit (sound and picture).
import type RealtimeKitClient from '@cloudflare/realtimekit';
import { useRealtimeKitClient } from '@cloudflare/realtimekit-react-native';
import { mediaDevices } from '@cloudflare/react-native-webrtc';
import { requestRecordingPermissionsAsync } from 'expo-audio';
import * as Native from 'expo-callkit-telecom';
import { requestCameraPermissionsAsync } from 'expo-image-picker';
import { router } from 'expo-router';
import { useCallback, useEffect, useMemo, useSyncExternalStore, type ReactNode } from 'react';
import { NativeModules } from 'react-native';
import { api } from '../../convex/_generated/api';
import type { Id } from '../../convex/_generated/dataModel';
import { auth, convex, errorText } from './backend';
import { CallsContext, isOver, leaveOnServer as leave, RING_MS, type Call, type CallInfo, type Calls, type Join, type StartCall } from './calls-context';
import { encryptCall, incomingSound, lightVideo } from './call-crypto';
import { watchConnection } from './call-health';
import { useChats, type Conversation } from './chat';
import { notice } from './dialogs';
import { CHECK_MS, feedbackDetector, LOWERED } from './feedback';
import { chatKey, withChatKey } from './keys';
import { useLive, useMe } from './session';

// WebRTC makes the microphone louder after the phone has removed the echo, and with it whatever echo is left.
// The phone already sets a good level for calls, so this turns the extra boost off.
const open = mediaDevices.getUserMedia.bind(mediaDevices);
mediaDevices.getUserMedia = (wanted) =>
  open(wanted?.audio ? { ...wanted, audio: { ...(wanted.audio === true ? {} : wanted.audio), googAutoGainControl: false } as object } : wanted);

/** `nativeId` is the phone's id for the call; `callId` is our server's. */
type Current = CallInfo & { nativeId: string; meeting?: RealtimeKitClient };

// Android can close the app's window during a call (back button, swiped away) and open a new one
// later. The call goes on in between, so what we know about it is kept here and not in a component.
const currentRef: { current: Current | null } = { current: null };
const conversationsRef: { current: Conversation[] | null } = { current: null };
const rung = new Set<string>();
const windows = new Set<() => void>();
let starting = false;
let stopEncryption: (() => void) | undefined;
let onSpeaker = false;
let listening: ReturnType<typeof setInterval> | undefined;
let phoneEvents: { remove: () => void }[] = [];

const watch = (changed: () => void) => {
  windows.add(changed);
  return () => void windows.delete(changed);
};
const setCurrent = (next: Current | null) => {
  currentRef.current = next;
  windows.forEach((changed) => changed());
};
const update = (nativeId: string, change: Partial<Current>) => {
  if (currentRef.current?.nativeId === nativeId) setCurrent({ ...currentRef.current, ...change });
};
const stopPhoneEvents = () => {
  phoneEvents.forEach((s) => s.remove());
  phoneEvents = [];
};
const leaveOnServer = (id: Id<'calls'>) => {
  // Closing the window also signed the server connection out.
  if (!windows.size) convex.setAuth(async () => (await auth.currentUser?.getIdToken()) ?? null);
  return leave(id);
};

const setVolume = (volume: number) =>
  incomingSound().forEach(({ track }) => (track as unknown as { _setVolume: (volume: number) => void })._setVolume(volume));

/** Turns the speaker down when this phone and another one in the call feed each other, see feedback.ts. */
function watchFeedback(nativeId: string) {
  const heard = new Map<string, { energy: number; seconds: number; feedback: ReturnType<typeof feedbackDetector> }>();
  let levels: string[] = [];
  return setInterval(() => {
    const call = currentRef.current;
    if (call?.nativeId !== nativeId || !onSpeaker) return heard.clear();
    if (call.close) return setVolume(LOWERED); // also for someone who joined since
    for (const receiver of incomingSound()) {
      const { id } = receiver.track;
      receiver.getStats().then((stats) => {
        stats.forEach((s) => {
          if (s.type !== 'inbound-rtp' || s.kind !== 'audio') return;
          const last = heard.get(id);
          const now = { energy: s.totalAudioEnergy, seconds: s.totalSamplesDuration, feedback: last?.feedback ?? feedbackDetector() };
          heard.set(id, now);
          if (!last || !(now.seconds > last.seconds)) return;
          const level = Math.sqrt(Math.max(0, now.energy - last.energy) / (now.seconds - last.seconds));
          // Temporary, to check the knobs in feedback.ts. Only levels, no sound.
          if (levels.push(level.toFixed(2)) === 8) {
            console.log(`incoming sound ${levels.join(' ')}`);
            levels = [];
          }
          if (now.feedback(level, Date.now()) && onSpeaker) update(nativeId, { close: true });
        });
      }).catch(() => {}); // the connection is gone
    }
  }, CHECK_MS);
}

/** Bluetooth and 2.4 GHz Wi-Fi disturb each other. A small picture leaves room for the sound. */
const onRoute = (route: Native.AudioRoute) => {
  const call = currentRef.current;
  if (!call) return;
  const bluetooth = route.outputs.some((port) => port.portType.startsWith('bluetooth'));
  lightVideo(bluetooth);
  onSpeaker = route.outputs.some((port) => port.portType === 'builtInSpeaker');
  if (bluetooth !== !!call.bluetooth) update(call.nativeId, { bluetooth });
  if (!onSpeaker && call.close) {
    update(call.nativeId, { close: false });
    setVolume(1);
  }
};

/** Drops sound and picture and forgets the call. Does not tell the server or the phone. */
const cleanUp = () => {
  const old = currentRef.current?.meeting;
  setCurrent(null);
  old?.leave().catch(() => {});
  stopEncryption?.();
  clearInterval(listening);
  // RealtimeKit stops its own notification only while the window that started the call is open.
  NativeModules.RTKHelper?.stopMeetingService?.();
  if (!windows.size) stopPhoneEvents(); // the next window listens again, and gets what it missed
};

/** Makes room for a new call. True when there was a ringing call in this chat, which is now answered. */
async function answeredInstead(conversationId: Id<'conversations'>) {
  const session = await Native.getActiveCallSession();
  if (!session) return false;
  if (session.status === 'ringing') {
    if (session.incomingCallEvent?.metadata?.conversationId !== conversationId) throw new Error('Answer or decline the incoming call first.');
    await Native.answerCall(session.id);
    return true;
  }
  // The phone still holds a call that this app no longer knows, for example after a reload.
  await Native.reportCallEnded(session.id, 'failed');
  return false;
}

export function CallProvider({ children }: { children: ReactNode }) {
  const me = useMe();
  const { conversations } = useChats();
  const [, initMeeting] = useRealtimeKitClient({
    resetOnLeave: true,
    keepAliveService: { enabled: true, title: 'Ongoing call', text: 'Tap to return to the call' },
  });
  const current = useSyncExternalStore(watch, () => currentRef.current);
  useEffect(() => {
    conversationsRef.current = conversations;
  }, [conversations]);

  const connect = useCallback(
    async (nativeId: string, join: Join) => {
      const stillWanted = () => currentRef.current?.nativeId === nativeId;
      const conversationId = currentRef.current?.conversationId;
      if (!conversationId) return;
      const key = await chatKey(conversationId, join.epoch);
      if (!stillWanted()) return;
      const secure = encryptCall(key, join.call_id, me);
      stopEncryption = secure.stop;
      const client = await initMeeting({ authToken: join.token, defaults: { audio: true, video: join.video } });
      if (!client) throw new Error('Could not connect the call');
      if (!stillWanted()) return void client.leave().catch(() => {});
      await secure.follow(client);
      update(nativeId, { meeting: client });
      onRoute(Native.getAudioSession().currentRoute);
      clearInterval(listening);
      listening = watchFeedback(nativeId);

      const connected = () => {
        const call = currentRef.current;
        if (call?.nativeId !== nativeId || call.phase === 'connected') return;
        update(nativeId, { phase: 'connected', connectedAt: Date.now() });
        Native.reportOutgoingCallConnected(nativeId).catch(() => {}); // refused for incoming calls, which is fine
      };
      client.participants.joined.on('participantJoined', connected);
      watchConnection(client, {
        isGroup: !!currentRef.current?.isGroup,
        isLive: stillWanted,
        onWeak: (weak) => update(nativeId, { weak }),
        onLost: () => void Native.endCall(nativeId).catch(cleanUp),
      });
      // The camera can stop by itself: refused, or taken by another app.
      const camera = () => update(nativeId, { cameraOn: client.self.videoEnabled });
      client.self.on('videoUpdate', camera);
      await client.join();
      if (!stillWanted()) return void client.leave().catch(() => {});
      camera();
      if (currentRef.current?.muted) await client.self.disableAudio();
      if (client.participants.joined.size > 0) connected();
    },
    [initMeeting, me],
  );

  const start = useCallback(
    async ({ conversationId, title, isGroup, video }: StartCall) => {
      if (currentRef.current) return router.navigate('/call');
      if (starting) return;
      starting = true;
      let nativeId: string | undefined;
      try {
        if (!(await requestRecordingPermissionsAsync()).granted) throw new Error('Allow microphone access in Settings to call.');
        if (video && !(await requestCameraPermissionsAsync()).granted) throw new Error('Allow camera access in Settings for video calls.');
        if (await answeredInstead(conversationId)) return;
        nativeId = await Native.startOutgoingCall(
          { id: conversationId, displayName: title },
          { hasVideo: video, supportsHolding: false, supportsDTMF: false },
        );
        setCurrent({
          nativeId, callId: null, conversationId, title, isGroup, video,
          phase: 'connecting', connectedAt: null, muted: false, cameraOn: video, speaker: video,
        });
        starting = false;
        router.navigate('/call');
        const join = await withChatKey(conversationId, ({ epoch }) => convex.action(api.calls.start, { conversation_id: conversationId, video, epoch }));
        const now = currentRef.current as Current | null;
        if (now?.nativeId !== nativeId) return void leaveOnServer(join.call_id); // hung up already
        rung.add(join.call_id);
        update(nativeId, { callId: join.call_id, phase: 'ringing' });
        await connect(nativeId, join);
      } catch (e) {
        const call = currentRef.current as Current | null;
        const wasOurs = !!nativeId && call?.nativeId === nativeId;
        if (wasOurs && call?.callId) leaveOnServer(call.callId);
        if (wasOurs) cleanUp();
        if (nativeId) Native.reportCallEnded(nativeId, 'failed').catch(() => {});
        if (!nativeId || wasOurs) notice('Call failed', errorText(e));
      } finally {
        if (!nativeId) starting = false; // otherwise a newer call may be starting by now
      }
    },
    [connect],
  );

  const answer = useCallback(
    async (nativeId: string, requestId: string) => {
      const session = await Native.getActiveCallSession();
      const event = session?.id === nativeId ? session.incomingCallEvent : undefined;
      if (!event) return void Native.failIncomingCallConnected(nativeId, requestId);
      const conversationId = String(event.metadata?.conversationId ?? '') as Id<'conversations'>;
      const callId = event.serverCallId as Id<'calls'>;
      const conversation = conversationsRef.current?.find((c) => c.id === conversationId);
      const video = event.hasVideo ?? false;
      setCurrent({
        nativeId, callId, conversationId, video,
        title: conversation?.title ?? event.caller.displayName ?? 'Unknown',
        isGroup: conversation?.kind === 'group',
        phase: 'connecting', connectedAt: null, muted: session?.isMuted ?? false, cameraOn: video, speaker: video,
      });
      router.navigate('/call');
      try {
        const join = await convex.action(api.calls.join, { call_id: callId });
        await connect(nativeId, join);
        await Native.fulfillIncomingCallConnected(requestId);
      } catch (e) {
        leaveOnServer(callId);
        if (currentRef.current?.nativeId === nativeId) {
          cleanUp();
          notice('Call failed', errorText(e));
        }
        Native.failIncomingCallConnected(nativeId, requestId).catch(() => {});
      }
    },
    [connect],
  );

  useEffect(() => {
    stopPhoneEvents(); // those of an earlier window
    phoneEvents = [
      Native.addCallAnsweredListener(({ id, requestId }) => void answer(id, requestId)),
      // The user hung up or declined, in our app or on the phone's own call screen.
      Native.addCallEndedListener(({ id, session }) => {
        const mine = currentRef.current?.nativeId === id ? currentRef.current : null;
        const callId = mine?.callId ?? (session.incomingCallEvent?.serverCallId as Id<'calls'> | undefined);
        if (callId) leaveOnServer(callId);
        if (mine) cleanUp();
      }),
      // Ended without the user: other side hung up, or nobody answered in time.
      Native.addReportedCallEndedListener(({ id }) => {
        const mine = currentRef.current?.nativeId === id ? currentRef.current : null;
        if (!mine) return; // an unanswered incoming ring: the caller's phone closes the call
        if (mine.callId) leaveOnServer(mine.callId);
        cleanUp();
      }),
      Native.addAudioRouteChangedListener(({ currentRoute }) => onRoute(currentRoute)),
      Native.addSetMutedActionListener(({ id, isMuted }) => {
        if (currentRef.current?.nativeId !== id) return;
        update(id, { muted: isMuted });
        const self = currentRef.current.meeting?.self;
        (isMuted ? self?.disableAudio() : self?.enableAudio())?.catch(() => {});
      }),
    ];
    return () => {
      if (!currentRef.current) stopPhoneEvents();
    };
  }, [answer]);

  // Rings while the app is running, even with push not set up. When a push also arrives,
  // the phone's call system refuses the second ring.
  const ring = useCallback(
    (call: Call) => {
      const fresh = Date.now() - call.created_at < RING_MS;
      if (call.status !== 'ringing' || !call.ready || call.caller_id === me || !fresh) return;
      if (rung.has(call.id) || currentRef.current) return;
      rung.add(call.id);
      (async () => {
        const conversation = conversationsRef.current?.find((c) => c.id === call.conversation_id);
        const name = call.caller_name;
        await Native.reportIncomingCall({
          eventId: call.id,
          serverCallId: call.id,
          hasVideo: call.video,
          supportsHolding: false,
          supportsDTMF: false,
          startedAt: new Date(call.created_at).toISOString(),
          caller: {
            id: call.caller_id,
            displayName: conversation?.kind === 'group' ? `${name} (${conversation.title})` : name,
          },
          metadata: { conversationId: call.conversation_id },
        });
      })().catch(() => {}); // already ringing from the push, or on another call
    },
    [me],
  );

  const calls = useLive(api.calls.mine, {});
  const callId = current?.callId;
  useEffect(() => {
    if (!calls) return;
    calls.forEach(ring);
    // Over: stop our call, or stop ringing if we never answered.
    Native.getActiveCallSession()
      .then((session) => {
        const mine = currentRef.current;
        const incomingId = session?.incomingCallEvent?.serverCallId;
        const ended = (id?: string | null) => calls.find((c) => c.id === id && isOver(c));
        const call = ended(mine?.callId) ?? ended(incomingId);
        const nativeId = call && (mine && call.id === mine.callId ? mine.nativeId : session?.id);
        if (nativeId) return Native.reportCallEnded(nativeId, call.status === 'missed' ? 'unanswered' : 'remoteEnded');
        // Still ringing here, but answered on another device of mine. In a group it may have been someone else.
        const answered = session?.status === 'ringing' && calls.find((c) => c.id === incomingId && c.status === 'active');
        if (answered && conversationsRef.current?.find((c) => c.id === answered.conversation_id)?.kind === 'dm') {
          return Native.reportCallEnded(session.id, 'answeredElsewhere');
        }
      })
      .catch(() => {});
  }, [callId, calls, ring]);

  const value = useMemo<Calls>(() => {
    const id = current?.nativeId;
    return {
      current,
      meeting: current?.meeting,
      start,
      hangUp: () => {
        if (id) Native.endCall(id).catch(cleanUp);
      },
      // The phone's call screen has its own mute button, so both go through the listener above.
      toggleMute: () => {
        if (id) Native.setMuted(id, !current.muted).catch(() => {});
      },
      toggleCamera: () => {
        const self = current?.meeting?.self;
        if (!id || !self) return;
        const on = !current.cameraOn;
        (async () => {
          if (on && !(await requestCameraPermissionsAsync()).granted) throw new Error('Allow camera access in Settings.');
          await (on ? self.enableVideo() : self.disableVideo());
          update(id, { cameraOn: on });
          await Native.reportVideo(id, on);
        })().catch((e) => notice('Camera', errorText(e)));
      },
      flipCamera: () => {
        const self = current?.meeting?.self;
        if (!self) return;
        (async () => {
          type Camera = { deviceId: string; facing?: string };
          const cameras = (await self.getVideoDevices()) as unknown as (MediaDeviceInfo & Camera)[];
          const now = self.getCurrentDevices().video as unknown as Camera | undefined;
          const next = cameras.find((c) => c.facing !== now?.facing) ?? cameras.find((c) => c.deviceId !== now?.deviceId);
          if (next) await self.setDevice(next);
        })().catch((e) => notice('Camera', errorText(e)));
      },
      toggleSpeaker: () => {
        if (!id) return;
        Native.setAudioSessionPortOverride(!current.speaker);
        update(id, { speaker: !current.speaker });
      },
    };
  }, [current, start]);

  return <CallsContext value={value}>{children}</CallsContext>;
}
