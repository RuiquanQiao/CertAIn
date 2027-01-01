//! Reading, never writing, one document the user has linked (src/lib/agent/linked.ts).
use base64::Engine;
use serde::Serialize;
use std::fs;
use std::path::Path;

/// What a document about someone is kept in.
pub const KINDS: [&str; 10] = ["md", "txt", "yaml", "yml", "json", "tex", "csv", "html", "bib", "pdf"];
const MOST: u64 = 8 * 1024 * 1024;

#[derive(Serialize)]
pub struct Document {
  text: Option<String>,
  base64: Option<String>,
}

pub fn readable(p: &Path) -> bool {
  let name = p.file_name().map(|n| n.to_string_lossy().to_lowercase()).unwrap_or_default();
  let kind = p.extension().map(|e| e.to_string_lossy().to_lowercase()).unwrap_or_default();
  // Files that hold keys are not documents.
  !name.starts_with('.') && !["credential", "secret", "token", "password"].iter().any(|w| name.contains(w)) && KINDS.contains(&kind.as_str())
}

#[tauri::command(async)]
pub fn linked_read(path: String) -> Result<Document, String> {
  let p = Path::new(&path);
  if !p.is_absolute() || !readable(p) {
    return Err("notADocument".into());
  }
  document(p)
}

/// What is at `p`, if it is a document.
pub fn document(p: &Path) -> Result<Document, String> {
  // Where it really is counts, not only what the link to it is called.
  let real = fs::canonicalize(p).map_err(|e| e.to_string())?;
  if !readable(&real) {
    return Err("notADocument".into());
  }
  if fs::metadata(&real).map_err(|e| e.to_string())?.len() > MOST {
    return Err("tooLarge".into());
  }
  let bytes = fs::read(&real).map_err(|e| e.to_string())?;
  Ok(if real.extension().is_some_and(|e| e.eq_ignore_ascii_case("pdf")) {
    Document { text: None, base64: Some(base64::engine::general_purpose::STANDARD.encode(bytes)) }
  } else {
    Document { text: Some(String::from_utf8_lossy(&bytes).into_owned()), base64: None }
  })
}

#[cfg(test)]
mod tests {
  use super::*;

  #[test]
  fn only_documents_are_read() {
    for ok in ["resume.yaml", "简历.PDF", "notes.md"] {
      assert!(readable(Path::new(ok)), "{ok}");
    }
    for bad in [".env", ".credentials.json", "credentials.json", "id_rsa", "app.exe", "my-secrets.yaml", "x"] {
      assert!(!readable(Path::new(bad)), "{bad}");
    }
    let dir = Path::new(env!("CARGO_MANIFEST_DIR")).join("target").join("linked-test");
    fs::create_dir_all(&dir).unwrap();
    let f = dir.join("简历.md");
    fs::write(&f, "经历").unwrap();
    assert_eq!(linked_read(f.to_string_lossy().into()).unwrap().text.as_deref(), Some("经历"));
    assert!(linked_read("简历.md".into()).is_err());
  }
}
