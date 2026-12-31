'use strict';

// One switch for the whole drain. While it is on, nothing leaves the queue: not the cron, not
// the admin button, not the inline drain after a dispatch. It starts paused after the night the
// queue turned out to hold weeks of old mail, and an admin clears it from the cleanup action -
// no deploy needed to resume.
// Off: the queue sends on its own schedule again. The cleanup below keeps tonight's backlog
// from going out, so no button press is needed to make the morning run safe.
let paused = false;

const isEmailQueuePaused = () => paused;
const setEmailQueuePaused = (value) => {
  paused = Boolean(value);
  return paused;
};

module.exports = { isEmailQueuePaused, setEmailQueuePaused };
