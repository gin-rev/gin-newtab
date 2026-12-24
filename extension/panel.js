// Панель настроек справа.
const panel = $("settings");

const showNote = (id, text, isError = false) => {
  $(id).textContent = text;
  $(id).classList.toggle("error", isError);
};

function updatedAt(time) {
  if (!time) return strings.neverUpdated;
  const isToday = startOfDay(time) === startOfDay(Date.now());
  return new Intl.DateTimeFormat(strings.locale, {
    hour: "2-digit", minute: "2-digit", ...(isToday ? {} : { day: "numeric", month: "long" }),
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

  $("weather-summary").textContent = place ? place.name : strings.cityMissing;
  $("city-current").hidden = !place;
  $("city-name").textContent = place ? placeLabel(place) : "";
  $("city-label").textContent = place ? strings.cityChange : strings.city;

  $("calendar-summary").textContent = connected ? strings.connected : strings.notConnected;
  $("calendar-connected").hidden = !connected || replacingCalendar;
  $("calendar-form").hidden = connected && !replacingCalendar;
  $("calendar-cancel").hidden = !connected;

  $("weather-updated").textContent = place ? updatedAt(weatherCache?.time) : strings.cityMissing;
  for (const id of ["calendar-updated", "calendar-updated-too"]) {
    $(id).textContent = connected ? updatedAt(calendarCache?.time) : strings.notConnected;
  }
  $("refresh-now").disabled = refreshing || (!place && !connected);
}

// Открытие и закрытие
const LAST_SECTION = "panelSection";

function openPanel() {
  const last = localStorage.getItem(LAST_SECTION);
  const sections = [...panel.querySelectorAll("details")];
  (sections.find((section) => section.id === last) ?? sections[0]).open = true;
  replacingCalendar = false;
  for (const id of ["city-note", "calendar-note", "refresh-note"]) showNote(id, "");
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
