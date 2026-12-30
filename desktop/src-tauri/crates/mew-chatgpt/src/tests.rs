use super::*;
use axum::{
    extract::{Form, State},
    http::StatusCode,
    response::Json,
    routing::{get, post},
    Router,
};
use jsonwebtoken::{encode, EncodingKey, Header};
use serde_json::json;
use std::{collections::HashMap, sync::Mutex as StdMutex, time::Duration};

const PRIVATE_KEY: &str = include_str!("../tests/fixtures/private-key.pem");
const PUBLIC_N: &str = "s1VRUiCPAIp02B5UbW8T6pDz5nMG1tvX7I4Om7vHUl-huqAmGIuqf07ok07UJBV5WxNJ9DD35t6e3EIWNDLYgHOs9G6ugQbgkaRtRK-YuQgInFrwnrny3dym3afhdyfcuRliQA8cDUnG4EO_zroD6IJULvVZIrM1462EX7Bt4Mi4qlPlxrBm8C5iWzsakvhFrz1VBZLBANukhPGCJlwHe0Jy8yyIhSMesr3nVQTA5oGnoMOXDxh-jyEwfnXjALh8062ARX4dQdNN4LabluSgPXIXSI73bXLDuHYYWrKY_hvQW4fJvq7v4s4U5zibovItJDQM6P7wTtGQp7SR_Ajycw";

#[derive(Default)]
struct MemoryStore {
    value: StdMutex<Option<Credentials>>,
}

impl CredentialStore for MemoryStore {
    fn load(&self) -> Result<Option<Credentials>, String> {
        Ok(self.value.lock().unwrap().clone())
    }
    fn save(&self, credentials: &Credentials) -> Result<(), String> {
        *self.value.lock().unwrap() = Some(credentials.clone());
        Ok(())
    }
    fn clear(&self) -> Result<(), String> {
        *self.value.lock().unwrap() = None;
        Ok(())
    }
    fn description(&self) -> String {
        "test store".into()
    }
}

struct MockState {
    issuer: String,
    token_calls: StdMutex<usize>,
    revoke_calls: StdMutex<usize>,
    jwks_calls: StdMutex<usize>,
    fail_refresh: bool,
    /// a renewal waits at the endpoint until the test releases it
    hold_refresh: bool,
    refresh_arrived: tokio::sync::Notify,
    release_refresh: tokio::sync::Notify,
    /// a sign-in's code exchange waits at the endpoint until the test releases it
    hold_exchange: bool,
    exchange_arrived: tokio::sync::Notify,
    release_exchange: tokio::sync::Notify,
    revoke_arrived: tokio::sync::Notify,
}

#[derive(Default)]
struct MockOptions {
    fail_refresh: bool,
    hold_refresh: bool,
    hold_exchange: bool,
}

struct MockServer {
    endpoints: Endpoints,
    state: Arc<MockState>,
    join: tokio::task::JoinHandle<()>,
}

impl Drop for MockServer {
    fn drop(&mut self) {
        self.join.abort();
    }
}

#[derive(Serialize)]
struct Claims<'a> {
    iss: &'a str,
    sub: &'a str,
    aud: &'a str,
    nonce: &'a str,
    exp: u64,
    iat: u64,
    email: &'a str,
    email_verified: bool,
}

fn identity_token(issuer: &str, algorithm: Algorithm) -> String {
    identity_token_with(
        issuer,
        "oaiapp_test",
        "test-key",
        unix_now() + 3600,
        algorithm,
    )
}

fn identity_token_with(
    issuer: &str,
    audience: &str,
    kid: &str,
    expiry: u64,
    algorithm: Algorithm,
) -> String {
    let mut header = Header::new(algorithm);
    header.kid = Some(kid.into());
    let claims = Claims {
        iss: issuer,
        sub: "test-subject",
        aud: audience,
        nonce: "test-nonce",
        exp: expiry,
        iat: unix_now(),
        email: "owner@example.test",
        email_verified: true,
    };
    let key = match algorithm {
        Algorithm::RS256 => EncodingKey::from_rsa_pem(PRIVATE_KEY.as_bytes()).unwrap(),
        _ => EncodingKey::from_secret(b"test-only-signing-key"),
    };
    encode(&header, &claims, &key).unwrap()
}

async fn mock_server(fail_refresh: bool) -> MockServer {
    mock_server_with(MockOptions {
        fail_refresh,
        ..MockOptions::default()
    })
    .await
}

async fn mock_server_with(options: MockOptions) -> MockServer {
    let listener = tokio::net::TcpListener::bind(("127.0.0.1", 0))
        .await
        .unwrap();
    let issuer = format!("http://{}", listener.local_addr().unwrap());
    let state = Arc::new(MockState {
        issuer: issuer.clone(),
        token_calls: StdMutex::new(0),
        revoke_calls: StdMutex::new(0),
        jwks_calls: StdMutex::new(0),
        fail_refresh: options.fail_refresh,
        hold_refresh: options.hold_refresh,
        refresh_arrived: tokio::sync::Notify::new(),
        release_refresh: tokio::sync::Notify::new(),
        hold_exchange: options.hold_exchange,
        exchange_arrived: tokio::sync::Notify::new(),
        release_exchange: tokio::sync::Notify::new(),
        revoke_arrived: tokio::sync::Notify::new(),
    });
    let app = Router::new()
        .route("/discovery", get(discovery))
        .route("/jwks", get(jwks))
        .route("/token", post(token))
        .route("/revoke", post(revoke))
        .with_state(state.clone());
    let join = tokio::spawn(async move {
        let _ = axum::serve(listener, app).await;
    });
    MockServer {
        endpoints: Endpoints {
            issuer: issuer.clone(),
            authorize: format!("{issuer}/authorize"),
            token: format!("{issuer}/token"),
            revoke: format!("{issuer}/revoke"),
            discovery: format!("{issuer}/discovery"),
            allow_insecure: true,
        },
        state,
        join,
    }
}

async fn discovery(State(state): State<Arc<MockState>>) -> Json<serde_json::Value> {
    Json(json!({
        "issuer": state.issuer,
        "jwks_uri": format!("{}/jwks", state.issuer),
    }))
}

async fn jwks(State(state): State<Arc<MockState>>) -> Json<serde_json::Value> {
    *state.jwks_calls.lock().unwrap() += 1;
    Json(json!({
        "keys": [{
            "kid": "test-key",
            "kty": "RSA",
            "alg": "RS256",
            "n": PUBLIC_N,
            "e": "AQAB",
        }],
    }))
}

async fn token(
    State(state): State<Arc<MockState>>,
    Form(form): Form<HashMap<String, String>>,
) -> (StatusCode, Json<serde_json::Value>) {
    *state.token_calls.lock().unwrap() += 1;
    let refresh = form.get("grant_type").map(String::as_str) == Some("refresh_token");
    if refresh && state.hold_refresh {
        state.refresh_arrived.notify_one();
        state.release_refresh.notified().await;
    }
    if !refresh && state.hold_exchange {
        state.exchange_arrived.notify_one();
        state.release_exchange.notified().await;
    }
    if refresh && state.fail_refresh {
        return (
            StatusCode::BAD_REQUEST,
            Json(json!({ "error": "invalid_grant" })),
        );
    }
    (
        StatusCode::OK,
        Json(json!({
            "access_token": if refresh { "renewed-access" } else { "initial-access" },
            "refresh_token": "replacement-refresh",
            "id_token": identity_token(&state.issuer, Algorithm::RS256),
            "expires_in": if refresh { 3600 } else { 0 },
            "scope": "openid profile email offline_access resource.invoke chatgpt.tokens.use.direct",
        })),
    )
}

async fn revoke(State(state): State<Arc<MockState>>) -> StatusCode {
    *state.revoke_calls.lock().unwrap() += 1;
    state.revoke_arrived.notify_one();
    StatusCode::OK
}

fn service(server: &MockServer, store: Arc<MemoryStore>) -> ChatGptService {
    ChatGptService::with_endpoints(
        store,
        "urn:uuid:00000000-0000-4000-8000-000000000000".into(),
        server.endpoints.clone(),
    )
}

async fn exchange(service: &ChatGptService) -> AccountStatus {
    service
        .exchange(
            "test-code",
            Some("oaiapp_test"),
            "http://127.0.0.1:12345/auth/callback",
            "test-verifier",
            "test-nonce",
        )
        .await
        .unwrap()
}

#[tokio::test]
async fn signed_sign_in_returns_account_only_and_uses_dynamic_registration() {
    let server = mock_server(false).await;
    let store = Arc::new(MemoryStore::default());
    let service = service(&server, store.clone());
    let url = reqwest::Url::parse(
        &service
            .begin(
                "http://127.0.0.1:12345/auth/callback",
                "test-state",
                "test-nonce",
                "test-challenge",
            )
            .unwrap(),
    )
    .unwrap();
    let params: HashMap<_, _> = url.query_pairs().collect();
    assert_eq!(params["client_id"], "dynamic_agent_client");
    assert_eq!(params["agent_name_hint"], "MEW");
    assert_eq!(params["code_challenge_method"], "S256");
    assert_eq!(params["state"], "test-state");
    assert!(!url.as_str().contains("refresh"));

    let account = exchange(&service).await;
    assert_eq!(account.email.as_deref(), Some("owner@example.test"));
    assert!(account.plan_usage);
    let returned = serde_json::to_string(&account).unwrap();
    assert!(!returned.contains("refresh"));
    assert!(!returned.contains("id_token"));
    assert!(!returned.contains("initial-access"));
    let saved = store.load().unwrap().unwrap();
    assert_eq!(saved.client_id, "oaiapp_test");
    assert_eq!(saved.refresh_token, "replacement-refresh");
}

#[tokio::test]
async fn concurrent_expired_calls_share_one_rotating_refresh() {
    let server = mock_server(false).await;
    let store = Arc::new(MemoryStore::default());
    let service = service(&server, store.clone());
    exchange(&service).await;
    let (first, second) = tokio::join!(service.access_token(), service.access_token());
    assert_eq!(first.unwrap().unwrap().token, "renewed-access");
    assert_eq!(second.unwrap().unwrap().token, "renewed-access");
    assert_eq!(*server.state.token_calls.lock().unwrap(), 2);
    assert_eq!(
        store.load().unwrap().unwrap().refresh_token,
        "replacement-refresh"
    );
}

#[tokio::test]
async fn terminal_refresh_failure_clears_the_saved_session_with_one_fix() {
    let server = mock_server(true).await;
    let store = Arc::new(MemoryStore::default());
    let service = service(&server, store.clone());
    exchange(&service).await;
    let error = match service.access_token().await {
        Err(error) => error,
        Ok(_) => panic!("terminal refresh unexpectedly succeeded"),
    };
    assert_eq!(error.kind, ErrorKind::SignedOut);
    assert!(error.message.contains("Continue with ChatGPT"));
    assert!(store.load().unwrap().is_none());
    assert!(service.status().unwrap().is_none());
}

#[tokio::test]
async fn sign_out_revokes_and_removes_the_stored_secret() {
    let server = mock_server(false).await;
    let store = Arc::new(MemoryStore::default());
    let service = service(&server, store.clone());
    exchange(&service).await;
    let result = service.sign_out().await.unwrap();
    assert!(result.remote_revoked);
    assert_eq!(*server.state.revoke_calls.lock().unwrap(), 1);
    assert!(store.load().unwrap().is_none());
    assert!(service.access_token().await.unwrap().is_none());
}

/// SEC 7: a revoke endpoint that takes the request and never answers holds the sign-out's
/// answer for `REVOKE_WAIT` (3 s) and no longer, under the client's own 30 s bound. The
/// answer says the revoke is not confirmed and the saved sign-in is gone. After the answer
/// the revoke is still waiting on its connection: it goes on in the background.
#[tokio::test]
async fn a_sign_out_answers_within_its_wait_when_the_revoke_never_answers() {
    let server = mock_server(false).await;
    let silent = tokio::net::TcpListener::bind(("127.0.0.1", 0))
        .await
        .unwrap();
    let mut endpoints = server.endpoints.clone();
    endpoints.revoke = format!("http://{}/revoke", silent.local_addr().unwrap());
    let store = Arc::new(MemoryStore::default());
    let service = ChatGptService::with_endpoints(
        store.clone(),
        "urn:uuid:00000000-0000-4000-8000-000000000000".into(),
        endpoints,
    );
    exchange(&service).await;
    let accepting = tokio::spawn(async move { silent.accept().await.unwrap().0 });
    let asked = std::time::Instant::now();
    let signed_out = tokio::time::timeout(Duration::from_secs(4), service.sign_out())
        .await
        .expect("the sign-out returns within 4 s while the revoke never answers")
        .unwrap();
    let waited = asked.elapsed();
    assert!(!signed_out.remote_revoked);
    assert!(
        waited >= REVOKE_WAIT,
        "the answer waits for the revoke first: {waited:?}"
    );
    assert!(store.load().unwrap().is_none());
    assert!(service.status().unwrap().is_none());
    assert!(service.access_token().await.unwrap().is_none());
    let connection = tokio::time::timeout(Duration::from_secs(1), accepting)
        .await
        .expect("the revoke reached the endpoint")
        .unwrap();
    let mut request = Vec::new();
    let mut buffer = [0u8; 4096];
    /* the request is read; then half a second with nothing to read means the revoke is
       still waiting on an open connection, and an end of stream means it was dropped */
    let still_open = loop {
        match tokio::time::timeout(Duration::from_millis(500), connection.readable()).await {
            Err(_) => break true,
            Ok(Err(_)) => break false,
            Ok(Ok(())) => match connection.try_read(&mut buffer) {
                Ok(0) => break false,
                Ok(read) => request.extend_from_slice(&buffer[..read]),
                Err(error) if error.kind() == std::io::ErrorKind::WouldBlock => continue,
                Err(_) => break false,
            },
        }
    };
    assert!(
        String::from_utf8_lossy(&request).contains("token_type_hint=refresh_token"),
        "the revoke sent the saved refresh credential"
    );
    assert!(
        still_open,
        "the revoke still waits for its answer after the sign-out returned"
    );
}

/// SEC 7: sign-out is the last word and never waits. A renewal is held at a token endpoint
/// that does not answer, under the client's own 30 s bound. The sign-out returns within a
/// second and leaves no credential; released after it, the renewal saves nothing, hands
/// out no token and keeps none in memory.
#[tokio::test]
async fn a_sign_out_never_waits_for_a_stalled_renewal_which_then_saves_nothing() {
    let server = mock_server_with(MockOptions {
        hold_refresh: true,
        ..MockOptions::default()
    })
    .await;
    let store = Arc::new(MemoryStore::default());
    let service = service(&server, store.clone());
    exchange(&service).await;
    let state = server.state.clone();
    let signing_out = async {
        state.refresh_arrived.notified().await;
        let asked = std::time::Instant::now();
        let result = tokio::time::timeout(Duration::from_secs(1), service.sign_out())
            .await
            .expect("the sign-out returns within a second while the renewal is held");
        let waited = asked.elapsed();
        assert!(store.load().unwrap().is_none());
        state.release_refresh.notify_one();
        (result, waited)
    };
    let (renewed, (signed_out, waited)) = tokio::join!(service.access_token(), signing_out);
    assert!(waited < Duration::from_secs(1), "{waited:?}");
    assert!(signed_out.unwrap().remote_revoked);
    assert!(
        renewed.unwrap().is_none(),
        "a renewal that ends after a sign-out hands out no token"
    );
    assert!(store.load().unwrap().is_none());
    assert!(service.session.lock().await.access.is_none());
    assert!(service.status().unwrap().is_none());
    assert!(service.access_token().await.unwrap().is_none());
    assert_eq!(*server.state.token_calls.lock().unwrap(), 2);
}

/// SEC 4 and 7: the client's bound still ends a renewal that is never released, and the
/// sign-out beside it stands: no credential, no access token.
#[tokio::test]
async fn a_stalled_renewal_ends_within_the_clients_bound_and_the_sign_out_stands() {
    let server = mock_server_with(MockOptions {
        hold_refresh: true,
        ..MockOptions::default()
    })
    .await;
    let store = Arc::new(MemoryStore::default());
    let bound = Duration::from_millis(400);
    let service = ChatGptService::with_limits(
        store.clone(),
        "urn:uuid:00000000-0000-4000-8000-000000000000".into(),
        server.endpoints.clone(),
        HttpLimits {
            connect: bound,
            total: bound,
        },
    );
    exchange(&service).await;
    let state = server.state.clone();
    let renewal = async {
        tokio::time::timeout(Duration::from_secs(5), service.access_token())
            .await
            .expect("the stalled renewal ends within the client's bound")
    };
    let signing_out = async {
        state.refresh_arrived.notified().await;
        let asked = std::time::Instant::now();
        let result = tokio::time::timeout(Duration::from_secs(5), service.sign_out())
            .await
            .expect("the sign-out ends while the renewal is stalled");
        (result, asked.elapsed())
    };
    let (renewed, (signed_out, waited)) = tokio::join!(renewal, signing_out);
    assert_eq!(
        renewed.err().map(|error| error.kind),
        Some(ErrorKind::Unavailable)
    );
    assert!(signed_out.unwrap().remote_revoked);
    assert!(waited < bound + Duration::from_secs(1), "{waited:?}");
    assert!(store.load().unwrap().is_none());
    assert!(service.status().unwrap().is_none());
    assert!(service.access_token().await.unwrap().is_none());
}

/// SEC 7, across processes: two services on one store stand for two MEW processes, each
/// with its own session and its own count of sign-outs. One signs out while the other's
/// renewal is held; released, that renewal finds the store empty and saves nothing.
#[tokio::test]
async fn a_renewal_saves_nothing_after_another_process_signed_out() {
    let server = mock_server_with(MockOptions {
        hold_refresh: true,
        ..MockOptions::default()
    })
    .await;
    let store = Arc::new(MemoryStore::default());
    let first = service(&server, store.clone());
    let second = service(&server, store.clone());
    exchange(&first).await;
    let state = server.state.clone();
    let elsewhere = async {
        state.refresh_arrived.notified().await;
        second.sign_out().await.unwrap();
        assert!(store.load().unwrap().is_none());
        state.release_refresh.notify_one();
    };
    let (renewed, ()) = tokio::join!(first.access_token(), elsewhere);
    assert!(
        renewed.unwrap().is_none(),
        "a renewal that ends after another process signed out hands out no token"
    );
    assert!(store.load().unwrap().is_none());
    assert!(first.session.lock().await.access.is_none());
    assert!(first.status().unwrap().is_none());
}

/// SEC 7, across processes: while one renewal is held, another process renews or signs in
/// again, so the store holds a different credential. Released, the held renewal leaves
/// that credential as it is and keeps no access token.
#[tokio::test]
async fn a_renewal_leaves_a_credential_another_process_saved_meanwhile() {
    let server = mock_server_with(MockOptions {
        hold_refresh: true,
        ..MockOptions::default()
    })
    .await;
    let store = Arc::new(MemoryStore::default());
    let first = service(&server, store.clone());
    exchange(&first).await;
    let state = server.state.clone();
    let elsewhere = async {
        state.refresh_arrived.notified().await;
        let held = store.load().unwrap().unwrap();
        store
            .save(&Credentials {
                refresh_token: "another-process-refresh".into(),
                ..held
            })
            .unwrap();
        state.release_refresh.notify_one();
    };
    let (renewed, ()) = tokio::join!(first.access_token(), elsewhere);
    let error = renewed
        .err()
        .expect("a renewal hands out no token from a session the store no longer holds");
    assert_eq!(error.kind, ErrorKind::Unavailable);
    assert_eq!(
        store.load().unwrap().unwrap().refresh_token,
        "another-process-refresh"
    );
    assert!(first.session.lock().await.access.is_none());
}

/// SEC 7: a sign-out never waits for the session lock, and the access token in memory goes
/// with it: held by another call at the time, the lock is free again, and the next call
/// hands out no token.
#[tokio::test]
async fn a_sign_out_while_the_session_is_busy_still_ends_the_access_token_in_memory() {
    let server = mock_server(false).await;
    let store = Arc::new(MemoryStore::default());
    let service = service(&server, store.clone());
    exchange(&service).await;
    assert_eq!(
        service.access_token().await.unwrap().unwrap().token,
        "renewed-access"
    );
    let busy = service.session.lock().await;
    tokio::time::timeout(Duration::from_secs(1), service.sign_out())
        .await
        .expect("the sign-out returns while the session lock is held")
        .unwrap();
    drop(busy);
    assert!(store.load().unwrap().is_none());
    assert!(service.access_token().await.unwrap().is_none());
}

/// A store whose next save, once armed, waits at the door until the test lets it through
/// (5 s at most), so a sign-out can land between a renewal's last check and its write.
#[derive(Default)]
struct GateStore {
    inner: MemoryStore,
    armed: std::sync::atomic::AtomicBool,
    saving: StdMutex<Option<std::sync::mpsc::Sender<()>>>,
    go: StdMutex<Option<std::sync::mpsc::Receiver<()>>>,
}

impl CredentialStore for GateStore {
    fn load(&self) -> Result<Option<Credentials>, String> {
        self.inner.load()
    }
    fn save(&self, credentials: &Credentials) -> Result<(), String> {
        if self.armed.swap(false, std::sync::atomic::Ordering::SeqCst) {
            if let Some(saving) = self.saving.lock().unwrap().take() {
                let _ = saving.send(());
            }
            if let Some(go) = self.go.lock().unwrap().take() {
                let _ = go.recv_timeout(Duration::from_secs(5));
            }
        }
        self.inner.save(credentials)
    }
    fn clear(&self) -> Result<(), String> {
        self.inner.clear()
    }
    fn description(&self) -> String {
        self.inner.description()
    }
}

/// SEC 7: a sign-out that lands after a renewal's last check, while its save is under way,
/// still leaves no credential: the renewal sees the count move once it has written, and
/// takes back what it wrote.
#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn a_sign_out_during_a_renewals_save_leaves_no_credential() {
    let server = mock_server(false).await;
    let store = Arc::new(GateStore::default());
    /* the revoke goes to a port nothing listens on, so it is refused at once: while the
       save holds one worker thread, the sign-out leans on nothing but itself */
    let closed = tokio::net::TcpListener::bind(("127.0.0.1", 0))
        .await
        .unwrap()
        .local_addr()
        .unwrap();
    let mut endpoints = server.endpoints.clone();
    endpoints.revoke = format!("http://{closed}/revoke");
    let service = Arc::new(ChatGptService::with_endpoints(
        store.clone(),
        "urn:uuid:00000000-0000-4000-8000-000000000000".into(),
        endpoints,
    ));
    exchange(&service).await;
    let (saving_tx, saving_rx) = std::sync::mpsc::channel();
    let (go_tx, go_rx) = std::sync::mpsc::channel();
    *store.saving.lock().unwrap() = Some(saving_tx);
    *store.go.lock().unwrap() = Some(go_rx);
    store.armed.store(true, std::sync::atomic::Ordering::SeqCst);
    let renewing = tokio::spawn({
        let service = service.clone();
        async move { service.access_token().await }
    });
    tokio::task::spawn_blocking(move || saving_rx.recv_timeout(Duration::from_secs(5)))
        .await
        .unwrap()
        .expect("the renewal reaches its save");
    let signed_out = tokio::time::timeout(Duration::from_secs(1), service.sign_out())
        .await
        .expect("the sign-out returns while the renewal is saving")
        .unwrap();
    assert!(!signed_out.remote_revoked);
    assert!(store.load().unwrap().is_none());
    go_tx.send(()).unwrap();
    let renewed = renewing.await.unwrap();
    assert!(
        renewed.unwrap().is_none(),
        "a renewal whose save a sign-out overtook hands out no token"
    );
    assert!(store.load().unwrap().is_none());
    assert!(service.session.lock().await.access.is_none());
}

/// SEC 4: sign-out is the last word. A sign-in whose code exchange is still running when
/// the owner signs out saves nothing when it ends, on disk or in memory. The exchange is
/// held at the endpoint until the sign-out has returned.
#[tokio::test]
async fn a_sign_in_that_ends_after_a_sign_out_saves_nothing() {
    let server = mock_server_with(MockOptions {
        hold_exchange: true,
        ..MockOptions::default()
    })
    .await;
    let store = Arc::new(MemoryStore::default());
    let service = service(&server, store.clone());
    let state = server.state.clone();
    let signing_in = service.exchange(
        "test-code",
        Some("oaiapp_test"),
        "http://127.0.0.1:12345/auth/callback",
        "test-verifier",
        "test-nonce",
    );
    let signing_out = async {
        state.exchange_arrived.notified().await;
        let result = tokio::time::timeout(Duration::from_secs(5), service.sign_out())
            .await
            .expect("the sign-out returns while the exchange is held")
            .unwrap();
        assert!(store.load().unwrap().is_none());
        state.release_exchange.notify_one();
        result
    };
    let (signed_in, signed_out) = tokio::join!(signing_in, signing_out);
    // the exchange had saved nothing yet, so there was nothing to revoke
    assert!(!signed_out.remote_revoked);
    let error = signed_in.expect_err("a sign-in that ends after a sign-out saves nothing");
    assert_eq!(error.kind, ErrorKind::SignedOut);
    assert!(error.message.contains("Continue with ChatGPT"));
    assert!(store.load().unwrap().is_none());
    assert!(service.status().unwrap().is_none());
    assert!(service.access_token().await.unwrap().is_none());
    assert_eq!(*server.state.token_calls.lock().unwrap(), 1);
}

/// SEC 4: a device that cannot build the HTTP client still signs out: the saved session
/// goes, and only the remote revoke is skipped.
#[tokio::test]
async fn a_sign_out_with_no_http_client_leaves_no_credential() {
    let store = Arc::new(MemoryStore::default());
    store
        .save(&Credentials {
            client_id: "oaiapp_test".into(),
            subject: "user-1".into(),
            email: None,
            refresh_token: "saved-refresh".into(),
            scopes: vec![PLAN_SCOPE.into()],
        })
        .unwrap();
    let service = ChatGptService {
        store: store.clone(),
        host_id: "urn:uuid:00000000-0000-4000-8000-000000000000".into(),
        endpoints: Endpoints::default(),
        http: None,
        session: Mutex::new(Session::default()),
        sign_outs: AtomicU64::new(0),
        keys: RwLock::new(HashMap::new()),
    };
    let result = service.sign_out().await.unwrap();
    assert!(!result.remote_revoked);
    assert!(store.load().unwrap().is_none());
    assert!(service.status().unwrap().is_none());
}

#[tokio::test]
async fn wrong_nonce_and_non_rs256_identity_are_rejected() {
    let server = mock_server(false).await;
    let store = Arc::new(MemoryStore::default());
    let service = service(&server, store.clone());
    let wrong_nonce = service
        .exchange(
            "test-code",
            Some("oaiapp_test"),
            "http://127.0.0.1:12345/auth/callback",
            "test-verifier",
            "wrong-nonce",
        )
        .await;
    assert_eq!(wrong_nonce.unwrap_err().kind, ErrorKind::InvalidSignIn);
    assert!(store.load().unwrap().is_none());

    let insecure = identity_token(&server.endpoints.issuer, Algorithm::HS256);
    let result = service
        .validate_identity(&insecure, "oaiapp_test", Some("test-nonce"))
        .await;
    assert_eq!(result.unwrap_err().kind, ErrorKind::InvalidSignIn);
}

#[tokio::test]
async fn wrong_issuer_audience_and_expired_identity_are_rejected() {
    let server = mock_server(false).await;
    let service = service(&server, Arc::new(MemoryStore::default()));
    for token in [
        identity_token_with(
            "https://example.test",
            "oaiapp_test",
            "test-key",
            unix_now() + 3600,
            Algorithm::RS256,
        ),
        identity_token_with(
            &server.endpoints.issuer,
            "oaiapp_other",
            "test-key",
            unix_now() + 3600,
            Algorithm::RS256,
        ),
        identity_token_with(
            &server.endpoints.issuer,
            "oaiapp_test",
            "test-key",
            unix_now() - 3600,
            Algorithm::RS256,
        ),
    ] {
        let result = service
            .validate_identity(&token, "oaiapp_test", Some("test-nonce"))
            .await;
        assert_eq!(result.unwrap_err().kind, ErrorKind::InvalidSignIn);
    }
}

#[tokio::test]
async fn an_unknown_key_refetches_once_then_rejects_and_insecure_discovery_is_opt_in() {
    let server = mock_server(false).await;
    let service = service(&server, Arc::new(MemoryStore::default()));
    let token = identity_token_with(
        &server.endpoints.issuer,
        "oaiapp_test",
        "unknown-key",
        unix_now() + 3600,
        Algorithm::RS256,
    );
    let result = service
        .validate_identity(&token, "oaiapp_test", Some("test-nonce"))
        .await;
    assert_eq!(result.unwrap_err().kind, ErrorKind::InvalidSignIn);
    assert_eq!(*server.state.jwks_calls.lock().unwrap(), 1);
    assert!(!safe_jwks_uri("http://127.0.0.1:12345/jwks", false));
    assert!(safe_jwks_uri("http://127.0.0.1:12345/jwks", true));
}

#[test]
fn realistic_session_fits_the_windows_secret_limit_without_an_id_token() {
    let credentials = Credentials {
        client_id: "oaiapp_test".into(),
        subject: "test-subject".into(),
        email: Some("owner@example.test".into()),
        refresh_token: "r".repeat(1024),
        scopes: vec![
            "chatgpt.tokens.use.direct".into(),
            "email".into(),
            "offline_access".into(),
            "openid".into(),
            "profile".into(),
            "resource.invoke".into(),
        ],
    };
    let encoded = serde_json::to_string(&credentials).unwrap();
    assert!(!encoded.contains("id_token"));
    assert!(encoded.len() <= 2560);
    assert!(encoded.encode_utf16().count() <= 1280);
}

#[cfg(target_os = "linux")]
#[test]
fn file_store_writes_owner_only_and_clears() {
    use std::os::unix::fs::PermissionsExt;
    let path = std::env::temp_dir()
        .join(format!("mew-chatgpt-test-{}", std::process::id()))
        .join("credentials.json");
    let store = FileCredentialStore::new(path.clone());
    let credentials = Credentials {
        client_id: "oaiapp_test".into(),
        subject: "test-subject".into(),
        email: None,
        refresh_token: "test-refresh".into(),
        scopes: vec!["openid".into()],
    };
    store.save(&credentials).unwrap();
    assert_eq!(
        std::fs::metadata(&path).unwrap().permissions().mode() & 0o777,
        0o600
    );
    assert!(store.load().unwrap() == Some(credentials));
    store.clear().unwrap();
    assert!(!path.exists());
    std::fs::remove_dir_all(path.parent().unwrap()).unwrap();
}

#[cfg(unix)]
#[test]
fn an_existing_temp_file_with_mode_0644_ends_0600_after_write_private() {
    use std::os::unix::fs::PermissionsExt;
    let dir = std::env::temp_dir().join(format!("mew-chatgpt-tmp-mode-{}", std::process::id()));
    std::fs::create_dir_all(&dir).unwrap();
    let path = dir.join("credentials.json");
    /* an earlier run left its temp file behind, readable by everyone */
    let leftover = path.with_extension("tmp");
    std::fs::write(&leftover, "{}").unwrap();
    std::fs::set_permissions(&leftover, std::fs::Permissions::from_mode(0o644)).unwrap();
    assert_eq!(
        std::fs::metadata(&leftover).unwrap().permissions().mode() & 0o777,
        0o644
    );

    let store = FileCredentialStore::new(path.clone());
    let credentials = Credentials {
        client_id: "oaiapp_test".into(),
        subject: "test-subject".into(),
        email: None,
        refresh_token: "test-refresh".into(),
        scopes: vec!["openid".into()],
    };
    store.save(&credentials).unwrap();
    assert_eq!(
        std::fs::metadata(&path).unwrap().permissions().mode() & 0o777,
        0o600
    );
    assert!(!leftover.exists());
    std::fs::remove_dir_all(&dir).unwrap();
}
