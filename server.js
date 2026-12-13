require("dotenv").config();
const express = require("express");
const cron = require("node-cron");
const nodemailer = require("nodemailer");
const webpush = require("web-push");
const { Pool } = require("pg");
const fs = require("fs");
const path = require("path");

const app = express();
const PORT = process.env.PORT || 10000;
const stateFile = path.join(__dirname, "alert-state.json");
const db = process.env.DATABASE_URL ? new Pool({ connectionString: process.env.DATABASE_URL, ssl: { rejectUnauthorized: false } }) : null;
let pushTableReady = false;
async function ensurePushTable() { if (!db) throw new Error("Push storage is not connected. Set DATABASE_URL in Render."); if (!pushTableReady) { await db.query("CREATE TABLE IF NOT EXISTS push_subscriptions (endpoint TEXT PRIMARY KEY, subscription JSONB NOT NULL, created_at TIMESTAMPTZ DEFAULT NOW())"); pushTableReady = true; } }
const pushConfigured = () => Boolean(process.env.VAPID_PUBLIC_KEY && process.env.VAPID_PRIVATE_KEY && process.env.VAPID_SUBJECT);
if (pushConfigured()) webpush.setVapidDetails(process.env.VAPID_SUBJECT, process.env.VAPID_PUBLIC_KEY, process.env.VAPID_PRIVATE_KEY);
async function sendPushToAll(title, body, url) { if (!db || !pushConfigured()) return 0; await ensurePushTable(); const { rows } = await db.query("SELECT endpoint, subscription FROM push_subscriptions"); let count = 0; for (const row of rows) { try { await webpush.sendNotification(row.subscription, JSON.stringify({ title, body, url }), { TTL: 3600 }); count++; } catch (error) { if (error.statusCode === 404 || error.statusCode === 410) await db.query("DELETE FROM push_subscriptions WHERE endpoint = $1", [row.endpoint]); else console.error("Web push failed:", error.message); } } return count; }
app.use(express.json({ limit: "32kb" }));
app.use(express.static(path.join(__dirname, "public")));

const cfg = {
  movie: process.env.MOVIE_NAME || "Avengers: Doomsday",
  date: process.env.SHOW_DATE || "2026-12-19",
  city: process.env.SHOW_CITY || "Hyderabad",
  theatres: (process.env.THEATRES || "Prasads,ALLU Cinemas").split(",").map(x => x.toLowerCase().replace(/\s+/g, " ").trim()).filter(Boolean),
  email: process.env.ALERT_EMAIL || "balmurirrao28@gmail.com",
  interval: Math.max(2, Number(process.env.CHECK_INTERVAL_MINUTES || 5)),
  sourceUrl: process.env.SHOWTIME_API_URL || "",
  sourceName: process.env.SHOWTIME_SOURCE_NAME || "Authorized showtime provider",
  maxAgeMinutes: Math.max(5, Number(process.env.SHOWTIME_MAX_AGE_MINUTES || 30)),
  bookingUrl: process.env.BMS_BOOKING_URL || "https://in.bookmyshow.com/movies/hyderabad/avengers-doomsday/buytickets/ET00526323"
};

let sent = {};
try { sent = JSON.parse(fs.readFileSync(stateFile, "utf8")); } catch {}
let latest = {
  status: "Waiting for initial scan",
  checkedAt: null,
  source: cfg.sourceName,
  sourceUpdatedAt: null,
  matches: [],
  errors: [],
  note: "Configure an authorized showtime API/feed to enable automatic detection."
};

const norm = value => String(value || "").toLowerCase().replace(/\s+/g, " ").trim();
const smtpReady = () => Boolean(process.env.SMTP_HOST && process.env.SMTP_USER && process.env.SMTP_PASS && process.env.SMTP_FROM);
const telegramReady = () => Boolean(process.env.TELEGRAM_BOT_TOKEN && process.env.TELEGRAM_CHAT_ID);
async function sendTelegram(message) {
  const response = await fetch("https://api.telegram.org/bot" + process.env.TELEGRAM_BOT_TOKEN + "/sendMessage", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ chat_id: process.env.TELEGRAM_CHAT_ID, text: message, disable_web_page_preview: true }), signal: AbortSignal.timeout(10000) });
  const result = await response.json();
  if (!response.ok || !result.ok) throw new Error(result.description || "Telegram delivery failed");
}
const mailer = () => nodemailer.createTransport({
  host: process.env.SMTP_HOST,
  port: Number(process.env.SMTP_PORT || 587),
  secure: String(process.env.SMTP_SECURE || "false") === "true",
  auth: { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS }
});
const isBookMyShowUrl = value => {
  try { return new URL(value).hostname === "in.bookmyshow.com"; } catch { return false; }
};

function validateFeed(payload) {
  if (!payload || typeof payload !== "object" || !Array.isArray(payload.shows)) {
    throw new Error("Feed format invalid: expected an object with a shows array.");
  }
  const updatedAt = new Date(payload.updatedAt);
  if (!payload.updatedAt || Number.isNaN(updatedAt.getTime())) {
    throw new Error("Feed must include a valid updatedAt timestamp (ISO 8601).");
  }
  const ageMs = Date.now() - updatedAt.getTime();
  if (ageMs < -5 * 60 * 1000 || ageMs > cfg.maxAgeMinutes * 60 * 1000) {
    throw new Error("Provider data is stale or has an invalid future timestamp. No alerts sent.");
  }
  if (payload.movie && norm(payload.movie) !== norm(cfg.movie)) {
    throw new Error("Feed movie does not match the configured movie.");
  }
  if (payload.date && payload.date !== cfg.date) {
    throw new Error("Feed date does not match the configured show date.");
  }
  if (payload.city && norm(payload.city) !== norm(cfg.city)) {
    throw new Error("Feed city does not match the configured city.");
  }

  const shows = payload.shows.filter(show => show && show.theatre && cfg.theatres.some(name => norm(show.theatre).includes(name) || name.includes(norm(show.theatre)))).map(show => {
    if (!show || !show.theatre || !Array.isArray(show.times) || !show.times.length) return null;
    const bookingUrl = isBookMyShowUrl(show.bookingUrl) ? show.bookingUrl : cfg.bookingUrl;
    return {
      theatre: String(show.theatre).slice(0, 160),
      times: [...new Set(show.times.map(t => String(t).trim()).filter(Boolean))].slice(0, 30),
      status: String(show.status || "LISTED").slice(0, 60),
      format: String(show.format || "").slice(0, 80),
      bookingUrl
    };
  }).filter(Boolean);
  return { updatedAt: updatedAt.toISOString(), shows };
}

async function scan() {
  const checkedAt = new Date().toISOString();
  if (!cfg.sourceUrl) {
    latest = {
      status: "Showtime source not configured",
      checkedAt,
      source: cfg.sourceName,
      sourceUpdatedAt: null,
      matches: [],
      errors: [],
      note: "Add SHOWTIME_API_URL in Render using an authorized provider's JSON feed. BookMyShow direct access is blocked, so no live availability is claimed."
    };
    console.log(latest.status);
    return latest;
  }

  try {
    const response = await fetch(cfg.sourceUrl, {
      headers: { Accept: "application/json" },
      signal: AbortSignal.timeout(15000)
    });
    if (!response.ok) throw new Error("Provider returned HTTP " + response.status);
    const payload = await response.json();
    const feed = validateFeed(payload);
    const matches = feed.shows.map(show => ({ ...show, url: show.bookingUrl }));
    let emailsSent = 0;
    let telegramSent = 0;
    let pushSent = 0;

    for (const show of matches) {
      const key = [cfg.date, show.theatre, show.times.join(","), show.format].join("|");
      const message = "🎬 HYD MOVIE ALERT\n" + cfg.movie + "\nDate: " + cfg.date + "\nTheatre: " + show.theatre + "\nShowtimes: " + show.times.join(", ") + "\nFormat: " + (show.format || "Not specified") + "\nBookMyShow: " + show.bookingUrl + "\nProvider updated: " + feed.updatedAt + "\nPlease verify seats on BookMyShow.";
      if (smtpReady() && !sent["email:" + key]) {
      try {
        await mailer().sendMail({
          from: process.env.SMTP_FROM,
          to: cfg.email,
          subject: "HYD Movie Alert: " + cfg.movie + " at " + show.theatre,
          text: "A matching show listing was returned by " + cfg.sourceName + ".\nMovie: " + cfg.movie +
            "\nDate: " + cfg.date + "\nCity: " + cfg.city + "\nTheatre: " + show.theatre +
            "\nFormat: " + (show.format || "Not specified") + "\nShowtimes: " + show.times.join(", ") +
            "\nBookMyShow: " + show.bookingUrl +
            "\nProvider data updated: " + feed.updatedAt +
            "\nA listing does not guarantee seats are still available. Verify the live seat map before booking."
        });
        sent["email:" + key] = new Date().toISOString();
        fs.writeFileSync(stateFile, JSON.stringify(sent, null, 2));
        emailsSent++;
      } catch (error) { console.error("Email delivery failed:", error.message); }
      }
      if (pushConfigured() && db && !sent["push:" + key]) {
        try { const delivered = await sendPushToAll("Avengers: Doomsday — " + show.theatre, "Showtimes: " + show.times.join(", ") + " · 19 Dec 2026", show.bookingUrl); pushSent += delivered; if (delivered > 0) { sent["push:" + key] = new Date().toISOString(); fs.writeFileSync(stateFile, JSON.stringify(sent, null, 2)); } } catch (error) { console.error("Web push delivery failed:", error.message); }
      }
      if (telegramReady() && !sent["telegram:" + key]) {
        try { await sendTelegram(message); sent["telegram:" + key] = new Date().toISOString(); fs.writeFileSync(stateFile, JSON.stringify(sent, null, 2)); telegramSent++; }
        catch (error) { console.error("Telegram delivery failed:", error.message); }
      }
    }

    latest = {
      status: matches.length ? "Fresh show listings detected" : "No matching show listings in fresh provider data",
      checkedAt,
      source: cfg.sourceName,
      sourceUpdatedAt: feed.updatedAt,
      matches,
      errors: [],
      emailsSent,
      telegramSent,
      note: "Source data is fresh, but show listings do not guarantee seats are currently bookable. Verify on BookMyShow."
    };
  } catch (error) {
    latest = {
      status: "Showtime source check failed",
      checkedAt,
      source: cfg.sourceName,
      sourceUpdatedAt: null,
      matches: [],
      errors: [error.message],
      note: "No showtimes are being presented as verified. Fix the provider feed or wait for a successful fresh update."
    };
  }
  console.log(latest.status, latest.matches.length, latest.errors.length);
  return latest;
}

app.get("/api/status", (req, res) => res.json({
  config: {
    movie: cfg.movie,
    date: cfg.date,
    city: cfg.city,
    theatres: cfg.theatres,
    email: cfg.email,
    smtpConfigured: smtpReady(),
    telegramConfigured: telegramReady(),
    pushConfigured: pushConfigured() && Boolean(db),
    pushStorageConfigured: Boolean(db),
    sourceConfigured: Boolean(cfg.sourceUrl),
    sourceName: cfg.sourceName,
    maxAgeMinutes: cfg.maxAgeMinutes,
    bookingUrl: cfg.bookingUrl
  },
  latest
}));
app.post("/api/check-now", async (req, res) => {
  try { res.json(await scan()); }
  catch (error) { res.status(500).json({ error: error.message }); }
});
app.post("/api/test-email", async (req, res) => {
  if (!smtpReady()) return res.status(400).json({ error: "SMTP is not configured in Render." });
  try {
    await mailer().sendMail({
      from: process.env.SMTP_FROM,
      to: cfg.email,
      subject: "HYD Movie Alert test",
      text: "Email alerts configured for " + cfg.movie + " on " + cfg.date
    });
    res.json({ message: "Test email sent to " + cfg.email });
  } catch (error) { res.status(500).json({ error: error.message }); }
});
app.get("/api/push/public-key", (req, res) => { if (!pushConfigured()) return res.status(503).json({ error: "Push notifications are not configured." }); res.json({ publicKey: process.env.VAPID_PUBLIC_KEY }); });
app.post("/api/push/subscribe", async (req, res) => { try { await ensurePushTable(); const sub = req.body; if (!sub || typeof sub.endpoint !== "string" || !sub.keys?.p256dh || !sub.keys?.auth) return res.status(400).json({ error: "Invalid push subscription." }); await db.query("INSERT INTO push_subscriptions(endpoint, subscription) VALUES($1, $2) ON CONFLICT(endpoint) DO UPDATE SET subscription = EXCLUDED.subscription", [sub.endpoint, JSON.stringify(sub)]); res.json({ message: "This phone is subscribed to movie alerts." }); } catch (error) { res.status(503).json({ error: error.message }); } });
app.post("/api/push/test", async (req, res) => { try { const count = await sendPushToAll("HYD Movie Alert", "Test notification received on your Android phone.", "/"); res.json({ message: "Test push sent to " + count + " subscribed device(s)." }); } catch (error) { res.status(503).json({ error: error.message }); } });
app.post("/api/test-telegram", async (req, res) => {
  if (!telegramReady()) return res.status(400).json({ error: "Add TELEGRAM_BOT_TOKEN and TELEGRAM_CHAT_ID in Render." });
  try { await sendTelegram("✅ HYD Movie Alert: Telegram notifications are connected for " + cfg.movie + " (" + cfg.date + ")."); res.json({ message: "Test Telegram notification sent." }); }
  catch (error) { res.status(500).json({ error: error.message }); }
});
app.get("/health", (req, res) => res.json({ ok: true }));
app.listen(PORT, () => {
  console.log("HYD Movie Alert on " + PORT);
  scan().catch(console.error);
  cron.schedule("*/" + cfg.interval + " * * * *", () => scan().catch(console.error), { timezone: "Asia/Kolkata" });
});
