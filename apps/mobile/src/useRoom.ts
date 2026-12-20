import { useEffect, useRef, useState } from "react";
import { AppState } from "react-native";
import { addNetworkStateListener, type NetworkState } from "expo-network";
import { watchRoom, type Feed } from "./room";
import { openListener } from "./service";

export function useRoom(code: string) {
  const [feed, setFeed] = useState<Feed>({ connection: "connecting" });
  const watcher = useRef<ReturnType<typeof watchRoom> | null>(null);
  useEffect(() => {
    let frame: number | undefined;
    let pending: Feed;
    const listener = watchRoom(code, openListener, (next) => {
      pending = next;
      // Reduce every event in order, paint at most once per frame.
      frame ??= requestAnimationFrame(() => {
        frame = undefined;
        setFeed(pending);
      });
    });
    watcher.current = listener;
    let background = false;
    let network: NetworkState | undefined;
    const subscription = AppState.addEventListener("change", (state) => {
      if (state === "background") {
        background = true;
        listener.suspend();
      } else if (state === "active" && background) {
        background = false;
        listener.reconnect();
      }
    });
    const connectivity = addNetworkStateListener((next) => {
      const previous = network;
      network = next;
      if (background) return;
      if (next.isConnected === false) listener.suspend();
      else if (previous?.isConnected === false || (previous && next.type !== previous.type)) {
        listener.reconnect();
      }
    });
    return () => {
      subscription.remove();
      connectivity.remove();
      listener.stop();
      if (frame !== undefined) cancelAnimationFrame(frame);
    };
  }, [code]);
  return { ...feed, retry: () => watcher.current?.reconnect() };
}
