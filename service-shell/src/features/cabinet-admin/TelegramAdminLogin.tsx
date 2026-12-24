import { useEffect, useState, type FormEvent } from "react";
import { CabinetError, cabinetRequest } from "./client";

type Person = { id: string; name: string };
const endpoint = "/api/admin/login";
const errors: Record<string, string> = {
  wrong_code: "Неверный код. Проверьте сообщение в Telegram.",
  too_soon: "Код уже отправлен. Повторите через минуту.",
  too_many: "Попытки закончились. Запросите новый код.",
  expired: "Срок действия кода истёк. Запросите новый.",
  bad_challenge: "Запросите новый код.",
  invalid_credentials: "Войдите заново по коду из Telegram.",
  forbidden: "Для этой учётной записи доступ закрыт.",
  send_failed: "Бот не смог доставить код. Проверьте чат с помощником Cantor.",
  telegram_unavailable: "Вход временно недоступен. Повторите позже.",
};

function savedToken(id: string) {
  try {
    return ["avitoTasks.token", "fin.token"]
      .map((key) => localStorage.getItem(key))
      .find((token) => token?.startsWith(id + "."));
  } catch {
    return null;
  }
}

export function TelegramAdminLogin({ onSuccess }: { onSuccess: () => void }) {
  const [people, setPeople] = useState<Person[]>([]);
  const [userId, setUserId] = useState("");
  const [challenge, setChallenge] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const controller = new AbortController();
    cabinetRequest<{ people: Person[] }>(endpoint, { action: "people" }, controller.signal)
      .then(({ people }) => {
        setPeople(people);
        setUserId(people.find(({ id }) => savedToken(id))?.id || people[0]?.id || "");
        if (!people.length) setError("Нет администраторов с подключённым Telegram.");
      })
      .catch(() => {
        if (!controller.signal.aborted) setError("Не удалось загрузить список. Обновите страницу.");
      });
    return () => controller.abort();
  }, []);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || !userId) return;
    const form = new FormData(event.currentTarget);
    const sso = (event.nativeEvent as SubmitEvent).submitter?.getAttribute("value") === "sso";
    setBusy(true);
    setError("");
    try {
      if (sso) {
        await cabinetRequest(endpoint, { action: "sso", token: savedToken(userId) });
      } else if (challenge) {
        await cabinetRequest(endpoint, { action: "verify", challenge, code: form.get("code") });
      } else {
        const response = await cabinetRequest<{ challenge: string }>(endpoint, {
          action: "code",
          userId,
        });
        setChallenge(response.challenge);
        return;
      }
      onSuccess();
    } catch (reason) {
      if (reason instanceof CabinetError) {
        setError(errors[reason.code] || reason.message);
        if (["too_many", "expired", "bad_challenge"].includes(reason.code)) setChallenge("");
      } else setError("Проверьте соединение и повторите попытку.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="cabinet-auth">
      <h1>Вход в админку Cantor</h1>
      <form className="cabinet-form" onSubmit={submit}>
        <label>
          Учётная запись
          <select
            value={userId}
            disabled={busy || !!challenge || !people.length}
            onChange={(e) => {
              setUserId(e.target.value);
              setError("");
            }}
          >
            {people.map(({ id, name }) => (
              <option key={id} value={id}>
                {name}
              </option>
            ))}
          </select>
        </label>
        {challenge ? (
          <>
            <label>
              Код из Telegram
              <input
                name="code"
                required
                autoFocus
                autoComplete="one-time-code"
                inputMode="numeric"
                pattern="[0-9]{6}"
                maxLength={6}
              />
            </label>
            <p>Код для входа в Avito Tasks действует 10 минут.</p>
            <button className="cabinet-button primary" disabled={busy}>
              Войти
            </button>
            <button
              className="cabinet-button quiet"
              type="button"
              disabled={busy}
              onClick={() => {
                setChallenge("");
                setError("");
              }}
            >
              Вернуться к выбору аккаунта
            </button>
          </>
        ) : (
          <>
            {userId && savedToken(userId) && (
              <button className="cabinet-button primary" disabled={busy} value="sso">
                Войти через аккаунт Cantor
              </button>
            )}
            <button
              className={"cabinet-button " + (userId && savedToken(userId) ? "quiet" : "primary")}
              disabled={busy || !userId}
            >
              Получить код в Telegram
            </button>
          </>
        )}
        {error && (
          <p className="cabinet-error" role="alert">
            {error}
          </p>
        )}
      </form>
    </main>
  );
}
