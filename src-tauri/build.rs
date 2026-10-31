fn main() {
  // tauri_build embeds icons/icon.ico into the Windows exe (and generate_context! bakes the window
  // icon in), but it only asks Cargo to re-run on config changes — so a new icon alone produced an
  // installer whose exe still carried the old one (2026-09-29). Watch the whole folder.
  println!("cargo:rerun-if-changed=icons");
  tauri_build::build()
}
