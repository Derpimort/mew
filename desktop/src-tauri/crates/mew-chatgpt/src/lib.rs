mod store;
#[cfg(test)]
mod tests;

use jsonwebtoken::{decode, decode_header, Algorithm, DecodingKey, Validation};
use serde::{Deserialize, Serialize};
use std::{
    collections::{HashMap, HashSet},
    sync::{Arc, RwLock},
    time::{Duration, SystemTime, UNIX_EPOCH},
};
pub use store::{CredentialStore, Credentials, FileCredentialStore};
use tokio::sync::Mutex;

const RESOURCE: &str = "https://api.openai.com/v1";
const SCOPES: &str =
    "openid profile email offline_access resource.invoke chatgpt.tokens.use.direct";
const PLAN_SCOPE: &str = "chatgpt.tokens.use.direct";

#[derive(Clone)]
pub struct Endpoints {
    pub issuer: String,
    pub authorize: String,
    pub token: String,
    pub revoke: String,
    pub discovery: String,
    pub allow_insecure: bool,
}

impl Default for Endpoints {
    fn default() -> Self {
        Self {
            issuer: "https://auth.openai.com".into(),
            authorize: "https://auth.openai.com/api/accounts/authorize".into(),
            token: "https://auth.openai.com/api/accounts/oauth/token".into(),
            revoke: "https://auth.openai.com/api/accounts/oauth/revoke".into(),
            discovery: "https://auth.openai.com/.well-known/openid-configuration".into(),
            allow_insecure: false,
        }
    }
}

/// How long the ChatGPT client waits on OpenAI (SEC 4). A renewal holds the session lock
/// across its call and a sign-out takes that lock, so every call is bounded: a stalled
/// network ends a renewal within `total`, and the sign-out goes on.
#[derive(Clone, Copy, Debug)]
pub struct HttpLimits {
    /// to open the connection
    pub connect: Duration,
    /// for the whole call, from connecting until the answer's body is read
    pub total: Duration,
}

impl Default for HttpLimits {
    fn default() -> Self {
        Self {
            connect: Duration::from_secs(10),
            total: Duration::from_secs(30),
        }
    }
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AccessToken {
    pub token: String,
    pub expires_at: u64,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AccountStatus {
    pub email: Option<String>,
    pub plan_usage: bool,
    pub storage: String,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SignOutResult {
    pub remote_revoked: bool,
}

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum ErrorKind {
    Unavailable,
    SignedOut,
    InvalidSignIn,
}

#[derive(Clone, Debug)]
pub struct ServiceError {
    pub kind: ErrorKind,
    pub message: String,
}

impl ServiceError {
    fn unavailable(message: impl Into<String>) -> Self {
        Self {
            kind: ErrorKind::Unavailable,
            message: message.into(),
        }
    }

    fn invalid(message: impl Into<String>) -> Self {
        Self {
            kind: ErrorKind::InvalidSignIn,
            message: message.into(),
        }
    }

    fn signed_out() -> Self {
        Self {
            kind: ErrorKind::SignedOut,
            message: "Choose Continue with ChatGPT to sign in again; the saved session expired."
                .into(),
        }
    }

    fn signed_out_meanwhile() -> Self {
        Self {
            kind: ErrorKind::SignedOut,
            message: "You signed out while this sign-in was finishing, so MEW set it aside; choose Continue with ChatGPT to sign in again."
                .into(),
        }
    }
}

impl std::fmt::Display for ServiceError {
    fn fmt(&self, formatter: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        formatter.write_str(&self.message)
    }
}

#[derive(Default)]
struct Session {
    access: Option<AccessToken>,
    /// Sign-outs so far (SEC 4). A sign-in notes the count as its exchange starts and
    /// saves only if it is unchanged, under this lock: sign-out is the last word.
    sign_outs: u64,
}

pub struct ChatGptService {
    store: Arc<dyn CredentialStore>,
    host_id: String,
    endpoints: Endpoints,
    http: Option<reqwest::Client>,
    session: Mutex<Session>,
    keys: RwLock<HashMap<String, DecodingKey>>,
}

#[derive(Deserialize)]
struct TokenResponse {
    access_token: String,
    refresh_token: Option<String>,
    id_token: Option<String>,
    expires_in: u64,
    scope: String,
}

#[derive(Deserialize)]
struct Discovery {
    issuer: String,
    jwks_uri: String,
}

#[derive(Deserialize)]
struct JwkSet {
    keys: Vec<Jwk>,
}

#[derive(Deserialize)]
struct Jwk {
    kid: Option<String>,
    kty: String,
    alg: Option<String>,
    n: String,
    e: String,
}

#[derive(Debug, Deserialize)]
struct Identity {
    sub: Option<String>,
    nonce: Option<String>,
    email: Option<String>,
    email_verified: Option<bool>,
}

impl ChatGptService {
    pub fn new(store: Arc<dyn CredentialStore>, host_id: String) -> Self {
        Self::with_endpoints(store, host_id, Endpoints::default())
    }

    pub fn with_endpoints(
        store: Arc<dyn CredentialStore>,
        host_id: String,
        endpoints: Endpoints,
    ) -> Self {
        Self::with_limits(store, host_id, endpoints, HttpLimits::default())
    }

    pub fn with_limits(
        store: Arc<dyn CredentialStore>,
        host_id: String,
        endpoints: Endpoints,
        limits: HttpLimits,
    ) -> Self {
        let _ = rustls::crypto::ring::default_provider().install_default();
        Self {
            store,
            host_id,
            endpoints,
            http: reqwest::Client::builder()
                .connect_timeout(limits.connect)
                .timeout(limits.total)
                .build()
                .ok(),
            session: Mutex::new(Session::default()),
            keys: RwLock::new(HashMap::new()),
        }
    }

    fn client(&self) -> Result<&reqwest::Client, ServiceError> {
        self.http.as_ref().ok_or_else(|| {
            ServiceError::unavailable(
                "ChatGPT networking is unavailable; check this device's certificate store and restart MEW.",
            )
        })
    }

    pub fn status(&self) -> Result<Option<AccountStatus>, ServiceError> {
        let credentials = self.load()?;
        Ok(credentials.map(|credentials| AccountStatus {
            email: credentials.email,
            plan_usage: credentials.scopes.iter().any(|scope| scope == PLAN_SCOPE),
            storage: self.store.description(),
        }))
    }

    pub fn begin(
        &self,
        redirect_uri: &str,
        state: &str,
        nonce: &str,
        challenge: &str,
    ) -> Result<String, ServiceError> {
        let saved = self.load()?;
        let client_id = saved
            .as_ref()
            .map(|credentials| credentials.client_id.as_str())
            .unwrap_or("dynamic_agent_client");
        let mut url = reqwest::Url::parse(&self.endpoints.authorize)
            .map_err(|_| ServiceError::invalid("ChatGPT sign-in is unavailable; try again."))?;
        url.query_pairs_mut()
            .append_pair("client_id", client_id)
            .append_pair("response_type", "code")
            .append_pair("redirect_uri", redirect_uri)
            .append_pair("scope", SCOPES)
            .append_pair("resource", RESOURCE)
            .append_pair("state", state)
            .append_pair("nonce", nonce)
            .append_pair("code_challenge_method", "S256")
            .append_pair("code_challenge", challenge)
            .append_pair("ext_agent_host_id", &self.host_id);
        if saved.is_none() {
            url.query_pairs_mut().append_pair("agent_name_hint", "MEW");
        }
        if let Some(email) = saved.and_then(|credentials| credentials.email) {
            url.query_pairs_mut().append_pair("login_hint", &email);
        }
        Ok(url.into())
    }

    pub async fn exchange(
        &self,
        code: &str,
        client_id: Option<&str>,
        redirect_uri: &str,
        verifier: &str,
        nonce: &str,
    ) -> Result<AccountStatus, ServiceError> {
        let sign_outs = self.session.lock().await.sign_outs;
        let saved = self.load()?;
        let client_id = match (saved.as_ref(), client_id) {
            (Some(existing), Some(returned)) if existing.client_id != returned => {
                return Err(ServiceError::invalid(
                    "The ChatGPT account registration changed; start sign-in again.",
                ));
            }
            (Some(existing), _) => existing.client_id.clone(),
            (None, Some(returned))
                if returned != "dynamic_agent_client" && !returned.is_empty() =>
            {
                returned.to_string()
            }
            (None, _) => {
                return Err(ServiceError::invalid(
                    "ChatGPT registration did not finish; choose Continue with ChatGPT again.",
                ));
            }
        };
        let response = self
            .client()?
            .post(&self.endpoints.token)
            .form(&[
                ("grant_type", "authorization_code"),
                ("client_id", &client_id),
                ("code", code),
                ("code_verifier", verifier),
                ("redirect_uri", redirect_uri),
                ("resource", RESOURCE),
            ])
            .send()
            .await
            .map_err(|_| {
                ServiceError::unavailable("ChatGPT sign-in could not connect; try again.")
            })?;
        let tokens = Self::read_tokens(response).await?;
        let id_token = tokens
            .id_token
            .clone()
            .ok_or_else(|| ServiceError::invalid("ChatGPT returned no identity; sign in again."))?;
        let identity = self
            .validate_identity(&id_token, &client_id, Some(nonce))
            .await?;
        self.save_session(saved, tokens, identity, client_id, sign_outs)
            .await
    }

    pub async fn access_token(&self) -> Result<Option<AccessToken>, ServiceError> {
        let mut session = self.session.lock().await;
        let now = unix_now();
        if let Some(access) = session.access.as_ref() {
            if access.expires_at > now + 60 {
                return Ok(Some(access.clone()));
            }
        }
        let Some(credentials) = self.load()? else {
            return Ok(None);
        };
        let response = self
            .client()?
            .post(&self.endpoints.token)
            .form(&[
                ("grant_type", "refresh_token"),
                ("client_id", credentials.client_id.as_str()),
                ("refresh_token", credentials.refresh_token.as_str()),
                ("resource", RESOURCE),
            ])
            .send()
            .await
            .map_err(|_| {
                ServiceError::unavailable("ChatGPT could not renew the session; try again shortly.")
            })?;
        if !response.status().is_success() {
            #[derive(Deserialize)]
            struct ErrorBody {
                error: Option<String>,
            }
            let code = response
                .json::<ErrorBody>()
                .await
                .ok()
                .and_then(|body| body.error)
                .unwrap_or_default();
            if terminal_refresh_error(&code) {
                self.store.clear().map_err(ServiceError::unavailable)?;
                session.access = None;
                return Err(ServiceError::signed_out());
            }
            return Err(ServiceError::unavailable(
                "ChatGPT could not renew the session; try again shortly.",
            ));
        }
        let tokens = Self::read_tokens(response).await?;
        let identity = match tokens.id_token.as_deref() {
            Some(token) => Some(
                self.validate_identity(token, &credentials.client_id, None)
                    .await?,
            ),
            None => None,
        };
        if let Some(identity) = identity.as_ref() {
            if identity.sub.as_deref() != Some(credentials.subject.as_str()) {
                self.store.clear().map_err(ServiceError::unavailable)?;
                session.access = None;
                return Err(ServiceError::signed_out());
            }
        }
        let refresh_token = tokens
            .refresh_token
            .clone()
            .unwrap_or_else(|| credentials.refresh_token.clone());
        let updated = Credentials {
            refresh_token,
            scopes: tokens
                .scope
                .split_whitespace()
                .map(str::to_string)
                .collect(),
            ..credentials
        };
        self.store
            .save(&updated)
            .map_err(ServiceError::unavailable)?;
        let access = AccessToken {
            token: tokens.access_token,
            expires_at: unix_now() + tokens.expires_in,
        };
        session.access = Some(access.clone());
        Ok(Some(access))
    }

    /// Sign out (SEC 4). The session lock comes first: a renewal holds it across its
    /// network call, so one in flight finishes (within `HttpLimits::total`) before the
    /// saved session goes, and nothing writes the session back after. The count of
    /// sign-outs goes up under the lock, so a sign-in whose exchange is still running
    /// saves nothing when it ends. The saved session goes next, whatever else fails (a
    /// client this device cannot build, a revoke that cannot connect); the revoke is the
    /// remote half, best effort, once the lock is free again.
    pub async fn sign_out(&self) -> Result<SignOutResult, ServiceError> {
        let mut session = self.session.lock().await;
        session.access = None;
        session.sign_outs += 1;
        let credentials = self.load().ok().flatten();
        self.store.clear().map_err(ServiceError::unavailable)?;
        drop(session);
        let mut remote_revoked = false;
        if let (Some(credentials), Some(client)) = (credentials, self.http.as_ref()) {
            remote_revoked = client
                .post(&self.endpoints.revoke)
                .form(&[
                    ("token", credentials.refresh_token.as_str()),
                    ("token_type_hint", "refresh_token"),
                    ("client_id", credentials.client_id.as_str()),
                ])
                .send()
                .await
                .is_ok_and(|response| response.status().is_success());
        }
        Ok(SignOutResult { remote_revoked })
    }

    async fn save_session(
        &self,
        saved: Option<Credentials>,
        tokens: TokenResponse,
        identity: Identity,
        client_id: String,
        sign_outs: u64,
    ) -> Result<AccountStatus, ServiceError> {
        let subject = identity
            .sub
            .clone()
            .filter(|subject| !subject.is_empty())
            .ok_or_else(|| {
                ServiceError::invalid("ChatGPT returned no account identity; sign in again.")
            })?;
        if let Some(saved) = saved.as_ref() {
            if saved.subject != subject {
                return Err(ServiceError::invalid(
                    "The selected ChatGPT account changed; choose Continue with ChatGPT and select it explicitly.",
                ));
            }
        }
        let email = match (identity.email, identity.email_verified) {
            (Some(email), Some(true)) if !email.is_empty() => Some(email),
            _ => None,
        };
        let credentials = Credentials {
            client_id,
            subject,
            email,
            refresh_token: tokens.refresh_token.clone().ok_or_else(|| {
                ServiceError::invalid(
                    "ChatGPT returned no renewable session; enable offline access and try again.",
                )
            })?,
            scopes: tokens
                .scope
                .split_whitespace()
                .map(str::to_string)
                .collect(),
        };
        let plan_usage = credentials.scopes.iter().any(|scope| scope == PLAN_SCOPE);
        /* the session is written under the lock, and only while no sign-out has come
           since this exchange began */
        let mut session = self.session.lock().await;
        if session.sign_outs != sign_outs {
            return Err(ServiceError::signed_out_meanwhile());
        }
        self.store
            .save(&credentials)
            .map_err(ServiceError::unavailable)?;
        session.access = plan_usage.then(|| AccessToken {
            token: tokens.access_token,
            expires_at: unix_now() + tokens.expires_in,
        });
        Ok(AccountStatus {
            email: credentials.email,
            plan_usage,
            storage: self.store.description(),
        })
    }

    async fn validate_identity(
        &self,
        token: &str,
        client_id: &str,
        nonce: Option<&str>,
    ) -> Result<Identity, ServiceError> {
        let header = decode_header(token).map_err(|_| {
            ServiceError::invalid("ChatGPT identity validation failed; sign in again.")
        })?;
        if header.alg != Algorithm::RS256 {
            return Err(ServiceError::invalid(
                "ChatGPT used an unsupported identity signature; sign in again.",
            ));
        }
        let kid = header.kid.filter(|kid| !kid.is_empty()).ok_or_else(|| {
            ServiceError::invalid("ChatGPT identity had no signing key; sign in again.")
        })?;
        let key = match self.cached_key(&kid) {
            Some(key) => key,
            None => self.fetch_key(&kid).await?,
        };
        let mut validation = Validation::new(Algorithm::RS256);
        validation.set_issuer(&[self.endpoints.issuer.as_str()]);
        validation.set_audience(&[client_id]);
        validation.validate_nbf = true;
        validation.required_spec_claims =
            HashSet::from(["exp".to_string(), "iat".to_string(), "sub".to_string()]);
        let identity = decode::<Identity>(token, &key, &validation)
            .map_err(|_| {
                ServiceError::invalid("ChatGPT identity validation failed; sign in again.")
            })?
            .claims;
        if nonce.is_some_and(|expected| identity.nonce.as_deref() != Some(expected)) {
            return Err(ServiceError::invalid(
                "ChatGPT identity did not match this sign-in; start again.",
            ));
        }
        Ok(identity)
    }

    fn cached_key(&self, kid: &str) -> Option<DecodingKey> {
        self.keys.read().expect("JWKS cache lock").get(kid).cloned()
    }

    async fn fetch_key(&self, kid: &str) -> Result<DecodingKey, ServiceError> {
        let discovery = self
            .client()?
            .get(&self.endpoints.discovery)
            .send()
            .await
            .map_err(|_| {
                ServiceError::unavailable("ChatGPT identity keys could not be fetched; try again.")
            })?
            .error_for_status()
            .map_err(|_| {
                ServiceError::unavailable("ChatGPT identity keys could not be fetched; try again.")
            })?
            .json::<Discovery>()
            .await
            .map_err(|_| {
                ServiceError::invalid("ChatGPT identity discovery was invalid; try again.")
            })?;
        if discovery.issuer != self.endpoints.issuer
            || !safe_jwks_uri(&discovery.jwks_uri, self.endpoints.allow_insecure)
        {
            return Err(ServiceError::invalid(
                "ChatGPT identity discovery did not match OpenAI; try again.",
            ));
        }
        let set = self
            .client()?
            .get(discovery.jwks_uri)
            .send()
            .await
            .map_err(|_| {
                ServiceError::unavailable("ChatGPT identity keys could not be fetched; try again.")
            })?
            .error_for_status()
            .map_err(|_| {
                ServiceError::unavailable("ChatGPT identity keys could not be fetched; try again.")
            })?
            .json::<JwkSet>()
            .await
            .map_err(|_| ServiceError::invalid("ChatGPT identity keys were invalid; try again."))?;
        let mut found = None;
        for key in set.keys {
            if key.kty != "RSA" || key.alg.as_deref().is_some_and(|alg| alg != "RS256") {
                continue;
            }
            let decoded = DecodingKey::from_rsa_components(&key.n, &key.e).map_err(|_| {
                ServiceError::invalid("ChatGPT identity keys were invalid; try again.")
            })?;
            if let Some(id) = key.kid {
                if id == kid {
                    found = Some(decoded.clone());
                }
                self.keys
                    .write()
                    .expect("JWKS cache lock")
                    .insert(id, decoded);
            }
        }
        found.ok_or_else(|| {
            ServiceError::invalid("ChatGPT's signing key was not recognized; try sign-in again.")
        })
    }

    fn load(&self) -> Result<Option<Credentials>, ServiceError> {
        self.store.load().map_err(ServiceError::unavailable)
    }

    async fn read_tokens(response: reqwest::Response) -> Result<TokenResponse, ServiceError> {
        if !response.status().is_success() {
            return Err(ServiceError::invalid(
                "ChatGPT sign-in was not accepted; choose Continue with ChatGPT and try again.",
            ));
        }
        response.json::<TokenResponse>().await.map_err(|_| {
            ServiceError::invalid(
                "ChatGPT returned an invalid session; choose Continue with ChatGPT again.",
            )
        })
    }
}

fn terminal_refresh_error(code: &str) -> bool {
    matches!(
        code,
        "invalid_grant"
            | "invalid_refresh_token"
            | "token_expired"
            | "refresh_token_expired"
            | "refresh_token_invalidated"
            | "refresh_token_reused"
    )
}

fn unix_now() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_secs()
}

fn safe_jwks_uri(value: &str, allow_insecure: bool) -> bool {
    reqwest::Url::parse(value).is_ok_and(|url| {
        url.scheme() == "https"
            || (allow_insecure && url.scheme() == "http"
                && url
                    .host_str()
                    .is_some_and(|host| host == "127.0.0.1" || host == "localhost"))
    })
}
