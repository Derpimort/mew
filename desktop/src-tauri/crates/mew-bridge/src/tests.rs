use super::*;
use axum::body::Body;
use http_body_util::BodyExt;
use tower::ServiceExt;

const TOKEN: &str = "0123456789abcdef0123456789abcdef";

fn caller() -> Caller {
    Caller {
        kind: "child".into(),
        id: "turn-1".into(),
    }
}

fn guarded_router(bridge: McpBridge) -> Router {
    router(AppState {
        bridge,
        forward: Arc::new(|_| Ok(())),
        port: 43117,
    })
}

fn request(host: &str, body: String) -> axum::http::Request<Body> {
    axum::http::Request::builder()
        .method("POST")
        .uri("/mcp")
        .header(header::HOST, host)
        .body(Body::from(body))
        .unwrap()
}

#[tokio::test]
async fn foreign_null_and_other_port_origins_get_403() {
    for origin in [
        "https://example.test",
        "null",
        "http://127.0.0.1:5173",
        "https://127.0.0.1:43117",
    ] {
        let bridge = McpBridge::new(Duration::from_millis(10));
        bridge.register_token(TOKEN.into(), caller());
        let mut request = request("127.0.0.1:43117", "{}".into());
        request.headers_mut().insert(
            header::AUTHORIZATION,
            format!("Bearer {TOKEN}").parse().unwrap(),
        );
        request
            .headers_mut()
            .insert(header::ORIGIN, origin.parse().unwrap());
        let response = guarded_router(bridge).oneshot(request).await.unwrap();
        assert_eq!(response.status(), StatusCode::FORBIDDEN, "Origin: {origin}");
    }
}

#[tokio::test]
async fn non_loopback_host_is_rejected() {
    let bridge = McpBridge::new(Duration::from_millis(10));
    bridge.register_token(TOKEN.into(), caller());
    let mut request = request("example.test:43117", "{}".into());
    request.headers_mut().insert(
        header::AUTHORIZATION,
        format!("Bearer {TOKEN}").parse().unwrap(),
    );
    let response = guarded_router(bridge).oneshot(request).await.unwrap();
    assert_eq!(response.status(), StatusCode::FORBIDDEN);
}

#[tokio::test]
async fn missing_and_wrong_bearers_get_401_with_constant_time_comparison() {
    let bridge = McpBridge::new(Duration::from_millis(10));
    bridge.register_token(TOKEN.into(), caller());
    let missing = guarded_router(bridge.clone())
        .oneshot(request("127.0.0.1:43117", "{}".into()))
        .await
        .unwrap();
    assert_eq!(missing.status(), StatusCode::UNAUTHORIZED);

    for wrong in [
        "1123456789abcdef0123456789abcdef",
        "short",
        "0123456789abcdef0123456789abcdef00",
    ] {
        let mut request = request("127.0.0.1:43117", "{}".into());
        request.headers_mut().insert(
            header::AUTHORIZATION,
            format!("Bearer {wrong}").parse().unwrap(),
        );
        let response = guarded_router(bridge.clone())
            .oneshot(request)
            .await
            .unwrap();
        assert_eq!(response.status(), StatusCode::UNAUTHORIZED);
    }
}

#[tokio::test]
async fn body_over_one_mib_is_rejected() {
    let bridge = McpBridge::new(Duration::from_millis(10));
    bridge.register_token(TOKEN.into(), caller());
    let mut request = request("127.0.0.1:43117", "x".repeat(MAX_BODY_BYTES + 1));
    request.headers_mut().insert(
        header::AUTHORIZATION,
        format!("Bearer {TOKEN}").parse().unwrap(),
    );
    let response = guarded_router(bridge).oneshot(request).await.unwrap();
    assert_eq!(response.status(), StatusCode::PAYLOAD_TOO_LARGE);
}

#[tokio::test]
async fn guards_reject_oversized_bodies_before_buffering() {
    let bridge = McpBridge::new(Duration::from_millis(10));
    bridge.register_token(TOKEN.into(), caller());
    let response = guarded_router(bridge.clone())
        .oneshot(request("127.0.0.1:43117", "x".repeat(MAX_BODY_BYTES + 1)))
        .await
        .unwrap();
    assert_eq!(response.status(), StatusCode::UNAUTHORIZED);

    let mut request = request("example.test:43117", "x".repeat(MAX_BODY_BYTES + 1));
    request.headers_mut().insert(
        header::AUTHORIZATION,
        format!("Bearer {TOKEN}").parse().unwrap(),
    );
    let response = guarded_router(bridge).oneshot(request).await.unwrap();
    assert_eq!(response.status(), StatusCode::FORBIDDEN);
}

#[tokio::test]
async fn no_webview_answer_times_out_and_forgets_the_request() {
    let bridge = McpBridge::new(Duration::from_millis(10));
    bridge.register_token(TOKEN.into(), caller());
    let mut request = request("127.0.0.1:43117", "{}".into());
    request.headers_mut().insert(
        header::AUTHORIZATION,
        format!("Bearer {TOKEN}").parse().unwrap(),
    );
    let response = guarded_router(bridge.clone())
        .oneshot(request)
        .await
        .unwrap();
    assert_eq!(response.status(), StatusCode::GATEWAY_TIMEOUT);
    assert!(!bridge.respond(
        "1",
        WebviewResponse {
            status: 200,
            body: "{}".into(),
        },
    ));
}

#[tokio::test]
async fn own_origin_and_bearer_reach_the_webview_without_credentials() {
    let bridge = McpBridge::new(Duration::from_millis(10));
    bridge.register_token(TOKEN.into(), caller());
    let seen = Arc::new(Mutex::new(Vec::new()));
    let seen_by_forward = seen.clone();
    let answering_bridge = bridge.clone();
    let app = router(AppState {
        bridge: bridge.clone(),
        forward: Arc::new(move |request| {
            seen_by_forward.lock().unwrap().push(request.clone());
            answering_bridge.respond(
                &request.id,
                WebviewResponse {
                    status: 200,
                    body: "{\"ok\":true}".into(),
                },
            );
            Ok(())
        }),
        port: 43117,
    });
    let mut request = request("127.0.0.1:43117", "{\"jsonrpc\":\"2.0\"}".into());
    request.headers_mut().insert(
        header::AUTHORIZATION,
        format!("bearer {TOKEN}").parse().unwrap(),
    );
    request
        .headers_mut()
        .insert(header::ORIGIN, "http://127.0.0.1:43117".parse().unwrap());
    let response = app.oneshot(request).await.unwrap();
    assert_eq!(response.status(), StatusCode::OK);
    assert!(response
        .headers()
        .get("access-control-allow-origin")
        .is_none());
    assert_eq!(
        response.into_body().collect().await.unwrap().to_bytes(),
        "{\"ok\":true}"
    );
    let seen = seen.lock().unwrap();
    assert_eq!(seen.len(), 1);
    assert_eq!(seen[0].caller, caller());
    assert!(!seen[0].headers.contains_key("authorization"));
    assert!(!seen[0].headers.contains_key("origin"));
    assert!(!seen[0].headers.contains_key("host"));
    let serialized = serde_json::to_value(&seen[0]).unwrap();
    assert_eq!(serialized["caller"]["kind"], "child");
    assert_eq!(serialized["caller"]["id"], "turn-1");
    assert_eq!(serialized["body"], "{\"jsonrpc\":\"2.0\"}");
    assert!(serialized["id"].is_string());
    assert!(serialized["headers"].is_object());
}

#[tokio::test]
async fn stopping_the_server_closes_the_loopback_listener() {
    let server = McpServer::start(|_| Ok(())).await.unwrap();
    let address = (Ipv4Addr::LOCALHOST, server.port());
    tokio::net::TcpStream::connect(address).await.unwrap();
    server.stop().await;
    assert!(tokio::net::TcpStream::connect(address).await.is_err());
}
