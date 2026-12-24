// Настройки: какими они бывают, как проверяются и как хранятся. Со страницей этот файл не связан.
const settingsSchema = (() => {
  const VERSION = 1;
  const BLOCKS = ["bookmarks", "clock", "weather", "agenda"];
  const DEFAULTS = {
    version: VERSION,
    layout: {
      top: { align: "center", blocks: ["bookmarks"] },
      center: { align: "center", blocks: ["clock", "weather", "agenda"] },
      bottom: { align: "center", blocks: [] },
    },
    hidden: [],
    clock: { seconds: true, hours: 24, date: "slash", weekday: false },
    bookmarks: { size: "m", width: 160, gap: 10 },
    weather: { place: null },
    look: {
      theme: "gold", accent: "#c9a820", background: "#202020",
      grid: true, font: "roboto-mono", clockSize: "m",
    },
  };
  const OPTIONS = {
    align: ["left", "center", "right"],
    hours: [24, 12],
    date: ["slash", "dot", "long", "iso", "none"],
    theme: ["gold", "graphite", "terminal", "light", "custom"],
    font: ["roboto-mono", "system-mono", "system-sans"],
    size: ["s", "m", "l"],
    bookmarkSize: ["s", "m", "l", "xl"],
  };
  const LIMITS = { width: [100, 320], gap: [2, 30] };

  const isObject = (value) => typeof value === "object" && value !== null && !Array.isArray(value);
  const object = (value) => (isObject(value) ? value : {});
  const list = (value) => (Array.isArray(value) ? value : []);
  const oneOf = (options, value, fallback) => (options.includes(value) ? value : fallback);
  const flag = (value, fallback) => (typeof value === "boolean" ? value : fallback);
  const within = ([min, max], value, fallback) =>
    (Number.isFinite(value) ? Math.min(max, Math.max(min, Math.round(value))) : fallback);
  const color = (value, fallback) =>
    (typeof value === "string" && /^#[0-9a-f]{6}$/i.test(value) ? value.toLowerCase() : fallback);

  function normalizePlace(value) {
    const { name, region, country, latitude, longitude } = object(value);
    const text = (part) => (typeof part === "string" ? part : "");
    if (typeof name !== "string" || !name.trim()) return null;
    if (!Number.isFinite(latitude) || Math.abs(latitude) > 90) return null;
    if (!Number.isFinite(longitude) || Math.abs(longitude) > 180) return null;
    return { name, region: text(region), country: text(country), latitude, longitude };
  }

  function normalizeLayout(value) {
    const layout = {};
    const seen = new Set();
    for (const zone of Object.keys(DEFAULTS.layout)) {
      const source = object(object(value)[zone]);
      const blocks = list(source.blocks).filter((block) => {
        if (!BLOCKS.includes(block) || seen.has(block)) return false;
        return seen.add(block);
      });
      layout[zone] = { align: oneOf(OPTIONS.align, source.align, DEFAULTS.layout[zone].align), blocks };
    }
    // Пропавшие блоки возвращаем на стандартное место.
    for (const [zone, { blocks }] of Object.entries(DEFAULTS.layout)) {
      blocks.forEach((block, index) => {
        if (!seen.has(block)) layout[zone].blocks.splice(index, 0, block);
      });
    }
    return layout;
  }

  // Из чего угодно делает правильные настройки: плохие значения заменяет, лишние отбрасывает.
  function normalize(value) {
    const source = object(value);
    const clock = object(source.clock);
    const bookmarks = object(source.bookmarks);
    const look = object(source.look);
    return {
      version: VERSION,
      layout: normalizeLayout(source.layout),
      hidden: BLOCKS.filter((block) => list(source.hidden).includes(block)),
      clock: {
        seconds: flag(clock.seconds, DEFAULTS.clock.seconds),
        hours: oneOf(OPTIONS.hours, clock.hours, DEFAULTS.clock.hours),
        date: oneOf(OPTIONS.date, clock.date, DEFAULTS.clock.date),
        weekday: flag(clock.weekday, DEFAULTS.clock.weekday),
      },
      bookmarks: {
        size: oneOf(OPTIONS.bookmarkSize, bookmarks.size, DEFAULTS.bookmarks.size),
        width: within(LIMITS.width, bookmarks.width, DEFAULTS.bookmarks.width),
        gap: within(LIMITS.gap, bookmarks.gap, DEFAULTS.bookmarks.gap),
      },
      weather: { place: normalizePlace(object(source.weather).place) },
      look: {
        theme: oneOf(OPTIONS.theme, look.theme, DEFAULTS.look.theme),
        accent: color(look.accent, DEFAULTS.look.accent),
        background: color(look.background, DEFAULTS.look.background),
        grid: flag(look.grid, DEFAULTS.look.grid),
        font: oneOf(OPTIONS.font, look.font, DEFAULTS.look.font),
        clockSize: oneOf(OPTIONS.size, look.clockSize, DEFAULTS.look.clockSize),
      },
    };
  }

  function isCalendarUrl(text) {
    if (typeof text !== "string" || !URL.canParse(text)) return false;
    const url = new URL(text);
    return url.origin === "https://calendar.google.com" && url.pathname.endsWith(".ics");
  }

  function normalizeSecrets(value) {
    const { calendarUrl, calendarId } = object(value);
    if (!isCalendarUrl(calendarUrl) || typeof calendarId !== "string" || !calendarId) {
      return { calendarUrl: "", calendarId: "" };
    }
    return { calendarUrl, calendarId };
  }

  // До версии 0.3 настройки были такими: { place, calendarUrl }.
  const isLegacy = (value) => isObject(value) && !("version" in value) && ("place" in value || "calendarUrl" in value);

  const placeId = (place) => (place ? `${place.latitude},${place.longitude}` : "");

  return { normalize, normalizeSecrets, isCalendarUrl, isLegacy, placeId };
})();

// api: load, save, remove. lock не даёт двум вкладкам менять данные одновременно.
function createSettingsStore(api, lock) {
  const schema = settingsSchema;
  const newSecrets = (calendarUrl) =>
    schema.normalizeSecrets({ calendarUrl, calendarId: crypto.randomUUID() });

  async function read() {
    const raw = await api.load("settings");
    if (!schema.isLegacy(raw)) {
      return { settings: schema.normalize(raw), secrets: schema.normalizeSecrets(await api.load("secrets")) };
    }
    // Старые настройки перезаписываем последними: если перенос прервётся, он начнётся заново.
    const settings = schema.normalize({ weather: { place: raw.place } });
    const secrets = newSecrets(raw.calendarUrl);
    await api.save("secrets", secrets);
    await api.remove("calendarCache"); // в старом кеше записан адрес календаря
    await api.save("settings", settings);
    return { settings, secrets };
  }

  return {
    load: () => lock(read),

    // change получает свежую копию настроек и меняет в ней только своё.
    update: (change) => lock(async () => {
      const { settings } = await read();
      const oldPlace = schema.placeId(settings.weather.place);
      change(settings);
      const next = schema.normalize(settings);
      await api.save("settings", next);
      if (schema.placeId(next.weather.place) !== oldPlace) await api.remove("weatherCache");
      return next;
    }),

    // Возвращает calendarId, к которому привязывается кеш событий.
    setCalendar: (calendarUrl) => lock(async () => {
      const { secrets } = await read();
      if (calendarUrl === secrets.calendarUrl) return secrets.calendarId;
      const next = newSecrets(calendarUrl);
      await api.save("secrets", next);
      await api.remove("calendarCache");
      return next.calendarId;
    }),

    // Ответ сети мог опоздать. Если город или календарь уже другие, не сохраняем и возвращаем false.
    saveCache: (key, id, data) => lock(async () => {
      const { settings, secrets } = await read();
      const current = key === "weatherCache" ? schema.placeId(settings.weather.place) : secrets.calendarId;
      if (id !== current) return false;
      await api.save(key, { id, time: Date.now(), data });
      return true;
    }),
  };
}

if (typeof module !== "undefined") module.exports = { settingsSchema, createSettingsStore };
