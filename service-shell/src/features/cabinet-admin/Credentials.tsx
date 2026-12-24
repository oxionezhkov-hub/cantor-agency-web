import { useState, type FormEvent } from "react";
import { Copy } from "lucide-react";
import { cabinetRequest } from "./client";
import { appPath } from "./paths";

type Credentials = { login: string; password: string };
export function CredentialsForm({
  fullName,
  login,
  endpoint,
  staffId,
  onIssued,
}: {
  fullName: string;
  login?: string | null;
  endpoint: string;
  staffId?: string;
  onIssued: (login: string) => void;
}) {
  const [first, last] = fullName.trim().split(/\s+/);
  const [result, setResult] = useState<Credentials | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState(false);
  const [editing, setEditing] = useState(false);
  async function issue(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const form = new FormData(event.currentTarget);
    setBusy(true);
    setError("");
    setCopied(false);
    try {
      const credentials = await cabinetRequest<Credentials>(endpoint, {
        ...(staffId && { staffId, action: "credentials" }),
        surname: String(form.get("surname")).trim(),
        name: String(form.get("name")).trim(),
      });
      setResult(credentials);
      setEditing(false);
      onIssued(credentials.login);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  async function copy() {
    if (!result) return;
    try {
      const url = new URL(appPath("/"), location.origin);
      await navigator.clipboard.writeText(
        `${url.href}\nЛогин: ${result.login}\nПароль: ${result.password}`,
      );
      setCopied(true);
      setError("");
    } catch {
      setError("Выделите логин и пароль и скопируйте их вручную.");
    }
  }
  return (
    <section className="cabinet-credentials" aria-label="Данные для входа">
      <div className="owner-checklist-links">
        <h3>{login ? `Логин · ${login}` : "Доступ по логину и паролю"}</h3>
        {!result && !editing && (
          <button type="button" className="cabinet-button" onClick={() => setEditing(true)}>
            {login ? "Сменить пароль" : "Создать доступ"}
          </button>
        )}
      </div>
      {editing && (
        <form className="cabinet-form" onSubmit={issue}>
          <div className="credential-names">
            <label>
              Фамилия
              <input
                name="surname"
                required
                maxLength={60}
                defaultValue={last || ""}
                autoComplete="off"
              />
            </label>
            <label>
              Имя
              <input name="name" required maxLength={60} defaultValue={first} autoComplete="off" />
            </label>
          </div>
          <p>
            {login
              ? "После смены прежний пароль перестанет действовать."
              : "Логин создаётся в формате фамилия-имя латиницей. Пароль генерируется автоматически."}
          </p>
          <div className="owner-checklist-links">
            <button className="cabinet-button primary" disabled={busy}>
              {login ? "Заменить данные для входа" : "Сгенерировать"}
            </button>
            <button
              type="button"
              className="cabinet-button quiet"
              disabled={busy}
              onClick={() => {
                setEditing(false);
                setError("");
              }}
            >
              Отмена
            </button>
          </div>
        </form>
      )}
      {result && (
        <div className="cabinet-invite" role="status">
          <div>
            Логин <strong>{result.login}</strong>
          </div>
          <div>
            Пароль <strong>{result.password}</strong>
          </div>
          <p>Скопируйте данные сейчас. После закрытия пароль можно только заменить.</p>
          <div className="owner-checklist-links">
            <button type="button" className="cabinet-button primary" onClick={() => void copy()}>
              <Copy size={16} /> {copied ? "Скопировано" : "Скопировать для входа"}
            </button>
            <button
              type="button"
              className="cabinet-button"
              onClick={() => {
                setResult(null);
                setError("");
              }}
            >
              Закрыть
            </button>
          </div>
        </div>
      )}
      {error && (
        <p role="alert" className="cabinet-error">
          {error}
        </p>
      )}
    </section>
  );
}
