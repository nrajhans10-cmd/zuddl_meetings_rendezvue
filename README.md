# Rendezvue: concept prototype

Clickable prototype of the Event Meeting Bookings case study. The left menu has one screen per role (rep, account manager, exec or EA, results dashboard, attendee, host, booth staff, event ops). Play demo, next to Guide me, tells the story in four chapters: the rep plans a meeting and sees who hears about it, the EA checks the calendar and replies, the rep and account manager hear the RSVP, and leadership tracks the results. It fills in the real screens as it goes, says whose screen each one is, and runs on a copy, so nothing is saved. The sample names are fictional; the test personas (Addendum Inc. as the seller, and the Spark Works Inc., Unify Apps and Convolute Pvt Ltd accounts) were added for testing.

## Run

```bash
python3 -c "import http.server as h
class H(h.SimpleHTTPRequestHandler):
    def end_headers(self): self.send_header('Cache-Control', 'no-store'); super().end_headers()
h.ThreadingHTTPServer(('', 5178), H).serve_forever()"
```

Open http://localhost:5178. No build step; plain HTML, CSS and JS modules, styled with Pico.css.

## Backend

Every name, number and option the prototype shows comes from the Google Sheet's tabs (config, events, accounts, people, execs, rooms, meetingTypes, options, walkups, meetings, log). The script seeds them with fictional sample data on first load; Reset in the prototype seeds them again. Each load keeps a copy in the browser, so the prototype keeps working when the Sheet is disconnected.

To connect the Google Sheet:

1. In the Sheet, open Extensions > Apps Script, paste `apps-script/Code.gs`, and save.
2. Deploy > New deployment > Web app; execute as you, access "Anyone"; approve the permission prompt.
3. Copy the `/exec` URL, click the saving status at the bottom of the left menu, paste it and press Connect.

To update the script later: paste the new `Code.gs`, then Deploy > Manage deployments > edit > Version: New version. The `/exec` URL stays the same.
