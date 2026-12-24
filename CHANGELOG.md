# PRTG Dashboards: changelog

Each change gets the next 0.0.x number. Versions 0.0.1 to 0.0.7 were numbered afterwards; versioned source copies start at 0.0.8. Versions up to 0.0.10 are design mockups.

## 0.0.13 (2026-12-24)

- Windows installer: choose the port, and the app runs as a service that starts with the computer
- The service uses its own limited Windows account, and only it and administrators can read the settings folder
- The installer adds a Windows Firewall rule and trusts the app's own certificate on that computer
- Installing a newer version keeps all dashboards and settings, and uninstalling asks before deleting them
- Start menu shortcuts to open the admin page, check the PRTG connection, reset the admin password and restore the self-signed certificate

## 0.0.12 (2026-12-24)

- The approved dashboards and admin pages now run on live PRTG readings
- If the connection is lost, the last readings stay up with a clear notice of how old they are
- Alerts: banner and sound for new problems, following each dashboard's alert settings
- Charts use PRTG's own 24-hour history, with a choice of channel in the sensor details
- Adding a sensor shows what PRTG calls that ID, or that it doesn't exist
- The PRTG server is tested before new settings are saved, and asks before trusting its certificate
- Admin password can be changed on the Web Access page
- Open screens reload themselves after an update

## 0.0.11 (2026-12-24)

- First version of the server for Windows: reads PRTG once for all dashboards and keeps the last readings if PRTG stops answering
- The PRTG API key and certificate keys are stored encrypted and never sent to a browser
- HTTPS with the 47-day self-signed certificate and certificate upload, on a port that can change without a restart
- Admin password, created on the computer where the app is installed
- Your existing sensor lists are built in as the first dashboard, without the made-up sample link
- Connection check that tests your PRTG server and writes a report

## 0.0.10 (2026-12-24)

- Add sensor: the location list now holds every location from all sections, and your choice stays when you change the section or type
- Locations are shared by all sections: rename one and it changes everywhere, or give two the same name to join them
- Internet circuits now ask for a location and a provider
- Admin menu redesigned, with Admin Settings, Dashboards and each dashboard's settings clearly separate
- Shorter, broader menu names in title case; the refresh interval moved from Alerts to Display

## 0.0.9 (2026-12-24)

- Click a dashboard's title in the admin navigation to fold or unfold its settings
- New summary tile that counts only the sensors on that dashboard
- Status tiles page: turn the summary tile and the All PRTG sensors tile on or off for each dashboard

## 0.0.8 (2026-12-24)

- Several dashboards on one PRTG server, each with its own page address, title, sensors, locations, links, types and alerts
- One /admin page controls every dashboard, with add, copy and remove
- The Admin link is gone from the dashboards
- Sections with no sensors are hidden, and the rest fill the space
- Version number and version history in Admin

## 0.0.7 (2026-12-24)

- Built-in certificate lasts 47 days and renews a week before it expires
- Root certificate download, so computers only need to trust the app once

## 0.0.6 (2026-12-24)

- HTTP redirect removed
- One HTTPS port, chosen during installation and changeable in Admin

## 0.0.5 (2026-12-24)

- HTTPS page in Admin, with a self-signed certificate and certificate upload

## 0.0.4 (2026-12-24)

- Sample microwave link
- Add link form picks sites from a list and warns about duplicates
- The map moves as few sites as possible when a link is added
- DNS rows shortened to two lines

## 0.0.3 (2026-12-24)

- Sites with a single link no longer sit on other links
- DNS section leads with the DNS name
- Dashboard title and subtitle can be changed in Admin
- Choosing from a menu no longer closes the Add sensor window

## 0.0.2 (2026-12-24)

- 24-hour clock and charts in local time
- Microwave map laid out so links don't cross
- DNS resolution section

## 0.0.1 (2026-12-24)

- First mockup of the dashboard and admin pages
