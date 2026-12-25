import type RealtimeKitClient from '@cloudflare/realtimekit';
import { createContext, use } from 'react';
import type { FunctionReturnType } from 'convex/server';
import { api } from '../../convex/_generated/api';
import type { Id } from '../../convex/_generated/dataModel';
import { convex } from './backend';

export type CallInfo = {
  /** Server id. Unknown for a moment while an outgoing call is being created. */
  callId: Id<'calls'> | null;
  conversationId: Id<'conversations'>;
  title: string;
  video: boolean;
  isGroup: boolean;
  phase: 'connecting' | 'ringing' | 'connected';
  connectedAt: number | null;
  muted: boolean;
  cameraOn: boolean;
  speaker: boolean;
  /** The network is bad right now. */
  weak?: boolean;
  /** Sound goes through a Bluetooth headset, which shares the air with 2.4 GHz Wi-Fi. */
  bluetooth?: boolean;
  /** Another phone in this call seems to be next to this one, so the speaker is turned down. */
  close?: boolean;
};
export type StartCall = { conversationId: Id<'conversations'>; title: string; isGroup: boolean; video: boolean };

export type Calls = {
  current: CallInfo | null;
  meeting: RealtimeKitClient | undefined;
  start: (options: StartCall) => Promise<void>;
  hangUp: () => void;
  toggleMute: () => void;
  toggleCamera: () => void;
  flipCamera: () => void;
  toggleSpeaker: () => void;
};

export type Call = FunctionReturnType<typeof api.calls.mine>[number];
export type Join = FunctionReturnType<typeof api.calls.join>;
export const RING_MS = 45_000; // same as the timeouts in app.config.ts
export const isOver = (call: Call) => call.status !== 'ringing' && call.status !== 'active';
/** What a call is called in a chat. `mine` means I was the one calling. */
export const callTitle = (call: Pick<Call, 'video' | 'status'>, mine: boolean) => {
  const name = call.video ? 'video call' : 'voice call';
  return !mine && call.status === 'missed' ? `Missed ${name}` : name[0].toUpperCase() + name.slice(1);
};
export const leaveOnServer = (call_id: Id<'calls'>) =>
  convex.mutation(api.calls.leave, { call_id }).catch((e) => console.warn('Leaving call failed', e));

export const CallsContext = createContext<Calls | null>(null);
export function useCalls() {
  const value = use(CallsContext);
  if (!value) throw new Error('useCalls needs CallProvider');
  return value;
}
