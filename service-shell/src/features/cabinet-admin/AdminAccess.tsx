import { CredentialsForm } from "./Credentials";
import { appPath } from "./paths";
import { TelegramAdminLogin } from "./TelegramAdminLogin";
import { notifyStaffSessionChanged } from "./staff-switch";
import { CabinetPortrait } from "./CabinetPortrait";
import { useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import {
  ArrowLeft,
  ArrowRight,
  Search,
  ClipboardList,
  LayoutPanelTop,
  LogOut,
  MessageSquare,
  Plus,
  RefreshCw,
  UsersRound,
} from "lucide-react";
import { cabinetReason, cabinetRequest } from "./client";
import { SandboxStaff } from "./SandboxStaff";
import "./cabinet-admin.css";

type Job = {
  id: string;
  status: "queued" | "running" | "ready" | "partial" | "failed";
  phase: string;
  page: number;
  steps: number;
  attempts: number;
  nextAt: number | null;
  updatedAt: string;
  error: string | null;
  unavailable?: Record<string, string>;
  observed?: Record<string, string>;
  autoAt?: number | null;
};
type Account = {
  id: string;
  name: string;
  userId: string;
  active: boolean;
  configured: boolean;
  source?: string;
  manager?: string;
  activationAllowed?: boolean;
  cabinet: Job | null;
};
type ArchivedProject = { projectId: string; name: string; linked: boolean };
type UnlinkedProject = {
  projectId: string;
  name: string;
  status: "unlinked" | "missing_connection";
};
type Details = {
  active: boolean;
  login: string | null;
  portrait?: { uploadedAt: string } | null;
  cabinet: Job | null;
  imported: Record<string, number>;
};
const status: Record<Job["status"], string> = {
  queued: "В очереди",
  running: "Загружается",
  ready: "Готов",
  partial: "Частично загружен",
  failed: "Ошибка загрузки",
};
const phase: Record<string, string> = {
  profile: "Проверка подключения",
  ads: "Объявления",
  chats: "Диалоги",
  messages: "Сообщения",
  stats: "Статистика",
  balance: "Кошелёк",
  advance: "Аванс CPA",
  media: "Фотографии",
  autoload: "Автозагрузка",
  "ad-metrics": "Статистика объявлений",
  "metrics-week": "Статистика за неделю",
  "metrics-yesterday": "Статистика за вчера",
};
const hub = "/api/admin/cabinets";
function LinkButton({ href, children }: { href: string; children: ReactNode }) {
  return (
    <a className="cabinet-button quiet" href={appPath(href)}>
      {children}
      <ArrowRight size={15} />
    </a>
  );
}

export function AdminAccess({
  comments,
  checklist,
  staff,
}: {
  comments?: ReactNode;
  checklist?: ReactNode;
  staff?: ReactNode;
}) {
  const [signedIn, setSignedIn] = useState<"owner" | "staff" | false | null>(null);
  const [error, setError] = useState("");
  useEffect(() => {
    const controller = new AbortController();
    cabinetRequest<{ role: "owner" | "staff" }>("/api/admin/session", undefined, controller.signal)
      .then(({ role }) => setSignedIn(role === "owner" || role === "staff" ? role : false))
      .catch(() => {
        if (!controller.signal.aborted) setSignedIn(false);
      });
    return () => controller.abort();
  }, []);
  if (signedIn === null)
    return (
      <main className="cabinet-auth">
        <p role="status">Проверяем доступ…</p>
      </main>
    );
  if (!signedIn) return <TelegramAdminLogin onSuccess={() => window.location.reload()} />;
  const owner = signedIn === "owner";
  return (
    <div className="cabinet-admin">
      <header className="cabinet-top">
        <div className="cabinet-top-inner">
          <a href={appPath("/admin")} className="cabinet-brand">
            Cantor
          </a>
          <nav aria-label="Разделы админки">
            <a
              aria-current={!comments && !checklist && !staff ? "page" : undefined}
              href={appPath("/admin")}
            >
              <LayoutPanelTop size={16} aria-hidden="true" /> Кабинеты
            </a>
            <a aria-current={checklist ? "page" : undefined} href={appPath("/admin/checklist")}>
              <ClipboardList size={16} aria-hidden="true" /> План проверок
            </a>
            <a aria-current={comments ? "page" : undefined} href={appPath("/admin/comments")}>
              <MessageSquare size={16} aria-hidden="true" /> Комментарии
            </a>
            {owner && (
              <a aria-current={staff ? "page" : undefined} href={appPath("/admin/staff")}>
                <UsersRound size={16} aria-hidden="true" /> Сотрудники
              </a>
            )}
          </nav>
          <button
            type="button"
            className="cabinet-button quiet cabinet-top-logout"
            onClick={() => {
              cabinetRequest("/api/admin/logout", {})
                .then(() => setSignedIn(false))
                .catch((e) => setError(e.message));
            }}
          >
            <LogOut size={16} aria-hidden="true" /> Выйти
          </button>
        </div>
      </header>
      <main className="cabinet-admin-content">
        {error && (
          <p className="cabinet-error" role="alert">
            {error}
          </p>
        )}
        {staff ? (
          owner ? (
            staff
          ) : (
            <p role="status">Управление сотрудниками доступно владельцу.</p>
          )
        ) : (
          comments || checklist || <Cabinets owner={owner} />
        )}
      </main>
    </div>
  );
}

function Cabinets({ owner }: { owner: boolean }) {
  const [accounts, setAccounts] = useState<Account[]>([]);
  const [unlinked, setUnlinked] = useState<UnlinkedProject[]>([]);
  const [archived, setArchived] = useState<ArchivedProject[]>([]);
  const [cursor, setCursor] = useState<string | null>(null);
  const [selected, setSelected] = useState<Account | null>(null);
  const [details, setDetails] = useState<Details | null>(null);
  const [adding, setAdding] = useState<"avito" | "sandbox" | null>(null);
  const [search, setSearch] = useState("");
  const listPanel = useRef<HTMLElement>(null);
  const creationPanel = useRef<HTMLElement>(null);
  const detailPanel = useRef<HTMLElement>(null);
  useEffect(() => {
    if (adding) {
      creationPanel.current?.focus({ preventScroll: true });
      creationPanel.current?.scrollIntoView({ block: "nearest" });
    }
  }, [adding]);
  useEffect(() => {
    if (selected && window.matchMedia("(max-width: 800px)").matches) {
      detailPanel.current?.focus({ preventScroll: true });
      detailPanel.current?.scrollIntoView({ block: "start" });
    }
  }, [selected]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const endpoint = selected && `${hub}/${selected.id}`;
  async function loadAccounts(page?: string, signal?: AbortSignal) {
    const data = await cabinetRequest<{
      accounts: Account[];
      cursor: string | null;
      unlinkedProjects?: UnlinkedProject[];
      archivedProjects?: ArchivedProject[];
    }>(page ? `${hub}?cursor=${encodeURIComponent(page)}` : hub, undefined, signal);
    setAccounts((prior) =>
      page
        ? [...prior, ...data.accounts.filter((row) => !prior.some((entry) => entry.id === row.id))]
        : data.accounts,
    );
    setCursor(data.cursor);
    setUnlinked(data.unlinkedProjects ?? []);
    setArchived(data.archivedProjects ?? []);
  }
  async function loadDetails(url: string, signal?: AbortSignal) {
    const data = await cabinetRequest<Details>(url, undefined, signal);
    if (signal?.aborted) return;
    setDetails(data);
    setAccounts((rows) =>
      rows.map((entry) =>
        entry.id === url.split("/").at(-1)
          ? { ...entry, cabinet: data.cabinet, active: data.active }
          : entry,
      ),
    );
  }
  useEffect(() => {
    const controller = new AbortController();
    loadAccounts(undefined, controller.signal)
      .catch((e) => {
        if (!controller.signal.aborted) setError(e.message);
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, []);
  useEffect(() => {
    if (!endpoint) return;
    const controller = new AbortController();
    const read = () =>
      loadDetails(endpoint, controller.signal).catch((e) => {
        if (!controller.signal.aborted) setError(e.message);
      });
    void read();
    const timer = setInterval(read, 4500);
    return () => {
      controller.abort();
      clearInterval(timer);
    };
  }, [endpoint]);
  useEffect(() => {
    const id = new URLSearchParams(location.search).get("workspace");
    if (selected || adding || !accounts.length) return;
    const match = id
      ? accounts.find((account) => account.id === id)
      : window.matchMedia("(min-width: 801px)").matches
        ? (accounts.find((account) => account.active) ?? accounts[0])
        : null;
    if (match) setSelected(match);
  }, [accounts, adding, selected]);
  function choose(account: Account) {
    if (account.id === selected?.id) {
      detailPanel.current?.scrollIntoView({ block: "nearest" });
      return;
    }
    setSelected(account);
    setDetails(null);
    setAdding(null);
    setError("");
  }
  async function action(run: () => Promise<void>) {
    setBusy(true);
    setError("");
    try {
      await run();
    } catch (error) {
      setError((error as Error).message);
    } finally {
      setBusy(false);
    }
  }
  async function saveConnection(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    await action(async () => {
      const response = await cabinetRequest<{ account: Account }>(hub, Object.fromEntries(form));
      await loadAccounts();
      choose(response.account);
    });
  }
  async function saveSandbox(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const name = String(new FormData(event.currentTarget).get("name") ?? "").trim();
    if (!name || busy) return;
    await action(async () => {
      const { account } = await cabinetRequest<{ account: Account }>("/api/admin/sandboxes", {
        name,
      });
      setAccounts((rows) => [account, ...rows.filter(({ id }) => id !== account.id)]);
      choose(account);
    });
  }
  function showCreation(kind: "avito" | "sandbox") {
    setAdding(adding === kind ? null : kind);
    setSelected(null);
    setError("");
  }
  function openCabinet(url: string) {
    const tab = window.open("about:blank", "_blank");
    if (!tab) {
      setError("Разрешите открытие новой вкладки для входа в кабинет.");
      return;
    }
    tab.opener = null;
    void action(async () => {
      try {
        await cabinetRequest(url + "/open", {});
        notifyStaffSessionChanged();
        tab.location.replace(appPath("/"));
      } catch (e) {
        tab.close();
        throw e;
      }
    });
  }
  const query = search.trim().toLowerCase();
  const visible = accounts.filter((account) =>
    [account.name, account.manager, account.userId].some((value) =>
      String(value ?? "")
        .toLowerCase()
        .includes(query),
    ),
  );
  const job = details?.cabinet;
  const sandbox = selected?.source === "sandbox";
  return (
    <>
      <div className="cabinet-title">
        <div>
          <h1>Кабинеты</h1>
        </div>
        {owner && (
          <div className="cabinet-create-actions">
            <button
              type="button"
              className="cabinet-button"
              aria-expanded={adding === "sandbox"}
              disabled={busy}
              onClick={() => showCreation("sandbox")}
            >
              <Plus size={17} aria-hidden="true" /> Создать тестовый кабинет
            </button>
            <button
              type="button"
              className="cabinet-button primary"
              aria-expanded={adding === "avito"}
              disabled={busy}
              onClick={() => showCreation("avito")}
            >
              <Plus size={17} aria-hidden="true" /> Подключить кабинет
            </button>
          </div>
        )}
      </div>
      {error && (
        <p className="cabinet-error" role="alert">
          {error}
        </p>
      )}
      <div className="cabinet-admin-grid">
        <section
          className="cabinet-card"
          aria-labelledby="connections"
          ref={listPanel}
          tabIndex={-1}
        >
          <h2 id="connections">Список кабинетов</h2>
          {!!accounts.length && (
            <label className="staff-search">
              <Search size={16} aria-hidden="true" />
              <input
                type="search"
                aria-label="Поиск по загруженным кабинетам"
                placeholder="Имя, менеджер или ID"
                value={search}
                onChange={(event) => setSearch(event.target.value)}
              />
            </label>
          )}
          {loading ? (
            <p role="status">Загружаем кабинеты…</p>
          ) : !accounts.length ? (
            <p>
              {owner
                ? "Подключите Авито или создайте тестовый кабинет."
                : "Доступных кабинетов пока нет."}
            </p>
          ) : !visible.length ? (
            <p role="status">Среди загруженных кабинетов совпадений нет.</p>
          ) : (
            <ul className="cabinet-accounts cabinet-directory">
              {visible.map((account) => (
                <li key={account.id}>
                  <button
                    type="button"
                    aria-pressed={selected?.id === account.id}
                    disabled={busy}
                    onClick={() => choose(account)}
                  >
                    <strong>{account.name}</strong>
                    {account.source !== "sandbox" && (
                      <span>{[account.manager, account.userId].filter(Boolean).join(" · ")}</span>
                    )}
                    <span
                      className="cabinet-state"
                      data-state={
                        !account.active
                          ? "inactive"
                          : account.source === "sandbox"
                            ? "sandbox"
                            : account.cabinet?.status
                      }
                    >
                      {account.active === false
                        ? "Неактивен"
                        : account.source === "sandbox"
                          ? "Тестовый · без Авито"
                          : account.cabinet
                            ? status[account.cabinet.status]
                            : account.configured
                              ? "Подключён · не активирован"
                              : "Нужна настройка"}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          )}
          {!query && unlinked.length > 0 && (
            <>
              <h2>Без подключения</h2>
              <ul className="cabinet-people">
                {unlinked.map((project) => (
                  <li key={project.projectId}>
                    <div>
                      <strong>{project.name}</strong>
                      <small>
                        {project.status === "missing_connection"
                          ? "Связь есть, подключение недоступно"
                          : "Авито не привязано"}
                      </small>
                    </div>
                  </li>
                ))}
              </ul>
            </>
          )}
          {!query && archived.length > 0 && (
            <details className="cabinet-archived">
              <summary>Архив проектов · {archived.length}</summary>
              <ul className="cabinet-people">
                {archived.map((project) => (
                  <li key={project.projectId}>
                    <div>
                      <strong>{project.name}</strong>
                      <small>
                        {project.linked ? "Связь с Авито в трекере" : "Авито не привязано"}
                      </small>
                    </div>
                  </li>
                ))}
              </ul>
            </details>
          )}
          {cursor && (
            <button
              className="cabinet-button quiet"
              disabled={busy}
              onClick={() => void action(() => loadAccounts(cursor))}
            >
              Показать ещё
            </button>
          )}
        </section>
        {adding === "sandbox" ? (
          <section className="cabinet-card" tabIndex={-1} ref={creationPanel}>
            <h2>Новый тестовый кабинет</h2>
            <p>Кабинет создаётся пустым, без подключения к Авито.</p>
            <form className="cabinet-form" onSubmit={(event) => void saveSandbox(event)}>
              <label>
                Название тестового кабинета
                <input name="name" required maxLength={120} />
              </label>
              <div className="cabinet-create-actions">
                <button className="cabinet-button primary" disabled={busy}>
                  Создать кабинет
                </button>
                <button
                  type="button"
                  className="cabinet-button"
                  disabled={busy}
                  onClick={() => setAdding(null)}
                >
                  Отмена
                </button>
              </div>
            </form>
          </section>
        ) : adding === "avito" ? (
          <section className="cabinet-card" tabIndex={-1} ref={creationPanel}>
            <h2>Подключение к Авито</h2>
            <form className="cabinet-form" onSubmit={(e) => void saveConnection(e)}>
              <label>
                Название
                <input name="name" required maxLength={120} />
              </label>
              <label>
                ID пользователя Авито
                <input name="userId" inputMode="numeric" pattern="[0-9]{1,20}" required />
              </label>
              <label>
                Client ID
                <input name="clientId" required maxLength={512} autoComplete="off" />
              </label>
              <label>
                Client Secret
                <input
                  name="clientSecret"
                  required
                  maxLength={512}
                  type="password"
                  autoComplete="off"
                />
              </label>
              <button className="cabinet-button primary" disabled={busy}>
                Сохранить подключение
              </button>
            </form>
          </section>
        ) : (
          selected && (
            <section
              className="cabinet-card"
              aria-labelledby="cabinet-name"
              ref={detailPanel}
              tabIndex={-1}
            >
              <button
                type="button"
                className="cabinet-back"
                onClick={() => {
                  listPanel.current?.focus({ preventScroll: true });
                  listPanel.current?.scrollIntoView();
                }}
              >
                <ArrowLeft size={16} /> К списку кабинетов
              </button>
              <div className="owner-checklist-links">
                <h2 id="cabinet-name">{selected.name}</h2>
                <LinkButton href={`/admin/checklist?workspace=${selected.id}`}>
                  План проверок
                </LinkButton>
              </div>
              {!details ? (
                <p role="status">Загружаем кабинет…</p>
              ) : !job && !sandbox ? (
                <>
                  {owner ? (
                    <p>
                      При активации Cantor создаст отдельный кабинет и загрузит объявления, диалоги
                      и переписки в фоне.
                    </p>
                  ) : (
                    <p>Кабинет ожидает активации владельцем.</p>
                  )}
                  {owner && (
                    <button
                      className="cabinet-button primary"
                      disabled={
                        busy || !selected.configured || selected.activationAllowed === false
                      }
                      onClick={() =>
                        void action(async () => {
                          await cabinetRequest(`${endpoint}/activate`, {});
                          await loadDetails(endpoint!);
                        })
                      }
                    >
                      Активировать кабинет
                    </button>
                  )}
                  {selected.activationAllowed === false && (
                    <p>Подключение есть. Активация пока недоступна.</p>
                  )}
                </>
              ) : (
                <>
                  {endpoint && (
                    <div className="owner-checklist-links">
                      <button
                        type="button"
                        className="cabinet-button primary"
                        disabled={busy || !details.active}
                        onClick={() => openCabinet(endpoint)}
                      >
                        Перейти в кабинет <ArrowRight size={16} />
                      </button>
                      {owner && (
                        <button
                          type="button"
                          role="switch"
                          aria-checked={details.active}
                          aria-label="Кабинет активен"
                          className="cabinet-button quiet"
                          disabled={busy}
                          onClick={() =>
                            void action(async () => {
                              await cabinetRequest(endpoint + "/activity", {
                                active: !details.active,
                              });
                              await loadDetails(endpoint);
                            })
                          }
                        >
                          {details.active ? "Активен · отключить" : "Неактивен · включить"}
                        </button>
                      )}
                    </div>
                  )}
                  {sandbox ? (
                    <>
                      <p>Тестовый кабинет без подключения к Авито.</p>
                      {owner && endpoint && (
                        <>
                          <SandboxStaff key={endpoint} endpoint={`${endpoint}/sandbox-staff`} />
                        </>
                      )}
                    </>
                  ) : (
                    job && (
                      <>
                        <div className="cabinet-status" role="status">
                          <strong className="cabinet-state" data-state={job.status}>
                            {status[job.status]}
                          </strong>
                          {phase[job.phase] && (
                            <span>
                              {phase[job.phase]}
                              {["ads", "chats", "messages"].includes(job.phase)
                                ? `, страница ${job.page + 1}`
                                : ""}
                            </span>
                          )}
                          <dl className="cabinet-metrics">
                            {Object.entries({
                              Объявления: details.imported.ads,
                              Диалоги: details.imported.chats,
                              Сообщения: details.imported.messages,
                            }).map(([label, value]) => (
                              <div key={label}>
                                <dt>{label}</dt>
                                <dd>{(value ?? 0).toLocaleString("ru-RU")}</dd>
                              </div>
                            ))}
                          </dl>
                          {job.error && (
                            <span>
                              {cabinetReason(job.error)}
                              {job.attempts ? ` Попытка ${job.attempts} из 5.` : ""}
                            </span>
                          )}
                          {job.nextAt && job.error && (
                            <span>
                              Следующая попытка в{" "}
                              {new Date(job.nextAt).toLocaleTimeString("ru-RU", {
                                hour: "2-digit",
                                minute: "2-digit",
                              })}
                            </span>
                          )}
                          {job.status === "partial" && (
                            <span>
                              Часть данных недоступна. В кабинете показаны загруженные записи.
                            </span>
                          )}
                          {Object.entries(job.unavailable || {}).map(([key, code]) => (
                            <span key={key}>
                              {phase[key] ?? "Загрузка данных"} · {cabinetReason(code)}
                            </span>
                          ))}
                        </div>
                        <div className="cabinet-refresh">
                          {job.autoAt && (
                            <p>
                              Следующее обновление{" "}
                              {new Date(job.autoAt).toLocaleString("ru-RU", {
                                timeZone: "Europe/Moscow",
                              })}{" "}
                              МСК
                            </p>
                          )}
                          {job.status !== "failed" && (
                            <button
                              className="cabinet-button quiet"
                              disabled={
                                busy ||
                                !details.active ||
                                ["queued", "running"].includes(job.status)
                              }
                              onClick={() =>
                                void action(async () => {
                                  await cabinetRequest(`${endpoint}/refresh`, {});
                                  await loadDetails(endpoint!);
                                })
                              }
                            >
                              <RefreshCw size={16} /> Обновить данные
                            </button>
                          )}
                          {job.status === "failed" && (
                            <button
                              className="cabinet-button quiet"
                              disabled={busy}
                              onClick={() =>
                                void action(async () => {
                                  await cabinetRequest(`${endpoint}/retry`, {});
                                  await loadDetails(endpoint!);
                                })
                              }
                            >
                              <RefreshCw size={16} /> Продолжить загрузку
                            </button>
                          )}
                        </div>
                      </>
                    )
                  )}
                  {owner && endpoint && details.active && (
                    <CredentialsForm
                      key={endpoint}
                      fullName={selected.name}
                      login={details.login}
                      endpoint={endpoint + "/credentials"}
                      onIssued={(login) => setDetails((prev) => prev && { ...prev, login })}
                    />
                  )}
                  {owner && endpoint && (
                    <CabinetPortrait
                      key={selected.id}
                      endpoint={endpoint}
                      portrait={details.portrait ?? null}
                    />
                  )}
                </>
              )}
            </section>
          )
        )}
      </div>
    </>
  );
}
