# Lights, thermostat and camera popups

Added in December 2026 from the vault note `Projects/House Hub/Future Features.md`. Three features:

1. **Lights** (`#/rooms`): one card per room, showing the room's temperature, its lights (tap to switch, slider to dim) and the thermostat setpoint if it has one. Rooms are grouped by an optional floor name. This is a simple grid for now; a real floor plan can come later.
2. **Thermostat** (`#/thermostat`): current temperature, setpoint (− / +), mode and fan for each Home Assistant `climate` entity. Until the mini-split is connected, the page says no thermostat is connected yet.
3. **Camera popups**: when a chosen UniFi Protect camera sees a person (or a doorbell rings), every open House Hub screen shows that camera over whatever page is open. The popup closes 60 s after the last detection, or with ✕. Live video when go2rtc is set up and the camera's stream is on; otherwise a fresh snapshot every second.

## Who can do what

| | Home Wi-Fi (`house.lan`, port 3222) | Outside access (port 3223) |
|---|---|---|
| Switch lights, change the thermostat | Housekeeper and family views | Not offered |
| Set up rooms (`#/rooms/setup`) and choose popup cameras (Settings → Cameras) | Family view | Not offered |
| Camera popups | Every screen, unless turned off on that device | Not offered |

Lights and cameras are blocked on the outside-access port by `lanOnly` in `server/access.js` (`/api/house`, `/api/cameras`, `/api/events`), and Caddy only serves `/video` on `house.lan`. Thermostat changes are written to History; light switches are not (they would drown everything else).

Test mode never touches real devices: the sandbox app has no devices, so lights and thermostats show as not set up there.

**The heat lamp** (`Heat_Light`) and the closet motion sensor (`Motion_Closet1`) are openHAB Switch items, so they show up in the setup list. Don't put them in a room: the heat lamp is a safety device in the home agent's classification, and the motion sensor isn't a light.

## Where the data comes from

Each source is optional and is turned on by its settings in `.env` (`deploy/env.example`). Anything not set up is simply not shown.

| Source | Settings | Used for |
|---|---|---|
| openHAB 2.4 at `10.44.10.128:8080` | `OPENHAB_URL` | All the Z-Wave lights (Switch and Dimmer items). No login on the LAN |
| Home Assistant at `10.44.10.177:8123` | `HA_URL`, `HA_TOKEN` | `light.*`/`switch.*` (e.g. Christmas lights, nursery fan light), `climate.*` (the mini-split once it has its ESP32/CN105 adapter), temperature sensors |
| UniFi Protect on the gateway `10.44.10.1` | `PROTECT_URL`, `PROTECT_API_KEY` | Camera list, snapshots, the event feed (`/subscribe/events`, a WebSocket) that reports person detections |
| go2rtc on pi5-server | `GO2RTC_API` (default public path `/video`, `GO2RTC_PUBLIC`) | Live video: RTSPS from Protect → WebRTC (or MSE over the WebSocket) in the browser |

The hub only stores which room each light belongs to (`rooms`, `room_lights`) and which cameras pop up (`cameras`), in migration `007_smart_home.sql`. Device state is always read live, cached for 1.5 s.

### How a popup happens

1. `server/devices/protect.js` keeps a WebSocket open to Protect's event feed and reconnects every 5 s if it drops.
2. A `smartDetectZone`/`smartDetectLine` event with `person` (or a `ring`) for a camera marked "Pop up" is sent to every open screen over Server-Sent Events (`GET /api/events`).
3. `web/src/components/CameraPopup.tsx` shows snapshots (`/api/cameras/:id/snapshot`, proxied from Protect) straight away. It also loads go2rtc's own player (`/video/video-rtc.js`, the same `VideoRTC` class the baby monitor uses) and hides the snapshots once video frames arrive.
4. The hub registers each popup camera's stream in go2rtc (`PUT /api/streams`, name `hh_<camera id>`, source `rtspx://10.44.10.1:7441/<alias>`) at start-up and whenever the popup choice changes. go2rtc saves them into its config file.

Only cameras whose **RTSPS stream is turned on in Protect** can have live video. As of 2026-12-07 that is only the two baby-monitor cameras (G6 Instant, G6 Mini Dome). The G6 180, the two G6 Turrets and the AI Turret show snapshots until their streams are turned on (H.264, medium quality: the baby monitor found that H.265 plays as a black screen in Chrome). None of the cameras is a doorbell, and none is named for its location. Name them in Settings → Cameras (e.g. "Front door"), where each one shows a snapshot so you can tell which is which.

## Setting it up on pi5-server

Things only sysmgr or Bill can do (UniFi and host changes) are listed in `~/projects/.coder/sysmgr_requests_house-hub.md`.

1. **Settings:** add `OPENHAB_URL`, `PROTECT_URL`, `PROTECT_API_KEY` and `GO2RTC_API=http://127.0.0.1:1984/video` to `/opt/apps/house-hub/.env`. Add `HA_URL`/`HA_TOKEN` once Home Assistant has a token made for House Hub.
2. **go2rtc** (host install by sysmgr): the `go2rtc_linux_arm64` 1.9.14 binary at `/usr/local/bin/go2rtc`, `cp deploy/go2rtc.yaml data/go2rtc.yaml`, unit from `deploy/go2rtc.service`. It listens on 127.0.0.1:1984 under `/video`.
3. **Caddy:** the updated `deploy/house-hub.caddy` sends `/video/*` to go2rtc and everything else to House Hub.
4. **Firewall (optional):** WebRTC wants 8555/tcp+udp from the LAN. Without it, the browser falls back to MSE over the WebSocket through Caddy: still live, about a second behind.
5. **Rooms:** Family view → Lights → Set up rooms. Add rooms (with a floor name to group them), pick each light's room, optionally a short name and a temperature source.
6. **Cameras:** Family view → Settings → Cameras. Name the cameras and turn on "Pop up when someone is seen" for the ones that should interrupt the screens.

## Trying it without the real devices

`test/fake-devices.js` plays openHAB, Home Assistant, Protect (REST and the event WebSocket) and go2rtc in one process. The tests in `test/house.test.js` use it. To click around in a browser, start a server pointed at it (see the `.coder` notes for the script used on 2026-12-07).

## Later

- **Floor plan:** replace the grid with the real layout once there is a sketch of the house.
- **Mini-split:** when the ESP32 + CN105 adapter is in and HA has the `climate` entity, give House Hub an HA token. The Thermostat page and the room temperature then work with no code change.
- **A doorbell** would trigger popups too (`ring` events are already handled).
