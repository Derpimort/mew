use axum::{
    body::Bytes,
    extract::{DefaultBodyLimit, Extension, State},
    http::{header, HeaderMap, StatusCode, Uri},
    middleware::{self, Next},
    response::Response,
    routing::post,
    Router,
};
use serde::{Deserialize, Serialize};
use std::{
    collections::HashMap,
    net::{IpAddr, Ipv4Addr},
    sync::{
        atomic::{AtomicU64, Ordering},
        Arc, Mutex, RwLock,
    },
    time::Duration,
};
use hyper_util::{
    rt::{TokioIo, TokioTimer},
    service::TowerToHyperService,
};
use subtle::ConstantTimeEq;

#[cfg(test)]
mod tests;
use tokio::{
    net::TcpListener,
    sync::{oneshot, Semaphore},
    task::JoinHandle,
};

pub const MAX_BODY_BYTES: usize = 1024 * 1024;
const DEFAULT_TIMEOUT: Duration = Duration::from_secs(60);

/// What the loopback listener lets one client hold (SEC 4). A local process that opens
/// sockets and sends nothing is dropped once `header_read` passes, and the listener
/// holds at most `connections` at once, so a held socket stalls Claude Code's MEW tools
/// for at most `header_read`. A request that has passed the guard is answered within
/// the webview's answer time plus `request_margin`: a body still arriving then gets 408.
#[derive(Clone, Copy, Debug)]
pub struct ListenLimits {
    pub header_read: Duration,
    pub request_margin: Duration,
    pub connections: usize,
}

impl Default for ListenLimits {
    fn default() -> Self {
        Self {
            header_read: Duration::from_secs(30),
            request_margin: Duration::from_secs(10),
            connections: 32,
        }
    }
}

#[derive(Clone, Debug, Deserialize, Eq, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Caller {
    pub kind: String,
    pub id: String,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct WebviewRequest {
    pub id: String,
    pub caller: Caller,
    pub headers: HashMap<String, String>,
    pub body: String,
}

#[derive(Clone, Debug)]
pub struct WebviewResponse {
    pub status: u16,
    pub body: String,
}

struct Inner {
    tokens: RwLock<HashMap<String, Caller>>,
    pending: Mutex<HashMap<String, oneshot::Sender<WebviewResponse>>>,
    next_id: AtomicU64,
    timeout: Duration,
}

#[derive(Clone)]
pub struct McpBridge {
    inner: Arc<Inner>,
}

impl McpBridge {
    pub fn new(timeout: Duration) -> Self {
        Self {
            inner: Arc::new(Inner {
                tokens: RwLock::new(HashMap::new()),
                pending: Mutex::new(HashMap::new()),
                next_id: AtomicU64::new(1),
                timeout,
            }),
        }
    }

    pub fn register_token(&self, token: String, caller: Caller) {
        self.inner
            .tokens
            .write()
            .expect("MCP token lock")
            .insert(token, caller);
    }

    pub fn revoke_token(&self, token: &str) {
        self.inner
            .tokens
            .write()
            .expect("MCP token lock")
            .remove(token);
    }

    pub fn respond(&self, id: &str, reply: WebviewResponse) -> bool {
        let sender = self
            .inner
            .pending
            .lock()
            .expect("MCP pending lock")
            .remove(id);
        sender.is_some_and(|pending| pending.send(reply).is_ok())
    }

    fn close_pending(&self) {
        self.inner.pending.lock().expect("MCP pending lock").clear();
    }

    fn caller(&self, headers: &HeaderMap) -> Option<Caller> {
        let authorization = headers.get(header::AUTHORIZATION)?.to_str().ok()?;
        let (scheme, presented) = authorization.split_once(' ')?;
        if !scheme.eq_ignore_ascii_case("bearer") {
            return None;
        }
        let tokens = self.inner.tokens.read().expect("MCP token lock");
        let mut caller = None;
        for (expected, candidate) in tokens.iter() {
            if bool::from(expected.as_bytes().ct_eq(presented.as_bytes())) {
                caller = Some(candidate.clone());
            }
        }
        caller
    }
}

impl Default for McpBridge {
    fn default() -> Self {
        Self::new(DEFAULT_TIMEOUT)
    }
}

type Forward = Arc<dyn Fn(WebviewRequest) -> Result<(), String> + Send + Sync>;

#[derive(Clone)]
struct AppState {
    bridge: McpBridge,
    forward: Forward,
    port: u16,
    request_limit: Duration,
}

pub struct McpServer {
    bridge: McpBridge,
    port: u16,
    shutdown: Option<oneshot::Sender<()>>,
    join: Option<JoinHandle<()>>,
}

impl McpServer {
    pub async fn start<F>(forward: F) -> std::io::Result<Self>
    where
        F: Fn(WebviewRequest) -> Result<(), String> + Send + Sync + 'static,
    {
        Self::start_with_timeout(DEFAULT_TIMEOUT, forward).await
    }

    pub async fn start_with_timeout<F>(timeout: Duration, forward: F) -> std::io::Result<Self>
    where
        F: Fn(WebviewRequest) -> Result<(), String> + Send + Sync + 'static,
    {
        Self::start_with_limits(timeout, ListenLimits::default(), forward).await
    }

    pub async fn start_with_limits<F>(
        timeout: Duration,
        limits: ListenLimits,
        forward: F,
    ) -> std::io::Result<Self>
    where
        F: Fn(WebviewRequest) -> Result<(), String> + Send + Sync + 'static,
    {
        let listener = TcpListener::bind((Ipv4Addr::LOCALHOST, 0)).await?;
        let port = listener.local_addr()?.port();
        let bridge = McpBridge::new(timeout);
        let state = AppState {
            bridge: bridge.clone(),
            forward: Arc::new(forward),
            port,
            request_limit: timeout + limits.request_margin,
        };
        let app = router(state);
        let (shutdown, shutdown_rx) = oneshot::channel();
        let join = tokio::spawn(serve(listener, app, limits, shutdown_rx));
        Ok(Self {
            bridge,
            port,
            shutdown: Some(shutdown),
            join: Some(join),
        })
    }

    pub fn bridge(&self) -> McpBridge {
        self.bridge.clone()
    }

    pub fn port(&self) -> u16 {
        self.port
    }

    pub async fn stop(mut self) {
        if let Some(shutdown) = self.shutdown.take() {
            let _ = shutdown.send(());
        }
        self.bridge.close_pending();
        if let Some(join) = self.join.take() {
            let _ = join.await;
        }
    }
}

impl Drop for McpServer {
    fn drop(&mut self) {
        if let Some(shutdown) = self.shutdown.take() {
            let _ = shutdown.send(());
        }
        self.bridge.close_pending();
    }
}

/// The accept loop (SEC 4): one connection per slot of `limits.connections`, each with
/// hyper's header-read timeout, so a socket that sends nothing gives its slot back. At
/// the cap, a new client waits in the listen queue until a slot is free. Stop ends the
/// loop and closes the listener.
async fn serve(
    listener: TcpListener,
    app: Router,
    limits: ListenLimits,
    mut shutdown: oneshot::Receiver<()>,
) {
    let slots = Arc::new(Semaphore::new(limits.connections.max(1)));
    loop {
        let slot = tokio::select! {
            _ = &mut shutdown => return,
            slot = slots.clone().acquire_owned() => match slot {
                Ok(slot) => slot,
                Err(_) => return,
            },
        };
        let stream = tokio::select! {
            _ = &mut shutdown => return,
            accepted = listener.accept() => match accepted {
                Ok((stream, _)) => stream,
                Err(error) => {
                    eprintln!("mew: local tool server could not accept a connection: {error}");
                    tokio::time::sleep(Duration::from_millis(50)).await;
                    continue;
                }
            },
        };
        let service = TowerToHyperService::new(app.clone());
        tokio::spawn(async move {
            let mut http = hyper::server::conn::http1::Builder::new();
            http.timer(TokioTimer::new())
                .header_read_timeout(limits.header_read);
            let _ = http
                .serve_connection(TokioIo::new(stream), service)
                .await;
            drop(slot);
        });
    }
}

fn router(state: AppState) -> Router {
    Router::new()
        .route("/mcp", post(handle))
        .route_layer(middleware::from_fn_with_state(state.clone(), guard))
        .layer(DefaultBodyLimit::max(MAX_BODY_BYTES))
        .with_state(state)
}

fn loopback_authority(value: &str) -> bool {
    let Ok(authority) = value.parse::<axum::http::uri::Authority>() else {
        return false;
    };
    let host = authority.host();
    host.eq_ignore_ascii_case("localhost")
        || host
            .trim_start_matches('[')
            .trim_end_matches(']')
            .parse::<IpAddr>()
            .is_ok_and(|ip| ip.is_loopback())
}

fn valid_origin(headers: &HeaderMap, port: u16) -> bool {
    let mut origins = headers.get_all(header::ORIGIN).iter();
    let Some(origin) = origins.next() else {
        return true;
    };
    if origins.next().is_some() {
        return false;
    }
    let Ok(uri) = origin.to_str().unwrap_or("").parse::<Uri>() else {
        return false;
    };
    uri.scheme_str() == Some("http")
        && uri.authority().is_some_and(|authority| {
            loopback_authority(authority.as_str()) && authority.port_u16() == Some(port)
        })
        && uri
            .path_and_query()
            .is_some_and(|path| path.as_str() == "/")
}

fn transport_error(status: StatusCode, message: &str) -> Response {
    Response::builder()
        .status(status)
        .header(header::CONTENT_TYPE, "application/json")
        .body(axum::body::Body::from(
            serde_json::json!({ "error": message }).to_string(),
        ))
        .expect("static MCP error response")
}

async fn guard(
    State(state): State<AppState>,
    mut request: axum::http::Request<axum::body::Body>,
    next: Next,
) -> Response {
    let headers = request.headers();
    if !headers
        .get(header::HOST)
        .and_then(|host| host.to_str().ok())
        .is_some_and(loopback_authority)
    {
        return transport_error(StatusCode::FORBIDDEN, "Host must be loopback");
    }
    if !valid_origin(headers, state.port) {
        return transport_error(StatusCode::FORBIDDEN, "Origin must be this loopback server");
    }
    let Some(caller) = state.bridge.caller(headers) else {
        return transport_error(StatusCode::UNAUTHORIZED, "A valid bearer token is required");
    };
    request.extensions_mut().insert(caller);
    // SEC 4: the body arrives and the webview answers within the request's time
    match tokio::time::timeout(state.request_limit, next.run(request)).await {
        Ok(response) => response,
        Err(_) => transport_error(
            StatusCode::REQUEST_TIMEOUT,
            "The request did not arrive in time",
        ),
    }
}

async fn handle(
    State(state): State<AppState>,
    Extension(caller): Extension<Caller>,
    headers: HeaderMap,
    body: Bytes,
) -> Response {
    let Ok(body) = String::from_utf8(body.to_vec()) else {
        return transport_error(
            StatusCode::BAD_REQUEST,
            "The request body must be UTF-8 JSON",
        );
    };

    let id = state
        .bridge
        .inner
        .next_id
        .fetch_add(1, Ordering::Relaxed)
        .to_string();
    let forwarded_headers = headers
        .iter()
        .filter(|(name, _)| {
            !matches!(
                name.as_str(),
                "authorization" | "host" | "origin" | "content-length"
            )
        })
        .filter_map(|(name, value)| {
            value
                .to_str()
                .ok()
                .map(|value| (name.as_str().to_string(), value.to_string()))
        })
        .collect();
    let (sender, receiver) = oneshot::channel();
    state
        .bridge
        .inner
        .pending
        .lock()
        .expect("MCP pending lock")
        .insert(id.clone(), sender);
    let _entry = PendingEntry {
        bridge: &state.bridge,
        id: &id,
    };
    let request = WebviewRequest {
        id: id.clone(),
        caller,
        headers: forwarded_headers,
        body,
    };
    if (state.forward)(request).is_err() {
        return transport_error(
            StatusCode::SERVICE_UNAVAILABLE,
            "The webview is unavailable",
        );
    }

    match tokio::time::timeout(state.bridge.inner.timeout, receiver).await {
        Ok(Ok(reply)) => Response::builder()
            .status(StatusCode::from_u16(reply.status).unwrap_or(StatusCode::BAD_GATEWAY))
            .header(header::CONTENT_TYPE, "application/json")
            .body(axum::body::Body::from(reply.body))
            .expect("MCP webview response"),
        Ok(Err(_)) => transport_error(StatusCode::SERVICE_UNAVAILABLE, "The webview disconnected"),
        Err(_) => transport_error(
            StatusCode::GATEWAY_TIMEOUT,
            "The webview did not answer in time",
        ),
    }
}

/// A request's place in `pending`, given up however its handler ends: answered, timed
/// out, refused by the webview, or cut off by the guard's time limit (SEC 4).
struct PendingEntry<'a> {
    bridge: &'a McpBridge,
    id: &'a str,
}

impl Drop for PendingEntry<'_> {
    fn drop(&mut self) {
        if let Ok(mut pending) = self.bridge.inner.pending.lock() {
            pending.remove(self.id);
        }
    }
}
