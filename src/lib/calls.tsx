// Joins three things: our server (who is calling whom), the phone's own call system
// (ringing, lock screen, audio route) and RealtimeKit (sound and picture).
import { useRealtimeKitClient } from '@cloudflare/realtimekit-react-native';
import { requestRecordingPermissionsAsync } from 'expo-audio';
import * as Native from 'expo-callkit-telecom';
import { requestCameraPermissionsAsync } from 'expo-image-picker';
import { router } from 'expo-router';
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { api } from '../../convex/_generated/api';
import type { Id } from '../../convex/_generated/dataModel';
import { convex, errorText } from './backend';
import { CallsContext, isOver, leaveOnServer, RING_MS, type Call, type CallInfo, type Calls, type Join, type StartCall } from './calls-context';
import { useChats } from './chat';
import { notice } from './dialogs';
import { useLive, useMe } from './session';

/** `nativeId` is the phone's id for the call; `callId` is our server's. */
type Current = CallInfo & { nativeId: string };

export function CallProvider({ children }: { children: ReactNode }) {
  const me = useMe();
  const { conversations } = useChats();
  const [meeting, initMeeting] = useRealtimeKitClient({
    resetOnLeave: true,
    keepAliveService: { enabled: true, title: 'Ongoing call', text: 'Tap to return to the call' },
  });
  const [current, setCurrentState] = useState<Current | null>(null);
  // Native events arrive outside React's render, so they read refs.
  const currentRef = useRef<Current | null>(null);
  const meetingRef = useRef<typeof meeting>(undefined);
  const conversationsRef = useRef(conversations);
  const rung = useRef(new Set<string>());
  useEffect(() => {
    conversationsRef.current = conversations;
  }, [conversations]);

  const setCurrent = useCallback((next: Current | null) => {
    currentRef.current = next;
    setCurrentState(next);
  }, []);
  const update = useCallback(
    (nativeId: string, change: Partial<Current>) => {
      if (currentRef.current?.nativeId === nativeId) setCurrent({ ...currentRef.current, ...change });
    },
    [setCurrent],
  );

  /** Drops sound and picture and forgets the call. Does not tell the server or the phone. */
  const cleanUp = useCallback(() => {
    const old = meetingRef.current;
    meetingRef.current = undefined;
    setCurrent(null);
    old?.leave().catch(() => {});
  }, [setCurrent]);

  const connect = useCallback(
    async (nativeId: string, join: Join) => {
      const stillWanted = () => currentRef.current?.nativeId === nativeId;
      const client = await initMeeting({ authToken: join.token, defaults: { audio: true, video: join.video } });
      if (!client) throw new Error('Could not connect the call');
      if (!stillWanted()) return void client.leave().catch(() => {});
      meetingRef.current = client;

      const connected = () => {
        const call = currentRef.current;
        if (call?.nativeId !== nativeId || call.phase === 'connected') return;
        update(nativeId, { phase: 'connected', connectedAt: Date.now() });
        Native.reportOutgoingCallConnected(nativeId).catch(() => {}); // refused for incoming calls, which is fine
      };
      client.participants.joined.on('participantJoined', connected);
      client.participants.joined.on('participantLeft', () => {
        const call = currentRef.current;
        if (call?.nativeId === nativeId && !call.isGroup) Native.endCall(nativeId).catch(cleanUp);
      });
      client.self.on('roomLeft', ({ state }: { state: string }) => {
        if (state !== 'left' && stillWanted()) Native.endCall(nativeId).catch(cleanUp);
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
    [cleanUp, initMeeting, update],
  );

  const start = useCallback(
    async ({ conversationId, title, isGroup, video }: StartCall) => {
      if (currentRef.current) return router.navigate('/call');
      let nativeId: string | undefined;
      try {
        if (!(await requestRecordingPermissionsAsync()).granted) throw new Error('Allow microphone access in Settings to call.');
        if (video && !(await requestCameraPermissionsAsync()).granted) throw new Error('Allow camera access in Settings for video calls.');
        nativeId = await Native.startOutgoingCall(
          { id: conversationId, displayName: title },
          { hasVideo: video, supportsHolding: false, supportsDTMF: false },
        );
        setCurrent({
          nativeId, callId: null, conversationId, title, isGroup, video,
          phase: 'connecting', connectedAt: null, muted: false, cameraOn: video, speaker: video,
        });
        router.navigate('/call');
        const join = await convex.action(api.calls.start, { conversation_id: conversationId, video });
        const now = currentRef.current as Current | null;
        if (now?.nativeId !== nativeId) return void leaveOnServer(join.call_id); // hung up already
        rung.current.add(join.call_id);
        update(nativeId, { callId: join.call_id, phase: 'ringing' });
        await connect(nativeId, join);
      } catch (e) {
        const call = currentRef.current as Current | null;
        const wasOurs = !!nativeId && call?.nativeId === nativeId;
        if (wasOurs && call?.callId) leaveOnServer(call.callId);
        if (wasOurs) cleanUp();
        if (nativeId) Native.reportCallEnded(nativeId, 'failed').catch(() => {});
        if (!nativeId || wasOurs) notice('Call failed', errorText(e));
      }
    },
    [cleanUp, connect, setCurrent, update],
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
    [cleanUp, connect, setCurrent],
  );

  useEffect(() => {
    const subscriptions = [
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
      Native.addSetMutedActionListener(({ id, isMuted }) => {
        if (currentRef.current?.nativeId !== id) return;
        update(id, { muted: isMuted });
        const self = meetingRef.current?.self;
        (isMuted ? self?.disableAudio() : self?.enableAudio())?.catch(() => {});
      }),
    ];
    return () => subscriptions.forEach((s) => s.remove());
  }, [answer, cleanUp, update]);

  // Rings while the app is running, even with push not set up. When a push also arrives,
  // the phone's call system refuses the second ring.
  const ring = useCallback(
    (call: Call) => {
      const fresh = Date.now() - call.created_at < RING_MS;
      if (call.status !== 'ringing' || !call.ready || call.caller_id === me || !fresh) return;
      if (rung.current.has(call.id) || currentRef.current) return;
      rung.current.add(call.id);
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
      })
      .catch(() => {});
  }, [callId, calls, ring]);

  const value = useMemo<Calls>(() => {
    const id = current?.nativeId;
    return {
      current,
      meeting,
      start,
      hangUp: () => {
        if (id) Native.endCall(id).catch(cleanUp);
      },
      // The phone's call screen has its own mute button, so both go through the listener above.
      toggleMute: () => {
        if (id) Native.setMuted(id, !current.muted).catch(() => {});
      },
      toggleCamera: () => {
        const self = meetingRef.current?.self;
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
        const self = meetingRef.current?.self;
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
  }, [cleanUp, current, meeting, start, update]);

  return <CallsContext value={value}>{children}</CallsContext>;
}
