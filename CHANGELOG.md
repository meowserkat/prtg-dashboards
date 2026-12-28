# PRTG Dashboards: changelog

Each change gets the next 0.0.x number. Versions 0.0.1 to 0.0.7 were numbered afterwards; versioned source copies start at 0.0.8. Versions up to 0.0.10 are design mockups.

## 0.0.29 (2026-12-27)

- A sensor can have a server name and a location. Add from device asks for both, and picking a location no longer replaces the server name
- Locations has Make it a server, for a server that was entered as a location. Its sensors keep the name, and it leaves the location list
- A section's edit window can rename the servers in it

## 0.0.28 (2026-12-27)

- Add from device has a Server name field. It starts as the device's name in PRTG, and you can change it or pick a name already in use

## 0.0.27 (2026-12-27)

- The Sensors page has Add from device: type a PRTG device ID, tick the sensors you want, and add them together to one section and location. Internet circuits and links still use their own forms

## 0.0.26 (2026-12-27)

- Fixed: a microwave link with more than two sensors could show as up while one of its radios was down. A link now always shows its own two radios, and the sensor form only offers links with a radio missing
- Fixed: the problems tile said All Clear while an acknowledged sensor was still down. It now says Nothing New Is Down and how many are acknowledged
- Fixed: renaming a location lost the name of the other site on a link with only one radio left
- Large microwave maps no longer freeze the page: arranging them stops after about two seconds
- If the computer's main IP address changed, running the installer again makes a certificate for the new address. Other computers then have to trust the new root certificate
- "Check PRTG connection" no longer reports on made-up sample sensors, only on the connection and the sensor totals
- Removed 53 unused source files and two unused packages

## 0.0.25 (2026-12-26)

- The bare address, without a dashboard's name, shows a plain page instead of the first dashboard. The page doesn't name the app or list any dashboards, so screens and bookmarks that use the bare address need the dashboard's full address, such as /dashboard1.html
- A request for readings without a dashboard's name is refused, where it used to return the first dashboard
- The installer can be built on Windows too

## 0.0.24 (2026-12-25)

- The Microwave Links and Network Map admin pages have zoom in, zoom out and reset buttons, zoom with the mouse wheel, and pan by dragging the background
- The size of the map's tile on the dashboard can be changed on those pages by dragging its edges or corner, and it is the same size setting as on Tile Layout

## 0.0.23 (2026-12-25)

- The SCADA tile no longer lists sensors under its squares; the marked squares and the highlight show which ones need a look
- Internet Circuits, Microwave Links and Network Map have the highlight switches for Down, Warning, Unusual and Paused on their own pages, as well as under Sections

## 0.0.22 (2026-12-25)

- New Tile Layout page for each dashboard: a preview of the dashboard where tiles are dragged to any place and resized, with the other tiles making room
- On that page, Trim empty space makes every section only as tall as its content, Undo takes back a change, and Arrange automatically returns to the standard arrangement
- Rows that said only Unusual, Warning or Down now show the current reading next to it, such as Unusual 56 ms
- The arrangement is part of a dashboard's export file and of a copied dashboard

## 0.0.21 (2026-12-25)

- A section's tile is highlighted when one of its sensors is down, in warning, unusual or paused, and each of the four can be turned off per section
- The Servers page is gone: servers are renamed in the settings of the Domain Controllers and DNS Resolution sections
- Locations and Internet Circuits: the rows sit close together, and a long speed no longer wraps onto a second line
- The two sensor count tiles have more room: a slimmer gauge, and the counts in two columns
- Every row is only as tall as its content, so the lower tiles have no empty strip at the bottom

## 0.0.20 (2026-12-24)

- The problems tile and the sensor count tiles have the same size on every dashboard, whatever else is on it
- A sensor can be added or saved without a location
- The points of the Microwave Links and Network Map can be dragged into place on their admin pages, and arranged automatically again
- On a dashboard both maps zoom with the mouse wheel, pan by dragging, and have a home button that resets the view
- The clock shows seconds

## 0.0.19 (2026-12-24)

- Sections page in each dashboard's menu: add sections of your own with squares or a list, rename any section, and remove or bring back the built-in ones
- Tile names start with capital letters
- The Locations tile shows how many sensors are down at a location instead of the name of one of them

## 0.0.18 (2026-12-24)

- Microwave Links, Internet Circuits and Servers are pages of their own in each dashboard's menu, no longer a dropdown under Locations
- Circuit and server sensors can be added from their own pages
- Network links: each side has a location that narrows its list of points, and with no location chosen every point is listed
- Network links: the microwave radios can be picked as points too

## 0.0.17 (2026-12-24)

- New Network Map section: link any two points of your network, and the dashboard draws them on a map of their own, apart from the microwave links
- Network Map page in each dashboard's settings, where a point can be picked from the dashboard's sensors or typed in, and renamed on all its links at once
- The dashboard fits a wide browser window without scrolling: the top row uses the height that is left
- The sensors down tile has a smaller title and closer rows, and lists every problem with scrolling inside the tile

## 0.0.16 (2026-12-24)

- Fixed: opening the admin page at the end of the installation, or from the Start menu, went to port 443 instead of the port you chose

## 0.0.15 (2026-12-24)

- Export and Import in the admin menu: save one, several or all dashboards to a file, and load them here or on another computer
- The file never has the PRTG address, API key, passwords or certificates in it
- An import shows what is in the file first, adds dashboards as new, and only replaces one you pick

## 0.0.14 (2026-12-24)

- The service uses a built-in Windows account that a domain policy can't block, so it starts on computers where the policy limits "Log on as a service"
- If the service can't start, the installer says why: a security policy, security software, or the last line of its log
- The installer refuses a settings folder that an administrator didn't make, and Windows only trusts a certificate made for this computer
- "Open in PRTG" is only for people signed in as admin, so viewers can't learn the PRTG address
- The PRTG API key is never put in a web address unless you turn that on for an older PRTG version
- "Check PRTG connection" saves its report on the desktop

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
