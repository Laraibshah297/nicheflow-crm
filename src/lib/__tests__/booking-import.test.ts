import { describe, expect, it } from "vitest";
import { bookingMappingProblems, guessBookingMapping, mapBookingRow, parseDuration, parseStatus, parseTime, type BookingImportTarget } from "@/lib/booking-import";
import type { ImportField } from "@/lib/import";

const words = { booking: "Appointment", entity: "Patient" };
const fields: ImportField[] = [{ key: "visit_type", label: "Visit type", type: "select", options: ["Check-up", "Cleaning"], required: false }];

describe("parsing", () => {
  it("reads common time formats", () => {
    expect(parseTime("14:30")).toBe(870);
    expect(parseTime("2:30 PM")).toBe(870);
    expect(parseTime("2pm")).toBe(840);
    expect(parseTime("12:15 am")).toBe(15);
    expect(parseTime("12 pm")).toBe(720);
    expect(parseTime("09.05")).toBe(545);
    expect(parseTime("1430")).toBe(870);
    expect(parseTime("14:30:00")).toBe(870);
    expect(parseTime("25:00")).toBeNull();
    expect(parseTime("13 pm")).toBeNull();
    expect(parseTime("noon")).toBeNull();
  });

  it("reads durations", () => {
    expect(parseDuration("45")).toBe(45);
    expect(parseDuration("90 min")).toBe(90);
    expect(parseDuration("1.5h")).toBe(90);
    expect(parseDuration("1,5 hours")).toBe(90);
    expect(parseDuration("1:15")).toBe(75);
    expect(parseDuration("1h30")).toBe(90);
    expect(parseDuration("soon")).toBeNull();
  });

  it("maps status words from other tools", () => {
    expect(parseStatus("")).toBe("SCHEDULED");
    expect(parseStatus("Booked")).toBe("SCHEDULED");
    expect(parseStatus("Confirmed")).toBe("CONFIRMED");
    expect(parseStatus("Attended")).toBe("COMPLETED");
    expect(parseStatus("Canceled")).toBe("CANCELLED");
    expect(parseStatus("No-show")).toBe("NO_SHOW");
    expect(parseStatus("DNA")).toBe("NO_SHOW");
    expect(parseStatus("maybe")).toBeNull();
  });
});

describe("mapping", () => {
  it("guesses columns, including the workspace's own words", () => {
    const m = guessBookingMapping(["Appointment date", "Time", "Ends", "Patient", "Patient email", "Mobile", "Status", "Dentist", "Chair", "Visit type", "Comments"], fields, { booking: ["Appointment"], entity: ["Patient"] });
    expect(m).toEqual(["date", "start_time", "end_time", "record_name", "record_email", "record_phone", "status", "assignee", "resource", "custom.visit_type", "notes"]);
  });

  it("explains what's missing", () => {
    expect(bookingMappingProblems(["title"], fields, words)).toEqual([
      "Choose the column that says who each appointment is for (patient name, email or phone).",
      "Choose the column that holds the date.",
    ]);
    expect(bookingMappingProblems(["date", "record_name", "end_time", "duration"], fields, words)).toContain("Map either an end time or a duration, not both.");
    expect(bookingMappingProblems(["date", "record_name"], fields, words)).toEqual([]);
  });
});

describe("mapBookingRow", () => {
  const mapping: BookingImportTarget[] = ["date", "start_time", "end_time", "record_name", "status", "custom.visit_type"];
  it("builds a booking from separate date and time columns", () => {
    const r = mapBookingRow(["31/01/2027", "9:00 am", "9:45", "Ayesha Khan", "confirmed", "Cleaning"], mapping, fields, "dmy", "Appointment");
    expect(r).toMatchObject({ date: "2027-01-31", time: "09:00", durationMinutes: 45, status: "CONFIRMED", title: "Appointment", record: { name: "Ayesha Khan" }, customData: { visit_type: "Cleaning" }, errors: [] });
  });

  it("takes the time from a date-and-time cell, and a duration column", () => {
    const r = mapBookingRow(["2027-01-31T14:30:00", "1h", "Bob"], ["date", "duration", "record_name"], [], "ymd", "Visit");
    expect(r).toMatchObject({ date: "2027-01-31", time: "14:30", durationMinutes: 60, errors: [] });
  });

  it("defaults to 30 minutes and reports every problem in a row", () => {
    expect(mapBookingRow(["2027-01-31 10:00", "Cara"], ["date", "record_name"], [], "ymd", "Visit").durationMinutes).toBe(30);
    const bad = mapBookingRow(["2027-02-30", "", "", "", "later", "Nope"], mapping, fields, "ymd", "Appointment");
    expect(bad.errors).toEqual(expect.arrayContaining([
      'Date: "2027-02-30" is not a date',
      'Status: "later" isn\'t one we know (scheduled, confirmed, completed, cancelled, no-show)',
      "No name, email or phone to find the record by",
    ]));
    expect(mapBookingRow(["2027-01-31", "10:00", "09:00", "Dan", "", ""], mapping, fields, "ymd", "A").errors).toContain("End time is not after the start time");
    expect(mapBookingRow(["2027-01-31", "", "", "Dan", "", ""], mapping, fields, "ymd", "A").errors[0]).toMatch(/Start time is missing/);
  });
});
