const $ = (id) => document.getElementById(id);

// Шрифт подключаем отсюда, чтобы без интернета страница открывалась сразу, с запасным шрифтом.
document.head.append(Object.assign(document.createElement("link"), {
  rel: "stylesheet",
  href: "https://fonts.googleapis.com/css2?family=Roboto+Mono&display=swap",
}));

// Настройки вида. Хранилище отвечает с задержкой, поэтому их копия лежит в localStorage:
// страница сразу открывается такой, какой была.
const store = createSettingsStore(browserApi, browserApi.lock);
const VIEW_COPY = "viewCopy";
let view = settingsSchema.normalize(readViewCopy());

function readViewCopy() {
  try {
    return JSON.parse(localStorage.getItem(VIEW_COPY));
  } catch {
    return null;
  }
}

function applyView(settings) {
  view = settings;
  for (const block of ["bookmarks", "clock"]) $(`${block}-block`).hidden = view.hidden.includes(block);
  const { size, width, gap } = view.bookmarks;
  $("bookmarks").dataset.size = size;
  $("bookmarks").style.setProperty("--tile-width", `${width}px`);
  $("bookmarks").style.setProperty("--tile-gap", `${gap}px`);
  drawClock();
}

async function updateView() {
  const { settings } = await store.load();
  applyView(settings);
  const { hidden, clock, bookmarks } = settings;
  localStorage.setItem(VIEW_COPY, JSON.stringify({ hidden, clock, bookmarks }));
}

// Часы
const two = (number) => String(number).padStart(2, "0");

function formatDate(date, format) {
  const [day, month, year] = [two(date.getDate()), two(date.getMonth() + 1), date.getFullYear()];
  if (format === "dot") return `${day}.${month}.${year}`;
  if (format === "iso") return `${year}-${month}-${day}`;
  if (format === "long") {
    return `${new Intl.DateTimeFormat(strings.locale, { day: "numeric", month: "long" }).format(date)} ${year}`;
  }
  return `${day}/${month}/${year}`;
}

// Часы и минуты для событий и подписей, в выбранном формате
const timeOptions = () => (view.clock.hours === 12
  ? { hour: "numeric", minute: "2-digit", hourCycle: "h12" }
  : { hour: "2-digit", minute: "2-digit", hourCycle: "h23" });

function drawClock() {
  const now = new Date();
  const { hours, seconds, date, weekday } = view.clock;
  const hour = hours === 12 ? String(now.getHours() % 12 || 12) : two(now.getHours());
  $("time").textContent = [hour, two(now.getMinutes()), ...(seconds ? [two(now.getSeconds())] : [])].join(":");
  $("day-half").textContent = hours === 12 ? (now.getHours() < 12 ? "AM" : "PM") : "";
  $("date").hidden = date === "none";
  const dayName = weekday ? `${new Intl.DateTimeFormat(strings.locale, { weekday: "long" }).format(now)}, ` : "";
  $("date").textContent = dayName + formatDate(now, date);
}

function tick() {
  drawClock();
  setTimeout(tick, 1000 - (Date.now() % 1000));
}

// Закладки
function folderIcon() {
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("aria-hidden", "true");
  const path = document.createElementNS("http://www.w3.org/2000/svg", "path");
  path.setAttribute("d", "M3 6a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z");
  svg.append(path);
  return svg;
}

function fill(element, icon, title) {
  const label = document.createElement("span");
  label.textContent = title;
  element.className = "item";
  element.title = title;
  if (icon) element.append(icon);
  element.append(label);
  return element;
}

function linkItem(node) {
  const link = document.createElement("a");
  link.href = node.url;
  if (!/^https?:/.test(node.url)) {
    const open = (event) => {
      if (event.button > 1) return;
      event.preventDefault();
      browserApi.open(node.url, event.ctrlKey || event.button === 1);
    };
    link.addEventListener("click", open);
    link.addEventListener("auxclick", open);
  }
  const src = browserApi.faviconUrl(node.url);
  const icon = src && Object.assign(document.createElement("img"), { src, alt: "" });
  return fill(link, icon, node.title || node.url);
}

function folderContents(node) {
  if (!node.children.length) {
    return [Object.assign(document.createElement("p"), { className: "empty", textContent: strings.folderEmpty })];
  }
  return node.children.filter(isSupported).map((child) => {
    if (!child.children) return linkItem(child);
    const details = document.createElement("details");
    const body = document.createElement("div");
    body.append(...folderContents(child));
    details.append(fill(document.createElement("summary"), folderIcon(), child.title), body);
    return details;
  });
}

function folderItem(node) {
  const button = fill(document.createElement("button"), folderIcon(), node.title);
  const panel = document.createElement("div");
  panel.className = "folder";
  panel.popover = "auto";
  panel.append(...folderContents(node));
  button.type = "button";
  button.popoverTargetElement = panel;
  button.setAttribute("aria-expanded", "false");
  panel.addEventListener("toggle", (event) => {
    const open = event.newState === "open";
    button.setAttribute("aria-expanded", String(open));
    if (!open) return;
    const anchor = button.getBoundingClientRect();
    const below = innerHeight - anchor.bottom - 16;
    const above = anchor.top - 16;
    const up = below < 240 && above > below;
    panel.style.maxHeight = `${Math.min(up ? above : below, innerHeight * 0.6)}px`;
    panel.style.left = `${Math.max(8, Math.min(anchor.left, innerWidth - panel.offsetWidth - 8))}px`;
    panel.style.top = up ? "auto" : `${anchor.bottom + 4}px`;
    panel.style.bottom = up ? `${innerHeight - anchor.top + 4}px` : "auto";
  });
  return [button, panel];
}

// Закладки-скрипты (javascript:) Chrome не даёт запускать со страницы расширения.
const isSupported = (node) => node.children || !node.url.startsWith("javascript:");

async function showBookmarks() {
  const message = $("message");
  try {
    const nodes = (await browserApi.bookmarksBar()).filter(isSupported);
    $("bookmarks").replaceChildren(
      ...nodes.flatMap((node) => (node.children ? folderItem(node) : [linkItem(node)])),
    );
    message.hidden = nodes.length > 0;
    message.textContent = strings.bookmarksEmpty;
  } catch (error) {
    console.error(error);
    message.hidden = false;
    message.textContent = strings.bookmarksFailed(error.message);
  }
}

let refreshTimer;
browserApi.onBookmarksChanged(() => {
  clearTimeout(refreshTimer);
  refreshTimer = setTimeout(showBookmarks, 200);
});

browserApi.onDataChanged((keys) => {
  if (keys.includes("settings")) updateView();
});

applyView(view);
tick();
showBookmarks();
updateView();
