// What happens when a message arrives: chime, desktop notification when the tab is behind,
// silence when the member is already reading that thread, and no error when the browser
// refuses to play audio.
jest.mock("./chessAudio", () => ({
  chessAudio: {
    getAudioContext: jest.fn(),
    playNotification: jest.fn(),
    isSoundEnabled: () => true
  }
}));

import { chessAudio } from "./chessAudio";
import { alertIncomingMessage, playMessageChime } from "./messageAlerts";

const runningContext = () => ({ state: "running", resume: jest.fn().mockResolvedValue() });

const setVisibility = (value) => {
  Object.defineProperty(document, "visibilityState", { value, configurable: true });
};

const notificationMock = jest.fn();

// The module keeps a short cooldown between alerts, so each test starts a minute later.
let now = 1_000_000;
beforeEach(() => {
  jest.clearAllMocks();
  now += 60_000;
  jest.spyOn(Date, "now").mockImplementation(() => now);
  chessAudio.getAudioContext.mockReturnValue(runningContext());
  setVisibility("visible");
  window.history.replaceState({}, "", "/");
  notificationMock.mockReset();
  global.Notification = notificationMock;
  global.Notification.permission = "granted";
  global.Notification.requestPermission = jest.fn();
});

test("a message in another thread chimes once", () => {
  const alerted = alertIncomingMessage({ email: "other@club.test", name: "Other", body: "hi" });
  expect(alerted).toBe(true);
  expect(chessAudio.playNotification).toHaveBeenCalledTimes(1);
});

test("a message in the thread already open on screen stays quiet", () => {
  window.history.replaceState({}, "", "/messages?with=open@club.test");
  const alerted = alertIncomingMessage({ email: "open@club.test", name: "Open", body: "hi" });
  expect(alerted).toBe(false);
  expect(chessAudio.playNotification).not.toHaveBeenCalled();
});

test("a background tab raises a desktop notification, a visible one does not", () => {
  setVisibility("hidden");
  alertIncomingMessage({ email: "other@club.test", name: "Other", body: "hi" });
  expect(notificationMock).toHaveBeenCalledTimes(1);

  notificationMock.mockReset();
  setVisibility("visible");
  // the cooldown keeps this from being a second alert in the same few seconds
  expect(alertIncomingMessage({ email: "other@club.test", name: "Other", body: "again" })).toBe(false);
  expect(notificationMock).not.toHaveBeenCalled();
});

test("no desktop notification without permission, and no error either", () => {
  global.Notification.permission = "denied";
  setVisibility("hidden");
  expect(() => alertIncomingMessage({ email: "other@club.test", name: "Other", body: "hi" })).not.toThrow();
  expect(notificationMock).not.toHaveBeenCalled();
});

test("a suspended context is resumed and then chimes, and a refused one stays silent", async () => {
  const resume = jest.fn().mockResolvedValue();
  chessAudio.getAudioContext.mockReturnValue({ state: "suspended", resume });
  expect(playMessageChime()).toBe(false);          // nothing plays synchronously
  await Promise.resolve();                          // the resume settles
  expect(resume).toHaveBeenCalled();
  expect(chessAudio.playNotification).toHaveBeenCalledTimes(1);

  jest.clearAllMocks();
  chessAudio.getAudioContext.mockReturnValue({ state: "suspended", resume: jest.fn().mockRejectedValue(new Error("blocked")) });
  expect(playMessageChime()).toBe(false);
  await Promise.resolve();
  expect(chessAudio.playNotification).not.toHaveBeenCalled();

  chessAudio.getAudioContext.mockImplementation(() => { throw new Error("no audio here"); });
  expect(playMessageChime()).toBe(false);
  expect(() => alertIncomingMessage({ email: "other@club.test", name: "Other", body: "hi" })).not.toThrow();
});
