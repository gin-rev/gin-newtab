// Разбор календаря iCal (.ics) в список ближайших событий.
// Местное время события храним как «настенное»: миллисекунды так, будто это UTC.
// В настоящий момент времени оно переводится в самом конце, с учётом часового пояса.
const calendarParser = (() => {
  const DAY = 86_400_000;
  const WEEKDAYS = ["SU", "MO", "TU", "WE", "TH", "FR", "SA"];
  const formats = new Map();

  function zoneFormat(zone) {
    if (!formats.has(zone)) {
      const options = { hourCycle: "h23", year: "numeric", month: "numeric", day: "numeric", hour: "numeric", minute: "numeric", second: "numeric" };
      let format;
      try {
        format = new Intl.DateTimeFormat("en-US", { ...options, timeZone: zone });
      } catch {
        format = new Intl.DateTimeFormat("en-US", options); // неизвестный пояс: берём местный
      }
      formats.set(zone, format);
    }
    return formats.get(zone);
  }

  function toWall(instant, zone) {
    const p = Object.fromEntries(zoneFormat(zone).formatToParts(instant).map((x) => [x.type, Number(x.value)]));
    return Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second);
  }

  function toInstant(wall, zone) {
    if (zone === "UTC") return wall;
    const first = wall - (toWall(wall, zone) - wall);
    return wall - (toWall(first, zone) - first);
  }

  function parseDate(value, zone) {
    const m = /^(\d{4})(\d\d)(\d\d)(?:T(\d\d)(\d\d)(\d\d)?(Z)?)?$/.exec(value);
    if (!m) return null;
    const wall = Date.UTC(m[1], m[2] - 1, m[3], m[4] ?? 0, m[5] ?? 0, m[6] ?? 0);
    const actualZone = m[7] ? "UTC" : zone;
    return { wall, zone: actualZone, allDay: !m[4], instant: toInstant(wall, actualZone) };
  }

  const unescape = (text) => text.replace(/\\([\\;,nN])/g, (_, c) => (c.toLowerCase() === "n" ? " " : c));

  function parseDuration(value) {
    const m = /^P(?:(\d+)W)?(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?)?$/.exec(value);
    if (!m) return 0;
    const [w, d, h, min, s] = m.slice(1).map((x) => Number(x ?? 0));
    return (w * 7 + d) * DAY + ((h * 60 + min) * 60 + s) * 1000;
  }

  function readEvents(text, localZone) {
    const events = [];
    const stack = [];
    let event = null;
    for (const line of text.replace(/\r?\n[ \t]/g, "").split(/\r?\n/)) {
      const m = /^([^:;]+)((?:;[^=]+=(?:"[^"]*"|[^:;]*))*):(.*)$/.exec(line);
      if (!m) continue;
      const name = m[1].toUpperCase();
      const value = m[3];
      if (name === "BEGIN") {
        stack.push(value);
        if (value === "VEVENT") event = { exdates: [] };
        continue;
      }
      if (name === "END") {
        stack.pop();
        if (value === "VEVENT" && event?.start) events.push(event);
        if (value === "VEVENT") event = null;
        continue;
      }
      if (stack.at(-1) !== "VEVENT") continue; // напоминания внутри событий пропускаем
      const zone = /;TZID="?([^";]+)"?/i.exec(m[2])?.[1] ?? localZone;
      if (name === "DTSTART") event.start = parseDate(value, zone);
      else if (name === "DTEND") event.end = parseDate(value, zone);
      else if (name === "DURATION") event.duration = parseDuration(value);
      else if (name === "SUMMARY") event.title = unescape(value);
      else if (name === "UID") event.uid = value;
      else if (name === "STATUS") event.cancelled = value === "CANCELLED";
      else if (name === "RECURRENCE-ID") event.replaces = parseDate(value, zone)?.instant;
      else if (name === "EXDATE") event.exdates.push(...value.split(",").map((v) => parseDate(v, zone)?.instant));
      else if (name === "RRULE") event.rule = Object.fromEntries(value.split(";").map((part) => part.split("=")));
      else if (name === "X-GOOGLE-CONFERENCE" && value.startsWith("https://")) event.link = value;
    }
    return events;
  }

  // Возвращает функцию: подходит ли день под правило повтора.
  function dayMatcher(rule, startDay) {
    const start = new Date(startDay);
    const interval = Number(rule.INTERVAL ?? 1);
    const list = (key) => rule[key]?.split(",");
    const byDay = list("BYDAY")?.map((x) => ({ n: parseInt(x, 10) || 0, day: WEEKDAYS.indexOf(x.slice(-2)) }));
    const byMonthDay = list("BYMONTHDAY")?.map(Number);
    const byMonth = list("BYMONTH")?.map(Number);
    const bySetPos = list("BYSETPOS")?.map(Number);
    const weekStart = WEEKDAYS.indexOf(rule.WKST ?? "MO");
    const weekOf = (ms) => ms - ((new Date(ms).getUTCDay() - weekStart + 7) % 7) * DAY;
    const isWeekday = (date) => byDay.some((x) => x.day === date.getUTCDay());

    function fitsMonth(date) {
      const day = date.getUTCDate();
      const length = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 0)).getUTCDate();
      if (byMonthDay && !byMonthDay.some((n) => (n > 0 ? n : length + 1 + n) === day)) return false;
      if (byDay) {
        return byDay.some((x) => x.day === date.getUTCDay() &&
          (!x.n || (x.n > 0 ? Math.ceil(day / 7) === x.n : Math.ceil((length - day + 1) / 7) === -x.n)));
      }
      return byMonthDay ? true : day === start.getUTCDate();
    }

    function fitsMonthWithPosition(date) {
      if (!fitsMonth(date)) return false;
      if (!bySetPos) return true;
      const days = [];
      for (let d = 1; d <= 31; d++) {
        const other = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), d));
        if (other.getUTCMonth() === date.getUTCMonth() && fitsMonth(other)) days.push(d);
      }
      return bySetPos.some((n) => days.at(n > 0 ? n - 1 : n) === date.getUTCDate());
    }

    return (ms) => {
      const date = new Date(ms);
      const month = date.getUTCMonth() + 1;
      if (byMonth && !byMonth.includes(month)) return false;
      const years = date.getUTCFullYear() - start.getUTCFullYear();
      switch (rule.FREQ) {
        case "DAILY":
          return ((ms - startDay) / DAY) % interval === 0 && (!byDay || isWeekday(date));
        case "WEEKLY":
          return ((weekOf(ms) - weekOf(startDay)) / (7 * DAY)) % interval === 0 &&
            (byDay ? isWeekday(date) : date.getUTCDay() === start.getUTCDay());
        case "MONTHLY":
          return (years * 12 + date.getUTCMonth() - start.getUTCMonth()) % interval === 0 && fitsMonthWithPosition(date);
        case "YEARLY":
          return years % interval === 0 && (byMonth || date.getUTCMonth() === start.getUTCMonth()) && fitsMonthWithPosition(date);
        default:
          return ms === startDay;
      }
    };
  }

  function parse(text, from, to, localZone = Intl.DateTimeFormat().resolvedOptions().timeZone) {
    if (!text.includes("BEGIN:VCALENDAR")) throw new Error("по этому адресу не календарь");
    const events = readEvents(text, localZone);
    const replaced = new Set(events.filter((e) => e.replaces != null).map((e) => `${e.uid}|${e.replaces}`));
    const result = [];

    for (const event of events) {
      if (event.cancelled) continue;
      const { wall, zone, allDay } = event.start;
      const length = allDay
        ? (event.end ? event.end.wall - wall : event.duration || DAY) // целые дни считаем по датам
        : (event.end ? event.end.instant - event.start.instant : event.duration ?? 0);

      const add = (startWall) => {
        const start = toInstant(startWall, zone);
        const end = allDay ? toInstant(startWall + length, zone) : start + length;
        if (start >= to || (end <= from && !(length === 0 && start >= from))) return;
        if (event.rule && (event.exdates.includes(start) || replaced.has(`${event.uid}|${start}`))) return;
        result.push({ title: event.title ?? "", start, end, allDay, link: event.link });
      };

      if (!event.rule) {
        add(wall);
        continue;
      }
      const startDay = Math.floor(wall / DAY) * DAY;
      const timeOfDay = wall - startDay;
      const matches = dayMatcher(event.rule, startDay);
      const until = event.rule.UNTIL && parseDate(event.rule.UNTIL, zone);
      const count = Number(event.rule.COUNT ?? Infinity);
      // Без COUNT прошлое можно не перебирать.
      const skipTo = Math.floor((from - length) / DAY) * DAY - 2 * DAY;
      let day = Number.isFinite(count) ? startDay : Math.max(startDay, skipTo);
      for (let seen = 0; day < to + DAY && seen < count; day += DAY) {
        if (day !== startDay && !matches(day)) continue;
        if (until && (until.allDay ? day > until.wall : toInstant(day + timeOfDay, zone) > until.instant)) break;
        seen++;
        add(day + timeOfDay);
      }
    }
    return result.sort((a, b) => a.start - b.start || b.allDay - a.allDay);
  }

  return { parse };
})();

if (typeof module !== "undefined") module.exports = calendarParser;
