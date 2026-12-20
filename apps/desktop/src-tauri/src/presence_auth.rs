use tokio_tungstenite::tungstenite::{
    client::IntoClientRequest,
    handshake::client::Request,
    http::{header::AUTHORIZATION, HeaderValue},
};
use url::Url;

pub(crate) fn build_presence_request(server_url: &str, ticket: &str) -> Option<Request> {
    let claim = ticket.strip_prefix("ps1_")?;
    if !(32..=128).contains(&claim.len())
        || !claim
            .bytes()
            .all(|c| c.is_ascii_alphanumeric() || c == b'-' || c == b'_')
    {
        return None;
    }

    let mut origin = Url::parse(server_url.trim()).ok()?;
    if !origin.username().is_empty()
        || origin.password().is_some()
        || origin.query().is_some()
        || origin.fragment().is_some()
        || origin.path() != "/"
    {
        return None;
    }

    let official = origin.scheme() == "https"
        && origin.host_str() == Some("anirev.online")
        && origin.port().is_none();
    let local_debug = cfg!(debug_assertions)
        && origin.scheme() == "http"
        && matches!(origin.host_str(), Some("localhost" | "127.0.0.1" | "[::1]"))
        && matches!(origin.port(), Some(3000 | 4000));
    if !official && !local_debug {
        return None;
    }
    origin
        .set_scheme(if official { "wss" } else { "ws" })
        .ok()?;
    origin.set_path("/ws/presence");

    let mut request = origin.as_str().into_client_request().ok()?;
    let mut value = HeaderValue::from_str(&format!("Bearer {ticket}")).ok()?;
    value.set_sensitive(true);
    request.headers_mut().insert(AUTHORIZATION, value);
    Some(request)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn sends_a_scoped_ticket_in_the_header_only() {
        let ticket = format!("ps1_{}", "A".repeat(43));
        let req = build_presence_request("https://anirev.online", &ticket).unwrap();
        assert_eq!(req.uri().scheme_str(), Some("wss"));
        assert_eq!(req.uri().host(), Some("anirev.online"));
        assert_eq!(req.uri().path(), "/ws/presence");
        assert!(req.uri().query().is_none());
        assert_eq!(
            req.headers()[AUTHORIZATION].to_str().unwrap(),
            format!("Bearer {ticket}")
        );
        assert!(req.headers()[AUTHORIZATION].is_sensitive());
    }

    #[test]
    fn accepts_no_general_session_credential_or_other_release_origin() {
        let ticket = format!("ps1_{}", "A".repeat(43));
        assert!(build_presence_request("https://example.test", &ticket).is_none());
        assert!(build_presence_request("http://anirev.online", &ticket).is_none());
        assert!(build_presence_request("https://anirev.online/api", &ticket).is_none());
        assert!(
            build_presence_request("https://anirev.online", "ordinary-session-token").is_none()
        );
        assert_eq!(
            build_presence_request("http://localhost:3000", &ticket).is_some(),
            cfg!(debug_assertions)
        );
    }
}
