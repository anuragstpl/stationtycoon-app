# Station Tycoon

An idle game for Android and iOS. You run a railway station, drawn in 3D: trains pull in on
every platform, passengers buy tickets and stop at the chai stall, the samosa cart, the book
stall and more on their way out. Spend what comes in on longer trains, faster signals,
dearer tickets, new platforms and busier stalls; the station keeps earning while you're
away. When it has earned enough, move up the line to a bigger station, which starts over
with a permanent boost.

All the money is worked out by the Rust core from rates (trains a minute, passengers a
train, what each stall can serve), so the 3D view only draws it.

Free, with ads from Google AdMob: a banner on menu screens only, and optional videos for
rush hour (twice the money for three minutes) and for doubling what the station earned
while you were away.

Built with [Tauri 2](https://tauri.app): a Rust core shared by Android and iOS, and a
TypeScript interface drawn in 3D with [three.js](https://threejs.org).

## Layout

| Path | What |
| --- | --- |
| `crates/stationtycoon-core` | The economy: rates, prices, away earnings, rush hour, taps, moving up, progress (with tests, including a simulated first hour) |
| `src-tauri` | One `core` command into the Rust rules, and the progress file |
| `src/station.ts` | The 3D station: platforms, trains on a timetable, crowds, stalls, signals, the clock |
| `src/screens.ts` | Title, the station and its upgrade panel, away earnings, moving up, settings |
| `src/kit` | Shared game kit: ads (banner, rewarded), sound, screens, loop |
| `plugins/mobilekit` | Native side (Kotlin/Swift): AdMob, safe-area insets, system bars, rating prompt |
| `scripts/smoke` | Emulator smoke test and store screenshot run |

## Build

```sh
npm ci
cargo test --manifest-path crates/stationtycoon-core/Cargo.toml
npm run tauri android build -- --debug --apk --target aarch64
```

## Privacy

See [PRIVACY.md](PRIVACY.md). No account, no permissions; progress stays on the phone.
