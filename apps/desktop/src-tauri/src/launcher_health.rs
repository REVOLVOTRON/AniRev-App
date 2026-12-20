use reqwest::{header, redirect, Client, StatusCode, Url};
use serde::Deserialize;
use std::time::Duration;

const MAX_HEALTH_BYTES: usize = 4096;
const MAX_SERVER_URL_BYTES: usize = 2048;
const REQUEST_TIMEOUT: Duration = Duration::from_secs(6);

#[derive(Deserialize)]
struct HealthDocument {
    ok: bool,
    service: String,
    timestamp: String,
}

// Tauri uses the custom protocol on Unix and an HTTP(S) localhost origin
// on Windows and Android. This is a second check in addition to the IPC ACL.
pub(crate) fn is_bundle_launcher(url: &Url) -> bool {
    matches!(
        (url.scheme(), url.host_str()),
        ("tauri", Some("localhost")) | ("http" | "https", Some("tauri.localhost"))
    ) && url.port().is_none()
        && matches!(url.path(), "" | "/" | "/index.html")
}

fn health_endpoint(server_url: &str) -> Option<Url> {
    if server_url.len() > MAX_SERVER_URL_BYTES {
        return None;
    }
    let base = Url::parse(server_url).ok()?;
    if !matches!(base.scheme(), "http" | "https")
        || base.host_str().is_none()
        || !base.username().is_empty()
        || base.password().is_some()
        || base.query().is_some()
        || base.fragment().is_some()
    {
        return None;
    }
    Url::parse(&format!("{}/health", base.as_str().trim_end_matches('/'))).ok()
}

fn is_health_document(bytes: &[u8]) -> bool {
    let Ok(data) = serde_json::from_slice::<HealthDocument>(bytes) else {
        return false;
    };
    let timestamp = data.timestamp.as_bytes();
    data.ok
        && data.service == "anirev-api"
        && timestamp.len() == 24
        && timestamp.iter().enumerate().all(|(idx, byte)| match idx {
            4 | 7 => *byte == b'-',
            10 => *byte == b'T',
            13 | 16 => *byte == b':',
            19 => *byte == b'.',
            23 => *byte == b'Z',
            _ => byte.is_ascii_digit(),
        })
}

pub(crate) async fn probe(server_url: &str) -> bool {
    let Some(url) = health_endpoint(server_url) else {
        return false;
    };
    // A health probe deliberately carries no auth or cookies. Do not follow a
    // redirect to a different target or use a proxy that may add credentials.
    let Ok(client) = Client::builder()
        .timeout(REQUEST_TIMEOUT)
        .redirect(redirect::Policy::none())
        .no_proxy()
        .build()
    else {
        return false;
    };
    let Ok(mut response) = client
        .get(url)
        .header(header::ACCEPT, "application/json")
        .send()
        .await
    else {
        return false;
    };
    let is_json = response
        .headers()
        .get(header::CONTENT_TYPE)
        .and_then(|value| value.to_str().ok())
        .and_then(|value| value.split(';').next())
        .is_some_and(|value| value.trim().eq_ignore_ascii_case("application/json"));
    if response.status() != StatusCode::OK
        || !is_json
        || response.content_length().is_some_and(|length| length > MAX_HEALTH_BYTES as u64)
    {
        return false;
    }

    let mut body = Vec::new();
    loop {
        match response.chunk().await {
            Ok(Some(chunk)) if body.len().saturating_add(chunk.len()) <= MAX_HEALTH_BYTES => {
                body.extend_from_slice(&chunk);
            }
            Ok(None) => return is_health_document(&body),
            _ => return false,
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::{BufRead, BufReader, Write};
    use std::net::TcpListener;

    const HEALTH: &str = r#"{"ok":true,"service":"anirev-api","timestamp":"2026-12-20T03:53:49.076Z"}"#;

    #[test]
    fn restricts_the_command_to_packaged_index_origins() {
        for origin in [
            "tauri://localhost",
            "tauri://localhost/index.html",
            "http://tauri.localhost/",
            "https://tauri.localhost/",
        ] {
            assert!(is_bundle_launcher(&Url::parse(origin).unwrap()));
        }
        for origin in [
            "https://anirev.online/",
            "http://localhost:3000/",
            "https://tauri.localhost/player",
            "https://tauri.localhost:8080/",
            "https://example.test/",
        ] {
            assert!(!is_bundle_launcher(&Url::parse(origin).unwrap()));
        }
    }

    #[test]
    fn preserves_base_path_without_accepting_userinfo_or_non_http_schemes() {
        assert_eq!(
            health_endpoint("https://example.test/mirror/").unwrap().as_str(),
            "https://example.test/mirror/health"
        );
        for server in [
            "file:///tmp/other",
            "https://example.test/mirror?query=1",
            "https://example.test/mirror#fragment",
            "https://user:password@example.test/",
        ] {
            assert!(health_endpoint(server).is_none());
        }
    }

    fn healthy_fixture_response(status: &str, content_type: &str, body: &str) -> String {
        format!(
            "HTTP/1.1 {status}\r\nContent-Type: {content_type}\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",
            body.len()
        )
    }

    async fn probe_fixture(response: String) -> bool {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let addr = listener.local_addr().unwrap();
        let server = std::thread::spawn(move || {
            let (mut stream, _) = listener.accept().unwrap();
            let mut reader = BufReader::new(&stream);
            let mut line = String::new();
            reader.read_line(&mut line).unwrap();
            assert!(line.starts_with("GET /mirror/health HTTP/"));
            loop {
                line.clear();
                assert_ne!(reader.read_line(&mut line).unwrap(), 0);
                if line == "\r\n" {
                    break;
                }
                let line = line.to_ascii_lowercase();
                assert!(!line.starts_with("authorization:"));
                assert!(!line.starts_with("cookie:"));
            }
            stream.write_all(response.as_bytes()).unwrap();
        });
        let result = probe(&format!("http://{addr}/mirror")).await;
        server.join().unwrap();
        result
    }

    #[tokio::test]
    async fn requires_a_real_healthy_json_response() {
        assert!(probe_fixture(healthy_fixture_response("200 OK", "application/json", HEALTH)).await);
        for status in ["404 Not Found", "503 Service Unavailable"] {
            assert!(!probe_fixture(healthy_fixture_response(status, "application/json", HEALTH)).await);
        }
        assert!(!probe_fixture(healthy_fixture_response("200 OK", "text/html", "<html>…</html>")).await);
        assert!(!probe_fixture(healthy_fixture_response("200 OK", "application/json", "{\"ok\":true}")).await);
        assert!(!probe_fixture("HTTP/1.1 302 Found\r\nLocation: /wrong-route\r\nContent-Length: 0\r\nConnection: close\r\n\r\n".into()).await);
    }
}
