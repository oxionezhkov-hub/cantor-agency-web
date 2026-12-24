import { useRef, useState, type FormEvent } from "react";
import { ArrowRight, Check, Pencil, Sparkles } from "lucide-react";
import { getPreviewData } from "./preview-data.ts";
import {
  briefQuestions,
  checkBriefAnswer,
  draftFromBrief,
  startAdBrief,
  type AdBriefProfile,
  type BriefQuestion,
} from "./ad-brief-model";

export function AdBriefChat({
  profile,
  onPrepare,
}: {
  profile: AdBriefProfile;
  onPrepare: (draft: ReturnType<typeof draftFromBrief>) => void;
}) {
  const [brief, setBrief] = useState(() => startAdBrief(profile));
  const [skipDetails, setSkipDetails] = useState(false);
  const [editing, setEditing] = useState<BriefQuestion | null>(null);
  const [pending, setPending] = useState("");
  const [revision, setRevision] = useState("");
  const answer = editing ? revision : pending;
  const setAnswer = editing ? setRevision : setPending;
  const [error, setError] = useState("");
  const input = useRef<HTMLInputElement>(null);
  const complete = ({ key }: BriefQuestion) =>
    Boolean(brief[key]) || (key === "details" && skipDetails);
  const done = briefQuestions.filter(complete).length;
  const question = editing ?? briefQuestions.find((item) => !complete(item));
  const source = getPreviewData();
  const catalog = source?.profileFacts?.catalog;
  const advertised = source?.feed?.advertisedTutorFacts;
  const suggestions =
    question?.key === "subject"
      ? advertised?.subjects
      : question?.key === "formats"
        ? advertised?.formats
        : undefined;
  const profileFacts = [
    ["Предмет", profile.subject.trim() === brief.subject ? "" : profile.subject],
    ["Формат", profile.formats.trim() === brief.formats ? "" : profile.formats],
    ["География", profile.geography],
    ["Условия", profile.terms],
    ["Кейсы", profile.cases],
  ].filter(([, value]) => value.trim());

  function reply(value: string) {
    if (!question) return;
    const trimmed = value.trim();
    const problem = checkBriefAnswer(question.key, trimmed);
    setError(problem);
    if (problem) return;
    setBrief({ ...brief, [question.key]: trimmed });
    if (question.key === "details") setSkipDetails(!trimmed);
    setEditing(null);
    setAnswer("");
    input.current?.focus();
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    reply(answer);
  }

  function revise(item: BriefQuestion) {
    setEditing(item);
    setRevision(brief[item.key]);
    setError("");
    requestAnimationFrame(() => input.current?.select());
  }

  return (
    <div className="ac-columns ac-brief">
      <section className="ac-panel ac-question">
        <div className="ac-progress">
          <strong>Бриф объявления</strong>
          <span>
            {done} из {briefQuestions.length}
          </span>
        </div>
        <progress value={done} max={briefQuestions.length} aria-label="Заполнено пунктов брифа" />
        {question ? (
          <form onSubmit={submit} className="ac-brief-form">
            <h2 id="ac-question" aria-live="polite">
              {question.prompt}
            </h2>
            <input
              ref={input}
              value={answer}
              aria-label={question.label}
              aria-describedby="ac-question"
              onChange={(event) => {
                setAnswer(event.target.value);
                setError("");
              }}
              inputMode={question.key === "price" ? "decimal" : "text"}
              placeholder={
                {
                  goal: "9 класс, подготовка к ОГЭ",
                  subject: "Например, математика",
                  formats: "Индивидуально онлайн",
                  details: "Результат или условие занятий",
                  cities: question.placeholder,
                  price: question.placeholder,
                }[question.key]
              }
              maxLength={Math.max(question.limit, brief[question.key].length)}
              aria-invalid={error ? true : undefined}
            />
            {Boolean(suggestions?.length) && (
              <div className="ac-choices">
                <small>Варианты из связанной автозагрузки</small>
                <div className="ac-ai-row">
                  {suggestions?.map(({ value }) => (
                    <button
                      type="button"
                      className="aw-btn"
                      key={value}
                      aria-pressed={answer === value}
                      onClick={() => {
                        setAnswer(value.slice(0, question.limit));
                        setError("");
                        input.current?.focus();
                      }}
                    >
                      {value}
                    </button>
                  ))}
                </div>
              </div>
            )}
            {error && (
              <p className="ac-validation" role="alert">
                {error}
              </p>
            )}
            <div className="ac-ai-row ac-submit">
              <button className="aw-btn aw-primary" disabled={!answer.trim()}>
                {editing ? "Сохранить ответ" : "Ответить"} <ArrowRight size={15} />
              </button>
              {question.key === "details" && (
                <button type="button" className="aw-btn" onClick={() => reply("")}>
                  Пропустить
                </button>
              )}
              {editing && (
                <button
                  type="button"
                  className="aw-text-button"
                  onClick={() => {
                    setEditing(null);
                    setAnswer("");
                    setError("");
                  }}
                >
                  Отмена
                </button>
              )}
            </div>
          </form>
        ) : (
          <>
            <h2 aria-live="polite">Бриф готов</h2>
            <button className="aw-btn aw-primary" onClick={() => onPrepare(draftFromBrief(brief))}>
              <Sparkles size={16} /> Подготовить черновик
            </button>
          </>
        )}
      </section>
      <aside className="ac-panel ac-context" role="log" aria-label="Бриф объявления">
        <h3>{source?.tutor || "Параметры объявления"}</h3>
        <dl className="ac-brief-profile">
          {briefQuestions.map((item) => (
            <div key={item.key} aria-current={question?.key === item.key ? "step" : undefined}>
              <dt>{item.label}</dt>
              <dd>
                {complete(item) ? (
                  <button
                    type="button"
                    className="ac-revise"
                    aria-label={`Изменить: ${item.label}`}
                    onClick={() => revise(item)}
                  >
                    <span>{brief[item.key] || "Пропущено"}</span>
                    <Pencil size={13} />
                  </button>
                ) : (
                  <span className="ac-pending">{question?.key === item.key ? "Сейчас" : "—"}</span>
                )}
              </dd>
            </div>
          ))}
        </dl>
        {profileFacts.length > 0 && (
          <div className="ac-context-source">
            <strong>
              <Check size={15} /> Данные из профиля репетитора
            </strong>
            <dl className="ac-facts">
              {profileFacts.map(([label, value]) => (
                <div key={label}>
                  <dt>{label}</dt>
                  <dd>{value}</dd>
                </div>
              ))}
            </dl>
          </div>
        )}
        {catalog?.examples.length ? (
          <div className="ac-context-source">
            <strong>Примеры действующих объявлений этого кабинета</strong>
            <ul className="ac-examples">
              {catalog.examples.map(({ title, city }) => (
                <li key={JSON.stringify([title, city])}>
                  {title}
                  {city && ` · ${city}`}
                </li>
              ))}
            </ul>
          </div>
        ) : null}
      </aside>
    </div>
  );
}
