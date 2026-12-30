//! Station Tycoon core: the station's economy. Trains bring passengers; every passenger buys
//! a ticket and some stop at the stalls; money comes in every second, and a little while
//! you're away. Upgrades make trains longer and more frequent, stalls busier, and add
//! platforms. When a station has earned enough you can move up to a bigger one, which starts
//! over with a permanent boost.
//!
//! Money is computed from rates, so the screens only draw it: the core is told the time
//! (`now`, ms since 1970) with every command and pays out for the time since the last one.
//!
//! Commands ([`Game::dispatch`]):
//! - `sync {now}` – pays out the time since the last call; long gaps become "away" earnings
//! - `state {now}` – sync, then everything the screens show: money, rates, prices
//! - `buy {what, id?, now}` – platform, coaches, signals, fare, or a stall (`id`) to open/level
//! - `collect {double, now}` – takes the away earnings (doubled after a video)
//! - `rush {now}` – rush hour: twice the money for three minutes (after a video)
//! - `tap {now}` – a tap on the station: a little bonus, a few times a minute
//! - `move {now}` – moves to the next station when this one has earned enough
//! - `reset`

pub mod rng;

use serde::{Deserialize, Serialize};
use serde_json::{json, Value};

pub const MAX_PLATFORMS: u32 = 6;
pub const RUSH_MS: f64 = 180_000.0;
/// Away earnings stop after this long, and pay at this share of the full rate.
pub const AWAY_CAP_MS: f64 = 2.0 * 3600.0 * 1000.0;
pub const AWAY_SHARE: f64 = 0.5;
/// A gap longer than this counts as being away.
pub const AWAY_AFTER_MS: f64 = 60_000.0;

pub struct StallKind {
    pub id: &'static str,
    pub name: &'static str,
    /// Share of passengers who'd buy here.
    pub conv: f64,
    pub price: f64,
    pub open: f64,
}

pub const STALLS: [StallKind; 6] = [
    StallKind { id: "chai", name: "Chai stall", conv: 0.55, price: 2.0, open: 0.0 },
    StallKind { id: "samosa", name: "Samosa cart", conv: 0.4, price: 4.0, open: 600.0 },
    StallKind { id: "books", name: "Book stall", conv: 0.15, price: 18.0, open: 6_000.0 },
    StallKind { id: "juice", name: "Juice bar", conv: 0.3, price: 22.0, open: 60_000.0 },
    StallKind { id: "sweets", name: "Sweet shop", conv: 0.25, price: 90.0, open: 700_000.0 },
    StallKind { id: "dining", name: "Dining car café", conv: 0.2, price: 400.0, open: 9_000_000.0 },
];

pub const STATIONS: [(&str, f64); 6] = [
    ("Village Halt", 2_000_000.0),
    ("Town Junction", 60_000_000.0),
    ("Hill Station", 1_500_000_000.0),
    ("City Central", 40_000_000_000.0),
    ("Coastal Terminus", 1_000_000_000_000.0),
    ("Grand Terminus", f64::INFINITY),
];

const PLATFORM_COST: [f64; 6] = [0.0, 2_500.0, 30_000.0, 400_000.0, 6_000_000.0, 90_000_000.0];

#[derive(Serialize, Deserialize, Clone, Debug)]
#[serde(default)]
pub struct Save {
    pub version: u32,
    pub money: f64,
    pub last: f64,
    pub platforms: u32,
    pub coaches: u32,
    pub signals: u32,
    pub fare: u32,
    /// Level of each stall (0 = not open yet).
    pub stalls: Vec<u32>,
    pub station: u32,
    /// Money earned at this station (for moving up).
    pub earned_here: f64,
    pub earned_all: f64,
    pub away: f64,
    pub away_ms: f64,
    pub rush_until: f64,
    pub last_tap: f64,
    pub taps_in_window: u32,
    pub trains: u64,
}

impl Default for Save {
    fn default() -> Self {
        Save {
            version: 1,
            money: 0.0,
            last: 0.0,
            platforms: 1,
            coaches: 0,
            signals: 0,
            fare: 0,
            stalls: {
                let mut v = vec![0; STALLS.len()];
                v[0] = 1;
                v
            },
            station: 0,
            earned_here: 0.0,
            earned_all: 0.0,
            away: 0.0,
            away_ms: 0.0,
            rush_until: 0.0,
            last_tap: 0.0,
            taps_in_window: 0,
            trains: 0,
        }
    }
}

pub struct Game {
    pub save: Save,
    dirty: bool,
}

/// Prices grow by a fixed factor each level.
fn grow(base: f64, f: f64, level: u32) -> f64 {
    (base * f.powi(level as i32)).round()
}

impl Save {
    /// Passengers on each train.
    pub fn capacity(&self) -> f64 {
        24.0 + 10.0 * self.coaches as f64
    }
    /// Seconds between trains on each platform.
    pub fn interval(&self) -> f64 {
        (22.0 / (1.0 + 0.09 * self.signals as f64)).max(5.0)
    }
    pub fn pax_per_sec(&self) -> f64 {
        self.platforms as f64 * self.capacity() / self.interval()
    }
    pub fn ticket(&self) -> f64 {
        1.0 + 0.6 * self.fare as f64
    }
    /// Permanent boost from stations moved up from.
    pub fn station_mult(&self) -> f64 {
        1.0 + 1.0 * self.station as f64
    }
    /// Customers a second a stall can serve at a level.
    pub fn serve(level: u32) -> f64 {
        if level == 0 {
            0.0
        } else {
            1.2 + 0.55 * level as f64
        }
    }
    pub fn stall_income(&self, i: usize) -> f64 {
        let l = self.stalls[i];
        if l == 0 {
            return 0.0;
        }
        let k = &STALLS[i];
        let sales = (self.pax_per_sec() * k.conv).min(Self::serve(l));
        sales * k.price * (1.0 + 0.12 * (l - 1) as f64)
    }
    /// Money a second at the full rate (no rush hour).
    pub fn rate(&self) -> f64 {
        let tickets = self.pax_per_sec() * self.ticket();
        let stalls: f64 = (0..STALLS.len()).map(|i| self.stall_income(i)).sum();
        (tickets + stalls) * self.station_mult()
    }
    pub fn rush(&self, now: f64) -> bool {
        now < self.rush_until
    }

    pub fn price(&self, what: &str, id: usize) -> Option<f64> {
        let m = 1.0 + 0.5 * self.station as f64;
        let p = match what {
            "platform" => {
                if self.platforms >= MAX_PLATFORMS {
                    return None;
                }
                PLATFORM_COST[self.platforms as usize]
            }
            "coaches" => {
                if self.coaches >= 60 {
                    return None;
                }
                grow(40.0, 1.16, self.coaches)
            }
            "signals" => {
                if self.interval() <= 5.0 {
                    return None;
                }
                grow(70.0, 1.2, self.signals)
            }
            "fare" => grow(25.0, 1.15, self.fare),
            "stall" => {
                let k = STALLS.get(id)?;
                let l = self.stalls[id];
                if l == 0 {
                    k.open
                } else if l >= 60 {
                    return None;
                } else {
                    grow((k.open.max(150.0)) * 0.1 + 15.0, 1.14, l)
                }
            }
            _ => return None,
        };
        Some((p * m).round())
    }
}

pub fn fmt(v: f64) -> String {
    for (u, s) in [("Qa", 1e15), ("T", 1e12), ("B", 1e9), ("M", 1e6), ("K", 1e3)] {
        if v >= s {
            let x = v / s;
            return if x < 10.0 { format!("{x:.2}{u}") } else if x < 100.0 { format!("{x:.1}{u}") } else { format!("{x:.0}{u}") };
        }
    }
    format!("{v:.0}")
}

impl Game {
    pub fn load(json: Option<&str>) -> Game {
        let mut save: Save = json.and_then(|j| serde_json::from_str(j).ok()).unwrap_or_default();
        if save.stalls.len() < STALLS.len() {
            save.stalls.resize(STALLS.len(), 0);
        }
        if save.platforms == 0 {
            save.platforms = 1;
        }
        save.version = 1;
        Game { save, dirty: false }
    }

    pub fn to_json(&self) -> String {
        serde_json::to_string(&self.save).unwrap()
    }

    pub fn take_dirty(&mut self) -> bool {
        std::mem::take(&mut self.dirty)
    }

    fn earn(&mut self, v: f64) {
        let s = &mut self.save;
        s.money += v;
        s.earned_here += v;
        s.earned_all += v;
    }

    /// Pays for the time since the last call. A long gap is held as away earnings.
    pub fn sync(&mut self, now: f64) {
        let s = &self.save;
        if s.last <= 0.0 || now <= s.last {
            self.save.last = now.max(self.save.last);
            self.dirty = true;
            return;
        }
        let dt = now - s.last;
        let rate = s.rate();
        if dt > AWAY_AFTER_MS {
            let ms = dt.min(AWAY_CAP_MS);
            self.save.away += rate * AWAY_SHARE * ms / 1000.0;
            self.save.away_ms += ms;
        } else {
            // rush hour pays double for the part of the gap inside it
            let rush_part = (s.rush_until.min(now) - s.last).max(0.0);
            let trains = ((dt / 1000.0) * s.platforms as f64 / s.interval()).round() as u64;
            self.earn(rate * (dt + rush_part) / 1000.0);
            self.save.trains += trains;
        }
        self.save.last = now;
        self.dirty = true;
    }

    fn state(&self, now: f64) -> Value {
        let s = &self.save;
        let (name, need) = STATIONS[(s.station as usize).min(STATIONS.len() - 1)];
        let next = STATIONS.get(s.station as usize + 1).map(|n| n.0);
        let stalls: Vec<Value> = STALLS
            .iter()
            .enumerate()
            .map(|(i, k)| {
                let l = s.stalls[i];
                let mut up = s.clone();
                up.stalls[i] = l + 1;
                json!({
                    "id": k.id, "name": k.name, "level": l, "price": s.price("stall", i),
                    "income": s.stall_income(i) * s.station_mult(),
                    "gain": (up.rate() - s.rate()).max(0.0),
                    "busy": if l > 0 { ((s.pax_per_sec() * k.conv) / Save::serve(l)).min(1.0) } else { 0.0 },
                })
            })
            .collect();
        let gain = |f: &dyn Fn(&mut Save)| {
            let mut u = s.clone();
            f(&mut u);
            (u.rate() - s.rate()).max(0.0)
        };
        json!({
            "money": s.money,
            "rate": s.rate() * if s.rush(now) { 2.0 } else { 1.0 },
            "baseRate": s.rate(),
            "rush": if s.rush(now) { (s.rush_until - now) / 1000.0 } else { 0.0 },
            "platforms": s.platforms,
            "coaches": s.coaches,
            "coachCount": 2 + s.coaches / 4,
            "signals": s.signals,
            "fare": s.fare,
            "capacity": s.capacity(),
            "interval": s.interval(),
            "pax": s.pax_per_sec(),
            "ticket": s.ticket(),
            "stalls": stalls,
            "prices": {
                "platform": s.price("platform", 0), "coaches": s.price("coaches", 0),
                "signals": s.price("signals", 0), "fare": s.price("fare", 0),
            },
            "gains": {
                "platform": gain(&|u| u.platforms = (u.platforms + 1).min(MAX_PLATFORMS)),
                "coaches": gain(&|u| u.coaches += 1),
                "signals": gain(&|u| u.signals += 1),
                "fare": gain(&|u| u.fare += 1),
            },
            "station": {"index": s.station, "name": name, "need": if need.is_finite() { json!(need) } else { Value::Null }, "earned": s.earned_here, "next": next, "mult": s.station_mult(), "nextMult": s.station_mult() + 1.0},
            "away": {"money": s.away, "mins": (s.away_ms / 60_000.0).round()},
            "trains": s.trains,
            "earnedAll": s.earned_all,
        })
    }

    pub fn dispatch(&mut self, cmd: &str, args: &Value) -> Result<Value, String> {
        let now = args["now"].as_f64().unwrap_or(self.save.last);
        match cmd {
            "sync" => {
                self.sync(now);
                Ok(json!({"money": self.save.money}))
            }
            "state" => {
                self.sync(now);
                Ok(self.state(now))
            }
            "buy" => {
                self.sync(now);
                let what = args["what"].as_str().unwrap_or("");
                let id = args["id"].as_u64().unwrap_or(0) as usize;
                let p = self.save.price(what, id).ok_or("Nothing more to buy there")?;
                if self.save.money + 1e-6 < p {
                    return Err("Not enough money yet".into());
                }
                let s = &mut self.save;
                s.money -= p;
                match what {
                    "platform" => s.platforms += 1,
                    "coaches" => s.coaches += 1,
                    "signals" => s.signals += 1,
                    "fare" => s.fare += 1,
                    _ => s.stalls[id] += 1,
                }
                self.dirty = true;
                Ok(self.state(now))
            }
            "collect" => {
                self.sync(now);
                let v = self.save.away * if args["double"].as_bool().unwrap_or(false) { 2.0 } else { 1.0 };
                self.earn(v);
                self.save.away = 0.0;
                self.save.away_ms = 0.0;
                self.dirty = true;
                Ok(json!({"got": v, "state": self.state(now)}))
            }
            "rush" => {
                self.sync(now);
                if self.save.rush(now) {
                    return Err("Rush hour is already on".into());
                }
                self.save.rush_until = now + RUSH_MS;
                self.dirty = true;
                Ok(self.state(now))
            }
            "tap" => {
                self.sync(now);
                let s = &mut self.save;
                if now - s.last_tap > 10_000.0 {
                    s.taps_in_window = 0;
                }
                s.last_tap = now;
                s.taps_in_window += 1;
                // a few quick taps pay, then it calms down
                let v = if s.taps_in_window <= 8 { (s.rate() * 0.6).max(1.0) } else { 0.0 };
                self.earn(v);
                self.dirty = true;
                Ok(json!({"got": v, "money": self.save.money}))
            }
            "move" => {
                self.sync(now);
                let s = &self.save;
                let (_, need) = STATIONS[(s.station as usize).min(STATIONS.len() - 1)];
                if !(s.earned_here >= need) {
                    return Err("This station hasn't earned enough yet".into());
                }
                let station = s.station + 1;
                let all = s.earned_all;
                let trains = s.trains;
                self.save = Save { station, earned_all: all, trains, last: now, ..Save::default() };
                self.dirty = true;
                Ok(self.state(now))
            }
            "reset" => {
                self.save = Save { last: now, ..Save::default() };
                self.dirty = true;
                Ok(self.state(now))
            }
            _ => Err(format!("Unknown command {cmd}")),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn st(g: &mut Game, now: f64) -> Value {
        g.dispatch("state", &json!({"now": now})).unwrap()
    }

    #[test]
    fn money_comes_in_at_the_rate() {
        let mut g = Game::load(None);
        st(&mut g, 1_000.0);
        let rate = g.save.rate();
        assert!(rate > 1.0, "a new station earns something: {rate}");
        st(&mut g, 11_000.0);
        assert!((g.save.money - rate * 10.0).abs() < 1e-6);
    }

    #[test]
    fn long_gaps_are_away_earnings_at_half_rate_and_capped() {
        let mut g = Game::load(None);
        st(&mut g, 1_000.0);
        let rate = g.save.rate();
        st(&mut g, 1_000.0 + 30.0 * 60_000.0);
        assert_eq!(g.save.money, 0.0);
        assert!((g.save.away - rate * 0.5 * 1800.0).abs() < 1e-3);
        let r = g.dispatch("collect", &json!({"double": true, "now": 1_000.0 + 30.0 * 60_000.0})).unwrap();
        assert!((r["got"].as_f64().unwrap() - rate * 1800.0).abs() < 1e-3);
        assert_eq!(g.save.away, 0.0);
        // a day away pays at most the cap
        st(&mut g, 1_000.0 + 30.0 * 60_000.0 + 24.0 * 3600_000.0);
        assert!((g.save.away - rate * 0.5 * AWAY_CAP_MS / 1000.0).abs() < 1e-3);
    }

    #[test]
    fn buying_costs_money_and_raises_the_rate() {
        let mut g = Game::load(None);
        st(&mut g, 1.0);
        let r0 = g.save.rate();
        assert!(g.dispatch("buy", &json!({"what": "coaches", "now": 2.0})).is_err(), "no money yet");
        g.save.money = 1e9;
        for what in ["coaches", "signals", "fare", "platform"] {
            let before = g.save.rate();
            let p = g.save.price(what, 0).unwrap();
            let m = g.save.money;
            g.dispatch("buy", &json!({"what": what, "now": 2.0})).unwrap();
            assert!((m - g.save.money - p).abs() < 1e-6, "{what} costs {p}");
            assert!(g.save.rate() > before, "{what} raises the rate");
        }
        g.dispatch("buy", &json!({"what": "stall", "id": 1, "now": 2.0})).unwrap();
        assert_eq!(g.save.stalls[1], 1);
        assert!(g.save.rate() > r0);
        // prices go up
        assert!(g.save.price("coaches", 0).unwrap() > 40.0);
    }

    #[test]
    fn stalls_are_limited_by_how_fast_they_serve() {
        let mut s = Save::default();
        s.platforms = 6;
        s.coaches = 40;
        s.signals = 40;
        let flat = s.stall_income(0);
        s.stalls[0] = 30;
        assert!(s.stall_income(0) > flat * 5.0, "levelling a busy stall pays");
        // with few passengers, levelling doesn't help sales much
        let mut q = Save::default();
        q.stalls[0] = 1;
        let a = q.stall_income(0);
        q.stalls[0] = 2;
        let b = q.stall_income(0);
        assert!(b / a < 1.5);
    }

    #[test]
    fn rush_hour_doubles_while_it_lasts() {
        let mut g = Game::load(None);
        st(&mut g, 1_000.0);
        let rate = g.save.rate();
        g.dispatch("rush", &json!({"now": 1_000.0})).unwrap();
        assert!(g.dispatch("rush", &json!({"now": 2_000.0})).is_err());
        st(&mut g, 11_000.0);
        assert!((g.save.money - rate * 20.0).abs() < 1e-6);
    }

    #[test]
    fn taps_pay_a_little_then_calm_down() {
        let mut g = Game::load(None);
        st(&mut g, 1_000.0);
        let mut got = 0.0;
        for i in 0..20 {
            let r = g.dispatch("tap", &json!({"now": 1_000.0 + i as f64 * 100.0})).unwrap();
            got += r["got"].as_f64().unwrap();
        }
        let rate = g.save.rate();
        assert!(got <= rate * 0.6 * 8.0 + 1e-6 + rate * 2.0);
        let r = g.dispatch("tap", &json!({"now": 30_000.0})).unwrap();
        assert!(r["got"].as_f64().unwrap() > 0.0, "after a pause taps pay again");
    }

    #[test]
    fn moving_up_starts_over_with_a_boost() {
        let mut g = Game::load(None);
        st(&mut g, 1.0);
        assert!(g.dispatch("move", &json!({"now": 2.0})).is_err());
        g.save.money = 5e6;
        g.save.earned_here = 2_000_000.0;
        g.save.coaches = 10;
        let r = g.dispatch("move", &json!({"now": 3.0})).unwrap();
        assert_eq!(r["station"]["name"], "Town Junction");
        assert_eq!(g.save.coaches, 0);
        assert_eq!(g.save.money, 0.0);
        assert_eq!(g.save.station_mult(), 2.0);
        let back = Game::load(Some(&g.to_json()));
        assert_eq!(back.save.station, 1);
    }

    #[test]
    fn a_first_hour_reaches_the_first_goals() {
        // a simple player: every 10 s, buy whatever adds the most money a second per coin
        let mut g = Game::load(None);
        let mut now = 1_000.0;
        st(&mut g, now);
        let mut opened = 0;
        for _ in 0..360 {
            now += 10_000.0;
            loop {
                let s = st(&mut g, now);
                let money = s["money"].as_f64().unwrap();
                let mut best: Option<(String, usize, f64)> = None;
                let mut consider = |what: &str, id: usize, price: &Value, gain: f64| {
                    if let Some(p) = price.as_f64() {
                        if p <= money {
                            let v = if gain > 0.0 { gain / p } else { 1e-9 };
                            if best.as_ref().map_or(true, |b| v > b.2) {
                                best = Some((what.into(), id, v));
                            }
                        }
                    }
                };
                for w in ["platform", "coaches", "signals", "fare"] {
                    consider(w, 0, &s["prices"][w], s["gains"][w].as_f64().unwrap());
                }
                for (i, st) in s["stalls"].as_array().unwrap().iter().enumerate() {
                    consider("stall", i, &st["price"], st["gain"].as_f64().unwrap());
                }
                let Some((w, id, _)) = best else { break };
                g.dispatch("buy", &json!({"what": w, "id": id, "now": now})).unwrap();

            }
            opened = g.save.stalls.iter().filter(|&&l| l > 0).count();
        }
        assert!(g.save.platforms >= 3, "platforms: {}", g.save.platforms);
        assert!(opened >= 3, "stalls open: {opened}");
        assert!(g.save.earned_here >= STATIONS[0].1, "an hour moves you up: {}", fmt(g.save.earned_here));
    }

    #[test]
    fn money_reads_short() {
        assert_eq!(fmt(950.0), "950");
        assert_eq!(fmt(1_500.0), "1.50K");
        assert_eq!(fmt(2_340_000.0), "2.34M");
        assert_eq!(fmt(45_600_000_000.0), "45.6B");
    }
}
