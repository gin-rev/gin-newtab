// Запуск: node --test
const test = require("node:test");
const assert = require("node:assert");
const { parse } = require("../extension/calendar.js");

const ZONE = "Europe/Berlin";
const ics = (...events) => ["BEGIN:VCALENDAR", ...events.flatMap((e) => ["BEGIN:VEVENT", ...e, "END:VEVENT"]), "END:VCALENDAR"].join("\r\n");
const run = (from, to, ...events) =>
  parse(ics(...events), Date.parse(from), Date.parse(to), ZONE).map((e) => new Date(e.start).toISOString().slice(0, 16));
const berlin = (start, end) => [`DTSTART;TZID=${ZONE}:${start}`, `DTEND;TZID=${ZONE}:${end}`];

test("обычное событие, перенос строки, экранирование, напоминание внутри", () => {
  const [e] = parse(ics(["DTSTART:20261224T100000Z", "DTEND:20261224T110000Z", "SUMMARY:Встреча\\, об", " суждение",
    "X-GOOGLE-CONFERENCE:https://meet.google.com/abc", "BEGIN:VALARM", "SUMMARY:Не то", "END:VALARM"]),
    Date.parse("2026-12-24"), Date.parse("2026-12-25"), ZONE);
  assert.equal(e.title, "Встреча, обсуждение");
  assert.equal(e.link, "https://meet.google.com/abc");
  assert.equal(e.end - e.start, 3_600_000);
});
test("еженедельный повтор сохраняет местное время при переводе часов", () => {
  assert.deepEqual(run("2026-10-19", "2026-11-01", [...berlin("20200106T090000", "20200106T100000"), "RRULE:FREQ=WEEKLY;BYDAY=MO"]),
    ["2026-10-19T07:00", "2026-10-26T08:00"]);
});
test("раз в две недели по вторникам и четвергам", () => {
  assert.deepEqual(run("2026-12-01", "2026-12-20", [...berlin("20261201T090000", "20261201T100000"), "RRULE:FREQ=WEEKLY;INTERVAL=2;BYDAY=TU,TH"]),
    ["2026-12-01T08:00", "2026-12-03T08:00", "2026-12-15T08:00", "2026-12-17T08:00"]);
});
test("COUNT и UNTIL", () => {
  assert.deepEqual(run("2026-12-03", "2026-12-10", [...berlin("20261201T090000", "20261201T100000"), "RRULE:FREQ=DAILY;COUNT=4"]),
    ["2026-12-03T08:00", "2026-12-04T08:00"]);
  assert.deepEqual(run("2026-12-03", "2026-12-10", [...berlin("20261201T090000", "20261201T100000"), "RRULE:FREQ=DAILY;UNTIL=20261204T080000Z"]),
    ["2026-12-03T08:00", "2026-12-04T08:00"]);
});
test("удалённый, перенесённый и отменённый повтор", () => {
  const master = ["UID:a", ...berlin("20261201T090000", "20261201T100000"), "RRULE:FREQ=DAILY;COUNT=5", `EXDATE;TZID=${ZONE}:20261202T090000`];
  const moved = ["UID:a", ...berlin("20261203T150000", "20261203T160000"), `RECURRENCE-ID;TZID=${ZONE}:20261203T090000`];
  const cancelled = ["UID:a", ...berlin("20261204T090000", "20261204T100000"), `RECURRENCE-ID;TZID=${ZONE}:20261204T090000`, "STATUS:CANCELLED"];
  assert.deepEqual(run("2026-12-01", "2026-12-10", master, moved, cancelled), ["2026-12-01T08:00", "2026-12-03T14:00", "2026-12-05T08:00"]);
});
test("ежемесячно: последняя пятница, последний рабочий день, 31 число", () => {
  const at = berlin("20260130T090000", "20260130T100000");
  assert.deepEqual(run("2026-05-01", "2026-06-01", [...at, "RRULE:FREQ=MONTHLY;BYDAY=-1FR"]), ["2026-05-29T07:00"]);
  assert.deepEqual(run("2026-05-01", "2026-06-01", [...at, "RRULE:FREQ=MONTHLY;BYDAY=MO,TU,WE,TH,FR;BYSETPOS=-1"]), ["2026-05-29T07:00"]);
  assert.deepEqual(run("2026-04-01", "2026-06-01", [...berlin("20260131T090000", "20260131T100000"), "RRULE:FREQ=MONTHLY"]), ["2026-05-31T07:00"]);
});
test("ежегодное событие на весь день", () => {
  assert.deepEqual(run("2026-12-20", "2026-12-31", ["DTSTART;VALUE=DATE:20001225", "DTEND;VALUE=DATE:20001226", "RRULE:FREQ=YEARLY"]), ["2026-12-24T23:00"]);
});
test("не календарь", () => assert.throws(() => parse("<html>", 0, 1, ZONE)));
