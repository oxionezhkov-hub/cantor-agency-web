import { cabinetUrl } from "../cabinet-admin/transport.ts";
import {
  retrySandbox,
  updateSandbox,
  useSandboxStatus,
  useSandboxValue,
} from "../service/sandbox-state.ts";
import { Link } from "@tanstack/react-router";
import { TutorProfilePage } from "../service/tutor-profile.tsx";
import {
  CabinetSessionPanel,
  type CabinetSessionControls,
} from "../cabinet-admin/CabinetSessionPanel";
import { LiveFreshness } from "../service/LiveFreshness";
import { AvitoAudit } from "./AvitoAudit";
import { CommenterSettings } from "../comments/Commenter";
import { useState, type ReactNode } from "react";
import * as Dialog from "@radix-ui/react-dialog";
import * as Popover from "@radix-ui/react-popover";
import {
  ArrowUpRight,
  Check,
  CheckCircle2,
  ChevronRight,
  CircleHelp,
  CreditCard,
  Mail,
  MessageCircle,
  Send,
  Star,
  X,
} from "lucide-react";
import { ServiceSelect } from "../service/service-controls";
import { getPreviewData } from "../service/preview-data";
import { sampleCabinet } from "./sample";
import {
  baseFeatures,
  modules,
  plans,
  monthlyPrice,
  paymentPrice,
  paidThrough,
  money,
  settingsPage,
} from "./settings-model";
import { useNotificationPreferences } from "./use-notification-preferences";
import "./settings.css";
const manager = "https://t.me/cantor_agency_manager";
const topics = [
  ["Новые обращения", "Новые сообщения и обращения учеников в Авито"],
  ["Диагностики и встречи", "Предстоящие встречи, переносы и отмены"],
  ["Учёт оплат", "Оплаты занятий, которые вы отмечаете в кабинете"],
  ["Состояние объявлений", "Отклонения, блокировки и изменения статуса"],
  ["Ошибки подключения", "Сбои доступа к Авито и загрузки данных"],
  ["Ежедневный отчёт", "Итоги обращений и продвижения за день"],
  ["Еженедельный отчёт", "Итоги недели и изменения показателей"],
  ["Продление подписки", "Предстоящее продление и окончание доступа"],
];
function Toggle({
  label,
  checked,
  onChange,
}: {
  label: string;
  checked: boolean;
  onChange: () => void;
}) {
  return (
    <button
      type="button"
      className="st-check-control"
      role="checkbox"
      aria-label={label}
      aria-checked={checked}
      onClick={onChange}
    >
      <span>{checked && <Check size={12} />}</span>
    </button>
  );
}
function Feature({
  title,
  detail,
  status,
  inline = false,
}: {
  title: string;
  detail: string;
  status?: string;
  inline?: boolean;
}) {
  const [open, setOpen] = useState(false);
  return (
    <Popover.Root open={open} onOpenChange={setOpen}>
      <div className={`st-feature-button ${inline ? "st-feature-inline" : ""}`}>
        <Check size={16} />
        <button className="st-feature-title" onClick={() => setOpen(!open)}>
          {title}
        </button>
        {status && <span className="st-feature-status">{status}</span>}
        <Popover.Trigger className="st-question" aria-label={`${title}: пояснение`}>
          <CircleHelp size={14} />
        </Popover.Trigger>
      </div>
      <Popover.Portal>
        <Popover.Content className="st-help" sideOffset={8} collisionPadding={16}>
          <strong>{title}</strong>
          <p>{detail}</p>
          <Popover.Close aria-label="Закрыть подсказку">
            <X size={14} />
          </Popover.Close>
          <Popover.Arrow className="st-help-arrow" />
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}

function Modal({
  open,
  onOpenChange,
  title,
  description,
  wide,
  header,
  children,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  title: string;
  description: string;
  wide?: boolean;
  header?: ReactNode;
  children: ReactNode;
}) {
  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      <Dialog.Portal>
        <Dialog.Overlay className="st-overlay" />
        <Dialog.Content className={`st-dialog ${wide ? "st-dialog-wide" : ""}`}>
          <div className="st-dialog-heading">
            <Dialog.Title>{title}</Dialog.Title>
            {header}
            <Dialog.Close className="st-close" aria-label="Закрыть">
              <X size={21} />
            </Dialog.Close>
          </div>
          <Dialog.Description>{description}</Dialog.Description>
          {children}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
export function CabinetPage({
  focus,
  session,
}: {
  focus?: string;
  session?: CabinetSessionControls;
}) {
  const tab = settingsPage(focus);
  const [current, setCurrent] = useState(0),
    [annual, setAnnual] = useState(false),
    [paidAnnual, setPaidAnnual] = useState(false),
    [enabled, setEnabled] = useState([false, false, false]),
    [paidModules, setPaidModules] = useState([false, false, false]),
    [renew, setRenew] = useState(true);
  const [picker, setPicker] = useState(false),
    [configure, setConfigure] = useState(false),
    [checkout, setCheckout] = useState<number | null>(null),
    [complete, setComplete] = useState(false),
    [method, setMethod] = useState("sbp"),
    [noticeState, setNoticeState] = useState({ page: tab, text: "" });
  const notice = noticeState.page === tab ? noticeState.text : "";
  const setNotice = (text: string) => setNoticeState({ page: tab, text });
  const source = getPreviewData();
  const sandbox = Boolean(source?.sandbox);
  type Profile = { name: string; zone: string; email: string; telegram: string };
  const sharedPreferences = useSandboxValue<{
    profile?: Profile;
    review?: { rating: number; text: string };
  }>("preferences");
  const sandboxStatus = useSandboxStatus("preferences");
  const profile = sandbox ? sharedPreferences?.profile : undefined;
  const notification = useNotificationPreferences(
    source?.workspaceId ||
      (source as { accountId?: string } | null)?.accountId ||
      source?.tutor ||
      "example",
    !source?.workspaceId,
    sandbox,
  );
  const { email, channels, events } = notification;
  const setEmail = (value: string) => notification.update({ email: value });
  const setChannels = (value: boolean[]) => notification.update({ channels: value });
  const setEvents = (value: boolean[]) => notification.update({ events: value });
  const [profileEmail, setProfileEmail] = useState(profile?.email ?? "");
  const [telegram, setTelegram] = useState(profile?.telegram ?? "");
  const [hoverRating, setHoverRating] = useState(0);
  const [avatarFailed, setAvatarFailed] = useState(false);
  const [emailTouched, setEmailTouched] = useState(false);
  const [rating, setRating] = useState(sharedPreferences?.review?.rating ?? 0),
    [review, setReview] = useState(sharedPreferences?.review?.text ?? ""),
    [reviewOpen, setReviewOpen] = useState(false),
    [name, setName] = useState(profile?.name ?? (sandbox ? "" : sampleCabinet.tutor)),
    [zone, setZone] = useState(profile?.zone ?? "moscow"),
    [apiOpen, setApiOpen] = useState(false),
    [accountId, setAccountId] = useState(
      (getPreviewData() as { accountId?: string } | null)?.accountId ?? "",
    ),
    [clientId, setClientId] = useState("");
  const [secret, setSecret] = useState("");
  const expiry = paidThrough(paidAnnual).toLocaleDateString("ru-RU", {
    day: "numeric",
    month: "long",
    year: "numeric",
  });
  function saveProfile() {
    if (!name.trim()) return setNotice("Укажите имя");
    if (!sandbox) return setNotice("Профиль сохранён");
    try {
      updateSandbox<{ profile?: Profile }>("preferences", (previous) => ({
        ...previous,
        profile: { name: name.trim(), zone, email: profileEmail.trim(), telegram: telegram.trim() },
      }));
      setNotice("");
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "Не удалось сохранить тестовый профиль.");
    }
  }
  const choose = (i: number) => {
    setPicker(false);
    setConfigure(false);
    setCheckout(i);
    setComplete(false);
  };
  const periodControl = (
    <div className="st-segment" role="group" aria-label="Период оплаты">
      <button aria-pressed={!annual} onClick={() => setAnnual(false)}>
        Месяц
      </button>
      <button aria-pressed={annual} onClick={() => setAnnual(true)}>
        Год
      </button>
    </div>
  );
  const planCards = (
    <div className="st-plans">
      {plans.map((p, i) => (
        <article className="st-plan" key={p.name}>
          <div className="st-plan-heading">
            <h3>{p.name}</h3>
            {current === i && <span className="st-current-label">Текущий</span>}
          </div>
          <p className="st-plan-description">{p.description}</p>
          <div className="st-plan-price">
            {i === 0 && <small>от </small>}
            {money((i === 0 ? 1990 : p.price) * (annual ? 12 : 1))}
            <small> / {annual ? "год" : "мес"}</small>
          </div>
          <p className="st-first-price">
            {i === 2 ? `Первый ${annual ? "год — 325 000 ₽" : "месяц — 50 000 ₽"}` : null}
          </p>
          <div className="st-plan-features">
            {(i === 0
              ? baseFeatures
              : [
                  {
                    title: "Все модули конструктора",
                    detail:
                      "Базовая и расширенная аналитика, учёт диагностик и оплат, разбор диалогов и ИИ-автоматизация.",
                  },
                  {
                    title: "Без лимитов",
                    detail: "Все возможности тарифа без скрытых квот и доплат за превышение.",
                  },
                  {
                    title: i === 2 ? "Полное ведение командой" : "Сопровождение куратора",
                    detail:
                      i === 2
                        ? "Команда сама организует и контролирует работу кабинета, продвижение и обработку обращений."
                        : "Куратор помогает разобраться в сервисе, консультирует и помогает с задачами.",
                  },
                ]
            ).map((f) => (
              <Feature key={f.title} {...f} />
            ))}
          </div>
          <button
            className={i === 1 ? "st-primary" : "st-button"}
            onClick={() => (i === 0 ? (setPicker(false), setConfigure(true)) : choose(i))}
          >
            {i === 0 ? "Настроить состав" : "Выбрать тариф"}
            <ChevronRight size={15} />
          </button>
        </article>
      ))}
    </div>
  );
  return (
    <div className="st-settings" data-comment-anchor={`settings-${tab}`}>
      {sandboxStatus && (
        <div className="sandbox-save-status" role="status">
          {sandboxStatus}
          {sandboxStatus.includes("не сохранены") && (
            <button className="st-button" type="button" onClick={() => retrySandbox("preferences")}>
              Повторить сохранение
            </button>
          )}
        </div>
      )}
      {notice && (
        <div className="st-notice" role="status">
          {notice}
          <button aria-label="Закрыть уведомление" onClick={() => setNotice("")}>
            <X size={14} />
          </button>
        </div>
      )}
      {tab === "tutor" && <TutorProfilePage />}
      {tab === "cabinet" && (
        <>
          <section className="st-card">
            <div className="st-heading-row">
              <h3>{sandbox ? "Тестовый кабинет" : "Кабинет Авито"}</h3>
              <span className={sandbox ? "st-neutral-status" : "st-connected"}>
                <span />
                {sandbox ? "Авито не подключён" : "Подключён"}
              </span>
            </div>
            <div className="st-account-summary">
              <div className="st-account-avatar">
                {source?.tutorAvatarUrl && !avatarFailed ? (
                  <img
                    crossOrigin="use-credentials" src={cabinetUrl(source.tutorAvatarUrl)}
                    alt={source?.tutor || sampleCabinet.tutor}
                    onError={() => setAvatarFailed(true)}
                  />
                ) : (
                  (source?.tutor || sampleCabinet.tutor)
                    .split(" ")
                    .map((n) => n[0])
                    .slice(0, 2)
                    .join("")
                )}
              </div>
              <div className="st-account-identity">
                <strong>{source?.tutor || sampleCabinet.tutor}</strong>
                {!sandbox && <p>{sampleCabinet.subject}</p>}
              </div>
              {session && <CabinetSessionPanel session={session} />}
            </div>
            {!sandbox && (
              <div className="st-actions st-account-actions">
                <a
                  className="st-button"
                  href={
                    source?.profileFacts?.confirmed?.profileUrl || "https://www.avito.ru/profile"
                  }
                  target="_blank"
                  rel="noreferrer"
                >
                  Открыть кабинет
                  <ArrowUpRight size={15} />
                </a>
                <button
                  className="st-button"
                  aria-expanded={apiOpen}
                  onClick={() => setApiOpen(!apiOpen)}
                >
                  Параметры подключения
                  <ChevronRight size={15} />
                </button>
                <AvitoAudit />
                <LiveFreshness />
              </div>
            )}
            {apiOpen && (
              <div className="st-connection-fields">
                <div className="st-form-grid">
                  <label className="st-field">
                    ID кабинета
                    <input
                      value={accountId}
                      onChange={(e) => setAccountId(e.target.value)}
                      placeholder="ID кабинета Авито"
                    />
                  </label>
                  <label className="st-field">
                    Client ID
                    <input
                      value={clientId}
                      onChange={(e) => setClientId(e.target.value)}
                      placeholder="Идентификатор приложения"
                      autoComplete="off"
                    />
                  </label>
                  <label className="st-field">
                    Client Secret
                    <input
                      type="password"
                      value={secret}
                      onChange={(e) => setSecret(e.target.value)}
                      placeholder="••••••••"
                      autoComplete="new-password"
                    />
                  </label>
                </div>
                <div className="st-actions">
                  <button
                    className="st-button"
                    onClick={() => {
                      setSecret("");
                      setNotice("Для изменения подключения обратитесь к менеджеру");
                    }}
                  >
                    Обновить подключение
                  </button>
                  <a className="st-text-link" href={manager} target="_blank" rel="noreferrer">
                    Помощь с подключением
                    <ArrowUpRight size={14} />
                  </a>
                </div>
              </div>
            )}
          </section>
          <section className="st-card">
            <h3>Профиль</h3>
            <div className="st-form-grid">
              <label className="st-field">
                Имя
                <input value={name} onChange={(e) => setName(e.target.value)} />
              </label>
              <label className="st-field">
                Часовой пояс
                <ServiceSelect
                  label="Часовой пояс"
                  value={zone}
                  onChange={setZone}
                  options={[
                    { value: "kaliningrad", label: "Калининград · UTC+2" },
                    { value: "moscow", label: "Москва · UTC+3" },
                    { value: "samara", label: "Самара · UTC+4" },
                    { value: "ekaterinburg", label: "Екатеринбург · UTC+5" },
                    { value: "omsk", label: "Омск · UTC+6" },
                    { value: "novosibirsk", label: "Новосибирск · UTC+7" },
                    { value: "irkutsk", label: "Иркутск · UTC+8" },
                    { value: "yakutsk", label: "Якутск · UTC+9" },
                    { value: "vladivostok", label: "Владивосток · UTC+10" },
                    { value: "magadan", label: "Магадан · UTC+11" },
                    { value: "kamchatka", label: "Камчатка · UTC+12" },
                  ]}
                />
              </label>
              <label className="st-field">
                Электронная почта
                <input
                  type="email"
                  value={profileEmail}
                  onChange={(e) => setProfileEmail(e.target.value)}
                  placeholder="name@example.ru"
                  autoComplete="email"
                />
              </label>
              <label className="st-field">
                Telegram
                <input
                  value={telegram}
                  onChange={(e) => setTelegram(e.target.value)}
                  placeholder="@username"
                  autoComplete="off"
                />
              </label>
            </div>
            <button className="st-button" onClick={saveProfile}>
              Сохранить профиль
            </button>
          </section>
          <section className="st-card st-replies">
            <div>
              <h3>Ответы ученикам</h3>
              <p>Режим для новых диалогов</p>
            </div>
            <Link to="/" search={{ section: "chats", view: "ai" }} className="st-button">
              Настроить ИИ-менеджер
              <ChevronRight size={15} aria-hidden="true" />
            </Link>
          </section>
          <CommenterSettings />
        </>
      )}
      {tab === "notifications" && (
        <>
          <section className="st-card">
            <h3>Куда уведомлять</h3>
            <div className="st-channel">
              <span className="st-channel-icon">
                <Mail size={20} />
              </span>
              <div>
                <h4>Электронная почта</h4>
                <p>Отчёты и важные события</p>
              </div>
              <Toggle
                label="Уведомления по почте"
                checked={channels[0]}
                onChange={() => setChannels([!channels[0], channels[1]])}
              />
            </div>
            {channels[0] && (
              <label className="st-field st-channel-field">
                Адрес электронной почты
                <input
                  type="email"
                  placeholder="name@example.ru"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  onBlur={() => setEmailTouched(true)}
                  aria-invalid={emailTouched && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)}
                />
              </label>
            )}
            <div className="st-channel">
              <span className="st-channel-icon">
                <Send size={20} />
              </span>
              <div>
                <h4>Telegram-бот</h4>
                <p>Быстрые уведомления в мессенджере</p>
              </div>
              <Toggle
                label="Уведомления в Telegram"
                checked={channels[1]}
                onChange={() => setChannels([channels[0], !channels[1]])}
              />
            </div>
            {channels[1] && (
              <div className="st-telegram-connect">
                <span>Бот не подключён</span>
                {!sandbox && (
                  <a href={manager} target="_blank" rel="noreferrer">
                    Подключить через менеджера
                    <ArrowUpRight size={14} />
                  </a>
                )}
              </div>
            )}
          </section>
          <section className="st-card">
            <h3>О чём уведомлять</h3>
            {topics.map(([title, desc], i) => (
              <div className="st-row st-event" key={title}>
                <div>
                  <h4>{title}</h4>
                  <p>{desc}</p>
                </div>
                <Toggle
                  label={title}
                  checked={events[i]}
                  onChange={() => setEvents(events.map((v, n) => (n === i ? !v : v)))}
                />
              </div>
            ))}
          </section>
          {notification.error && (
            <p className="st-error" role="alert">
              {notification.error}
            </p>
          )}
          {channels[0] && emailTouched && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) && (
            <p className="st-error" role="alert">
              Укажите корректный адрес электронной почты
            </p>
          )}
        </>
      )}
      {tab === "tariff" && sandbox && (
        <section className="st-card">
          <h3>Оплата в тестовом кабинете недоступна</h3>
        </section>
      )}
      {tab === "tariff" && !sandbox && (
        <>
          <section className="st-current">
            <div>
              <div className="st-heading-row">
                <h2>{plans[current].name}</h2>
                <span className="st-neutral-status">Активен</span>
              </div>
              <p>
                {current === 0
                  ? `${paidModules.filter(Boolean).length === 0 ? "Базовый набор" : `База и ${paidModules.filter(Boolean).length} доп. модуля`}`
                  : plans[current].description}
              </p>
              <button className="st-text-link" onClick={() => setPicker(true)}>
                Изменить тариф
                <ChevronRight size={15} />
              </button>
            </div>
            <div className="st-period">
              <strong>
                {money(monthlyPrice(current, paidModules) * (paidAnnual ? 12 : 1))}
                <small> / {paidAnnual ? "год" : "мес"}</small>
              </strong>
              <p>Оплачен до {expiry}</p>
              <button
                className="st-renew-button"
                aria-pressed={renew}
                onClick={() => setRenew(!renew)}
              >
                {renew ? <Check size={13} /> : null}Автопродление {renew ? "включено" : "выключено"}
              </button>
            </div>
          </section>
          <section className="st-card">
            <div className="st-heading-row">
              <h3>Состав тарифа</h3>
              {current === 0 && (
                <button
                  className="st-text-link"
                  onClick={() => {
                    setEnabled([...paidModules]);
                    setConfigure(true);
                  }}
                >
                  Настроить
                  <ChevronRight size={15} />
                </button>
              )}
            </div>
            {baseFeatures.map((f) => (
              <div className="st-composition" key={f.title}>
                <Feature {...f} status="Включено" />
              </div>
            ))}
            {modules.map((m, i) => (
              <div className="st-composition" key={m.id}>
                <Feature
                  title={m.title}
                  detail={m.detail}
                  status={current > 0 || paidModules[i] ? "Включено" : "Не подключено"}
                />
              </div>
            ))}
          </section>
        </>
      )}
      {tab === "support" && (
        <>
          <section className="st-card">
            <div className="st-heading-row">
              <h3>Мы рядом</h3>
              <span className="st-muted">10:00–18:00 МСК</span>
            </div>
            <p>Команда Cantor Agency поможет с кабинетом, тарифом и работой на платформе.</p>
            <div className="st-support-grid">
              {[
                ["Работа в сервисе", "Подключение Авито, настройки и помощь с разделами"],
                ["Тариф и оплата", "Смена тарифа, продление и вопросы возврата"],
                ["Ошибки и идеи", "Что не работает и что хочется улучшить"],
              ].map(([title, desc]) => (
                <div key={title}>
                  <h4>{title}</h4>
                  <p>{desc}</p>
                </div>
              ))}
            </div>
            <a className="st-manager" href={manager} target="_blank" rel="noreferrer">
              <span className="st-manager-icon">
                <MessageCircle size={22} />
              </span>
              <span>
                <strong>Написать менеджеру</strong>
                <small>@cantor_agency_manager · Telegram</small>
              </span>
              <ArrowUpRight size={19} />
            </a>
          </section>
          <section className="st-card st-review-card">
            <div>
              <h3>Ваш отзыв о платформе</h3>
              <p>Как вам работается с Cantor Agency?</p>
            </div>
            <div
              className="st-stars"
              role="group"
              aria-label="Оценка платформы"
              onMouseLeave={() => setHoverRating(0)}
            >
              {[1, 2, 3, 4, 5].map((n) => (
                <button
                  key={n}
                  aria-label={`${n} из 5`}
                  aria-pressed={rating === n}
                  className={n <= (hoverRating || rating) ? "filled" : ""}
                  onMouseEnter={() => setHoverRating(n)}
                  onFocus={() => setHoverRating(n)}
                  onBlur={() => setHoverRating(0)}
                  onClick={() => {
                    setRating(n);
                    setReviewOpen(true);
                  }}
                >
                  <Star size={26} fill={n <= (hoverRating || rating) ? "currentColor" : "none"} />
                </button>
              ))}
            </div>
            {reviewOpen && (
              <div className="st-inline-review">
                <label className="st-field">
                  Подробный отзыв
                  <textarea
                    value={review}
                    onChange={(e) => setReview(e.target.value)}
                    rows={4}
                    placeholder="Что понравилось и что можно улучшить?"
                  />
                </label>
                <button
                  className="st-button"
                  onClick={() => {
                    if (sandbox) {
                      try {
                        updateSandbox<{ review?: { rating: number; text: string } }>(
                          "preferences",
                          (previous) => ({
                            ...previous,
                            review: { rating, text: review.trim() },
                          }),
                        );
                      } catch (error) {
                        setNotice(
                          error instanceof Error ? error.message : "Не удалось сохранить отзыв.",
                        );
                        return;
                      }
                    } else setNotice("Отзыв сохранён");
                    setReviewOpen(false);
                  }}
                >
                  Сохранить отзыв
                </button>
              </div>
            )}
          </section>
        </>
      )}
      <Modal
        open={picker}
        onOpenChange={setPicker}
        wide
        title="Изменить тариф"
        header={periodControl}
        description="Выберите состав возможностей и период оплаты."
      >
        {planCards}
      </Modal>
      <Modal
        open={configure}
        onOpenChange={setConfigure}
        title="Соберите свой тариф"
        description="Базовый набор уже включён. Добавляйте только нужные модули."
      >
        <div className="st-config-base">
          <span>Базовый набор</span>
          <strong>
            {money(1990 * (annual ? 12 : 1))} / {annual ? "год" : "мес"}
          </strong>
        </div>
        {baseFeatures.map((f) => (
          <Feature key={f.title} {...f} inline />
        ))}
        <div className="st-config-modules">
          {modules.map((m, i) => (
            <div className="st-module" key={m.id}>
              <div>
                <Feature title={m.title} detail={m.detail} inline />
                <span>
                  + {money(m.price * (annual ? 12 : 1))} / {annual ? "год" : "мес"}
                </span>
              </div>
              <Toggle
                label={m.title}
                checked={enabled[i]}
                onChange={() => setEnabled(enabled.map((v, n) => (n === i ? !v : v)))}
              />
            </div>
          ))}
        </div>
        <div className="st-total">
          <span>Итого за {annual ? "год" : "месяц"}</span>
          <strong>{money(paymentPrice(0, enabled, annual))}</strong>
        </div>
        <button className="st-primary st-full" onClick={() => choose(0)}>
          Перейти к оплате
          <ChevronRight size={16} />
        </button>
      </Modal>
      <Modal
        open={checkout !== null}
        onOpenChange={(o) => {
          if (!o) setCheckout(null);
        }}
        title={complete ? "Тариф выбран" : "Оформление подписки"}
        description={
          complete
            ? "Состав и период подписки обновлены."
            : "Проверьте состав, период и итоговую сумму."
        }
      >
        {checkout !== null &&
          (complete ? (
            <div className="st-success">
              <CheckCircle2 size={42} />
              <h3>{plans[checkout].name}</h3>
              <p>{annual ? "Годовая оплата" : "Ежемесячная оплата"}</p>
              <button className="st-primary st-full" onClick={() => setCheckout(null)}>
                Готово
              </button>
            </div>
          ) : (
            <>
              <div className="st-order-heading">
                <span>{plans[checkout].name}</span>
                {periodControl}
              </div>
              <div className="st-order-features">
                {baseFeatures.map((f) => (
                  <Feature key={f.title} {...f} />
                ))}
                {modules
                  .filter((_, i) => checkout > 0 || enabled[i])
                  .map((m) => (
                    <Feature key={m.id} title={m.title} detail={m.detail} />
                  ))}
                {checkout === 2 && (
                  <Feature
                    title="Полное ведение командой"
                    detail="Команда организует и контролирует работу кабинета."
                  />
                )}
              </div>
              <div className="st-payment-methods" role="group" aria-label="Способ оплаты">
                {[
                  ["sbp", "СБП"],
                  ["card", "Банковская карта"],
                ].map(([id, label]) => (
                  <button key={id} aria-pressed={method === id} onClick={() => setMethod(id)}>
                    <CreditCard size={17} />
                    {label}
                    {method === id && <Check size={15} />}
                  </button>
                ))}
              </div>

              {checkout === 2 && current !== 2 && (
                <p className="st-muted">
                  Первый{" "}
                  {annual
                    ? "год: 50 000 ₽ за первый месяц и 25 000 ₽ за каждый из следующих 11 месяцев"
                    : "месяц — 50 000 ₽; далее 25 000 ₽ / месяц"}
                  .
                </p>
              )}
              <div className="st-total">
                <span>К оплате</span>
                <strong>{money(paymentPrice(checkout, enabled, annual, current !== 2))}</strong>
              </div>
              <button
                className="st-primary st-full"
                onClick={() => {
                  setCurrent(checkout);
                  setPaidAnnual(annual);
                  setPaidModules([...enabled]);
                  setRenew(true);
                  setComplete(true);
                }}
              >
                Оплатить {money(paymentPrice(checkout, enabled, annual, current !== 2))}
                <ChevronRight size={16} />
              </button>
              <a className="st-refund" href={manager} target="_blank" rel="noreferrer">
                Вопросы об оплате и возврате
                <ArrowUpRight size={13} />
              </a>
            </>
          ))}
      </Modal>
    </div>
  );
}
