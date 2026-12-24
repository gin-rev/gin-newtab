// Панель настроек справа.
const panel = $("settings");

const setNote = (note, text, isError = false) => {
  note.textContent = text;
  note.classList.toggle("error", isError);
};
const showNote = (id, text, isError) => setNote($(id), text, isError);

function updatedAt(time) {
  if (!time) return strings.neverUpdated;
  const isToday = startOfDay(time) === startOfDay(Date.now());
  return new Intl.DateTimeFormat(strings.locale, {
    ...timeOptions(), ...(isToday ? {} : { day: "numeric", month: "long" }),
  }).format(time);
}

// Показывает в панели то, что сейчас сохранено. Поля ввода не трогает.
let replacingCalendar = false;
async function renderPanel() {
  const [{ settings, secrets }, weatherCache, calendarCache] = await Promise.all([
    store.load(), browserApi.load("weatherCache"), browserApi.load("calendarCache"),
  ]);
  const { place } = settings.weather;
  const connected = Boolean(secrets.calendarUrl);

  fillControls(settings);
  const isOn = (block) => !settings.hidden.includes(block);
  $("weather-hint").hidden = !isOn("weather") || Boolean(place);
  $("calendar-hint").hidden = !isOn("agenda") || connected;
  $("bookmarks-summary").textContent = isOn("bookmarks") ? "" : strings.off;
  $("clock-summary").textContent = isOn("clock") ? "" : strings.off;

  $("weather-summary").textContent = !isOn("weather") ? strings.off : place ? place.name : strings.cityMissing;
  $("city-current").hidden = !place;
  $("city-name").textContent = place ? placeLabel(place) : "";
  $("city-label").textContent = place ? strings.cityChange : strings.city;

  $("calendar-summary").textContent = !isOn("agenda") ? strings.off : connected ? strings.connected : strings.notConnected;
  $("calendar-connected").hidden = !connected || replacingCalendar;
  $("calendar-form").hidden = connected && !replacingCalendar;
  $("calendar-cancel").hidden = !connected;

  $("weather-updated").textContent = place ? updatedAt(weatherCache?.time) : strings.cityMissing;
  for (const id of ["calendar-updated", "calendar-updated-too"]) {
    $(id).textContent = connected ? updatedAt(calendarCache?.time) : strings.notConnected;
  }
  $("refresh-now").disabled = refreshing || !((place && isOn("weather")) || (connected && isOn("agenda")));
}

// Открытие и закрытие
const LAST_SECTION = "panelSection";

function openPanel() {
  const last = localStorage.getItem(LAST_SECTION);
  const sections = [...panel.querySelectorAll("details")];
  (sections.find((section) => section.id === last) ?? sections[0]).open = true;
  replacingCalendar = false;
  for (const note of panel.querySelectorAll(".note")) setNote(note, "");
  fillControls(view); // сразу, чтобы быстрый клик не попал в незаполненный переключатель
  panel.show();
  $("open-settings").setAttribute("aria-expanded", "true");
  $("close-settings").focus();
  renderPanel();
}

// Панель может закрыть и сам браузер, поэтому всё нужное делаем по событию close,
// а вид страницы и бургера зависит в CSS только от самой панели.
panel.addEventListener("close", () => {
  resetCitySearch();
  $("calendar-url").value = "";
  $("open-settings").setAttribute("aria-expanded", "false");
  $("open-settings").focus();
});

$("open-settings").addEventListener("click", () => (panel.open ? panel.close() : openPanel()));
$("close-settings").addEventListener("click", () => panel.close());
document.addEventListener("keydown", (event) => {
  if (event.key !== "Escape" || event.defaultPrevented || !panel.open) return;
  if (document.querySelector(".folder:popover-open")) return; // сначала закроется папка
  panel.close();
});
for (const section of panel.querySelectorAll("details")) {
  section.addEventListener("toggle", () => {
    if (section.open) localStorage.setItem(LAST_SECTION, section.id);
  });
}
browserApi.onDataChanged(() => {
  if (panel.open) renderPanel();
});

// Простые настройки. data-setting="clock.seconds" связывает поле с настройкой,
// data-block="weather" включает и выключает блок.
const readSetting = (settings, path) => path.split(".").reduce((part, key) => part[key], settings);
function writeSetting(settings, path, value) {
  const keys = path.split(".");
  const last = keys.pop();
  readSetting(settings, keys.join("."))[last] = value;
}

function fillControls(settings) {
  for (const input of panel.querySelectorAll("[data-block]")) input.checked = !settings.hidden.includes(input.dataset.block);
  for (const input of panel.querySelectorAll("[data-setting]")) {
    const value = readSetting(settings, input.dataset.setting);
    if (input.type === "checkbox") input.checked = value;
    else if (input.type === "radio") input.checked = input.value === String(value);
    else input.value = value;
    if (input.type === "range") showSliderValue(input);
  }
  for (const option of $("clock-date").options) {
    if (option.value !== "none") option.textContent = formatDate(new Date(), option.value);
  }
  $("clock-weekday").disabled = settings.clock.date === "none";
}

function showSliderValue(input) {
  input.previousElementSibling.textContent = strings.pixels(input.value);
}

// Значение запоминаем сразу: запись идёт с задержкой, и поле за это время может перерисоваться.
function changeFrom(input) {
  const { block, setting } = input.dataset;
  const { type, checked, value } = input;
  if (setting) {
    return (settings) => {
      const isNumber = typeof readSetting(settings, setting) === "number";
      writeSetting(settings, setting, type === "checkbox" ? checked : isNumber ? Number(value) : value);
    };
  }
  return (settings) => {
    settings.hidden = settings.hidden.filter((name) => name !== block);
    if (!checked) settings.hidden.push(block);
  };
}

async function saveChange(change, section) {
  const note = section.querySelector(".note");
  try {
    await store.update(change);
    setNote(note, "");
  } catch (error) {
    console.warn(error);
    setNote(note, strings.saveFailed, true);
    updateView();
    renderPanel();
  }
}

panel.addEventListener("change", (event) => {
  const input = event.target;
  if (input.dataset.setting || input.dataset.block) saveChange(changeFrom(input), input.closest(".section"));
});
// Пока ползунок двигают, страница меняется сразу, а запись происходит, когда его отпустят.
panel.addEventListener("input", (event) => {
  const input = event.target;
  if (input.type !== "range") return;
  showSliderValue(input);
  const preview = structuredClone(view);
  changeFrom(input)(preview);
  applyView(preview);
});
$("reset-bookmarks").addEventListener("click", (event) => {
  saveChange((settings) => { settings.bookmarks = null; }, event.target.closest(".section"));
});

// Погода: поиск города с подсказками
const cityInput = $("city");
const cityList = $("city-list");
let cityOptions = [];
let activeCity = -1;
let citySearch = 0; // номер последнего поиска: ответы на прошлые не показываем
let cityTimer;

function showCityOptions(places) {
  cityOptions = places;
  cityList.replaceChildren(...places.map((place, i) => {
    const option = el("li", "", placeLabel(place));
    option.id = `city-option-${i}`;
    option.role = "option";
    option.addEventListener("mousedown", (event) => event.preventDefault()); // фокус остаётся в поле
    option.addEventListener("click", () => chooseCity(place));
    return option;
  }));
  cityList.hidden = !places.length;
  cityInput.setAttribute("aria-expanded", String(places.length > 0));
  setActiveCity(-1);
}

function setActiveCity(index) {
  activeCity = index;
  [...cityList.children].forEach((option, i) => option.setAttribute("aria-selected", String(i === index)));
  if (index < 0) cityInput.removeAttribute("aria-activedescendant");
  else cityInput.setAttribute("aria-activedescendant", cityList.children[index].id);
}

function resetCitySearch() {
  clearTimeout(cityTimer);
  citySearch++;
  cityInput.value = "";
  showCityOptions([]);
}

async function searchCity(query) {
  const search = ++citySearch;
  showNote("city-note", strings.citySearching);
  try {
    const places = await findCities(query);
    if (search !== citySearch) return;
    showCityOptions(places);
    showNote("city-note", places.length ? strings.cityFound(places.length) : strings.cityNotFound);
  } catch (error) {
    if (search !== citySearch) return;
    showCityOptions([]);
    showNote("city-note", error.kind === "offline" ? strings.offline : strings.weatherServiceFailed, true);
  }
}

async function saveCity(place, note) {
  resetCitySearch();
  try {
    await store.update((settings) => { settings.weather.place = place; });
    showNote("city-note", note);
  } catch (error) {
    console.warn(error);
    showNote("city-note", strings.saveFailed, true);
  }
  cityInput.focus();
}
const chooseCity = (place) => saveCity(place, strings.citySaved(place.name));

cityInput.addEventListener("input", () => {
  clearTimeout(cityTimer);
  citySearch++;
  showCityOptions([]);
  showNote("city-note", "");
  const query = cityInput.value.trim();
  if (query.length >= 2) cityTimer = setTimeout(searchCity, 300, query);
});
cityInput.addEventListener("keydown", (event) => {
  const count = cityOptions.length;
  if (!count) return;
  if (event.key === "ArrowDown") setActiveCity((activeCity + 1) % count);
  else if (event.key === "ArrowUp") setActiveCity(activeCity <= 0 ? count - 1 : activeCity - 1);
  else if (event.key === "Enter" && activeCity >= 0) chooseCity(cityOptions[activeCity]);
  else if (event.key === "Escape") showCityOptions([]);
  else return;
  event.preventDefault();
});
cityInput.addEventListener("blur", () => showCityOptions([]));
$("remove-city").addEventListener("click", () => saveCity(null, strings.cityRemoved));

// Календарь
$("calendar-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  const url = $("calendar-url").value.trim();
  if (!settingsSchema.isCalendarUrl(url)) return showNote("calendar-note", strings.calendarUrlWrong, true);
  $("calendar-connect").disabled = true;
  showNote("calendar-note", strings.calendarChecking);
  try {
    const events = await fetchCalendar(url);
    const id = await store.setCalendar(url);
    await store.saveCache("calendarCache", id, events);
    $("calendar-url").value = "";
    replacingCalendar = false;
    showNote("calendar-note", "");
    await renderPanel();
    if (panel.open) $("calendar-replace").focus();
  } catch (error) {
    if (!error.kind) console.warn(error);
    showNote("calendar-note", strings.calendarErrors[error.kind] ?? strings.saveFailed, true);
  } finally {
    $("calendar-connect").disabled = false;
  }
});

async function toggleReplacing(replacing) {
  replacingCalendar = replacing;
  $("calendar-url").value = "";
  showNote("calendar-note", "");
  await renderPanel();
  $(replacing ? "calendar-url" : "calendar-replace").focus();
}
$("calendar-replace").addEventListener("click", () => toggleReplacing(true));
$("calendar-cancel").addEventListener("click", () => toggleReplacing(false));
$("calendar-disconnect").addEventListener("click", async () => {
  try {
    await store.setCalendar("");
    showNote("calendar-note", strings.calendarRemoved);
    await renderPanel();
    $("calendar-url").focus();
  } catch (error) {
    console.warn(error);
    showNote("calendar-note", strings.saveFailed, true);
  }
});

// Данные и сервис
let refreshing = false;
$("refresh-now").addEventListener("click", async () => {
  refreshing = true;
  $("refresh-now").disabled = true;
  showNote("refresh-note", strings.refreshing);
  try {
    const { weather, calendar } = await updateWidgets({ force: true });
    const problems = [weather === "failed" && strings.weatherNotUpdated, calendar === "failed" && strings.calendarNotUpdated];
    const text = problems.filter(Boolean).join(" ");
    showNote("refresh-note", text || strings.refreshed, Boolean(text));
  } catch (error) {
    console.warn(error);
    showNote("refresh-note", strings.outdated, true);
  } finally {
    refreshing = false;
    await renderPanel();
    if (panel.open && document.activeElement === document.body) $("refresh-now").focus();
  }
});
$("version").textContent = browserApi.version();
