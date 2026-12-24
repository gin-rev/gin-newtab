// Все тексты интерфейса. Имя и описание расширения лежат в manifest.json.
const strings = {
  locale: "ru",

  pageTitle: "Новая вкладка",
  bookmarksBar: "Панель закладок",
  bookmarksEmpty: "На панели закладок пока ничего нет.",
  bookmarksFailed: (reason) => `Не удалось загрузить закладки: ${reason}`,
  folderEmpty: "Папка пуста",

  weather: "Погода",
  weatherFailed: "Не удалось загрузить погоду.",
  sky: {
    clear: "ясно",
    partlyCloudy: "малооблачно",
    overcast: "пасмурно",
    fog: "туман",
    drizzle: "морось",
    rain: "дождь",
    snow: "снег",
    showers: "ливень",
    snowShowers: "снегопад",
    thunderstorm: "гроза",
  },

  agenda: "Ближайшие события",
  calendar: "календарь",
  calendarFailed: "Не удалось загрузить календарь. Проверьте адрес в настройках.",
  noEvents: "На ближайшую неделю событий нет.",
  untitled: "Без названия",
  today: "сегодня",
  tomorrow: "завтра",
  allDay: "весь день",
  until: (time) => `до ${time}`,
  outdated: "Обновить не удалось, данные могли устареть.",

  settings: "Настройки",
  city: "Город для погоды",
  cityPlaceholder: "Название города",
  cityNotFound: "Такой город не нашёлся. Попробуйте другое написание.",
  calendarUrl: "Закрытый адрес календаря в формате iCal",
  calendarHelp: "Google Календарь на компьютере: Настройки, затем ваш календарь слева, раздел «Интеграция календаря». Адрес даёт доступ к календарю: не показывайте его никому. Он хранится только в этом браузере.",
  calendarUrlWrong: "Нужен адрес, который начинается с https://calendar.google.com и заканчивается на .ics",
  saveFailed: "Не удалось сохранить. Проверьте интернет и попробуйте ещё раз.",
  cancel: "Отмена",
  save: "Сохранить",
};

// Разметка: data-text="ключ" задаёт текст, data-label, data-title и data-placeholder задают атрибуты.
for (const [name, apply] of Object.entries({
  text: (node, value) => { node.textContent = value; },
  label: (node, value) => node.setAttribute("aria-label", value),
  title: (node, value) => { node.title = value; },
  placeholder: (node, value) => { node.placeholder = value; },
})) {
  for (const node of document.querySelectorAll(`[data-${name}]`)) apply(node, strings[node.dataset[name]]);
}
