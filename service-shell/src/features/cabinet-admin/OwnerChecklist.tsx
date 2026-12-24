import { appPath } from "./paths";
import { useEffect, useState, type FormEvent } from "react";
import { ArrowUpRight, Pencil, Plus } from "lucide-react";
import { ServiceSelect } from "../service/service-controls";
import { cabinetRequest } from "./client";

type Account = { id: string; name: string };
type InventoryPage = { accounts: Account[]; cursor: string | null };
type Item = { id: string; group: string; title: string; note: string; done: boolean };

export function OwnerChecklist() {
  const [accounts, setAccounts] = useState<Account[] | null>(null);
  const [workspace, setWorkspace] = useState("");
  const [error, setError] = useState("");
  useEffect(() => {
    const controller = new AbortController();
    async function read() {
      const known = new Map<string, Account>();
      let cursor: string | null = null;
      do {
        const query: string = cursor ? `?cursor=${encodeURIComponent(cursor)}` : "";
        const page: InventoryPage = await cabinetRequest<InventoryPage>(
          "/api/admin/cabinets" + query,
          undefined,
          controller.signal,
        );
        page.accounts.forEach((account) => known.set(account.id, account));
        cursor = page.cursor;
      } while (cursor && !controller.signal.aborted);
      if (controller.signal.aborted) return;
      const available = [...known.values()];
      const preferred = new URLSearchParams(location.search).get("workspace");
      setAccounts(available);
      setWorkspace(available.find(({ id }) => id === preferred)?.id || available[0]?.id || "");
    }
    read().catch((e) => {
      if (!controller.signal.aborted) setError(e.message);
    });
    return () => controller.abort();
  }, []);
  return (
    <>
      <div className="cabinet-title">
        <h1>План проверок</h1>
        {accounts && accounts.length > 0 && (
          <ServiceSelect
            label="Кабинет"
            value={workspace}
            onChange={setWorkspace}
            options={accounts.map(({ id, name }) => ({ value: id, label: name }))}
          />
        )}
      </div>
      {error ? (
        <p className="cabinet-error" role="alert">
          {error}
        </p>
      ) : !accounts ? (
        <p role="status">Загружаем кабинеты…</p>
      ) : !accounts.length ? (
        <p>Подключите кабинет, чтобы начать проверку.</p>
      ) : (
        <Checklist key={workspace} workspace={workspace} />
      )}
    </>
  );
}

function Checklist({ workspace }: { workspace: string }) {
  const [items, setItems] = useState<Item[] | null>(null);
  const [editing, setEditing] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const scope = `?workspace=${encodeURIComponent(workspace)}`;
  const api = "/api/admin/checklist" + scope;
  useEffect(() => {
    const controller = new AbortController();
    cabinetRequest<{ items: Item[] }>(api, undefined, controller.signal)
      .then(({ items }) => {
        if (!controller.signal.aborted) setItems(items);
      })
      .catch((e) => {
        if (!controller.signal.aborted) setError(e.message);
      });
    return () => controller.abort();
  }, [api]);
  async function save(body: object) {
    setError("");
    setBusy(true);
    try {
      const { item } = await cabinetRequest<{ item: Item }>(api, body);
      setItems((previous) =>
        previous?.some(({ id }) => id === item.id)
          ? previous.map((entry) => (entry.id === item.id ? item : entry))
          : [...(previous ?? []), item],
      );
      return true;
    } catch (e) {
      setError((e as Error).message);
      return false;
    } finally {
      setBusy(false);
    }
  }
  async function add(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    if (await save({ action: "add", title: new FormData(form).get("title") })) form.reset();
  }
  const done = items?.filter((item) => item.done).length ?? 0;
  return (
    <section className="cabinet-card owner-checklist">
      {items && (
        <div className="owner-checklist-summary">
          <div>
            <p aria-live="polite">
              Выполнено {done} из {items.length}
            </p>
            <progress aria-label="Прогресс проверок" value={done} max={items.length} />
          </div>
          <div className="owner-checklist-links">
            <a href={appPath("/admin" + scope)}>
              Подключение и доступ <ArrowUpRight size={14} />
            </a>
            <a href={appPath("/cabinet" + scope)}>
              Вход в кабинет <ArrowUpRight size={14} />
            </a>
            <a href={appPath("/admin/comments")}>
              Комментарии <ArrowUpRight size={14} />
            </a>
          </div>
        </div>
      )}
      {error && (
        <p className="cabinet-error" role="alert">
          {error}
        </p>
      )}
      {!items && !error && <p role="status">Загружаем план…</p>}
      {items &&
        [...new Set(items.map(({ group }) => group))].map((group) => (
          <div className="owner-checklist-group" key={group}>
            <h2>{group}</h2>
            <ul>
              {items
                .filter((item) => item.group === group)
                .map((item) => (
                  <li key={item.id}>
                    {editing === item.id ? (
                      <form
                        className="cabinet-form"
                        onSubmit={async (event) => {
                          event.preventDefault();
                          const body = Object.fromEntries(new FormData(event.currentTarget));
                          if (await save({ action: "update", id: item.id, ...body }))
                            setEditing(null);
                        }}
                      >
                        <label>
                          Пункт
                          <input name="title" defaultValue={item.title} required maxLength={160} />
                        </label>
                        <label>
                          Заметка
                          <input name="note" defaultValue={item.note} maxLength={500} />
                        </label>
                        <div className="owner-checklist-links">
                          <button className="cabinet-button primary" disabled={busy}>
                            Сохранить
                          </button>
                          <button
                            type="button"
                            className="cabinet-button quiet"
                            disabled={busy}
                            onClick={() => setEditing(null)}
                          >
                            Отмена
                          </button>
                        </div>
                      </form>
                    ) : (
                      <div className="owner-checklist-item">
                        <label>
                          <input
                            type="checkbox"
                            checked={item.done}
                            disabled={busy}
                            onChange={(event) => {
                              void save({
                                action: "update",
                                id: item.id,
                                done: event.target.checked,
                              });
                            }}
                          />
                          <span>
                            {item.title}
                            {item.note && <small>{item.note}</small>}
                          </span>
                        </label>
                        <button
                          className="cabinet-button quiet"
                          disabled={busy}
                          type="button"
                          aria-label={`Изменить пункт «${item.title}»`}
                          onClick={() => setEditing(item.id)}
                        >
                          <Pencil size={15} />
                        </button>
                      </div>
                    )}
                  </li>
                ))}
            </ul>
          </div>
        ))}
      {items && items.length < 50 && (
        <form className="cabinet-form owner-checklist-add" onSubmit={(event) => void add(event)}>
          <label>
            Новый пункт
            <input name="title" maxLength={160} required />
          </label>
          <button className="cabinet-button primary" disabled={busy}>
            <Plus size={16} /> Добавить
          </button>
        </form>
      )}
    </section>
  );
}
