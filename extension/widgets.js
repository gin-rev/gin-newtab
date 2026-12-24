// Погода и ближайшие события.
const MINUTE = 60_000;
const DAYS_AHEAD = 7;
const MAX_EVENTS = 6;

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text != null) node.textContent = text;
  return node;
}

const lastRun = {};

// Показывает сохранённые данные сразу, а устаревшие обновляет в фоне.
// Пустой id значит, что блок выключен или не настроен: прячем его и ничего не загружаем.
// Возвращает, чем кончилось: off, fresh, updated, failed или stale.
async function refresh({ cacheKey, id, maxAge, fetchData, show, section, problem }) {
  const run = (lastRun[cacheKey] ?? 0) + 1;
  lastRun[cacheKey] = run;
  const isStale = () => lastRun[cacheKey] !== run; // уже начато более новое обновление
  section.hidden = !id;
  if (!id) {
    section.replaceChildren();
    return "off";
  }

  const cached = await browserApi.load(cacheKey);
  if (isStale()) return "stale";
  const usable = cached?.id === id ? cached : null;
  if (usable) show(usable.data);
  if (usable && Date.now() - usable.time < maxAge) return "fresh";
  try {
    const data = await fetchData();
    const saved = await store.saveCache(cacheKey, id, data);
    if (!saved || isStale()) return "stale";
    show(data);
    return "updated";
  } catch (error) {
    if (isStale()) return "stale";
    console.warn(problem, error);
    if (!usable) section.replaceChildren(el("p", "problem", problem));
    else section.append(el("p", "problem", strings.outdated));
    return "failed";
  }
}

// kind объясняет причину сбоя: offline, denied, server, notCalendar.
const failure = (kind, message = kind) => Object.assign(new Error(message), { kind });

async function request(url, options) {
  const response = await fetch(url, options).catch(() => { throw failure("offline"); });
  if (!response.ok) throw failure(response.status < 500 ? "denied" : "server", `HTTP ${response.status}`);
  return response;
}

const getJson = async (url) => (await request(url)).json();

// Погода: open-meteo.com, ключ не нужен
function weatherText(code) {
  if (code === 0) return strings.sky.clear;
  if (code <= 2) return strings.sky.partlyCloudy;
  if (code === 3) return strings.sky.overcast;
  if (code <= 48) return strings.sky.fog;
  if (code <= 57) return strings.sky.drizzle;
  if (code <= 67) return strings.sky.rain;
  if (code <= 77) return strings.sky.snow;
  if (code <= 82) return strings.sky.showers;
  if (code <= 86) return strings.sky.snowShowers;
  return strings.sky.thunderstorm;
}

const degrees = (value) => {
  const rounded = Math.round(value) || 0;
  return `${rounded > 0 ? "+" : rounded < 0 ? "−" : ""}${Math.abs(rounded)}°`;
};

async function findCities(name) {
  const url = new URL("https://geocoding-api.open-meteo.com/v1/search");
  url.search = new URLSearchParams({ name, count: "5", language: strings.locale });
  return ((await getJson(url)).results ?? []).map((place) => ({
    name: place.name,
    region: place.admin1 ?? "",
    country: place.country ?? "",
    latitude: place.latitude,
    longitude: place.longitude,
  }));
}

// «Париж, Иль-де-Франс, Франция», без пустых и повторов
const placeLabel = ({ name, region, country }) => [...new Set([name, region, country])].filter(Boolean).join(", ");

function fetchWeather(place) {
  const url = new URL("https://api.open-meteo.com/v1/forecast");
  url.search = new URLSearchParams({
    latitude: place.latitude,
    longitude: place.longitude,
    current: "temperature_2m,weather_code",
    daily: "weather_code,temperature_2m_max,temperature_2m_min",
    timezone: "auto",
    forecast_days: "4",
  });
  return getJson(url);
}

function showWeather(place, { current, daily }) {
  const now = el("p", "now");
  now.append(el("strong", "", degrees(current.temperature_2m)), el("span", "", weatherText(current.weather_code)));
  const forecast = el("div", "forecast");
  const weekday = new Intl.DateTimeFormat(strings.locale, { weekday: "short", timeZone: "UTC" });
  daily.time.forEach((day, i) => {
    forecast.append(
      el("span", "", i === 0 ? strings.today : weekday.format(new Date(day))),
      el("span", "", weatherText(daily.weather_code[i])),
      el("span", "", `${degrees(daily.temperature_2m_min[i])} … ${degrees(daily.temperature_2m_max[i])}`),
    );
  });
  $("weather").replaceChildren(el("h2", "", place.name), now, forecast);
}

// Календарь
function startOfDay(time, shift = 0) {
  const date = new Date(time);
  return new Date(date.getFullYear(), date.getMonth(), date.getDate() + shift).getTime();
}

async function fetchCalendar(url) {
  const text = await (await request(url, { credentials: "omit" })).text();
  if (!text.includes("BEGIN:VCALENDAR")) throw failure("notCalendar");
  const today = startOfDay(Date.now());
  return calendarParser.parse(text, today, startOfDay(today, DAYS_AHEAD));
}

function showAgenda(events) {
  const now = Date.now();
  const today = startOfDay(now);
  const upcoming = events.filter((e) => e.end > now || e.start >= now).slice(0, MAX_EVENTS);
  if (!upcoming.length) {
    $("agenda").replaceChildren(el("h2", "", strings.calendar), el("p", "", strings.noEvents));
    return;
  }
  const dayName = new Intl.DateTimeFormat(strings.locale, { weekday: "long", day: "numeric", month: "long" });
  const clock = new Intl.DateTimeFormat(strings.locale, timeOptions());
  $("agenda").dataset.hours = view.clock.hours;
  const groups = Map.groupBy(upcoming, (e) => Math.max(startOfDay(e.start), today));
  $("agenda").replaceChildren(...[...groups].flatMap(([day, items]) => {
    const name = day === today ? strings.today : day === startOfDay(today, 1) ? strings.tomorrow : dayName.format(day);
    const list = el("ul");
    for (const event of items) {
      const row = el("li", event.start <= now && !event.allDay ? "current" : "");
      const startsHere = event.start >= day;
      const when = event.allDay ? strings.allDay
        : startsHere ? `${clock.format(event.start)}–${clock.format(event.end)}` : strings.until(clock.format(event.end));
      const title = el(event.link ? "a" : "span", "", event.title || strings.untitled);
      if (event.link) title.href = event.link;
      title.title = event.title;
      row.append(el("span", "when", when), title);
      list.append(row);
    }
    return [el("h2", "", name), list];
  }));
}

// force: загрузить заново, даже если сохранённые данные свежие.
async function updateWidgets({ force = false } = {}) {
  const { settings, secrets } = await store.load();
  const { place } = settings.weather;
  const isOn = (block) => !settings.hidden.includes(block);
  const [weather, calendar] = await Promise.all([
    refresh({
      cacheKey: "weatherCache",
      id: isOn("weather") ? settingsSchema.placeId(place) : "",
      maxAge: force ? 0 : 20 * MINUTE,
      fetchData: () => fetchWeather(place),
      show: (data) => showWeather(place, data),
      section: $("weather"),
      problem: strings.weatherFailed,
    }),
    refresh({
      cacheKey: "calendarCache",
      id: isOn("agenda") ? secrets.calendarId : "",
      maxAge: force ? 0 : 10 * MINUTE,
      fetchData: () => fetchCalendar(secrets.calendarUrl),
      show: showAgenda,
      section: $("agenda"),
      problem: strings.calendarFailed,
    }),
  ]);
  return { weather, calendar };
}

// Настройки изменились в этой или в другой вкладке. Несколько записей подряд обновляют страницу один раз.
let changeTimer;
browserApi.onDataChanged((keys) => {
  if (!keys.includes("settings") && !keys.includes("secrets")) return;
  clearTimeout(changeTimer);
  changeTimer = setTimeout(updateWidgets, 50);
});

updateWidgets();
setInterval(updateWidgets, 5 * MINUTE);
