/**
 * Tab ids must be unique among the open tabs: saves from one tab don't conflict with each other, so two
 * tabs sharing an id would overwrite each other's drawing unnoticed. A reloaded tab takes over the id of
 * the page before it (named in its draft, see `createSaveQueues().continueAs`), but a duplicated browser
 * tab copies the draft too, while the original is still open. So before taking over an id, a tab asks the
 * others whether one of them holds it.
 */
export interface TabIdRegistry {
  /** Marks `id` as used by this tab, and answers other tabs asking about it from now on. */
  hold(id: string): void;
  /** Resolves false when this or another open tab holds `id` (asked over a BroadcastChannel). */
  isFree(id: string): Promise<boolean>;
  /** Stops answering (tests; a tab's registry lives as long as the page). */
  close(): void;
}

type Message = { type: "who-has"; id: string; nonce: string } | { type: "has"; nonce: string };

const CHANNEL = "sdl:tab-ids";
/**
 * Open tabs answer at once; one that takes longer than this is treated as gone. A trade-off: a tab too busy
 * (or throttled) to answer in time lets its id count as free, so a duplicate may keep it.
 */
const ANSWER_WITHIN_MS = 150;

export function createTabIdRegistry(channelName = CHANNEL, answerWithinMs = ANSWER_WITHIN_MS): TabIdRegistry {
  const held = new Set<string>();
  const waiting = new Map<string, () => void>();
  let channel: BroadcastChannel | null = null;

  function open(): BroadcastChannel | null {
    if (channel || typeof BroadcastChannel === "undefined") return channel;
    const opened = new BroadcastChannel(channelName);
    opened.onmessage = (event: MessageEvent<Message>) => {
      const message = event.data;
      if (message?.type === "who-has" && held.has(message.id)) {
        opened.postMessage({ type: "has", nonce: message.nonce } satisfies Message);
      } else if (message?.type === "has") {
        waiting.get(message.nonce)?.();
      }
    };
    channel = opened;
    return opened;
  }

  return {
    hold(id) {
      held.add(id);
      open();
    },
    isFree(id) {
      if (held.has(id)) return Promise.resolve(false);
      const asking = open();
      // Without BroadcastChannel there is no one to ask (and no duplicate to tell apart).
      if (!asking) return Promise.resolve(true);
      const nonce = crypto.randomUUID();
      return new Promise((resolve) => {
        const timeout = setTimeout(() => {
          waiting.delete(nonce);
          resolve(true);
        }, answerWithinMs);
        waiting.set(nonce, () => {
          clearTimeout(timeout);
          waiting.delete(nonce);
          resolve(false);
        });
        asking.postMessage({ type: "who-has", id, nonce } satisfies Message);
      });
    },
    close() {
      channel?.close();
      channel = null;
      held.clear();
    },
  };
}

let shared: TabIdRegistry | null = null;

/** This tab's registry. */
export function tabIds(): TabIdRegistry {
  return (shared ??= createTabIdRegistry());
}
