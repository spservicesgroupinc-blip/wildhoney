const express = require('express');
const path = require('node:path');

const app = express();
const PORT = Number(process.env.PORT) || 3000;
const HOST = '0.0.0.0';
const ROOT = __dirname;

app.disable('x-powered-by');

app.use((req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  next();
});

app.use('/assets', express.static(path.join(ROOT, 'assets'), { fallthrough: false }));

app.get(['/', '/index.html'], (req, res) => {
  res.sendFile(path.join(ROOT, 'index.html'));
});

app.get('/spa.css', (req, res) => {
  res.sendFile(path.join(ROOT, 'spa.css'));
});

app.get('/spa.js', (req, res) => {
  res.sendFile(path.join(ROOT, 'spa.js'));
});

app.get('/booking.css', (req, res) => {
  res.sendFile(path.join(ROOT, 'booking.css'));
});

app.get('/booking-logic.js', (req, res) => {
  res.sendFile(path.join(ROOT, 'booking-logic.js'));
});

app.get('/booking.js', (req, res) => {
  res.sendFile(path.join(ROOT, 'booking.js'));
});

app.get('/booking-config.js', (req, res) => {
  const envUrl = (process.env.BOOKING_API_URL || '').trim();
  if (envUrl && /^https:\/\/[\w.-]+/i.test(envUrl)) {
    res.type('application/javascript; charset=utf-8');
    res.send(
      'window.BOOKING_CONFIG = Object.assign({ BOOKING_API_URL: ' +
        JSON.stringify(envUrl) +
        ' }, window.BOOKING_CONFIG || {});\n'
    );
    return;
  }
  res.sendFile(path.join(ROOT, 'booking-config.js'));
});

app.get('/404.html', (req, res) => {
  res.sendFile(path.join(ROOT, '404.html'));
});

app.use((req, res) => {
  res.status(404).sendFile(path.join(ROOT, '404.html'));
});

app.use((err, req, res, next) => {
  if (err && err.status === 404) {
    return res.status(404).sendFile(path.join(ROOT, '404.html'));
  }
  next(err);
});

app.listen(PORT, HOST, () => {
  console.log(`Wild Honey Spa server listening on http://${HOST}:${PORT}`);
});
