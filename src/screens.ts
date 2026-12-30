// Screens: the title (the station running behind the card), the station with its upgrade
// panel, away earnings, moving up, settings.
import { core } from "./kit/core";
import { icon } from "./kit/icons";
import { rewardedReady, showRewarded } from "./kit/native";
import { askIfDue, noteGoodMoment } from "./kit/review";
import { settingsScreen } from "./kit/settings";
import { sfx, vibrate } from "./kit/sound";
import { go, h, sheet, toast, type Screen } from "./kit/ui";
import { Loop } from "./kit/loop";
import { StationView } from "./station";

interface StallInfo {
  id: string;
  name: string;
  level: number;
  price: number | null;
  income: number;
  gain: number;
  busy: number;
}
export interface State {
  money: number;
  rate: number;
  baseRate: number;
  rush: number;
  platforms: number;
  coaches: number;
  coachCount: number;
  signals: number;
  fare: number;
  capacity: number;
  interval: number;
  pax: number;
  ticket: number;
  stalls: StallInfo[];
  prices: Record<"platform" | "coaches" | "signals" | "fare", number | null>;
  gains: Record<"platform" | "coaches" | "signals" | "fare", number>;
  station: { index: number; name: string; need: number | null; earned: number; next: string | null; mult: number; nextMult: number };
  away: { money: number; mins: number };
  trains: number;
  earnedAll: number;
}

const PRIVACY = "https://anuragstpl.github.io/stationtycoon/privacy/";

export function fmt(v: number): string {
  const u: Array<[string, number]> = [["Qa", 1e15], ["T", 1e12], ["B", 1e9], ["M", 1e6], ["K", 1e3]];
  for (const [s, k] of u) {
    if (v >= k) {
      const x = v / k;
      return (x < 10 ? x.toFixed(2) : x < 100 ? x.toFixed(1) : x.toFixed(0)) + s;
    }
  }
  return v < 10 ? (Math.round(v * 10) / 10).toString() : Math.floor(v).toString();
}

const S = (d: string, size = 22) =>
  `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
const coin = `<svg width="22" height="22" viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="10" fill="#FFC531" stroke="#B8860B" stroke-width="1.6"/><circle cx="12" cy="12" r="6" fill="none" stroke="#B8860B" stroke-width="1.4"/></svg>`;
const ic = {
  train: S('<rect x="5" y="3" width="14" height="13" rx="3"/><path d="M5 10h14M9 19l-2 2M15 19l2 2M8.5 13h.01M15.5 13h.01"/>'),
  stall: S('<path d="M3 9l2-5h14l2 5M3 9h18v2a3 3 0 0 1-6 0 3 3 0 0 1-6 0 3 3 0 0 1-6 0zM5 13v7h14v-7"/>'),
  station: S('<path d="M3 21h18M5 21V10l7-6 7 6v11M10 21v-5h4v5"/><circle cx="12" cy="10" r="1.5"/>'),
  coaches: S('<rect x="2" y="7" width="9" height="9" rx="2"/><rect x="13" y="7" width="9" height="9" rx="2"/><path d="M11 12h2"/>', 26),
  signals: S('<rect x="8" y="2" width="8" height="14" rx="3"/><circle cx="12" cy="6" r="1.5"/><circle cx="12" cy="11" r="1.5"/><path d="M12 16v6"/>', 26),
  fare: S('<path d="M4 7h16v4a2 2 0 0 0 0 4v4H4v-4a2 2 0 0 0 0-4z"/><path d="M14 7v12" stroke-dasharray="2 2"/>', 26),
  platform: S('<path d="M2 18h20M4 14h16M6 14V8h12v6M9 8V5h6v3"/>', 26),
  rush: S('<path d="M13 2L4 14h7l-1 8 9-12h-7z"/>', 20),
};
const STALL_ICON: Record<string, string> = { chai: "☕", samosa: "🥟", books: "📚", juice: "🧃", sweets: "🍬", dining: "🍽️" };

function webglOk(): boolean {
  try {
    const c = document.createElement("canvas");
    return !!(c.getContext("webgl2") || c.getContext("webgl"));
  } catch {
    return false;
  }
}

const look = (s: State) => ({ platforms: s.platforms, coachCount: s.coachCount, interval: s.interval, stalls: s.stalls.map((x) => ({ id: x.id, level: x.level })), station: s.station.index, rush: s.rush > 0 });

// ---- title --------------------------------------------------------------------------------

export function titleScreen(): Screen {
  let view: StationView | null = null;
  let loop: Loop | null = null;
  return {
    banner: true,
    render() {
      return h("div", { class: "screen title" },
        h("div", { class: "title-stage" }, h("canvas", { id: "demo" })),
        h("div", { class: "title-top" }, h("div", { class: "grow" }), h("button", { class: "icon-btn glass", "aria-label": "Settings", html: icon.gear, onclick: () => go(settings()) })),
        h("div", { class: "spacer" }),
        h("div", { class: "title-card" },
          h("div", { class: "logo" }, h("span", { class: "l1" }, "Station"), h("span", { class: "l2" }, "Tycoon")),
          h("p", { class: "tag", id: "title-tag" }, "Trains, crowds and chai. Build the busiest station on the line."),
          h("button", { class: "btn primary wide big", id: "btn-play", onclick: () => go(stationScreen()) }, h("span", { html: icon.play }), " Open the station"),
          h("div", { class: "row stats", id: "title-stats" }),
        ),
      );
    },
    async mounted(root) {
      const st = await core<State>("state", { now: Date.now() });
      root.querySelector("#title-stats")!.append(h("span", {}, h("b", {}, st.station.name)), h("span", {}, h("b", {}, fmt(st.rate)), " a second"), h("span", {}, h("b", {}, fmt(st.trains)), " trains"));
      if (!webglOk()) return;
      view = new StationView(root.querySelector<HTMLCanvasElement>("#demo")!);
      const card = root.querySelector<HTMLElement>(".title-card")!;
      view.setInsets(60, card.getBoundingClientRect().height + 20);
      view.setLook(look(st));
      loop = new Loop((dt) => view?.step(dt));
      loop.start();
    },
    leave() {
      loop?.stop();
      view?.dispose();
    },
  };
}

function settings(): Screen {
  return settingsScreen({
    about: "Station Tycoon. Run a railway station: longer trains, more platforms and busier stalls, then move up the line to bigger stations. Made by AIPATH DIGINEXT.",
    privacy: PRIVACY,
    onReset: async () => void (await core("reset", { now: Date.now() })),
    back: () => go(titleScreen()),
    backIcon: icon.back,
  });
}

// ---- the station --------------------------------------------------------------------------

type Tab = "trains" | "stalls" | "station";

export function stationScreen(): Screen {
  let view: StationView | null = null;
  let loop: Loop | null = null;
  let st: State;
  let syncedAt = 0;
  let root: HTMLElement;
  let tab: Tab = "trains";
  let syncTimer = 0;
  let busy = false;

  const money = () => (st ? st.money + (st.rate * (Date.now() - syncedAt)) / 1000 : 0);

  async function refresh(s?: State): Promise<void> {
    st = s ?? (await core<State>("state", { now: Date.now() }));
    syncedAt = Date.now();
    view?.setLook(look(st));
    drawPanel();
    drawTop();
  }

  async function buy(what: string, id = 0): Promise<void> {
    if (busy) return;
    busy = true;
    try {
      const s = await core<State>("buy", { what, id, now: Date.now() });
      sfx.coin();
      vibrate(10);
      if (what === "platform" || (what === "stall" && s.stalls[id].level === 1)) {
        sfx.great();
        noteGoodMoment(1);
        toast(what === "platform" ? `Platform ${s.platforms} is open!` : `${s.stalls[id].name} is open!`);
      }
      await refresh(s);
    } catch (e) {
      sfx.bad();
      toast(String((e as Error).message || e));
    } finally {
      busy = false;
    }
  }

  function drawTop(): void {
    const s = st;
    root.querySelector("#rate")!.textContent = `+${fmt(s.rate)} a second`;
    const chip = root.querySelector<HTMLElement>("#station-chip")!;
    chip.textContent = s.station.name;
    const r = root.querySelector<HTMLButtonElement>("#btn-rush")!;
    if (s.rush > 0) {
      r.classList.add("on");
      r.querySelector("span.t")!.textContent = `${Math.floor(s.rush / 60)}:${String(Math.floor(s.rush % 60)).padStart(2, "0")}`;
    } else {
      r.classList.remove("on");
      r.querySelector("span.t")!.textContent = "2× rush";
    }
  }

  const row = (iconHtml: string, name: string, level: string, note: string, price: number | null, onBuy: () => void, id: string) => {
    const can = price !== null && money() >= price;
    return h("div", { class: "up-row" },
      h("div", { class: "up-ic", html: iconHtml }),
      h("div", { class: "grow" }, h("b", {}, name, h("small", {}, level)), h("span", { class: "note" }, note)),
      price === null
        ? h("span", { class: "maxed" }, "Max")
        : h("button", { class: `buy ${can ? "can" : ""}`, id, "data-price": String(price), onclick: onBuy }, h("span", { html: coin }), fmt(price)),
    );
  };

  function drawPanel(): void {
    const s = st;
    const body = root.querySelector("#panel-body")!;
    root.querySelectorAll<HTMLElement>(".tab").forEach((t) => t.classList.toggle("on", t.dataset.tab === tab));
    const plus = (g: number) => (g > 0 ? `+${fmt(g)}/s` : "");
    if (tab === "trains") {
      body.replaceChildren(
        row(ic.coaches, "Longer trains", `Lv ${s.coaches}`, `${Math.round(s.capacity)} passengers a train · ${plus(s.gains.coaches)}`, s.prices.coaches, () => void buy("coaches"), "buy-coaches"),
        row(ic.signals, "Faster signals", `Lv ${s.signals}`, `A train every ${s.interval.toFixed(1)} s · ${plus(s.gains.signals)}`, s.prices.signals, () => void buy("signals"), "buy-signals"),
        row(ic.fare, "Ticket price", `Lv ${s.fare}`, `${fmt(s.ticket)} a ticket · ${plus(s.gains.fare)}`, s.prices.fare, () => void buy("fare"), "buy-fare"),
        row(ic.platform, "New platform", `${s.platforms} of 6`, s.prices.platform === null ? "Every platform is open" : `More trains · ${plus(s.gains.platform)}`, s.prices.platform, () => void buy("platform"), "buy-platform"),
      );
    } else if (tab === "stalls") {
      body.replaceChildren(
        ...s.stalls.map((x, i) =>
          row(
            `<span class="emo">${STALL_ICON[x.id] ?? "🏪"}</span>`,
            x.name,
            x.level ? `Lv ${x.level}` : "Closed",
            x.level ? `${fmt(x.income)}/s · ${Math.round(x.busy * 100)}% busy · ${plus(x.gain)}` : `Open it: ${plus(x.gain)}`,
            x.price,
            () => void buy("stall", i),
            `buy-stall-${x.id}`,
          ),
        ),
      );
    } else {
      const need = s.station.need;
      const pct = need ? Math.min(1, s.station.earned / need) : 1;
      body.replaceChildren(
        h("div", { class: "move-card" },
          h("b", {}, s.station.name),
          h("span", { class: "note" }, `Earnings ×${s.station.mult} from stations behind you · ${fmt(s.trains)} trains so far`),
          need
            ? h("div", { class: "col", style: { gap: "6px", marginTop: "10px" } },
                h("div", { class: "prog" }, h("i", { style: { width: `${pct * 100}%` } })),
                h("span", { class: "note" }, `Earn ${fmt(need)} here to move up to ${s.station.next} (${fmt(s.station.earned)} so far)`),
                h("button", { class: `btn ${pct >= 1 ? "primary" : ""} wide`, id: "btn-move", disabled: pct < 1, onclick: () => void moveUp() }, pct >= 1 ? `Move to ${s.station.next}` : "Keep earning"),
              )
            : h("p", { class: "note" }, "This is the top of the line. Well done, station master!"),
        ),
      );
    }
  }

  async function moveUp(): Promise<void> {
    const s = st;
    const v = await sheet(h("div", { class: "col" }, h("h2", {}, `Move to ${s.station.next}?`), h("p", {}, `You start a new station from scratch, with earnings ×${s.station.nextMult} for good.`)), [
      { label: "Move up", value: "yes", kind: "primary" },
      { label: "Not yet", value: "no" },
    ]);
    if (v !== "yes") return;
    const ns = await core<State>("move", { now: Date.now() });
    sfx.great();
    noteGoodMoment(2);
    toast(`Welcome to ${ns.station.name}!`);
    await refresh(ns);
    askIfDue(3);
  }

  async function rush(): Promise<void> {
    if (st.rush > 0) return toast("Rush hour is on!");
    if (!rewardedReady()) return toast("No video right now. Try again in a moment.");
    const v = await sheet(h("div", { class: "col" }, h("h2", {}, "Rush hour"), h("p", {}, "Watch a short video for twice the money for three minutes.")), [
      { label: "Watch video", value: "yes", kind: "reward" },
      { label: "Not now", value: "no" },
    ]);
    if (v !== "yes") return;
    if (!(await showRewarded())) return toast("The video didn't finish, so no rush hour this time");
    await refresh(await core<State>("rush", { now: Date.now() }));
    sfx.whistle();
  }

  async function away(): Promise<void> {
    if (st.away.money <= 0) return;
    const canDouble = rewardedReady();
    const v = await sheet(
      h("div", { class: "col center-t" }, h("div", { class: "big-emo" }, "🚂"), h("h2", {}, "While you were away"), h("p", {}, `Your station earned ${fmt(st.away.money)} in ${st.away.mins} minutes.`)),
      [...(canDouble ? [{ label: `Collect ${fmt(st.away.money * 2)} with a video`, value: "double", kind: "reward" }] : []), { label: `Collect ${fmt(st.away.money)}`, value: "one", kind: canDouble ? "" : "primary" }],
    );
    let double = false;
    if (v === "double") double = await showRewarded();
    const r = await core<{ got: number; state: State }>("collect", { double, now: Date.now() });
    sfx.coin();
    toast(`+${fmt(r.got)}`);
    await refresh(r.state);
  }

  const onTap = async (e: PointerEvent) => {
    if (!view) return;
    const p = view.tapAt(e.clientX, e.clientY);
    if (!p) return;
    const r = await core<{ got: number }>("tap", { now: Date.now() });
    if (r.got > 0) {
      sfx.coin();
      const el = h("div", { class: "pop", style: { left: `${p.x}px`, top: `${p.y}px` } }, `+${fmt(r.got)}`);
      root.append(el);
      setTimeout(() => el.remove(), 900);
      await refresh();
    }
  };

  return {
    banner: false,
    render() {
      root = h("div", { class: "screen play game" },
        h("canvas", { id: "stage" }),
        h("div", { class: "hud" },
          h("button", { class: "icon-btn glass", "aria-label": "Back", html: icon.back, onclick: () => go(titleScreen()) }),
          h("div", { class: "grow money" }, h("div", { class: "row m1" }, h("span", { html: coin }), h("b", { id: "money" }, "0")), h("small", { id: "rate" }, "")),
          h("button", { class: "rush", id: "btn-rush", onclick: () => void rush() }, h("span", { html: ic.rush }), h("span", { class: "t" }, "2× rush")),
        ),
        h("div", { class: "chip", id: "station-chip" }, ""),
        h("div", { class: "panel", id: "panel" },
          h("div", { class: "tabs" },
            ...(["trains", "stalls", "station"] as Tab[]).map((t) =>
              h("button", { class: "tab", "data-tab": t, onclick: () => ((tab = t), sfx.tap(), drawPanel()) }, h("span", { html: t === "trains" ? ic.train : t === "stalls" ? ic.stall : ic.station }), t === "trains" ? "Trains" : t === "stalls" ? "Stalls" : "Station"),
            ),
          ),
          h("div", { class: "panel-body", id: "panel-body" }),
        ),
      );
      return root;
    },
    async mounted() {
      await refresh();
      if (webglOk()) {
        view = new StationView(root.querySelector<HTMLCanvasElement>("#stage")!);
        const placeView = () => view?.setInsets(110, root.querySelector<HTMLElement>("#panel")!.getBoundingClientRect().height);
        placeView();
        new ResizeObserver(placeView).observe(root.querySelector("#panel")!);
        view.setLook(look(st));
        root.querySelector("#stage")!.addEventListener("pointerdown", (e) => void onTap(e as PointerEvent));
      }
      (window as any).__station = { refresh, buy, get state() { return st; } };
      let t = 0;
      loop = new Loop((dt) => {
        view?.step(dt);
        t += dt;
        // money ticks up between syncs
        (root.querySelector("#money") as HTMLElement).textContent = fmt(money());
        root.querySelectorAll<HTMLButtonElement>(".buy").forEach((b) => b.classList.toggle("can", money() >= Number(b.dataset.price)));
        if (t > 1 && st.rush > 0) {
          st.rush = Math.max(0, st.rush - t);
          drawTop();
          t = 0;
        }
      });
      loop.start();
      syncTimer = window.setInterval(() => void refresh(), 5000);
      void away();
    },
    leave() {
      loop?.stop();
      view?.dispose();
      clearInterval(syncTimer);
      (window as any).__station = null;
    },
    back: () => (go(titleScreen()), true),
  };
}
