import { useEffect, useState, type FormEvent } from "react";
import { Link } from "@tanstack/react-router";
import { CalendarDays, Pencil, Plus, Trash2 } from "lucide-react";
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
import { tutorFacts } from "./ai-manager-client.ts";
import { useTutorProfile } from "./tutor-profile-store.ts";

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

export function AiReplySetup({
  onCalendar,
  onTest,
}: {
  onCalendar: () => void;
  onTest: () => void;
}) {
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
              onChange={() => changeAiSetup((setup) => ({ ...setup, mode: value }))}
            />
            <span>
              <strong>{label}</strong>
              <small>{description}</small>
            </span>
          </label>
        ))}
      </fieldset>
      <p>Другой режим можно выбрать в меню отдельного диалога. Отправка в Авито отключена.</p>
      <div className="aim-setup-actions">
        <button type="button" className="st-button" onClick={onCalendar}>
          <CalendarDays size={16} /> Календарь диагностик
        </button>
        <button type="button" className="st-button" onClick={onTest}>
          Открыть тестовый чат
        </button>
      </div>
      <p>Изменения настроек, окна и ответы действуют до обновления страницы.</p>
    </div>
  );
}

export function ProfileFacts() {
  const facts = tutorFacts(useTutorProfile());
  return (
    <section className="aim-profile-facts" aria-label="Данные профиля преподавателя">
      <div className="aim-setup-heading">
        <strong>Данные из профиля репетитора</strong>
        <Link className="st-button" to="/" search={{ section: "acc", focus: "tutor" }}>
          Открыть профиль
        </Link>
      </div>
      {facts.length ? (
        <dl>
          {facts.map(({ key, label, value }) => (
            <div key={key}>
              <dt>{label}</dt>
              <dd>{value}</dd>
            </div>
          ))}
        </dl>
      ) : (
        <p>В профиле пока нет заполненных полей.</p>
      )}
      <p>ИИ использует данные из профиля отдельно. Ваши записи в базе знаний имеют приоритет.</p>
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
      setNotice("Окно сохранено в текущей вкладке.");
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
        <button type="submit" className="st-button">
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
      <DiagnosticSection />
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
        {saved && <p role="status">Ответ сохранён для следующих черновиков в этой вкладке.</p>}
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
        <button type="submit" className="st-button" disabled={!question.trim()}>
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
