#![cfg(feature = "interop")]
//! Reads every client fixture in `registry/conformance/interop/*.ics` through
//! the core. A read followed by a write must keep the task and every `X-`
//! property of the client (rule `keep-unknown`, ADR 0081).

use std::fs;
use std::path::PathBuf;

use serde_json::{Value, json};

fn fixture_dir() -> PathBuf {
    PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../../registry/conformance/interop")
}

fn call(function: &str, input: Value) -> Value {
    let out = septena_core::invoke_json(function.to_string(), input.to_string()).expect("known function");
    let value: Value = serde_json::from_str(&out).expect("JSON output");
    assert!(value.get("error").is_none(), "{function} failed: {value}");
    value
}

fn unfolded(text: &str) -> Vec<String> {
    let mut lines: Vec<String> = Vec::new();
    for raw in text.replace("\r\n", "\n").split('\n') {
        if let Some(rest) = raw.strip_prefix(' ')
            && let Some(last) = lines.last_mut()
        {
            last.push_str(rest);
            continue;
        }
        if !raw.is_empty() {
            lines.push(raw.to_string());
        }
    }
    lines
}

#[test]
fn client_files_read_and_come_back() {
    let mut files: Vec<PathBuf> = fs::read_dir(fixture_dir())
        .expect("registry/conformance/interop exists")
        .map(|entry| entry.expect("readable entry").path())
        .filter(|path| path.extension().is_some_and(|ext| ext == "ics"))
        .collect();
    files.sort();
    assert!(files.len() >= 4, "expected the client fixtures");

    for path in &files {
        let name = path.file_name().unwrap().to_string_lossy().to_string();
        let text = fs::read_to_string(path).unwrap();

        let first = call("taskFromVtodo", json!({ "vtodo": text }));
        let written = call("roundTripVtodo", json!({ "vtodo": text }));
        let vtodo = written["vtodo"].as_str().expect("text").to_string();
        assert!(vtodo.contains("\r\n"), "{name}: output uses CRLF");
        for line in vtodo.split("\r\n") {
            assert!(line.len() <= 75, "{name}: line over 75 octets: {line}");
        }

        let second = call("taskFromVtodo", json!({ "vtodo": vtodo }));
        assert_eq!(
            first["task"], second["task"],
            "{name}: the task changed on the round trip"
        );
        assert_eq!(first["opaque"], second["opaque"], "{name}: the opaque blob changed");

        let out_lines = unfolded(&vtodo);
        for line in unfolded(&text) {
            let own = line.starts_with("X-APPLE-SORT-ORDER") || line.starts_with("X-SEPTENA-");
            if line.starts_with("X-") && !own {
                assert!(out_lines.contains(&line), "{name}: lost {line}");
            }
        }
    }
}
