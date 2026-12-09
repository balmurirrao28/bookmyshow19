# HYD Movie Alert

Hyderabad movie-showtime alert app for **Avengers: Doomsday**, configured for **19 December 2026**.

## Important source policy

The app does not scrape BookMyShow or District. BookMyShow denied direct server requests with HTTP 403. District's terms restrict scraping/crawling and reuse of its content. The app therefore requires an authorized showtime provider/API feed.

## Authorized feed configuration

Set these Render environment variables:

- `SHOWTIME_API_URL`: HTTPS URL of an authorized JSON feed.
- `SHOWTIME_SOURCE_NAME`: Human-readable provider name.
- `SHOWTIME_MAX_AGE_MINUTES`: Maximum feed age; defaults to 30.
- `SHOW_CITY`: Defaults to Hyderabad.
- `BMS_BOOKING_URL`: BookMyShow movie booking page used as the booking link.
- Existing SMTP variables remain unchanged.

The feed must return JSON in this shape:

```json
{
  "movie": "Avengers: Doomsday",
  "date": "2026-12-19",
  "city": "Hyderabad",
  "updatedAt": "2026-12-09T08:30:00.000Z",
  "shows": [
    {
      "theatre": "Example Theatre",
      "times": ["10:30 AM", "02:15 PM"],
      "status": "LISTED",
      "format": "3D",
      "bookingUrl": "https://in.bookmyshow.com/..."
    }
  ]
}
```

The provider timestamp, movie, date, and city are validated. Stale or mismatched data is rejected and does not trigger email alerts. Only BookMyShow URLs are accepted as per-show booking links; otherwise the configured default BookMyShow link is used.

## Email

Keep the existing Gmail SMTP settings in Render. Use **Send test email** to verify delivery. New matching listings are emailed once per theatre/time/format combination.

## Run locally

```bash
npm install
npm start
```

The server listens on the Render-provided `PORT` or port `10000`.
