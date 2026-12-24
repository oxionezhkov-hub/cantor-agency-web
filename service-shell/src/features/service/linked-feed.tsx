import { ArrowUpRight, CircleAlert, FileSpreadsheet } from "lucide-react";
import type { PreviewSnapshot } from "./preview-data";
import "./linked-feed.css";

function timestamp(value?: string | null) {
  if (!value || !Number.isFinite(Date.parse(value))) return "Нет данных";
  return (
    new Date(value).toLocaleString("ru-RU", {
      timeZone: "Europe/Moscow",
      day: "numeric",
      month: "short",
      year: "numeric",
      hour: "2-digit",
      minute: "2-digit",
    }) + " МСК"
  );
}

export function LinkedFeed({ feed, sandbox }: { feed: PreviewSnapshot["feed"]; sandbox: boolean }) {
  if (!feed)
    return (
      <section className="aw-panel linked-feed">
        <div className="lf-header">
          <FileSpreadsheet className="lf-icon" />
          <div>
            <h3>{sandbox ? "Тестовый кабинет" : "Нет данных о таблице"}</h3>
            <p>
              {sandbox
                ? "В этом кабинете нет связи с Авито. Объявления можно создавать и редактировать в черновиках."
                : "Проверьте статус загрузки в настройках кабинета. Если данные обновились, а таблицы нет, попросите администратора проверить привязку Google Таблицы."}
            </p>
          </div>
        </div>
        {!sandbox && (
          <a className="aw-btn" style={{ justifySelf: "start" }} href="?section=acc">
            Настройки кабинета <ArrowUpRight size={15} />
          </a>
        )}
      </section>
    );
  const { problems = [], report, advertisedTutorFacts: facts } = feed;
  const hasBuild = Boolean(feed.builtAt);
  const rowsOnly = problems.every(
    ({ row, id, msg }) => row != null && !id && msg === "Ошибка проверки строки",
  );
  return (
    <div className="linked-feed">
      <section className="aw-panel">
        <div className="lf-header">
          <FileSpreadsheet className="lf-icon" />
          <div>
            <div className="lf-title">
              <h3>Google Таблицы</h3>
              <span className="lf-status" data-on={feed.enabled}>
                {feed.enabled ? "Автозагрузка включена" : "Автозагрузка выключена"}
              </span>
            </div>
            <p>
              {feed.enabled
                ? "Редактируйте объявления в таблице. Следующая сборка учтёт ваши правки."
                : "Новые правки из таблицы не попадут в Авито, пока автозагрузка выключена."}
            </p>
          </div>
          <a className="aw-btn aw-primary" href={feed.sheetUrl} target="_blank" rel="noreferrer">
            Открыть таблицу <ArrowUpRight size={16} />
          </a>
        </div>
        <dl className="lf-summary">
          <div>
            <dt>Последняя сборка</dt>
            <dd>{timestamp(feed.builtAt)}</dd>
          </div>
          <div>
            <dt>Объявлений в файле</dt>
            <dd>{feed.adCount ?? "Нет данных"}</dd>
          </div>
          <div>
            <dt>Ошибок в таблице</dt>
            <dd className={problems.length ? "lf-warning" : ""}>
              {problems.length >= 30
                ? "30 или больше"
                : problems.length || (hasBuild ? 0 : "Нет данных")}
            </dd>
          </div>
        </dl>
        <div className="lf-tabs">
          <span>Листы таблицы</span>
          {feed.tabs.length
            ? feed.tabs.map((tab, i) => <strong key={i}>{tab}</strong>)
            : "Не указаны"}
        </div>
        {feed.schedule && <p>Расписание · {feed.schedule}</p>}
      </section>
      {problems.length > 0 && (
        <section className="aw-panel">
          <h3 className="lf-title">
            <CircleAlert size={18} className="lf-warning" /> Что исправить в таблице
          </h3>
          <p>
            Проверьте заполнение обязательных полей и формат значений.{" "}
            {problems.length >= 30 && "Показаны первые 30 ошибок."}
          </p>
          {rowsOnly ? (
            <ul className="lf-rows">
              {[...new Set(problems.map(({ row }) => row))].map((row) => (
                <li key={row}>Строка {row}</li>
              ))}
            </ul>
          ) : (
            <ul className="lf-issues">
              {problems.map(({ row, id, msg }, i) => (
                <li key={i}>
                  <strong>
                    {row != null ? "Строка " + row : "Строка неизвестна"}
                    {id && " · ID " + id}
                  </strong>
                  <span>{msg}</span>
                </li>
              ))}
            </ul>
          )}
        </section>
      )}
      <section className="aw-panel">
        <h3>Публикация в Авито</h3>
        {report ? (
          <>
            {report.status && <p>{report.status}</p>}
            <dl className="lf-summary">
              <div>
                <dt>Дата отчёта</dt>
                <dd>{timestamp(report.finishedAt)}</dd>
              </div>
              <div>
                <dt>Опубликовано</dt>
                <dd>{report.published ?? "Нет данных"}</dd>
              </div>
              <div>
                <dt>Ошибок в Авито</dt>
                <dd>{report.errors ?? "Нет данных"}</dd>
              </div>
            </dl>
          </>
        ) : (
          <p>
            Отчёт Авито не получен. Количество объявлений в файле может отличаться от числа
            опубликованных. Статусы объявлений можно проверить в{" "}
            <a href="?section=ads">«Моих объявлениях»</a>.
          </p>
        )}
      </section>
      {facts && [...facts.subjects, ...facts.formats].length > 0 && (
        <section className="aw-panel">
          <h3>Содержание таблицы</h3>
          <p>
            Строк в выборке · {facts.rows}. Данные на {timestamp(facts.observedAt)}
          </p>
          <div className="lf-facts">
            {[facts.subjects, facts.formats].map(
              (group, i) =>
                group.length > 0 && (
                  <div key={i}>
                    <h4>{i ? "Формат занятий" : "Предмет"}</h4>
                    {group.map(({ value, rows }) => (
                      <div key={value}>
                        <span>{value}</span>
                        <strong>{rows}</strong>
                      </div>
                    ))}
                  </div>
                ),
            )}
          </div>
        </section>
      )}
    </div>
  );
}
