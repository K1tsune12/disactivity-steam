#![cfg_attr(windows, windows_subsystem = "windows")]

#[cfg(windows)]
mod window;

#[cfg(windows)]
fn main() {
    window::run();
}

/// Discord finds games by their process alone on Linux, so no window is needed. The app
/// keeps the standard input open while the game runs: when it stops the game, quits or
/// crashes, this ends too.
#[cfg(not(windows))]
fn main() {
    let _ = std::io::copy(&mut std::io::stdin(), &mut std::io::sink());
}
