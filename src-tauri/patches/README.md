# Patched crates

- `tao/`: tao 0.37.1 as published on crates.io, with one change in `src/platform_impl/windows/event_loop.rs`
  (search for "Crest: backported"): the fix of tauri-apps/tao#1410 from tao 0.38.0. Used through `[patch.crates-io]`
  in `../Cargo.toml`. Remove both once tauri depends on tao 0.38 or later.
