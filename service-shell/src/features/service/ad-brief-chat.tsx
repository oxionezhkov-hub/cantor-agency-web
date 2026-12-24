import { getPreviewData } from "./preview-data.ts";
import { useEffect, useRef, useState, type FormEvent } from "react";
import {
  briefQuestions,
  checkBriefAnswer,
  draftFromBrief,
  startAdBrief,
  type AdBriefProfile,
  type BriefQuestion,
} from "./ad-brief-model";

type Exchange = { question: BriefQuestion; answer: string };

export function AdBriefChat({
  profile,
  onPrepare,
}: {
  profile: AdBriefProfile;
  onPrepare: (draft: ReturnType<typeof draftFromBrief>) => void;
}) {
  const [brief, setBrief] = useState(() => startAdBrief(profile));
  const [exchanges, setExchanges] = useState<Exchange[]>([]);
  const [answer, setAnswer] = useState("");
  const [error, setError] = useState("");
  const messages = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (exchanges.length && messages.current) {
      messages.current.scrollTop = messages.current.scrollHeight;
    }
  }, [exchanges]);
  const question = briefQuestions.find(
    (item) => !brief[item.key] && !exchanges.some(({ question }) => question.key === item.key),
  );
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
    ["Предмет", profile.subject],
    ["Формат", profile.formats],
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
    setExchanges([...exchanges, { question, answer: trimmed }]);
    setAnswer("");
    input.current?.focus();
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    reply(answer);
  }

  return (
    <div className="ac-brief">
      <div ref={messages} className="ac-brief-messages" role="log" aria-label="Бриф объявления">
        {profileFacts.length > 0 && (
          <div className="ac-brief-message">
            <strong>Данные из профиля репетитора</strong>
            <dl className="ac-brief-profile">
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
          <details className="ac-brief-message">
            <summary>Примеры действующих объявлений этого кабинета</summary>
            <ul>
              {catalog.examples.map(({ title, city }) => (
                <li key={JSON.stringify([title, city])}>
                  {title}
                  {city && ` · ${city}`}
                </li>
              ))}
            </ul>
          </details>
        ) : null}
        {exchanges.map(({ question, answer }) => (
          <div className="ac-brief-exchange" key={question.key}>
            <p className="ac-brief-message">{question.prompt}</p>
            <p className="ac-brief-answer">{answer || "Пропустить"}</p>
          </div>
        ))}
        <p className="ac-brief-message">
          {question?.prompt || "Бриф готов. Проверьте текст, города и цену в черновике."}
        </p>
      </div>
      {question ? (
        <form onSubmit={submit} className="ac-brief-form">
          <label>
            {question.label}
            <input
              ref={input}
              value={answer}
              onChange={(event) => {
                setAnswer(event.target.value);
                setError("");
              }}
              inputMode={question.key === "price" ? "decimal" : "text"}
              placeholder={question.placeholder}
              maxLength={question.limit}
              aria-invalid={error ? true : undefined}
            />
          </label>
          {Boolean(suggestions?.length) && (
            <details>
              <summary>Варианты из связанной автозагрузки</summary>
              <div className="ac-ai-row">
                {suggestions?.map(({ value }) => (
                  <button
                    type="button"
                    className="aw-btn"
                    key={value}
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
            </details>
          )}
          {error && <p role="alert">{error}</p>}
          <div className="ac-ai-row">
            <button className="aw-btn aw-primary" disabled={!answer.trim()}>
              Ответить
            </button>
            {question.key === "details" && (
              <button type="button" className="aw-btn" onClick={() => reply("")}>
                Пропустить
              </button>
            )}
          </div>
        </form>
      ) : (
        <button className="aw-btn aw-primary" onClick={() => onPrepare(draftFromBrief(brief))}>
          Подготовить черновик
        </button>
      )}
    </div>
  );
}
