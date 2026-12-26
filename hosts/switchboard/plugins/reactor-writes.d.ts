import type { HostPlugin } from "@powerhousedao/host-core";

export const REACTOR_WRITE_CHECKS: readonly [
  "assertCanWrite",
  "assertCanWriteCanonical",
  "assertCanApplyActions",
  "assertCanCreate",
];
export const SYNC_MUTATIONS: readonly [
  "Mutation.touchChannel",
  "Mutation.pushSyncEnvelopes",
];
export const REFUSAL: string;
export function runningField(reactor: object): string | undefined | null;
export function closeReactorWrites(target: object): void;
export function assertReactorWritesClosed(reactor: unknown): void;
declare const plugin: HostPlugin;
export default plugin;
