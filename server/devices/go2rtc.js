// go2rtc turns the cameras' RTSPS streams into video a browser can play (WebRTC, or MSE over a
// WebSocket). The hub tells go2rtc which cameras to carry; browsers reach go2rtc through Caddy.

/** The go2rtc stream name for a camera. */
export const streamName = (cameraId) => `hh_${cameraId}`;

/** @param api go2rtc's API address as the server reaches it, e.g. http://127.0.0.1:1984/video */
export function go2rtcClient(api, fetchImpl = fetch) {
  const root = api.replace(/\/+$/, "");
  return {
    /** Add (or replace) a stream. */
    async put(name, src) {
      const res = await fetchImpl(`${root}/api/streams?name=${encodeURIComponent(name)}&src=${encodeURIComponent(src)}`, { method: "PUT" });
      if (!res.ok) throw new Error(`go2rtc: HTTP ${res.status}`);
    },
  };
}
