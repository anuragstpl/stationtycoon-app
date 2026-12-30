// Hooks for the emulator smoke test and store screenshots.
import { core } from "./kit/core";
import { go, wait } from "./kit/ui";
import { stationScreen, titleScreen } from "./screens";

type W = Window & Record<string, any>;
async function until(f: () => boolean, ms = 15000) {
  const t = Date.now();
  while (Date.now() - t < ms) {
    if (f()) return true;
    await wait(100);
  }
  return false;
}
const text = () => (document.querySelector("#app .screen") as HTMLElement | null)?.innerText.slice(0, 400) ?? "";

export function installTestHooks(): void {
  const w = window as W;
  w.__g = {
    core,
    text,
    go: { title: () => go(titleScreen()), station: () => go(stationScreen()) },
    /** Opens the station and buys the best-value upgrade `n` times (money permitting). */
    async play(n = 10, gap = 200) {
      go(stationScreen());
      if (!(await until(() => !!w.__station?.state))) return "no station";
      document.querySelectorAll<HTMLElement>(".sheet-wrap").forEach((s) => s.click());
      for (let i = 0; i < n; i++) {
        const st = w.__station.state;
        const opts: Array<[string, number, number]> = [];
        for (const k of ["platform", "coaches", "signals", "fare"]) if (st.prices[k] !== null && st.prices[k] <= st.money) opts.push([k, 0, st.gains[k] / st.prices[k]]);
        st.stalls.forEach((s: any, j: number) => s.price !== null && s.price <= st.money && opts.push(["stall", j, (s.gain || 1e-9) / s.price]));
        if (!opts.length) break;
        opts.sort((a, b) => b[2] - a[2]);
        await w.__station.buy(opts[0][0], opts[0][1]);
        await wait(gap);
      }
      return text();
    },
  };
}
