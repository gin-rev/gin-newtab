// Всё общение с Chrome собрано здесь. Если страницу открыть как обычный файл,
// API расширений нет, и вместо закладок показываются демо-данные.
const inExtension = Boolean(globalThis.chrome?.bookmarks);

const demoBar = [
  { title: "Почта", url: "https://mail.google.com/" },
  { title: "Календарь", url: "https://calendar.google.com/" },
  { title: "Закладка с очень длинным названием, которое не помещается", url: "https://example.com/" },
  { title: "Расширения", url: "chrome://extensions/" },
  { title: "Проекты", children: [
    { title: "GitHub", url: "https://github.com/" },
    { title: "Вложенная папка", children: [{ title: "Пример", url: "https://example.org/" }] },
    { title: "Пустая папка", children: [] },
  ] },
];

const demoListeners = [];

const browserApi = {
  async bookmarksBar() {
    if (!inExtension) return demoBar;
    const [root] = await chrome.bookmarks.getTree();
    // Панелей может быть две: в аккаунте и локальная. id ненадёжен, смотрим на folderType.
    return root.children
      .filter((node) => node.folderType === "bookmarks-bar")
      .flatMap((node) => node.children ?? []);
  },
  onBookmarksChanged(callback) {
    if (!inExtension) return;
    for (const name of ["onCreated", "onRemoved", "onChanged", "onMoved", "onChildrenReordered"]) {
      chrome.bookmarks[name].addListener(callback);
    }
  },
  faviconUrl(pageUrl) {
    if (!inExtension) return null;
    const url = new URL(chrome.runtime.getURL("/_favicon/"));
    url.searchParams.set("pageUrl", pageUrl);
    url.searchParams.set("size", "64");
    return url.href;
  },
  version: () => (inExtension ? chrome.runtime.getManifest().version : strings.demo),
  // Обычная ссылка не может открыть chrome:// и file://, а расширение может.
  open(url, newTab) {
    if (!inExtension) return console.log("Открыть:", url);
    return newTab ? chrome.tabs.create({ url, active: false }) : chrome.tabs.update({ url });
  },
  async load(key) {
    if (inExtension) return (await chrome.storage.local.get(key))[key];
    return JSON.parse(localStorage.getItem(key) ?? "null") ?? undefined;
  },
  async save(key, value) {
    if (inExtension) return chrome.storage.local.set({ [key]: value });
    localStorage.setItem(key, JSON.stringify(value));
    for (const callback of demoListeners) callback([key]);
  },
  async remove(key) {
    if (inExtension) return chrome.storage.local.remove(key);
    localStorage.removeItem(key);
    for (const callback of demoListeners) callback([key]);
  },
  // Срабатывает на изменения из этой и из других вкладок. callback получает список ключей.
  onDataChanged(callback) {
    if (inExtension) {
      chrome.storage.local.onChanged.addListener((changes) => callback(Object.keys(changes)));
      return;
    }
    demoListeners.push(callback);
    addEventListener("storage", (event) => event.key && callback([event.key]));
  },
  // Пока одна вкладка меняет данные, остальные ждут.
  lock: (action) => navigator.locks.request("gin-newtab-data", action),
};
