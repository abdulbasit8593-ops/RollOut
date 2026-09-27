/** The last known mouse position (screen coords) — pastes land here. */
export const lastMouse = { x: 300, y: 300 };
// guarded so Node code (the key router's tests) can import the position
if (typeof window !== "undefined")
  window.addEventListener("pointermove", (e) => {
    lastMouse.x = e.clientX;
    lastMouse.y = e.clientY;
  });
