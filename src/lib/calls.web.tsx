// Calls in a browser: same server and RealtimeKit as the phones, but the browser has no
// call system, so ringing is a dialog inside the page with ringing.ts, and only works while it is open.
import RealtimeKitClient from '@cloudflare/realtimekit';
import { router } from 'expo-router';
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Modal, View } from 'react-native';
import { Ring } from '@/components/ticks';
import { Avatar, Button, Text } from '@/components/ui';
import { api } from '../../convex/_generated/api';
import { convex, errorText } from './backend';
import { CallsContext, isOver, leaveOnServer, RING_MS, type Call, type CallInfo, type Calls, type Join, type StartCall } from './calls-context';
import { encryptCall } from './call-crypto';
import { useChats } from './chat';
import { notice } from './dialogs';
import { chatKey, withChatKey } from './keys';
import { useRinging } from './ringing';
import { useLive, useMe } from './session';
import { call as look } from './theme';

type Incoming = { call: Call; title: string; isGroup: boolean };

export function CallProvider({ children }: { children: ReactNode }) {
  const me = useMe();
  const { conversations } = useChats();
  const [current, setCurrentState] = useState<CallInfo | null>(null);
  const [incoming, setIncoming] = useState<Incoming | null>(null);
  const [meeting, setMeeting] = useState<RealtimeKitClient>();
  const currentRef = useRef<CallInfo | null>(null);
  const meetingRef = useRef<RealtimeKitClient>(undefined);
  const secureRef = useRef<ReturnType<typeof encryptCall>>(undefined);
  /** Goes up whenever a call starts or ends, so slow steps can tell they are out of date. */
  const attempt = useRef(0);
  const rung = useRef(new Set<string>());

  const setCurrent = useCallback((next: CallInfo | null) => {
    currentRef.current = next;
    setCurrentState(next);
  }, []);
  const update = useCallback(
    (change: Partial<CallInfo>) => currentRef.current && setCurrent({ ...currentRef.current, ...change }),
    [setCurrent],
  );

  const hangUp = useCallback(() => {
    const call = currentRef.current;
    if (!call) return;
    attempt.current++;
    const old = meetingRef.current;
    meetingRef.current = undefined;
    setMeeting(undefined);
    setCurrent(null);
    old?.leave().catch(() => {});
    secureRef.current?.stop();
    if (call.callId) leaveOnServer(call.callId);
  }, [setCurrent]);

  const run = useCallback(
    async (info: StartCall, request: () => Promise<Join>, phase: CallInfo['phase']) => {
      if (currentRef.current) return;
      const mine = ++attempt.current;
      const stale = () => attempt.current !== mine;
      setCurrent({ ...info, callId: null, phase: 'connecting', connectedAt: null, muted: false, cameraOn: info.video, speaker: true });
      router.navigate('/call');
      try {
        const join = await request();
        if (stale()) return void leaveOnServer(join.call_id);
        rung.current.add(join.call_id);
        update({ callId: join.call_id, phase });
        const key = await chatKey(info.conversationId, join.epoch);
        if (stale()) return;
        const secure = (secureRef.current = encryptCall(key, join.call_id, me));
        const client = await RealtimeKitClient.init({ authToken: join.token, defaults: { audio: true, video: info.video } });
        if (stale()) return void client.leave().catch(() => {});
        await secure.follow(client);
        const connected = () => {
          if (!stale() && currentRef.current?.phase !== 'connected') update({ phase: 'connected', connectedAt: Date.now() });
        };
        client.participants.joined.on('participantJoined', connected);
        client.participants.joined.on('participantLeft', () => {
          if (!stale() && !info.isGroup) hangUp();
        });
        client.self.on('roomLeft', () => {
          if (!stale()) hangUp();
        });
        // The camera can stop by itself: unplugged, or taken by another app.
        const camera = () => {
          if (!stale()) update({ cameraOn: client.self.videoEnabled });
        };
        client.self.on('videoUpdate', camera);
        await client.join();
        if (stale()) return void client.leave().catch(() => {});
        if ((currentRef.current as CallInfo | null)?.muted) await client.self.disableAudio();
        meetingRef.current = client;
        setMeeting(client);
        camera();
        if (client.participants.joined.size > 0) connected();
      } catch (e) {
        if (stale()) return;
        hangUp();
        notice('Call failed', errorText(e));
      }
    },
    [hangUp, me, setCurrent, update],
  );

  // Nobody answered.
  const waiting = current && current.phase !== 'connected';
  useEffect(() => {
    if (!waiting) return;
    const timer = setTimeout(hangUp, RING_MS);
    return () => clearTimeout(timer);
  }, [waiting, hangUp]);
  useEffect(() => {
    if (!incoming) return;
    const timer = setTimeout(() => setIncoming(null), RING_MS);
    return () => clearTimeout(timer);
  }, [incoming]);

  const calls = useLive(api.calls.mine, {});
  useEffect(() => {
    const now = calls?.find((x) => x.id === current?.callId);
    if (now && isOver(now)) hangUp();
    const shown = calls?.find((x) => x.id === incoming?.call.id);
    // In a chat of two, "active" means that I answered on another device.
    if (shown && (isOver(shown) || (shown.status === 'active' && !incoming?.isGroup))) setIncoming(null);
    const call = calls?.find(
      (x) => x.status === 'ringing' && x.ready && x.caller_id !== me && Date.now() - x.created_at < RING_MS && !rung.current.has(x.id),
    );
    if (!call || current) return;
    rung.current.add(call.id);
    const chat = conversations?.find((x) => x.id === call.conversation_id);
    setIncoming({ call, title: chat?.title ?? call.caller_name, isGroup: chat?.kind === 'group' });
  }, [calls, conversations, current, hangUp, incoming, me]);

  const ringing = current ? null : incoming;
  useRinging(ringing && { title: ringing.title, video: ringing.call.video }, current?.phase === 'ringing' ? current.title : null);

  const value = useMemo<Calls>(() => {
    const report = (e: unknown) => notice('Call', errorText(e));
    return {
      current,
      meeting,
      hangUp,
      start: (info) =>
        run(info, () => withChatKey(info.conversationId, ({ epoch }) => convex.action(api.calls.start, { conversation_id: info.conversationId, video: info.video, epoch })), 'ringing'),
      toggleMute: () => {
        (async () => {
          const muted = !current?.muted;
          const self = meeting?.self;
          await (muted ? self?.disableAudio() : self?.enableAudio());
          update({ muted });
        })().catch(report);
      },
      toggleCamera: () => {
        (async () => {
          const self = meeting?.self;
          if (!self) return;
          await (self.videoEnabled ? self.disableVideo() : self.enableVideo());
          update({ cameraOn: self.videoEnabled });
        })().catch(report);
      },
      flipCamera: () => {
        (async () => {
          const self = meeting?.self;
          if (!self) return;
          const cameras = await self.getVideoDevices();
          const at = cameras.findIndex((x) => x.deviceId === self.getCurrentDevices().video?.deviceId);
          if (cameras.length > 1) await self.setDevice(cameras[(at + 1) % cameras.length]);
        })().catch(report);
      },
      toggleSpeaker() {}, // the computer chooses where sound goes
    };
  }, [current, hangUp, meeting, run, update]);

  return (
    <CallsContext value={value}>
      {children}
      <Modal transparent visible={!!incoming && !current} animationType="fade">
        {incoming ? (
          <View accessibilityLabel="Incoming call" style={{ flex: 1, alignItems: 'center', justifyContent: 'center', padding: 24, backgroundColor: look.bg }}>
            <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center' }}>
              <Ring size={300} length={14} width={2} lit={60} on={look.tickOn} off={look.tick}>
                <Avatar name={incoming.title} size={180} group={incoming.isGroup} onDark />
              </Ring>
              <Text size={30} weight={500} color={look.text} style={{ marginTop: 28, textAlign: 'center' }}>{incoming.title}</Text>
              <Text size={18} color={look.muted}>{incoming.call.video ? 'Incoming video call' : 'Incoming voice call'}</Text>
            </View>
            <View style={{ flexDirection: 'row', gap: 12, width: '100%', maxWidth: 420, paddingBottom: 24 }}>
              <Button
                kind="callDark" title="Decline" style={{ flex: 1, minHeight: 64, borderRadius: 32 }}
                onPress={() => {
                  leaveOnServer(incoming.call.id);
                  setIncoming(null);
                }}
              />
              <Button
                kind="callLight" title="Answer" style={{ flex: 1, minHeight: 64, borderRadius: 32 }}
                onPress={() => {
                  const { call, title, isGroup } = incoming;
                  setIncoming(null);
                  run({ conversationId: call.conversation_id, title, isGroup, video: call.video }, () => convex.action(api.calls.join, { call_id: call.id }), 'connecting');
                }}
              />
            </View>
          </View>
        ) : null}
      </Modal>
    </CallsContext>
  );
}
