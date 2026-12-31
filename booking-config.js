// White-label Google Apps Script Web App configuration.
// Swap BOOKING_API_URL to clone this booking module for any client in minutes.
// When hosted with server.js, process.env.BOOKING_API_URL overrides this value automatically.
const BOOKING_API_URL = 'https://script.google.com/macros/s/AKfycbwTePXesTqgnFj11oYe_hSpNrwhhiJz-aM3BFOl1GKk0Bd5a6vj5PGZcQiHKgX4nQFo/exec';

window.BOOKING_CONFIG = Object.assign(
  {
    BOOKING_API_URL: BOOKING_API_URL,
  },
  window.BOOKING_CONFIG || {}
);
