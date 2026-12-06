// The slice of the service worker's global scope `sw.ts` uses (M5c R17). The program's lib is DOM,
// and `/// <reference lib="webworker" />` would clash with it, so these are local, structural
// interfaces of the standard ones. Types only: nothing here reaches the built script.

export interface ExtendableEvent extends Event {
  waitUntil(p: Promise<unknown>): void;
}

export interface PushMessageData {
  /** Throws when the body is not JSON. */
  json(): unknown;
}

export interface PushEvent extends ExtendableEvent {
  readonly data: PushMessageData | null;
}

export interface ShownNotification {
  readonly data: unknown;
  close(): void;
}

export interface NotificationEvent extends ExtendableEvent {
  readonly notification: ShownNotification;
}

/** `NotificationOptions` with `renotify`, which the DOM lib leaves out. */
export interface ShowOptions {
  body?: string;
  tag: string;
  renotify: boolean;
  icon: string;
  data: { task?: string; occ?: string };
}

export interface WindowClient {
  readonly url: string;
  readonly focused: boolean;
  focus(): Promise<WindowClient>;
  postMessage(message: unknown): void;
}

export interface Clients {
  matchAll(o: { type: "window"; includeUncontrolled: boolean }): Promise<readonly WindowClient[]>;
  openWindow(url: string): Promise<WindowClient | null>;
  claim(): Promise<void>;
}

export interface ServiceWorkerGlobalScope {
  readonly clients: Clients;
  readonly registration: { showNotification(title: string, options: ShowOptions): Promise<void> };
  skipWaiting(): Promise<void>;
  addEventListener(type: "install" | "activate", listener: (e: ExtendableEvent) => void): void;
  addEventListener(type: "push", listener: (e: PushEvent) => void): void;
  addEventListener(type: "notificationclick", listener: (e: NotificationEvent) => void): void;
}
