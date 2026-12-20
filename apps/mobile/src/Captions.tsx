import { memo, useContext, useEffect, useLayoutEffect, useRef, useState } from "react";
import { AccessibilityInfo, Platform, ScrollView, StyleSheet, Text, View } from "react-native";
import { ArrowDown, AudioLines } from "lucide-react-native";
import { LinearGradient } from "expo-linear-gradient";
import type { Caption, Language, LanguagePair } from "@angel/protocol";
import { Button, font, Spanish, Theme, ui } from "./ui";
import type { Room } from "./room";
import { previewSteps } from "./preview";

export type Mode = Language | "both";
type Format = LanguagePair & { mode: Mode; size: number; pace?: boolean };

function Draft({ value, lang, size, pace }: { value: string; lang: Language; size: number; pace?: boolean }) {
  const [shown, setShown] = useState("");
  const visible = useRef("");
  useLayoutEffect(() => {
    const steps = pace ? previewSteps(value, visible.current, lang) : [value];
    const start = performance.now();
    const interval = Math.min(75, 240 / steps.length);
    let timer: ReturnType<typeof setTimeout>;
    function tick() {
      const index = Math.min(Math.floor((performance.now() - start) / interval), steps.length - 1);
      visible.current = steps[index];
      setShown(steps[index]);
      if (index + 1 < steps.length)
        timer = setTimeout(
          tick,
          Math.max(16, Math.ceil((index + 1) * interval - (performance.now() - start))),
        );
    }
    tick();
    return () => clearTimeout(timer);
  }, [value, lang, pace]);
  return <Line value={shown} lang={lang} size={size} preview />;
}

function Line({
  value,
  lang,
  size,
  preview,
  secondary,
}: {
  value: string;
  lang: Language;
  size: number;
  preview?: boolean;
  secondary?: boolean;
}) {
  const theme = useContext(Theme);
  const rtl = lang === "ar";
  return (
    <Text
      selectable={!preview}
      accessibilityLanguage={lang}
      style={{
        fontFamily: font.text,
        fontSize: size,
        lineHeight: Math.ceil(size * 1.38),
        color: preview ? theme.muted : secondary ? theme.accent : theme.ink,
        textAlign: rtl ? "right" : "left",
        writingDirection: rtl ? "rtl" : "ltr",
      }}
    >
      {value}
    </Text>
  );
}

export const Phrase = memo(function Phrase({
  line,
  source,
  target,
  mode,
  size,
  pace,
}: Format & { line: Caption }) {
  const theme = useContext(Theme);
  const spoken = mode !== target && line[source];
  const translation = mode !== source && (line[target] || line.translationDraft);
  if (!spoken && !translation) return null;
  return (
    <View style={styles.phrase}>
      {!!spoken && <Line lang={source} value={spoken} size={size} />}
      {!!translation && (
        <View
          style={
            mode === "both" && {
              borderColor: theme.gold,
              borderLeftWidth: target === "ar" ? 0 : 2,
              borderRightWidth: target === "ar" ? 2 : 0,
              paddingLeft: target === "ar" ? 0 : 13,
              paddingRight: target === "ar" ? 13 : 0,
            }
          }
        >
          {line[target] ? (
            <Line lang={target} value={translation} size={size} secondary={mode === "both"} />
          ) : (
            <Draft value={translation} lang={target} size={size} pace={pace} />
          )}
        </View>
      )}
    </View>
  );
});

export function Captions({ room, mode, size }: { room: Room; mode: Mode; size: number }) {
  const theme = useContext(Theme);
  const es = useContext(Spanish);
  const log = useRef<React.ComponentRef<typeof ScrollView>>(null);
  const follow = useRef(true);
  const [following, setFollowing] = useState(true);
  const lastY = useRef(0);
  const previousHeight = useRef(0);
  const [reduced, setReduced] = useState(true);
  const { session, captions, draft, warning, transcribing } = room;
  const { source, target, status } = session;
  const showDraft = mode !== target && draft;
  const waiting =
    !showDraft &&
    !captions.some((line) => (mode === target ? line[target] || line.translationDraft : line[source]));
  const translating =
    status === "live" &&
    mode !== source &&
    !warning &&
    (draft || (captions.at(-1)?.[target] === "" && !captions.at(-1)?.translationDraft));

  useEffect(() => {
    void AccessibilityInfo.isReduceMotionEnabled().then(setReduced);
    const sub = AccessibilityInfo.addEventListener("reduceMotionChanged", setReduced);
    return () => sub.remove();
  }, []);

  function pin(value: boolean) {
    if (value === follow.current) return;
    follow.current = value;
    setFollowing(value);
  }

  function hint() {
    if (status === "paused") return es ? "Sesión en pausa" : "Session paused";
    if (translating) return es ? "Traduciendo…" : "Translating…";
    if (transcribing) return es ? "Transcribiendo…" : "Transcribing…";
    return es ? "Esperando al orador…" : "Waiting for the speaker…";
  }

  return (
    <View style={ui.flex}>
      <ScrollView
        ref={log}
        style={ui.flex}
        contentContainerStyle={styles.feed}
        accessibilityLabel={es ? "Subtítulos" : "Live captions"}
        maintainVisibleContentPosition={!following ? { minIndexForVisible: 0 } : undefined}
        scrollEventThrottle={16}
        onScrollBeginDrag={() => pin(false)}
        onScroll={({ nativeEvent: { contentOffset, contentSize, layoutMeasurement } }) => {
          const y = contentOffset.y;
          const gap = contentSize.height - layoutMeasurement.height - y;
          if (gap <= 6) pin(true);
          else if (Platform.OS === "web" && y < lastY.current) pin(false);
          lastY.current = y;
        }}
        onLayout={() => {
          if (follow.current) log.current?.scrollToEnd({ animated: false });
        }}
        onContentSizeChange={(_, height) => {
          const delta = height - previousHeight.current;
          const animated = !reduced && previousHeight.current > 0 && delta > 0 && delta < 300;
          previousHeight.current = height;
          if (follow.current) log.current?.scrollToEnd({ animated });
        }}
      >
        {waiting && !warning && (
          <View style={styles.wait}>
            <AudioLines color={theme.gold} size={33} />
            <Text style={[ui.detail, { color: theme.muted }]}>{hint()}</Text>
          </View>
        )}
        {captions.map((line) => (
          <Phrase key={line.id} {...{ line, mode, size, source, target }} pace={!reduced} />
        ))}
        {!!showDraft && (
          <View style={styles.phrase}>
            <Draft value={showDraft} lang={source} size={size} pace={!reduced} />
          </View>
        )}
      </ScrollView>
      <LinearGradient pointerEvents="none" colors={[theme.page, theme.page + "00"]} style={styles.edge} />
      {!following && (
        <Button
          label={es ? "Ir al final" : "Jump to latest"}
          icon={ArrowDown}
          primary
          style={styles.jump}
          onPress={() => {
            pin(true);
            log.current?.scrollToEnd({ animated: !reduced });
          }}
        />
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  feed: { flexGrow: 1, paddingTop: 28, paddingHorizontal: 23, paddingBottom: 6 },
  edge: { position: "absolute", top: 0, left: 0, right: 0, height: 28 },
  phrase: { marginBottom: 22, gap: 8 },
  wait: { flex: 1, justifyContent: "center", alignItems: "center", gap: 18 },
  jump: {
    position: "absolute",
    bottom: 14,
    alignSelf: "center",
    minHeight: 48,
    paddingVertical: 9,
    elevation: 4,
  },
});
