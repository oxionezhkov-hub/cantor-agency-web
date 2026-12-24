import { updateSandbox, useSandboxValue } from "../service/sandbox-state.ts";
import { useState } from "react";
export type Preferences = { email: string; channels: boolean[]; events: boolean[] };
const defaults = (): Preferences => ({
  email: "",
  channels: [false, false],
  events: Array(8).fill(true),
});
function read(key: string): Preferences {
  try {
    const value = JSON.parse(localStorage.getItem(key) || "null");
    if (
      !value ||
      typeof value.email !== "string" ||
      !Array.isArray(value.channels) ||
      value.channels.length !== 2 ||
      !Array.isArray(value.events) ||
      value.events.length !== 8 ||
      ![...value.channels, ...value.events].every((v) => typeof v === "boolean")
    )
      return defaults();
    return { email: value.email, channels: value.channels, events: value.events };
  } catch {
    return defaults();
  }
}
// Only user-entered notification preferences; never account snapshots or API credentials.
export function useNotificationPreferences(scope: string, persist = true, sandbox = false) {
  const key = `cantor.notifications.v1.${encodeURIComponent(scope)}`;
  const [preferences, setPreferences] = useState(() => (persist ? read(key) : defaults()));
  const [error, setError] = useState("");
  const stored = useSandboxValue<{ notifications?: Preferences }>("preferences");
  const current = sandbox ? (stored?.notifications ?? defaults()) : preferences;
  function update(patch: Partial<Preferences>) {
    if (sandbox) {
      try {
        updateSandbox<{ notifications?: Preferences }>("preferences", (previous) => ({
          ...previous,
          notifications: { ...(previous?.notifications ?? defaults()), ...patch },
        }));
        setError("");
      } catch {
        setError("Не удалось сохранить тестовые настройки уведомлений.");
      }
      return;
    }
    const next = { ...current, ...patch };
    setPreferences(next);
    if (!persist) return;
    try {
      localStorage.setItem(key, JSON.stringify(next));
      setError("");
    } catch {
      setError(
        "Не удалось сохранить настройки уведомлений. Проверьте доступ к хранилищу браузера.",
      );
    }
  }
  return { ...current, update, error };
}
