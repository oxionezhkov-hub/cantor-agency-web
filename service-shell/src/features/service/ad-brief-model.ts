export type AdBriefProfile = {
  subject: string;
  formats: string;
  cases: string;
  geography: string;
  terms: string;
};

export type AdBrief = {
  subject: string;
  goal: string;
  formats: string;
  cities: string;
  price: string;
  details: string;
};

export type BriefQuestion = {
  key: keyof AdBrief;
  prompt: string;
  label: string;
  placeholder: string;
  limit: number;
};

export const briefQuestions: BriefQuestion[] = [
  {
    key: "subject",
    prompt: "Какой предмет рекламируем?",
    label: "Предмет",
    placeholder: "Например, математика или английский язык",
    limit: 100,
  },
  {
    key: "goal",
    prompt: "Для кого это объявление и с какой задачей вы помогаете?",
    label: "Ученики и задача",
    placeholder: "Например, девятиклассники, которым нужна подготовка к ОГЭ",
    limit: 400,
  },
  {
    key: "formats",
    prompt: "Как проходят занятия?",
    label: "Формат занятий",
    placeholder: "Например, индивидуально онлайн",
    limit: 200,
  },
  {
    key: "cities",
    prompt: "В каком городе создать черновик? Можно указать несколько городов через запятую.",
    label: "Города объявления",
    placeholder: "Например, Казань, Самара",
    limit: 1000,
  },
  {
    key: "price",
    prompt: "Какую цену за одно занятие указать в параметрах объявления?",
    label: "Цена занятия, ₽",
    placeholder: "Например, 1 500",
    limit: 32,
  },
  {
    key: "details",
    prompt: "Что ещё добавить в описание? Можно указать проверенный результат или условие занятий.",
    label: "Дополнение к описанию",
    placeholder: "Текст, который можно показать ученикам",
    limit: 800,
  },
];

export function startAdBrief(profile: AdBriefProfile): AdBrief {
  return {
    subject: profile.subject.trim(),
    goal: "",
    formats: profile.formats.trim(),
    cities: "",
    price: "",
    details: "",
  };
}

export const splitAdCities = (value: string) => [
  ...new Map(
    value
      .split(/[,;\n]+/)
      .map((city) => city.trim())
      .filter(Boolean)
      .map((city) => [city.toLocaleLowerCase("ru"), city]),
  ).values(),
];

export function adPrice(value: string) {
  const clean = value.trim().replace(/\s*(?:₽|руб\.?)$/iu, "");
  if (!/^(?:\d+|\d{1,3}(?:[ \u00a0\u202f]\d{3})+)(?:[,.]\d{1,2})?$/.test(clean)) return NaN;
  return Number(clean.replace(/\s/g, "").replace(",", "."));
}

export function checkBriefAnswer(field: keyof AdBrief, answer: string) {
  if (!answer.trim() && field !== "details") return "Добавьте ответ.";
  if (field === "price") {
    const price = adPrice(answer);
    if (!Number.isFinite(price) || price <= 0) return "Укажите цену занятия больше нуля.";
  }
  if (field === "cities") {
    const cities = splitAdCities(answer);
    if (!cities.length || cities.length > 100) return "Укажите от 1 до 100 городов через запятую.";
  }
  return "";
}

export function draftFromBrief({ subject, goal, formats, cities, price, details }: AdBrief) {
  const title = `Репетитор — ${subject}`;
  return {
    title: title.length <= 50 ? title : subject,
    text: [
      `Предмет: ${subject}\nДля кого и с какой задачей: ${goal}`,
      `Формат занятий: ${formats}`,
      details,
      "Напишите в чат и расскажите, к чему хотите подготовиться.",
    ]
      .filter(Boolean)
      .join("\n\n"),
    cities: splitAdCities(cities).join(", "),
    price: String(adPrice(price)),
    photos: [],
  };
}
