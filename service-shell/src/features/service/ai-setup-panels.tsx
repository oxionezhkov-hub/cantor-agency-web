import { TUTOR_PROFILE_FIELDS } from "./tutor-profile-model.ts";
import { useTutorProfile } from "./tutor-profile-store.ts";
import { useEffect, useState, type FormEvent } from "react";
import { Link } from "@tanstack/react-router";
import { Pencil, Plus, Trash2 } from "lucide-react";
import { ServiceDatePicker, ServiceSelect } from "./service-controls.tsx";
import { timeOptions } from "./ads-options.ts";
import {
  diagnosticTime,
  moscowDateTime,
  saveDiagnosticWindow,
  type AiQuestion,
} from "./ai-setup-model.ts";
import { changeAiSetup, queueAiQuestion, useAiSetup } from "./ai-setup-store.ts";
import { useDemoCrm } from "./demo-crm-store.ts";
import { DiagnosticSection } from "./crm-ui.tsx";
import { freeWindows } from "./lead-workflow.ts";
import type { ReplyMode } from "./communication.ts";
import { readAiSettings } from "./ai-manager-client.ts";
import { getPreviewData } from "./preview-data.ts";

const modes: { value: ReplyMode; label: string; description: string }[] = [
  {
    value: "manual",
    label: "Ручной",
    description: "Ответ пишете вы. По запросу ИИ может предложить черновик.",
  },
  {
    value: "ai_approval",
    label: "Согласование",
    description: "ИИ готовит черновик. Вы проверяете, правите или отклоняете его.",
  },
  {
    value: "ai_auto",
    label: "Автоматический · симуляция",
    description: "Проверьте, как ИИ ответил бы самостоятельно. Спорные вопросы можно передать вам.",
  },
];

export function AiReplySetup({ onTest }: { onTest: () => void }) {
  const { mode } = useAiSetup();
  return (
    <div className="aim-setup">
      <fieldset className="aim-mode-list">
        <legend>Режим ответа по умолчанию</legend>
        {modes.map(({ value, label, description }) => (
          <label className="aim-mode" key={value}>
            <input
              type="radio"
              name="ai-reply-mode"
              checked={mode === value}
              disabled={!readAiSettings()}
              onChange={() => changeAiSetup((setup) => ({ ...setup, mode: value }))}
            />
            <span>
              <strong>{label}</strong>
              <small>{description}</small>
            </span>
          </label>
        ))}
      </fieldset>
      <p>
        Другой режим можно выбрать в меню отдельного диалога. Автоматическая отправка в Авито
        отключена.
      </p>
      <div className="aim-setup-actions">
        <button type="button" className="st-button" onClick={onTest}>
          Открыть тестовый чат
        </button>
      </div>
      {getPreviewData()?.workspaceId && <p>Изменения настроек сохраняются автоматически.</p>}
    </div>
  );
}

export function ProfileFacts() {
  const source = getPreviewData();
  const facts = source?.profileFacts;
  const advertised = source?.feed?.advertisedTutorFacts;
  const confirmed = facts?.confirmed;
  const profile = useTutorProfile();
  const known = TUTOR_PROFILE_FIELDS.filter(({ key }) => profile[key].trim());
  const catalog = facts?.catalog;
  return (
    <section className="aim-profile-facts" aria-label="Подтверждённые данные профиля">
      <strong>Подтверждённые данные профиля Авито</strong>
      {confirmed ? (
        <dl>
          <div>
            <dt>Имя профиля</dt>
            <dd>{confirmed.displayName}</dd>
          </div>
          <div>
            <dt>Профиль Авито</dt>
            <dd>{confirmed.profileUrl}</dd>
          </div>
        </dl>
      ) : (
        <p>Данные профиля пока недоступны.</p>
      )}
      <details>
        <summary>
          Сведения о занятиях · {known.length} из {TUTOR_PROFILE_FIELDS.length}
        </summary>
        {known.length ? (
          <dl>
            {known.map(({ key, label }) => (
              <div key={key}>
                <dt>{label}</dt>
                <dd>{profile[key]}</dd>
              </div>
            ))}
          </dl>
        ) : (
          <p>Профиль занятий пока не заполнен.</p>
        )}
        <Link to="/" search={{ section: "acc", focus: "tutor" }}>
          Открыть профиль преподавателя
        </Link>
      </details>
      {advertised && Boolean(advertised.subjects.length || advertised.formats.length) && (
        <details>
          <summary>Предметы и форматы из связанной автозагрузки</summary>
          <dl>
            {advertised.subjects.length > 0 && (
              <div>
                <dt>Предметы</dt>
                <dd>{advertised.subjects.map(({ value }) => value).join(", ")}</dd>
              </div>
            )}
            {advertised.formats.length > 0 && (
              <div>
                <dt>Форматы</dt>
                <dd>{advertised.formats.map(({ value }) => value).join(", ")}</dd>
              </div>
            )}
          </dl>
          <p>Проверьте эти значения перед добавлением в профиль преподавателя.</p>
        </details>
      )}
      {catalog && (
        <details>
          <summary>
            Активные объявления
            {catalog.observedAt || catalog.activeCount > 0
              ? ` · ${catalog.activeCount} загружено`
              : ""}
          </summary>
          {catalog.examples.length ? (
            <ul>
              {catalog.examples.map(({ title, city }) => (
                <li key={JSON.stringify([title, city])}>
                  {title}
                  {city && ` · ${city}`}
                </li>
              ))}
            </ul>
          ) : (
            <p>Доступных примеров из активных объявлений пока нет.</p>
          )}
          <p>Сведения из объявлений можно проверить и внести в профиль преподавателя.</p>
        </details>
      )}
    </section>
  );
}

const slotLabel = (startsAt: string) =>
  new Date(startsAt).toLocaleString("ru-RU", {
    day: "numeric",
    month: "long",
    hour: "2-digit",
    minute: "2-digit",
    timeZone: "Europe/Moscow",
  });

export function DiagnosticWindows() {
  const { windows } = useAiSetup();
  const { state } = useDemoCrm();
  const [now, setNow] = useState(Date.now);
  const [date, setDate] = useState("");
  const [time, setTime] = useState("10:00");
  const [editing, setEditing] = useState("");
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");

  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 15000);
    return () => clearInterval(timer);
  }, []);

  const free = new Set(freeWindows(state, windows, now).map(({ id }) => id));
  function submit(event: FormEvent) {
    event.preventDefault();
    setNotice("");
    setError("");
    try {
      const startsAt = diagnosticTime(date, time);
      if (!startsAt) throw Error("Укажите дату и время.");
      const window = { id: editing || crypto.randomUUID(), startsAt };
      const checkedAt = Date.now();
      if (Date.parse(startsAt) > checkedAt && !freeWindows(state, [window], checkedAt).length)
        throw Error("На это время уже есть запись.");
      changeAiSetup((setup) => ({
        ...setup,
        windows: saveDiagnosticWindow(setup.windows, window, checkedAt),
      }));
      setEditing("");
      setNotice("Окно добавлено в список.");
    } catch (e) {
      setError(e instanceof Error ? e.message : "Не удалось сохранить окно.");
    }
  }

  return (
    <div className="aim-setup">
      <div className="aim-setup-heading">
        <strong>Свободные окна</strong>
        <span>30 минут · МСК</span>
      </div>
      <form className="aim-window-form" onSubmit={submit}>
        <ServiceDatePicker
          label="Дата свободного окна"
          value={date}
          onChange={setDate}
          min={moscowDateTime(new Date(now).toISOString()).slice(0, 10)}
        />
        <ServiceSelect
          label="Время начала, МСК"
          value={time}
          onChange={setTime}
          options={timeOptions}
        />
        <button type="submit" className="st-button" disabled={windows.length >= 120 && !editing}>
          <Plus size={16} />
          {editing ? "Сохранить окно" : "Добавить окно"}
        </button>
        {editing && (
          <button type="button" className="st-button" onClick={() => setEditing("")}>
            Отмена
          </button>
        )}
      </form>
      {error && (
        <p className="crm-error" role="alert">
          {error}
        </p>
      )}
      {notice && <p role="status">{notice}</p>}
      <ul className="aim-setup-list">
        {windows.map(({ id, startsAt }) => (
          <li key={id}>
            <span>
              {slotLabel(startsAt)} ·{" "}
              {free.has(id) ? "Свободно" : Date.parse(startsAt) <= now ? "Прошло" : "Занято"}
            </span>
            <div className="aim-setup-actions">
              <button
                type="button"
                className="aim-delete"
                aria-label={`Изменить окно: ${slotLabel(startsAt)}`}
                onClick={() => {
                  const [date, time] = moscowDateTime(startsAt).split("T");
                  setDate(date);
                  setTime(time);
                  setEditing(id);
                  setNotice("");
                  setError("");
                }}
              >
                <Pencil size={15} />
              </button>
              <button
                type="button"
                className="aim-delete"
                aria-label={`Удалить окно: ${slotLabel(startsAt)}`}
                onClick={() => {
                  changeAiSetup((setup) => ({
                    ...setup,
                    windows: setup.windows.filter((window) => window.id !== id),
                  }));
                  if (editing === id) setEditing("");
                  setNotice("Окно удалено.");
                }}
              >
                <Trash2 size={15} />
              </button>
            </div>
          </li>
        ))}
      </ul>
      {!windows.length && <p>Укажите время, которое можно предложить клиентам.</p>}
      <details className="aim-bookings">
        <summary>Расписание и запись на диагностику</summary>
        <DiagnosticSection />
      </details>
    </div>
  );
}

function QuestionEditor({ item }: { item: AiQuestion }) {
  const [answer, setAnswer] = useState(item.answer);
  const [saved, setSaved] = useState(false);
  return (
    <article className="aim-question">
      <div className="aim-setup-heading">
        <strong>{item.question}</strong>
        <span>{item.answer ? "Ответ согласован" : "Ждёт ответа"}</span>
      </div>
      {item.source && (
        <Link to="/" search={{ section: "chats", focus: item.source.leadId }}>
          Открыть переписку
        </Link>
      )}
      <form
        onSubmit={(event) => {
          event.preventDefault();
          if (!answer.trim()) return;
          changeAiSetup((setup) => ({
            ...setup,
            questions: setup.questions.map((question) =>
              question.id === item.id ? { ...question, answer: answer.trim() } : question,
            ),
          }));
          setSaved(true);
        }}
      >
        <label>
          Ответ для похожих вопросов
          <textarea
            value={answer}
            maxLength={1500}
            onChange={(event) => {
              setAnswer(event.target.value);
              setSaved(false);
            }}
          />
        </label>
        <div className="aim-setup-actions">
          <button
            type="submit"
            className="st-button"
            disabled={!answer.trim() || answer.trim() === item.answer}
          >
            Сохранить ответ
          </button>
          <button
            type="button"
            className="st-button"
            onClick={() => {
              changeAiSetup((setup) => ({
                ...setup,
                questions: setup.questions.filter(({ id }) => id !== item.id),
              }));
            }}
          >
            Удалить вопрос
          </button>
        </div>
        {saved && <p role="status">Ответ будет учитываться в следующих черновиках.</p>}
      </form>
    </article>
  );
}

export function AiQuestions() {
  const { questions } = useAiSetup();
  const [question, setQuestion] = useState("");
  const pending = questions.filter((item) => !item.answer);
  const answered = questions.filter((item) => item.answer);
  return (
    <div className="aim-setup">
      <form
        className="aim-question-add"
        onSubmit={(event) => {
          event.preventDefault();
          if (!question.trim()) return;
          queueAiQuestion(question);
          setQuestion("");
        }}
      >
        <label>
          Необычный вопрос
          <input
            value={question}
            maxLength={1000}
            onChange={(event) => setQuestion(event.target.value)}
          />
        </label>
        <button
          type="submit"
          className="st-button"
          disabled={!question.trim() || questions.length >= 40}
        >
          <Plus size={16} /> Добавить вопрос
        </button>
      </form>
      {pending.length ? (
        pending.map((item) => <QuestionEditor item={item} key={item.id} />)
      ) : (
        <p>Нет вопросов без ответа.</p>
      )}
      {answered.length > 0 && (
        <details>
          <summary>Согласованные ответы · {answered.length}</summary>
          {answered.map((item) => (
            <QuestionEditor item={item} key={item.id} />
          ))}
        </details>
      )}
    </div>
  );
}
