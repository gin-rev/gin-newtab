// Запуск: node --test
const test = require("node:test");
const assert = require("node:assert");
const { settingsSchema: schema, createSettingsStore } = require("../extension/settings.js");

const DEFAULTS = schema.normalize(undefined);
const BERLIN = { name: "Берлин", region: "", country: "Германия", latitude: 52.52, longitude: 13.41 };
const PARIS = { name: "Париж", region: "Иль-де-Франс", country: "Франция", latitude: 48.85, longitude: 2.35 };
const URL_A = "https://calendar.google.com/calendar/ical/a/private-1/basic.ics";
const URL_B = "https://calendar.google.com/calendar/ical/b/private-2/basic.ics";

// Хранилище в памяти. failOn обрывает запись указанного ключа.
function setup(initial = {}) {
  const data = structuredClone(initial);
  const control = { failOn: null };
  const pause = () => new Promise((resolve) => setImmediate(resolve));
  const api = {
    async load(key) { await pause(); return structuredClone(data[key]); },
    async save(key, value) {
      await pause();
      if (control.failOn === key) throw new Error("запись не удалась");
      data[key] = structuredClone(value);
    },
    async remove(key) { await pause(); delete data[key]; },
  };
  let queue = Promise.resolve();
  const lock = (action) => {
    const result = queue.then(action);
    queue = result.catch(() => {});
    return result;
  };
  return { data, control, store: createSettingsStore(api, lock), secondTab: createSettingsStore(api, lock) };
}

test("пустые и испорченные настройки дают стандартные", () => {
  for (const value of [undefined, null, 5, "x", [], {}, { layout: 1, hidden: "x", clock: null, weather: [], look: "x" }]) {
    assert.deepEqual(schema.normalize(value), DEFAULTS);
  }
  assert.deepEqual(DEFAULTS.layout.center.blocks, ["clock", "weather", "agenda"]);
});
test("плохие значения заменяются, хорошие и порядок остаются", () => {
  const result = schema.normalize({
    clock: { seconds: false, hours: 13, date: "iso" },
    look: { accent: "red", background: "#FFFFFF", extra: 1 },
    hidden: ["agenda", "nope", "agenda"],
  });
  assert.deepEqual(result.clock, { seconds: false, hours: 24, date: "iso", weekday: false });
  assert.equal(result.look.accent, "#c9a820");
  assert.equal(result.look.background, "#ffffff");
  assert.equal("extra" in result.look, false);
  assert.deepEqual(result.hidden, ["agenda"]);
});
test("кнопки закладок: числа держатся в пределах, старый мелкий размер не переносится", () => {
  const bookmarks = (value) => schema.normalize({ bookmarks: value, look: { bookmarkSize: "s" } });
  assert.deepEqual(bookmarks(undefined).bookmarks, { size: "m", width: 160, gap: 10 });
  assert.deepEqual(bookmarks({ size: "xl", width: 9999, gap: -5 }).bookmarks, { size: "xl", width: 320, gap: 2 });
  assert.deepEqual(bookmarks({ size: "огромный", width: "200", gap: NaN }).bookmarks, { size: "m", width: 160, gap: 10 });
  assert.equal("bookmarkSize" in bookmarks(undefined).look, false);
});
test("раскладка: повторы и чужие блоки убираются, пропавшие возвращаются", () => {
  const { layout } = schema.normalize({ layout: {
    top: { align: "left", blocks: ["weather", "weather", "nope"] },
    bottom: { blocks: ["weather", "clock"] },
  } });
  assert.deepEqual(layout.top, { align: "left", blocks: ["bookmarks", "weather"] });
  assert.deepEqual(layout.center.blocks, ["agenda"]);
  assert.deepEqual(layout.bottom.blocks, ["clock"]);
});
test("город с неверными координатами отбрасывается", () => {
  const place = (value) => schema.normalize({ weather: { place: value } }).weather.place;
  assert.deepEqual(place(BERLIN), BERLIN);
  assert.equal(place({ ...BERLIN, latitude: 91 }), null);
  assert.equal(place({ ...BERLIN, longitude: "13" }), null);
  assert.equal(place({ ...BERLIN, name: " " }), null);
  assert.equal(place({ ...BERLIN, region: undefined }).region, ""); // так сохраняла версия 0.3
});
test("адрес календаря", () => {
  assert.equal(schema.isCalendarUrl(URL_A), true);
  for (const bad of ["", null, "текст", "http://calendar.google.com/a.ics", "https://calendar.google.com.evil.com/a.ics", "https://calendar.google.com/a"]) {
    assert.equal(schema.isCalendarUrl(bad), false);
  }
});
test("перенос с 0.2: город и календарь на месте, адреса нет ни в настройках, ни в кеше", async () => {
  const { data, store } = setup({
    settings: { place: BERLIN, calendarUrl: URL_A },
    weatherCache: { id: "52.52,13.41", time: 1, data: {} },
    calendarCache: { id: URL_A, time: 1, data: [] },
  });
  const first = await store.load();
  assert.deepEqual(first.settings.weather.place, BERLIN);
  assert.equal(first.secrets.calendarUrl, URL_A);
  assert.ok(first.secrets.calendarId);
  assert.equal(data.settings.version, 1);
  assert.equal(JSON.stringify(data.settings).includes("private-1"), false);
  assert.equal(data.calendarCache, undefined);
  assert.equal(data.weatherCache.id, schema.placeId(BERLIN)); // прогноз остаётся годным
  assert.deepEqual(await store.load(), first);
});
test("прерванный перенос продолжается при следующем запуске", async () => {
  const { control, store } = setup({ settings: { place: BERLIN, calendarUrl: URL_A } });
  control.failOn = "settings";
  await assert.rejects(store.load());
  control.failOn = null;
  const { settings, secrets } = await store.load();
  assert.deepEqual(settings.weather.place, BERLIN);
  assert.equal(secrets.calendarUrl, URL_A);
});
test("перенос пустых старых настроек", async () => {
  const { store } = setup({ settings: { place: null, calendarUrl: "" } });
  assert.deepEqual(await store.load(), { settings: DEFAULTS, secrets: { calendarUrl: "", calendarId: "" } });
});
test("две вкладки меняют разное одновременно, ничего не теряется", async () => {
  const { store, secondTab } = setup();
  await Promise.all([
    store.update((s) => { s.clock.seconds = false; }),
    secondTab.update((s) => { s.look.grid = false; }),
  ]);
  const { settings } = await store.load();
  assert.equal(settings.clock.seconds, false);
  assert.equal(settings.look.grid, false);
});
test("опоздавшая погода не сохраняется", async () => {
  const { data, store } = setup();
  await store.update((s) => { s.weather.place = BERLIN; });
  assert.equal(await store.saveCache("weatherCache", schema.placeId(BERLIN), "берлин"), true);
  await store.update((s) => { s.weather.place = PARIS; });
  assert.equal(data.weatherCache, undefined);
  assert.equal(await store.saveCache("weatherCache", schema.placeId(BERLIN), "берлин"), false);
  assert.equal(data.weatherCache, undefined);
});
test("отключённый календарь не возвращается в кеш", async () => {
  const { data, store } = setup();
  const calendarId = await store.setCalendar(URL_A);
  assert.equal((await store.load()).secrets.calendarId, calendarId);
  await store.saveCache("calendarCache", calendarId, []);
  assert.equal(JSON.stringify(data.calendarCache).includes("private"), false);
  await store.setCalendar(URL_A); // тот же адрес: кеш остаётся
  assert.ok(data.calendarCache);
  await store.setCalendar("");
  assert.equal(data.calendarCache, undefined);
  assert.equal(await store.saveCache("calendarCache", calendarId, []), false);
  await store.setCalendar(URL_B);
  assert.notEqual((await store.load()).secrets.calendarId, calendarId);
});
