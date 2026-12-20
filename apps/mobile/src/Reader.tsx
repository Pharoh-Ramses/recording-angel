import { useContext, useEffect, useMemo, useState } from "react";
import { ActivityIndicator, FlatList, Pressable, Share, StyleSheet, Text, View } from "react-native";
import { useKeepAwake } from "expo-keep-awake";
import { Pause, Play, Share2, Square, Users } from "lucide-react-native";
import type { Caption, SharedTranscript } from "@angel/protocol";
import { Captions, Phrase } from "./Captions";
import { Reader, type Actions } from "./Controls";
import { demo, inviteLink, readShared, rehearsal } from "./service";
import { useRoom } from "./useRoom";
import { Action, Button, font, Notice, Spanish, Theme, ui } from "./ui";

function Awake() {
  useKeepAwake();
  return null;
}

export function Live({ code, controls, ...actions }: Actions & { code: string; controls?: boolean }) {
  const theme = useContext(Theme);
  const es = useContext(Spanish);
  const { room, connection, retry } = useRoom(code);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const retrying = connection === "retrying";
  const again = es ? "Reintentar" : "Retry now";
  const closed = es ? "Sesión finalizada" : "Session ended";

  async function command(action: "pause" | "resume" | "end") {
    setError("");
    setBusy(true);
    try {
      await rehearsal(action, code);
    } catch {
      setError(es ? "No se pudo actualizar la sesión." : "Couldn’t update the demo. Try again.");
    } finally {
      setBusy(false);
    }
  }

  async function share() {
    setError("");
    const link = inviteLink(code);
    try {
      await Share.share({ message: `Recording Angel · ${code}\n${link}` });
    } catch {
      setError(link);
    }
  }

  if (connection === "missing") {
    return (
      <Notice
        leave={actions.leave}
        title={es ? "Sesión no disponible" : "Session unavailable"}
        detail={
          es
            ? "Confirma el código con el anfitrión. Es posible que la sesión haya terminado."
            : "Check the code with the host. The session may have ended."
        }
      />
    );
  }
  if (!room) {
    return (
      <Notice
        leave={actions.leave}
        title={retrying ? (es ? "Reconectando…" : "Reconnecting…") : es ? "Conectando…" : "Connecting…"}
        detail={
          retrying
            ? es
              ? "Verifica tu conexión. Seguiremos intentando."
              : "Check your connection. We’ll keep trying."
            : code
        }
      >
        {retrying ? (
          <Button primary label={again} onPress={retry} />
        ) : (
          <ActivityIndicator color={theme.accent} />
        )}
      </Notice>
    );
  }
  const { session, warning, listeners } = room;
  const ended = session.status === "ended";
  const paused = session.status === "paused";
  if (ended && !room.captions.length) {
    return (
      <Notice
        leave={actions.leave}
        title={closed}
        detail={es ? "Los subtítulos ya no están disponibles." : "Live captions are no longer available."}
      />
    );
  }
  const status = retrying
    ? es
      ? "Reconectando…"
      : "Reconnecting…"
    : ended
      ? closed
      : paused
        ? es
          ? "En pausa"
          : "Paused"
        : es
          ? "En vivo"
          : "Live";
  const color = ended ? theme.muted : paused || retrying ? theme.gold : theme.green;
  const issue =
    warning === "transcription"
      ? es
        ? "Se interrumpieron los subtítulos."
        : "Captions interrupted. Some words may be missing."
      : warning === "translation"
        ? es
          ? "Faltan algunas traducciones."
          : "Some translations are missing. Try the original language."
        : error;
  const host = controls && demo && session.demo && !ended;
  return (
    <Reader
      info={session}
      {...actions}
      right={
        !ended && <Action icon={Share2} label={es ? "Compartir sesión" : "Share session"} onPress={share} />
      }
      status={
        <>
          {!ended && <Awake />}
          <View style={[ui.row, styles.status]}>
            <View style={[styles.dot, { backgroundColor: color }]} />
            <Text accessibilityLiveRegion="polite" style={[styles.label, { color: theme.ink }]}>
              {status}
            </Text>
            {retrying ? (
              <Pressable accessibilityRole="button" onPress={retry} hitSlop={10}>
                <Text style={[styles.label, { color: theme.accent }]}>{again}</Text>
              </Pressable>
            ) : (
              !ended && (
                <>
                  <Users size={15} color={theme.muted} />
                  <Text
                    accessibilityLabel={es ? `${listeners} oyentes` : `${listeners} listeners`}
                    style={[styles.label, { color: theme.muted }]}
                  >
                    {listeners}
                  </Text>
                  <Text selectable style={[styles.code, { color: theme.muted }]}>
                    {code}
                  </Text>
                </>
              )
            )}
          </View>
          {!!issue && (
            <Text role="alert" selectable style={[styles.issue, { color: theme.alert }]}>
              {issue}
            </Text>
          )}
        </>
      }
      footer={
        host ? (
          <View style={[ui.row, styles.demo]}>
            <Text style={[styles.label, { color: theme.muted }]}>Demo</Text>
            <Button
              label={paused ? (es ? "Reanudar" : "Resume") : es ? "Pausar" : "Pause"}
              icon={paused ? Play : Pause}
              style={styles.command}
              onPress={() => command(paused ? "resume" : "pause")}
              disabled={busy || retrying}
            />
            <Button
              label={es ? "Fin" : "End"}
              icon={Square}
              style={styles.command}
              onPress={() => command("end")}
              disabled={busy || retrying}
            />
          </View>
        ) : (
          <Text style={[styles.note, { color: theme.muted }]}>
            {ended
              ? es
                ? "Fin de los subtítulos"
                : "End of live captions"
              : session.demo
                ? es
                  ? "Demostración con subtítulos de ejemplo"
                  : "Demo with sample captions"
                : es
                  ? "La traducción automática puede contener errores."
                  : "Automatic translations may contain mistakes."}
          </Text>
        )
      }
    >
      {(mode, size) => <Captions {...{ room, mode, size }} />}
    </Reader>
  );
}

export function Shared({ token, ...actions }: Actions & { token: string }) {
  const es = useContext(Spanish);
  const theme = useContext(Theme);
  const [result, setResult] = useState<SharedTranscript | "missing" | "error">();
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 15000);
    let active = true;
    readShared(token, controller.signal)
      .then((talk) => {
        if (active) setResult(talk ?? "missing");
      })
      .catch(() => {
        if (active) setResult("error");
      })
      .finally(() => clearTimeout(timer));
    return () => {
      active = false;
      clearTimeout(timer);
      controller.abort();
    };
  }, [token, attempt]);

  const lines = useMemo(() => {
    if (!result || typeof result === "string") return [];
    const {
      post,
      talk: { source, target },
    } = result;
    if (!post) return result.captions;
    const first = post[source]?.body.split(/\n\s*\n/) ?? [];
    const second = post[target]?.body.split(/\n\s*\n/) ?? [];
    return Array.from({ length: Math.max(first.length, second.length) }, (_, id): Caption => ({
      id,
      [source]: first[id],
      [target]: second[id],
    }));
  }, [result]);

  if (!result) return <Notice leave={actions.leave} title={es ? "Cargando…" : "Loading transcript…"} />;
  if (typeof result === "string")
    return (
      <Notice
        leave={actions.leave}
        title={es ? "Transcripción no disponible" : "Transcript unavailable"}
        detail={
          result === "missing"
            ? es
              ? "El enlace ya no es válido."
              : "This link is no longer valid."
            : undefined
        }
      >
        {result === "error" && (
          <Button
            label={es ? "Reintentar" : "Retry"}
            onPress={() => {
              setResult(undefined);
              setAttempt(attempt + 1);
            }}
          />
        )}
      </Notice>
    );

  const { source, target } = result.talk;
  return (
    <Reader info={result.talk} {...actions} status={null}>
      {(mode, size) => (
        <FlatList
          data={lines}
          keyExtractor={(line) => String(line.id)}
          contentContainerStyle={{ padding: 24 }}
          ListEmptyComponent={
            <Text style={[ui.detail, { color: theme.muted }]}>
              {es ? "Sin texto" : "No captions available."}
            </Text>
          }
          renderItem={({ item }) => <Phrase line={item} {...{ mode, size, source, target }} />}
        />
      )}
    </Reader>
  );
}

const styles = StyleSheet.create({
  status: { paddingHorizontal: 24, paddingTop: 16, paddingBottom: 4, gap: 8, flexWrap: "wrap" },
  dot: { width: 8, height: 8, borderRadius: 4 },
  label: { fontFamily: font.strong, fontSize: 14, marginRight: 6 },
  code: { fontFamily: font.strong, fontSize: 14, letterSpacing: 1.3, marginLeft: "auto" },
  issue: { fontSize: 15, fontFamily: font.text, paddingHorizontal: 24, paddingTop: 8 },
  note: { fontFamily: font.text, fontSize: 13, textAlign: "center", paddingHorizontal: 12, marginBottom: 10 },
  demo: { paddingHorizontal: 14, paddingBottom: 8, flexWrap: "wrap", justifyContent: "center", gap: 8 },
  command: { minHeight: 46, paddingHorizontal: 15, paddingVertical: 8 },
});
