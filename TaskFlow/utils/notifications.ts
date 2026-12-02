// local device reminders for calendar events. 
import { Platform } from "react-native";
 
type NotificationsModule = typeof import("expo-notifications");
 
export const CHANNEL_ID = "event-reminders";
const ID_PREFIX = "event-";
const ALL_DAY_HOUR = 9; //relative to 9am local time

export interface ReminderEvent {
  event_id: number;
  title: string;
  start_time: string;
  location?: string | null;
  reminder_minutes?: number | null;
}
 
export type ScheduleResult = "scheduled" | "none" | "past" | "no-permission" | "unavailable";
 
export const REMINDER_OPTIONS: { label: string; value: number | null }[] = [
  { label: "None", value: null },
  { label: "At time", value: 0 },
  { label: "10 min before", value: 10 },
  { label: "1 hour before", value: 60 },
  { label: "1 day before", value: 1440 },
];
 
export const reminderLabel = (minutes?: number | null) =>
  REMINDER_OPTIONS.find((o) => o.value === (minutes ?? null))?.label ?? `${minutes} min before`;


//setup 
let cached: NotificationsModule | null | undefined;
let configured = false;
 
const load = async (): Promise<NotificationsModule | null> => {
  if (cached !== undefined) return cached;
  try {
    const mod = await import("expo-notifications");
    // on a build without the native part, the import can come back half-empty
    if (typeof mod.setNotificationHandler !== "function") {
      throw new Error("expo-notifications native module is missing");
    }
    cached = mod;
  } catch (e) {
    console.log("expo-notifications is not available in this build");
    cached = null;
  }
  return cached;
};
 
const configure = async (N: NotificationsModule) => {
  if (configured) return;
  // show reminders while the app is open
  N.setNotificationHandler({
    handleNotification: async () => ({
      shouldShowBanner: true,
      shouldShowList: true,
      shouldPlaySound: false,
      shouldSetBadge: false,
    }),
  });
  if (Platform.OS === "android") {
    await N.setNotificationChannelAsync(CHANNEL_ID, {
      name: "Event reminders",
      importance: N.AndroidImportance.HIGH,
    });
  }
  configured = true;
};
 
// time helpers
 
//  "YYYY-MM-DD" strings -> local dates, else is timestamp
const parseValue = (value: string) => {
  if (value.length === 10) {
    const [y, m, d] = value.split("-").map(Number);
    return new Date(y, m - 1, d);
  }
  return new Date(value);
};
 
// events saved without a time are at 12am /count as all-day
const isAllDay = (d: Date) => d.getHours() === 0 && d.getMinutes() === 0 && d.getSeconds() === 0;
 
const computeReminderAt = (startValue: string, minutes: number) => {
  const start = parseValue(startValue);
  if (isNaN(start.getTime())) return null;
  const base = isAllDay(start)
    ? new Date(start.getFullYear(), start.getMonth(), start.getDate(), ALL_DAY_HOUR, 0)
    : start;
  return new Date(base.getTime() - minutes * 60_000);
};
 
const buildBody = (ev: ReminderEvent, minutes: number) => {
  const start = parseValue(ev.start_time);
  const allDay = isAllDay(start);
  const dateText = start.toLocaleDateString([], { weekday: "short", month: "short", day: "numeric" });
  const timeText = start.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
 
  let body: string;
  if (minutes === 0) body = allDay ? "Today (all day)" : "Starting now";
  else body = allDay ? `${dateText} (all day)` : `${dateText} at ${timeText}`;
 
  if (ev.location) body += ` · ${ev.location}`;
  return body;
};
 
// permissions
export async function ensureNotificationPermission(): Promise<"granted" | "denied" | "unavailable"> {
  try {
    const N = await load();
    if (!N) return "unavailable";
    await configure(N);
 
    const current = await N.getPermissionsAsync();
    if (current.granted) return "granted";
    if (!current.canAskAgain) return "denied";
 
    const asked = await N.requestPermissionsAsync();
    return asked.granted ? "granted" : "denied";
  } catch (e) {
    console.error("Notification permission error:", e);
    return "unavailable";
  }
}
 
// scheduling
 
const scheduleOne = async (N: NotificationsModule, ev: ReminderEvent): Promise<ScheduleResult> => {
  const id = ID_PREFIX + ev.event_id;
  await N.cancelScheduledNotificationAsync(id); // replace earlier reminder for this event
 
  if (ev.reminder_minutes == null) return "none";
 
  const at = computeReminderAt(ev.start_time, ev.reminder_minutes);
  if (!at || at.getTime() <= Date.now() + 5000) return "past";
 
  await N.scheduleNotificationAsync({
    identifier: id,
    content: {
      title: ev.title,
      body: buildBody(ev, ev.reminder_minutes),
    },
    trigger: {
      type: N.SchedulableTriggerInputTypes.DATE,
      date: at,
      channelId: CHANNEL_ID,
    },
  });
  return "scheduled";
};
 
// call after adding/editing an event (replaces old reminder)
export async function scheduleEventReminder(ev: ReminderEvent): Promise<ScheduleResult> {
  try {
    const N = await load();
    if (!N) return "unavailable";
    await configure(N);
 
    if (ev.reminder_minutes != null) {
      const perm = await N.getPermissionsAsync();
      if (!perm.granted) {
        await N.cancelScheduledNotificationAsync(ID_PREFIX + ev.event_id);
        return "no-permission";
      }
    }
    return await scheduleOne(N, ev);
  } catch (e) {
    console.error("Error scheduling reminder:", e);
    return "unavailable";
  }
}
 
// run when an event is deleted
export async function cancelEventReminder(eventId: number) {
  try {
    const N = await load();
    if (!N) return;
    await N.cancelScheduledNotificationAsync(ID_PREFIX + eventId);
  } catch (e) {
    console.error("Error cancelling reminder:", e);
  }
}
 
// run on sign out, so next person doesn't get reminders
export async function cancelAllReminders() {
  try {
    const N = await load();
    if (!N) return;
    await N.cancelAllScheduledNotificationsAsync();
  } catch (e) {
    console.error("Error cancelling reminders:", e);
  }
}
 
// run after loading events, makes phone schedule match the database
export async function rescheduleAllReminders(events: ReminderEvent[]) {
  try {
    const N = await load();
    if (!N) return;
    await configure(N);
 
    const perm = await N.getPermissionsAsync();
    if (!perm.granted) return;
 
    const existing = await N.getAllScheduledNotificationsAsync();
    for (const n of existing) {
      if (n.identifier.startsWith(ID_PREFIX)) {
        await N.cancelScheduledNotificationAsync(n.identifier);
      }
    }
    for (const ev of events) {
      if (ev.reminder_minutes == null) continue;
      await scheduleOne(N, ev);
    }
  } catch (e) {
    console.error("Error rescheduling reminders:", e);
  }
}
 